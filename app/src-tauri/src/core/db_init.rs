use rusqlite::functions::FunctionFlags;
use rusqlite::Connection;
use std::cell::RefCell;
use std::collections::HashMap;
use std::fs;
use std::ops::{Deref, DerefMut};
use std::path::Path;
use std::path::PathBuf;
use std::sync::{Mutex, MutexGuard, OnceLock};
use tauri::{AppHandle, Manager};

/// Idle connections kept open. Each one reserves a file handle, so the cap stays
/// small: the app uses one database, and tests create many temporary files.
const IDLE_CONNECTION_CAP: usize = 4;
const CACHE_SIZE_KIB: i64 = -64_000;
const MMAP_SIZE_BYTES: i64 = 268_435_456;
const BUSY_TIMEOUT_MS: i64 = 5_000;

use crate::models::AppSettings;

static DB_PATH_LOCKS: OnceLock<Mutex<HashMap<PathBuf, &'static Mutex<()>>>> = OnceLock::new();

thread_local! {
    static DB_LOCK_DEPTH: RefCell<HashMap<PathBuf, usize>> = RefCell::new(HashMap::new());
}

pub struct DbLockGuard {
    key: PathBuf,
    _guard: Option<MutexGuard<'static, ()>>,
}

impl Drop for DbLockGuard {
    fn drop(&mut self) {
        let key = self.key.clone();
        DB_LOCK_DEPTH.with(|depths| {
            let mut depths = depths.borrow_mut();
            if let Some(depth) = depths.get_mut(&key) {
                if *depth > 1 {
                    *depth -= 1;
                } else {
                    depths.remove(&key);
                }
            }
        });
    }
}

pub fn acquire_db_lock(db_path: &Path) -> Result<DbLockGuard, String> {
    let key = db_path.to_path_buf();

    let is_reentrant = DB_LOCK_DEPTH.with(|depths| {
        let mut depths = depths.borrow_mut();
        if let Some(depth) = depths.get_mut(&key) {
            *depth += 1;
            true
        } else {
            depths.insert(key.clone(), 1);
            false
        }
    });

    if is_reentrant {
        return Ok(DbLockGuard { key, _guard: None });
    }

    let lock_ref: &'static Mutex<()> = {
        let locks = DB_PATH_LOCKS.get_or_init(|| Mutex::new(HashMap::new()));
        let mut map = locks
            .lock()
            .map_err(|_| "Failed to lock database lock map".to_string())?;
        map.entry(key.clone())
            .or_insert_with(|| Box::leak(Box::new(Mutex::new(()))))
    };

    let guard = lock_ref
        .lock()
        .map_err(|_| "Failed to lock database path mutex".to_string())?;

    Ok(DbLockGuard {
        key,
        _guard: Some(guard),
    })
}

/// Acquires a per-path reentrant lock before executing `operation`.
///
/// The lock is per database path, so operations on different databases can run concurrently.
/// Re-entrant calls on the same thread skip the mutex and only decrement the depth on drop.
pub fn with_db_lock<T, F>(db_path: &Path, operation: F) -> Result<T, String>
where
    F: FnOnce() -> Result<T, String>,
{
    let _lock = acquire_db_lock(db_path)?;
    operation()
}

struct DbSlot {
    idle: Option<Connection>,
    checked_out: usize,
    last_used: u64,
}

enum Release {
    Return,
    Remove,
    Keep,
}

struct DbPool {
    slots: HashMap<PathBuf, DbSlot>,
    clock: u64,
    idle_count: usize,
}

static DB_POOL: OnceLock<Mutex<DbPool>> = OnceLock::new();

fn db_pool() -> &'static Mutex<DbPool> {
    DB_POOL.get_or_init(|| {
        Mutex::new(DbPool {
            slots: HashMap::new(),
            clock: 0,
            idle_count: 0,
        })
    })
}

fn apply_connection_pragmas(conn: &Connection) -> Result<(), String> {
    let sql = format!(
        "PRAGMA journal_mode = WAL;
         PRAGMA synchronous = NORMAL;
         PRAGMA cache_size = {CACHE_SIZE_KIB};
         PRAGMA temp_store = MEMORY;
         PRAGMA foreign_keys = ON;
         PRAGMA mmap_size = {MMAP_SIZE_BYTES};
         PRAGMA busy_timeout = {BUSY_TIMEOUT_MS};"
    );
    conn.execute_batch(&sql).map_err(|e| e.to_string())
}

/// `SQLite`'s `LOWER` only folds ASCII; queries use `rust_lower` for all of Unicode.
fn register_functions(conn: &Connection) -> Result<(), String> {
    conn.create_scalar_function(
        "rust_lower",
        1,
        FunctionFlags::SQLITE_UTF8 | FunctionFlags::SQLITE_DETERMINISTIC,
        |ctx| Ok(ctx.get::<Option<String>>(0)?.map(|s| s.to_lowercase())),
    )
    .map_err(|e| e.to_string())
}

fn evict_idle_connections(pool: &mut DbPool) {
    while pool.idle_count > IDLE_CONNECTION_CAP {
        let oldest = pool
            .slots
            .iter()
            .filter(|(_, slot)| slot.idle.is_some())
            .min_by_key(|(_, slot)| slot.last_used)
            .map(|(path, _)| path.clone());
        let Some(path) = oldest else {
            break;
        };
        let remove_slot = if let Some(slot) = pool.slots.get_mut(&path) {
            slot.idle = None;
            pool.idle_count = pool.idle_count.saturating_sub(1);
            slot.checked_out == 0
        } else {
            false
        };
        if remove_slot {
            pool.slots.remove(&path);
        }
    }
}

/// A connection checked out from the per-path pool.
///
/// The first checkout for a path is returned to the pool on drop so the page cache
/// stays warm. If that connection is already checked out (a nested call on the same
/// thread), this holds a temporary connection that is closed on drop instead.
pub struct PooledConnection {
    path: PathBuf,
    conn: Option<Connection>,
    reusable: bool,
}

impl Drop for PooledConnection {
    fn drop(&mut self) {
        let Some(conn) = self.conn.take() else {
            return;
        };
        let Ok(mut pool) = db_pool().lock() else {
            return;
        };
        let last_used = pool.clock;
        pool.clock = pool.clock.wrapping_add(1);
        let release = {
            let Some(slot) = pool.slots.get_mut(&self.path) else {
                return;
            };
            slot.checked_out = slot.checked_out.saturating_sub(1);
            if self.reusable {
                slot.last_used = last_used;
                slot.idle = Some(conn);
                Release::Return
            } else if slot.checked_out == 0 && slot.idle.is_none() {
                Release::Remove
            } else {
                Release::Keep
            }
        };
        match release {
            Release::Return => {
                pool.idle_count += 1;
                evict_idle_connections(&mut pool);
            }
            Release::Remove => {
                pool.slots.remove(&self.path);
            }
            Release::Keep => {}
        }
    }
}

impl Deref for PooledConnection {
    type Target = Connection;

    fn deref(&self) -> &Self::Target {
        self.conn
            .as_ref()
            .expect("pooled connection used after drop")
    }
}

impl DerefMut for PooledConnection {
    fn deref_mut(&mut self) -> &mut Self::Target {
        self.conn
            .as_mut()
            .expect("pooled connection used after drop")
    }
}

/// Opens `db_path`, applying the performance pragmas, and reuses the idle connection
/// for that path when one is available.
pub fn open_db(db_path: &Path) -> Result<PooledConnection, String> {
    let path = db_path.to_path_buf();
    let reusable = {
        let mut pool = db_pool()
            .lock()
            .map_err(|_| "Failed to lock database connection pool".to_string())?;
        let slot = pool.slots.entry(path.clone()).or_insert(DbSlot {
            idle: None,
            checked_out: 0,
            last_used: 0,
        });
        slot.checked_out += 1;
        if let Some(conn) = slot.idle.take() {
            pool.idle_count = pool.idle_count.saturating_sub(1);
            return Ok(PooledConnection {
                path,
                conn: Some(conn),
                reusable: true,
            });
        }
        slot.checked_out == 1
    };

    match Connection::open(&path) {
        Ok(conn) => {
            if let Err(error) =
                apply_connection_pragmas(&conn).and_then(|()| register_functions(&conn))
            {
                release_failed_checkout(&path);
                return Err(error);
            }
            Ok(PooledConnection {
                path,
                conn: Some(conn),
                reusable,
            })
        }
        Err(error) => {
            release_failed_checkout(&path);
            Err(error.to_string())
        }
    }
}

fn release_failed_checkout(path: &Path) {
    let Ok(mut pool) = db_pool().lock() else {
        return;
    };
    let Some(slot) = pool.slots.get_mut(path) else {
        return;
    };
    slot.checked_out = slot.checked_out.saturating_sub(1);
    if slot.checked_out == 0 && slot.idle.is_none() {
        pool.slots.remove(path);
    }
}

/// Acquires a per-path database lock and evaluates `body` while the lock is held.
///
/// Prefer this over [`with_db_lock`] when the body needs outer variables: `CodeQL`'s
/// `rust/unused-variable` query does not track implicit closure captures.
#[macro_export]
macro_rules! db_locked {
    ($db_path:expr, $body:expr) => {{
        let _db_guard = $crate::db_init::acquire_db_lock($db_path)?;
        $body
    }};
}

/// Returns the path to `settings.json` in the app data directory, creating the directory if needed.
pub fn settings_file_path(app_handle: &AppHandle) -> Result<PathBuf, String> {
    let app_dir = app_handle
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?;
    if !app_dir.exists() {
        fs::create_dir_all(&app_dir).map_err(|e| e.to_string())?;
    }
    Ok(app_dir.join("settings.json"))
}

/// Loads application settings from `settings.json`, returning defaults if the file does not exist.
pub fn read_settings(app_handle: &AppHandle) -> Result<AppSettings, String> {
    let settings_path = settings_file_path(app_handle)?;
    if settings_path.exists() {
        let contents = fs::read_to_string(&settings_path).map_err(|e| e.to_string())?;
        let s: AppSettings = serde_json::from_str(&contents).map_err(|e| e.to_string())?;
        Ok(s)
    } else {
        Ok(AppSettings::default())
    }
}

/// Persists the given `AppSettings` to `settings.json`.
pub fn write_settings(app_handle: &AppHandle, settings: &AppSettings) -> Result<(), String> {
    let settings_path = settings_file_path(app_handle)?;
    let json = serde_json::to_string_pretty(settings).map_err(|e| e.to_string())?;
    fs::write(&settings_path, json).map_err(|e| e.to_string())?;
    Ok(())
}

/// Returns the database file path, using the custom path from settings if set, otherwise the default.
pub fn get_db_path(app_handle: &AppHandle) -> Result<PathBuf, String> {
    // If the user has configured an override, use it
    if let Ok(settings) = read_settings(app_handle) {
        if let Some(ref p) = settings.db_path {
            let pb = PathBuf::from(p);
            // Ensure parent dir exists
            if let Some(parent) = pb.parent() {
                if !parent.exists() {
                    fs::create_dir_all(parent).map_err(|e| e.to_string())?;
                }
            }
            return Ok(pb);
        }
    }

    let app_dir = app_handle
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?;
    if !app_dir.exists() {
        fs::create_dir_all(&app_dir).map_err(|e| e.to_string())?;
    }
    Ok(app_dir.join("honeybear.db"))
}

/// Creates all database tables and indexes at `db_path`, and runs schema migrations.
pub fn init_db_at_path(db_path: &Path) -> Result<(), String> {
    if let Some(parent) = db_path.parent() {
        if !parent.exists() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
    }

    let db_ref = db_path;
    crate::db_locked!(db_ref, {
        let mut conn = open_db(db_ref)?;

        conn.execute(
            "CREATE TABLE IF NOT EXISTS portfolio_preferences (
                key TEXT PRIMARY KEY NOT NULL,
                value TEXT NOT NULL
            )",
            [],
        )
        .map_err(|e| e.to_string())?;

        conn.execute(
            "CREATE TABLE IF NOT EXISTS accounts (
            id INTEGER PRIMARY KEY,
            name TEXT NOT NULL,
            balance REAL NOT NULL,
            kind TEXT DEFAULT 'cash'
        )",
            [],
        )
        .map_err(|e| e.to_string())?;

        conn.execute(
            "CREATE TABLE IF NOT EXISTS transactions (
            id INTEGER PRIMARY KEY,
            account_id INTEGER NOT NULL,
            date TEXT NOT NULL,
            payee TEXT NOT NULL,
            notes TEXT,
            category TEXT,
            amount REAL NOT NULL,
            ticker TEXT,
            shares REAL,
            price_per_share REAL,
            fee REAL,
            FOREIGN KEY(account_id) REFERENCES accounts(id)
        )",
            [],
        )
        .map_err(|e| e.to_string())?;

        // Migrate transactions: check all needed columns in a single PRAGMA call
        {
            let mut stmt = conn
                .prepare("PRAGMA table_info(transactions)")
                .map_err(|e| e.to_string())?;
            let col_iter = stmt
                .query_map([], |row| row.get::<_, String>(1))
                .map_err(|e| e.to_string())?;
            let cols: std::collections::HashSet<String> = col_iter.flatten().collect();

            if !cols.contains("linked_tx_id") {
                match conn.execute(
                    "ALTER TABLE transactions ADD COLUMN linked_tx_id INTEGER",
                    [],
                ) {
                    Ok(_) => {}
                    Err(e) => {
                        let s = e.to_string();
                        if !s.contains("duplicate column name") && !s.contains("already exists") {
                            return Err(s);
                        }
                    }
                }
            }
            if !cols.contains("currency") {
                match conn.execute("ALTER TABLE transactions ADD COLUMN currency TEXT", []) {
                    Ok(_) => {}
                    Err(e) => {
                        let s = e.to_string();
                        if !s.contains("duplicate column name") && !s.contains("already exists") {
                            return Err(s);
                        }
                    }
                }
            }
        }

        // Migrate accounts: check currency column
        {
            let mut stmt = conn
                .prepare("PRAGMA table_info(accounts)")
                .map_err(|e| e.to_string())?;
            let col_iter = stmt
                .query_map([], |row| row.get::<_, String>(1))
                .map_err(|e| e.to_string())?;
            let cols: std::collections::HashSet<String> = col_iter.flatten().collect();

            if !cols.contains("currency") {
                match conn.execute("ALTER TABLE accounts ADD COLUMN currency TEXT", []) {
                    Ok(_) => {}
                    Err(e) => {
                        let s = e.to_string();
                        if !s.contains("duplicate column name") && !s.contains("already exists") {
                            return Err(s);
                        }
                    }
                }
            }
        }

        conn.execute(
            "CREATE TABLE IF NOT EXISTS stock_prices (
            ticker TEXT PRIMARY KEY,
            price REAL NOT NULL,
            last_updated TEXT NOT NULL
        )",
            [],
        )
        .map_err(|e| e.to_string())?;

        conn.execute(
            "CREATE TABLE IF NOT EXISTS daily_stock_prices (
            ticker TEXT NOT NULL,
            date TEXT NOT NULL,
            price REAL NOT NULL,
            PRIMARY KEY (ticker, date)
        )",
            [],
        )
        .map_err(|e| e.to_string())?;

        conn.execute(
            "CREATE TABLE IF NOT EXISTS rules (
            id INTEGER PRIMARY KEY,
            priority INTEGER NOT NULL DEFAULT 0,
            match_field TEXT NOT NULL,
            match_pattern TEXT NOT NULL,
            action_field TEXT NOT NULL,
            action_value TEXT NOT NULL,
            logic TEXT NOT NULL DEFAULT 'and',
            conditions TEXT NOT NULL DEFAULT '[]',
            actions TEXT NOT NULL DEFAULT '[]'
        )",
            [],
        )
        .map_err(|e| e.to_string())?;

        // Migration: Add new columns to existing rules table if they don't exist
        let _ = conn.execute(
            "ALTER TABLE rules ADD COLUMN logic TEXT NOT NULL DEFAULT 'and'",
            [],
        );
        let _ = conn.execute(
            "ALTER TABLE rules ADD COLUMN conditions TEXT NOT NULL DEFAULT '[]'",
            [],
        );
        let _ = conn.execute(
            "ALTER TABLE rules ADD COLUMN actions TEXT NOT NULL DEFAULT '[]'",
            [],
        );

        conn.execute(
            "CREATE TABLE IF NOT EXISTS custom_exchange_rates (
            currency TEXT PRIMARY KEY,
            rate REAL NOT NULL
        )",
            [],
        )
        .map_err(|e| e.to_string())?;

        conn.execute(
            "CREATE TABLE IF NOT EXISTS scheduled_transactions (
            id INTEGER PRIMARY KEY,
            account_id INTEGER NOT NULL,
            payee TEXT NOT NULL,
            amount REAL NOT NULL,
            category TEXT,
            notes TEXT,
            currency TEXT,
            recurrence_type TEXT NOT NULL DEFAULT 'every_n',
            interval_value INTEGER,
            interval_unit TEXT,
            days_of_week TEXT,
            ordinal INTEGER,
            weekday INTEGER,
            start_date TEXT NOT NULL,
            end_date TEXT,
            max_occurrences INTEGER,
            occurrences_count INTEGER NOT NULL DEFAULT 0,
            last_applied_date TEXT,
            enabled INTEGER NOT NULL DEFAULT 1,
            transaction_type TEXT NOT NULL DEFAULT 'regular',
            ticker TEXT,
            shares REAL,
            price_per_share REAL,
            fee REAL,
            is_buy INTEGER,
            FOREIGN KEY(account_id) REFERENCES accounts(id)
        )",
            [],
        )
        .map_err(|e| e.to_string())?;

        conn.execute(
            "CREATE TABLE IF NOT EXISTS chat_conversations (
            id INTEGER PRIMARY KEY,
            title TEXT NOT NULL,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        )",
            [],
        )
        .map_err(|e| e.to_string())?;

        conn.execute(
            "CREATE TABLE IF NOT EXISTS chat_messages (
            id INTEGER PRIMARY KEY,
            conversation_id INTEGER NOT NULL,
            role TEXT NOT NULL,
            content TEXT,
            tool_calls TEXT,
            tool_call_id TEXT,
            created_at TEXT NOT NULL,
            FOREIGN KEY(conversation_id) REFERENCES chat_conversations(id) ON DELETE CASCADE
        )",
            [],
        )
        .map_err(|e| e.to_string())?;

        // Migration: Add investment columns to existing scheduled_transactions table
        let _ = conn.execute(
        "ALTER TABLE scheduled_transactions ADD COLUMN transaction_type TEXT NOT NULL DEFAULT 'regular'",
        [],
    );
        let _ = conn.execute(
            "ALTER TABLE scheduled_transactions ADD COLUMN ticker TEXT",
            [],
        );
        let _ = conn.execute(
            "ALTER TABLE scheduled_transactions ADD COLUMN shares REAL",
            [],
        );
        let _ = conn.execute(
            "ALTER TABLE scheduled_transactions ADD COLUMN price_per_share REAL",
            [],
        );
        let _ = conn.execute("ALTER TABLE scheduled_transactions ADD COLUMN fee REAL", []);
        let _ = conn.execute(
            "ALTER TABLE scheduled_transactions ADD COLUMN is_buy INTEGER",
            [],
        );

        // Migration: Add thinking column to chat_messages
        let _ = conn.execute("ALTER TABLE chat_messages ADD COLUMN thinking TEXT", []);

        // Asset tracking tables
        conn.execute(
            "CREATE TABLE IF NOT EXISTS assets (
            id INTEGER PRIMARY KEY,
            name TEXT NOT NULL,
            category TEXT NOT NULL DEFAULT 'other',
            currency TEXT,
            notes TEXT
        )",
            [],
        )
        .map_err(|e| e.to_string())?;

        conn.execute(
            "CREATE TABLE IF NOT EXISTS asset_valuations (
            id INTEGER PRIMARY KEY,
            asset_id INTEGER NOT NULL,
            date TEXT NOT NULL,
            value REAL NOT NULL,
            FOREIGN KEY(asset_id) REFERENCES assets(id) ON DELETE CASCADE
        )",
            [],
        )
        .map_err(|e| e.to_string())?;

        // Liability tracking tables
        conn.execute(
            "CREATE TABLE IF NOT EXISTS liabilities (
            id INTEGER PRIMARY KEY,
            name TEXT NOT NULL,
            category TEXT NOT NULL DEFAULT 'other',
            currency TEXT,
            notes TEXT
        )",
            [],
        )
        .map_err(|e| e.to_string())?;

        conn.execute(
            "CREATE TABLE IF NOT EXISTS liability_valuations (
            id INTEGER PRIMARY KEY,
            liability_id INTEGER NOT NULL,
            date TEXT NOT NULL,
            value REAL NOT NULL,
            FOREIGN KEY(liability_id) REFERENCES liabilities(id) ON DELETE CASCADE
        )",
            [],
        )
        .map_err(|e| e.to_string())?;

        for table in ["accounts", "assets", "liabilities"] {
            ensure_archived_column(&conn, table)?;
        }

        conn.execute(
            "CREATE TABLE IF NOT EXISTS goals (
            id INTEGER PRIMARY KEY,
            name TEXT NOT NULL,
            target_amount REAL NOT NULL,
            currency TEXT,
            target_date TEXT,
            monthly_contribution REAL,
            notes TEXT,
            color TEXT NOT NULL DEFAULT 'brand',
            created_at TEXT NOT NULL,
            archived INTEGER NOT NULL DEFAULT 0
        )",
            [],
        )
        .map_err(|e| e.to_string())?;

        conn.execute(
            "CREATE TABLE IF NOT EXISTS goal_links (
            id INTEGER PRIMARY KEY,
            goal_id INTEGER NOT NULL,
            source_type TEXT NOT NULL,
            account_id INTEGER,
            asset_id INTEGER,
            liability_id INTEGER,
            ticker TEXT,
            allocation_percent REAL NOT NULL DEFAULT 100,
            FOREIGN KEY(goal_id) REFERENCES goals(id) ON DELETE CASCADE,
            FOREIGN KEY(account_id) REFERENCES accounts(id) ON DELETE CASCADE
        )",
            [],
        )
        .map_err(|e| e.to_string())?;

        // Existing databases created goal_links before asset and liability sources.
        let _ = conn.execute("ALTER TABLE goal_links ADD COLUMN asset_id INTEGER", []);
        let _ = conn.execute("ALTER TABLE goal_links ADD COLUMN liability_id INTEGER", []);

        // Performance indexes
        conn.execute_batch(
            "CREATE INDEX IF NOT EXISTS idx_transactions_account_id ON transactions(account_id);
             CREATE INDEX IF NOT EXISTS idx_transactions_date ON transactions(date);
             CREATE INDEX IF NOT EXISTS idx_transactions_account_date ON transactions(account_id, date DESC, id DESC);
             CREATE INDEX IF NOT EXISTS idx_transactions_linked_tx_id ON transactions(linked_tx_id);
             CREATE INDEX IF NOT EXISTS idx_transactions_category ON transactions(category);
             CREATE INDEX IF NOT EXISTS idx_chat_messages_conversation_id ON chat_messages(conversation_id);
             CREATE INDEX IF NOT EXISTS idx_scheduled_transactions_account_id ON scheduled_transactions(account_id);
             CREATE INDEX IF NOT EXISTS idx_asset_valuations_asset_id ON asset_valuations(asset_id);
             CREATE INDEX IF NOT EXISTS idx_asset_valuations_date ON asset_valuations(date);
             CREATE INDEX IF NOT EXISTS idx_liability_valuations_liability_id ON liability_valuations(liability_id);
             CREATE INDEX IF NOT EXISTS idx_liability_valuations_date ON liability_valuations(date);
             CREATE INDEX IF NOT EXISTS idx_goal_links_goal_id ON goal_links(goal_id);
             CREATE INDEX IF NOT EXISTS idx_goal_links_account_id ON goal_links(account_id);
             CREATE INDEX IF NOT EXISTS idx_goal_links_asset_id ON goal_links(asset_id);
             CREATE INDEX IF NOT EXISTS idx_goal_links_liability_id ON goal_links(liability_id);",
        )
        .map_err(|e| e.to_string())?;

        ensure_account_currency_totals(&mut conn)?;
        repair_transfers(&mut conn)?;

        Ok(())
    })
}

/// One-time repair of transfers written by earlier versions, recorded in
/// `user_version`. Balances are unchanged.
fn repair_transfers(conn: &mut Connection) -> Result<(), String> {
    let version: i64 = conn
        .query_row("PRAGMA user_version", [], |row| row.get(0))
        .map_err(|e| e.to_string())?;
    if version >= 1 {
        return Ok(());
    }

    let tx = conn.transaction().map_err(|e| e.to_string())?;

    // Links left behind by deleted accounts may point at a missing or reused id.
    tx.execute(
        "UPDATE transactions SET linked_tx_id = NULL
         WHERE linked_tx_id IS NOT NULL AND NOT EXISTS (
             SELECT 1 FROM transactions o
             WHERE o.id = transactions.linked_tx_id AND o.linked_tx_id = transactions.id)",
        [],
    )
    .map_err(|e| e.to_string())?;

    link_unlinked_transfers(&tx)?;

    // Counterparts used to be written without the currency of the mirrored amount.
    let currencies_filled = tx
        .execute(
            "UPDATE transactions SET currency =
                 (SELECT o.currency FROM transactions o WHERE o.id = transactions.linked_tx_id)
             WHERE currency IS NULL AND EXISTS (
                 SELECT 1 FROM transactions o
                 WHERE o.id = transactions.linked_tx_id AND o.currency IS NOT NULL
                   AND o.amount = -transactions.amount)",
            [],
        )
        .map_err(|e| e.to_string())?;
    if currencies_filled > 0 {
        rebuild_account_currency_totals(&tx)?;
    }

    tx.execute_batch("PRAGMA user_version = 1")
        .map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())
}

/// Links transfer rows that have no `linked_tx_id`, only where each row has
/// exactly one possible partner.
fn link_unlinked_transfers(conn: &Connection) -> Result<(), String> {
    let mut stmt = conn
        .prepare(
            "SELECT a.id, b.id
             FROM transactions a
             JOIN accounts source ON source.id = a.account_id
             JOIN transactions b ON b.date = a.date AND b.account_id != a.account_id
             JOIN accounts target ON target.id = b.account_id
             WHERE a.linked_tx_id IS NULL AND b.linked_tx_id IS NULL
               AND a.category = 'Transfer' AND b.category = 'Transfer'
               AND a.amount = -b.amount AND a.notes IS b.notes
               AND a.payee = target.name AND b.payee = source.name",
        )
        .map_err(|e| e.to_string())?;
    // Every pair appears in both directions.
    let pairs = stmt
        .query_map([], |row| Ok((row.get::<_, i32>(0)?, row.get::<_, i32>(1)?)))
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;

    let mut candidates: HashMap<i32, usize> = HashMap::new();
    for (id, _) in &pairs {
        *candidates.entry(*id).or_default() += 1;
    }
    for (id, partner) in pairs {
        if candidates[&id] == 1 && candidates[&partner] == 1 {
            conn.execute(
                "UPDATE transactions SET linked_tx_id = ?1 WHERE id = ?2",
                [partner, id],
            )
            .map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

/// Creates `account_currency_totals` and, the first time only, fills it from the ledger.
///
/// A later init leaves the table alone. [`rebuild_account_currency_totals`] is the
/// explicit rescan.
fn ensure_account_currency_totals(conn: &mut Connection) -> Result<(), String> {
    let exists: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = 'account_currency_totals'",
            [],
            |row| row.get(0),
        )
        .map_err(|e| e.to_string())?;
    if exists != 0 {
        return Ok(());
    }

    let tx = conn.transaction().map_err(|e| e.to_string())?;
    tx.execute(
        "CREATE TABLE account_currency_totals (
            account_id INTEGER NOT NULL,
            currency TEXT NOT NULL,
            total REAL NOT NULL,
            PRIMARY KEY (account_id, currency)
        )",
        [],
    )
    .map_err(|e| e.to_string())?;
    rebuild_account_currency_totals(&tx)?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(())
}

/// Replaces per-account, per-currency totals with `SUM(amount)` over the ledger.
///
/// Blank `currency` is the bucket for a NULL transaction currency. Rows whose
/// account has been removed are left out.
pub(crate) fn rebuild_account_currency_totals(conn: &Connection) -> Result<(), String> {
    conn.execute("DELETE FROM account_currency_totals", [])
        .map_err(|e| e.to_string())?;
    conn.execute(
        "INSERT INTO account_currency_totals (account_id, currency, total)
         SELECT account_id, COALESCE(currency, ''), SUM(amount)
         FROM transactions
         WHERE account_id IN (SELECT id FROM accounts)
         GROUP BY account_id, COALESCE(currency, '')",
        [],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

/// Adds the `archived` flag to `table` if it is missing (`table` must be a trusted literal).
fn ensure_archived_column(conn: &Connection, table: &str) -> Result<(), String> {
    let mut stmt = conn
        .prepare(&format!("PRAGMA table_info({table})"))
        .map_err(|e| e.to_string())?;
    let has_column = stmt
        .query_map([], |row| row.get::<_, String>(1))
        .map_err(|e| e.to_string())?
        .flatten()
        .any(|c| c == "archived");
    if !has_column {
        conn.execute(
            &format!("ALTER TABLE {table} ADD COLUMN archived INTEGER NOT NULL DEFAULT 0"),
            [],
        )
        .map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Creates all database tables and indexes, and runs migrations for new columns.
pub fn init_db(app_handle: &AppHandle) -> Result<(), String> {
    let db_path = get_db_path(app_handle)?;
    init_db_at_path(db_path.as_path())
}

/// Tauri command: sets a custom database path in settings and initializes the database there.
#[tauri::command]
pub fn set_db_path(app_handle: AppHandle, path: String) -> Result<(), String> {
    let mut settings = read_settings(&app_handle)?;
    settings.db_path = Some(path.clone());

    // Also track in recent_dbs
    crate::session::upsert_recent_public(&mut settings, &path, None);

    write_settings(&app_handle, &settings)?;

    // Ensure any parent dir exists and initialize DB at new path
    let pb = PathBuf::from(path);
    if let Some(parent) = pb.parent() {
        if !parent.exists() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
    }

    init_db(&app_handle)?;
    Ok(())
}

/// Tauri command: clears the custom database path so the default location is used.
#[tauri::command]
pub fn reset_db_path(app_handle: AppHandle) -> Result<(), String> {
    let mut settings = read_settings(&app_handle)?;
    settings.db_path = None;
    write_settings(&app_handle, &settings)?;

    // Ensure default DB exists
    init_db(&app_handle)?;
    Ok(())
}

/// Tauri command: returns the current database file path as a string.
#[tauri::command]
pub fn get_db_path_command(app_handle: AppHandle) -> Result<String, String> {
    let pb = get_db_path(&app_handle)?;
    Ok(pb.to_string_lossy().to_string())
}
