//! Versioned schema migrations, tracked in `PRAGMA user_version`.
//!
//! To change the schema, append a function to [`MIGRATIONS`]. Never edit a
//! released one: databases that already ran it will not run it again.

use rusqlite::Connection;
use std::path::Path;

type Migration = fn(&Connection) -> Result<(), String>;

/// Entry `n` upgrades a database from version `n` to `n + 1`.
const MIGRATIONS: [Migration; 2] = [
    crate::db_init::create_baseline_schema,
    store_money_as_integers_and_add_kind,
];

/// Version of an up-to-date database.
#[allow(dead_code)]
pub const LATEST_VERSION: usize = MIGRATIONS.len();

/// Brings the database at `db_path` up to date. Each step commits on its own,
/// and a database that already holds tables is copied first.
pub(crate) fn migrate(conn: &mut Connection, db_path: &Path) -> Result<(), String> {
    let version: usize = conn
        .query_row("PRAGMA user_version", [], |row| row.get::<_, i64>(0))
        .map_err(|e| e.to_string())?
        .try_into()
        .map_err(|_| "Database schema version is invalid.".to_string())?;
    if version > MIGRATIONS.len() {
        return Err(
            "This database was created by a newer version of HoneyBear Folio. Please update the app."
                .to_string(),
        );
    }
    if version == MIGRATIONS.len() {
        return Ok(());
    }

    backup(conn, db_path)?;

    for (index, migration) in MIGRATIONS.iter().enumerate().skip(version) {
        let tx = conn.transaction().map_err(|e| e.to_string())?;
        migration(&tx)?;
        tx.execute_batch(&format!("PRAGMA user_version = {}", index + 1))
            .map_err(|e| e.to_string())?;
        tx.commit().map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Writes `<name>.backup-<timestamp>.db` next to the database, unless it is new.
fn backup(conn: &Connection, db_path: &Path) -> Result<(), String> {
    let tables: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table'",
            [],
            |row| row.get(0),
        )
        .map_err(|e| e.to_string())?;
    if tables == 0 {
        return Ok(());
    }

    let stem = db_path
        .file_stem()
        .map_or_else(|| "database".into(), |name| name.to_string_lossy());
    let timestamp = chrono::Local::now().format("%Y%m%d-%H%M%S-%3f");
    let target = db_path.with_file_name(format!("{stem}.backup-{timestamp}.db"));
    conn.execute("VACUUM INTO ?1", [target.to_string_lossy()])
        .map_err(|e| format!("Could not back up the database before upgrading it: {e}"))?;
    Ok(())
}

/// `(table, column, nullable)` of every column holding money. Unit prices, share
/// quantities and exchange rates stay `REAL`.
const MONEY_COLUMNS: [(&str, &str, bool); 10] = [
    ("accounts", "balance", false),
    ("account_currency_totals", "total", false),
    ("transactions", "amount", false),
    ("transactions", "fee", true),
    ("scheduled_transactions", "amount", false),
    ("scheduled_transactions", "fee", true),
    ("asset_valuations", "value", false),
    ("liability_valuations", "value", false),
    ("goals", "target_amount", false),
    ("goals", "monthly_contribution", true),
];

/// Moves money into `<column>_e4` integer columns and derives the row type.
///
/// The new names make an older app version, which would read the integers as
/// whole currency units, fail instead.
fn store_money_as_integers_and_add_kind(conn: &Connection) -> Result<(), String> {
    for (table, column, nullable) in MONEY_COLUMNS {
        let declared = if nullable {
            "INTEGER"
        } else {
            "INTEGER NOT NULL DEFAULT 0"
        };
        conn.execute_batch(&format!(
            "ALTER TABLE {table} ADD COLUMN {column}_e4 {declared};
             UPDATE {table} SET {column}_e4 = CAST(ROUND({column} * 10000) AS INTEGER);"
        ))
        .map_err(|e| e.to_string())?;
    }

    // Rounding each row can move a sum by a few units, so apply it to the
    // ledger part of each balance.
    conn.execute_batch(
        "UPDATE accounts SET balance_e4 =
             CAST(ROUND((balance - IFNULL(
                 (SELECT SUM(amount) FROM transactions WHERE account_id = accounts.id), 0)
             ) * 10000) AS INTEGER)
             + IFNULL(
                 (SELECT SUM(amount_e4) FROM transactions WHERE account_id = accounts.id), 0)",
    )
    .map_err(|e| e.to_string())?;

    for (table, column, _) in MONEY_COLUMNS {
        conn.execute_batch(&format!("ALTER TABLE {table} DROP COLUMN {column}"))
            .map_err(|e| e.to_string())?;
    }

    crate::db_init::rebuild_account_currency_totals(conn)?;

    // Computed by SQLite, so no write path can leave it stale. A category of
    // "Transfer" covers transfers to accounts not tracked in the app.
    conn.execute_batch(
        "ALTER TABLE transactions ADD COLUMN kind TEXT GENERATED ALWAYS AS (
             CASE
                 WHEN IFNULL(ticker, '') != '' AND IFNULL(shares, 0) != 0
                     THEN IIF(shares > 0, 'buy', 'sell')
                 WHEN linked_tx_id IS NOT NULL OR category = 'Transfer' THEN 'transfer'
                 ELSE 'regular'
             END
         ) VIRTUAL",
    )
    .map_err(|e| e.to_string())
}
