use crate::models::Transaction;
use rusqlite::{params, types::ToSql, Connection, OptionalExtension};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use tauri::AppHandle;

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateTransactionArgs {
    pub account_id: i32,
    pub date: String,
    /// Omitted or null payees are stored as an empty string.
    #[serde(
        default,
        deserialize_with = "crate::models::deserialize_string_or_empty"
    )]
    pub payee: String,
    pub notes: Option<String>,
    pub category: Option<String>,
    pub amount: f64,
    pub ticker: Option<String>,
    pub shares: Option<f64>,
    pub price_per_share: Option<f64>,
    pub fee: Option<f64>,
    pub currency: Option<String>,
}

/// Adds `delta` to the per-currency total for `account_id`.
///
/// Runs on the caller's connection so it commits with the ledger write. `None`
/// is the bucket for a NULL transaction currency, stored as `''`.
pub(crate) fn adjust_account_currency_total(
    conn: &Connection,
    account_id: i32,
    currency: Option<&str>,
    delta: f64,
) -> Result<(), String> {
    let key = currency.unwrap_or("");
    conn.execute(
        "INSERT INTO account_currency_totals (account_id, currency, total)
         VALUES (?1, ?2, ?3)
         ON CONFLICT(account_id, currency) DO UPDATE SET total = total + excluded.total",
        params![account_id, key, delta],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

fn adjust_account_balance(conn: &Connection, account_id: i32, delta: f64) -> Result<(), String> {
    conn.execute(
        "UPDATE accounts SET balance = balance + ?1 WHERE id = ?2",
        params![delta, account_id],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

/// The parts of a stored row that balances depend on.
struct LedgerRow {
    id: i32,
    account_id: i32,
    amount: f64,
    currency: Option<String>,
}

impl LedgerRow {
    fn read(row: &rusqlite::Row<'_>) -> rusqlite::Result<Self> {
        Ok(Self {
            id: row.get(0)?,
            account_id: row.get(1)?,
            amount: row.get(2)?,
            currency: row.get(3)?,
        })
    }
}

/// Updates account balances and per-currency totals for a row changing from `old` to `new`.
fn move_ledger_amount(conn: &Connection, old: &LedgerRow, new: &LedgerRow) -> Result<(), String> {
    let same_account = old.account_id == new.account_id;
    if same_account {
        let diff = new.amount - old.amount;
        if diff.abs() > f64::EPSILON {
            adjust_account_balance(conn, new.account_id, diff)?;
        }
    } else {
        adjust_account_balance(conn, old.account_id, -old.amount)?;
        adjust_account_balance(conn, new.account_id, new.amount)?;
    }

    let old_currency = old.currency.as_deref();
    let new_currency = new.currency.as_deref();
    if same_account && old_currency.unwrap_or("") == new_currency.unwrap_or("") {
        adjust_account_currency_total(conn, new.account_id, new_currency, new.amount - old.amount)
    } else {
        adjust_account_currency_total(conn, old.account_id, old_currency, -old.amount)?;
        adjust_account_currency_total(conn, new.account_id, new_currency, new.amount)
    }
}

/// The other side of a transfer. Both rows must point at each other, so a stale
/// link to a reused id is ignored.
fn find_counterpart(conn: &Connection, id: i32) -> Result<Option<LedgerRow>, String> {
    conn.query_row(
        "SELECT o.id, o.account_id, o.amount, o.currency
         FROM transactions t
         JOIN transactions o ON o.id = t.linked_tx_id AND o.linked_tx_id = t.id
         WHERE t.id = ?1",
        params![id],
        LedgerRow::read,
    )
    .optional()
    .map_err(|e| e.to_string())
}

/// The account a transfer to `payee` goes to, if `payee` names another account.
/// A blank payee is not a transfer, even if some account name is empty.
fn find_transfer_target(
    conn: &Connection,
    payee: &str,
    source_account_id: i32,
) -> Result<Option<i32>, String> {
    if payee.trim().is_empty() {
        return Ok(None);
    }
    conn.query_row(
        "SELECT id FROM accounts WHERE name = ?1 AND id != ?2",
        params![payee, source_account_id],
        |row| row.get(0),
    )
    .optional()
    .map_err(|e| e.to_string())
}

fn account_name(conn: &Connection, account_id: i32) -> Result<String, String> {
    conn.query_row(
        "SELECT name FROM accounts WHERE id = ?1",
        params![account_id],
        |row| row.get(0),
    )
    .map_err(|e| e.to_string())
}

/// Inserts the receiving side of a transfer and links it with `source`. The
/// amount is mirrored, so the counterpart keeps the source currency.
fn insert_transfer_counterpart(
    conn: &Connection,
    source: &LedgerRow,
    target_account_id: i32,
    date: &str,
    notes: Option<&str>,
) -> Result<(), String> {
    let source_name = account_name(conn, source.account_id)?;
    conn.execute(
        "INSERT INTO transactions (account_id, date, payee, notes, category, amount, currency, linked_tx_id) VALUES (?1, ?2, ?3, ?4, 'Transfer', ?5, ?6, ?7)",
        params![target_account_id, date, source_name, notes, -source.amount, source.currency, source.id],
    )
    .map_err(|e| e.to_string())?;

    conn.execute(
        "UPDATE transactions SET linked_tx_id = ?1 WHERE id = ?2",
        params![conn.last_insert_rowid(), source.id],
    )
    .map_err(|e| e.to_string())?;

    adjust_account_balance(conn, target_account_id, -source.amount)?;
    adjust_account_currency_total(
        conn,
        target_account_id,
        source.currency.as_deref(),
        -source.amount,
    )
}

/// Rewrites the receiving side of a transfer to mirror `source`.
fn sync_transfer_counterpart(
    conn: &Connection,
    counterpart: &LedgerRow,
    source: &LedgerRow,
    target_account_id: i32,
    date: &str,
    notes: Option<&str>,
) -> Result<(), String> {
    let source_name = account_name(conn, source.account_id)?;
    conn.execute(
        "UPDATE transactions SET account_id = ?1, date = ?2, payee = ?3, notes = ?4, category = 'Transfer', amount = ?5, currency = ?6 WHERE id = ?7",
        params![target_account_id, date, source_name, notes, -source.amount, source.currency, counterpart.id],
    )
    .map_err(|e| e.to_string())?;

    let updated = LedgerRow {
        id: counterpart.id,
        account_id: target_account_id,
        amount: -source.amount,
        currency: source.currency.clone(),
    };
    move_ledger_amount(conn, counterpart, &updated)
}

/// Deletes a row and reverts its effect on balances.
fn delete_ledger_row(conn: &Connection, row: &LedgerRow) -> Result<(), String> {
    conn.execute("DELETE FROM transactions WHERE id = ?1", params![row.id])
        .map_err(|e| e.to_string())?;
    adjust_account_balance(conn, row.account_id, -row.amount)?;
    adjust_account_currency_total(conn, row.account_id, row.currency.as_deref(), -row.amount)
}

/// Creates a transaction, applying rules and auto-detecting transfers between accounts.
/// If the payee matches another account name, a linked counter-transaction is created.
pub fn create_transaction_db(
    db_path: &PathBuf,
    args: CreateTransactionArgs,
) -> Result<Transaction, String> {
    crate::db_locked!(db_path, {
        let mut conn = crate::db_init::open_db(db_path)?;

        // Apply rules before starting transaction
        let rules = crate::rules::get_rules_db(db_path).unwrap_or_default();
        let mut temp_tx = Transaction {
            id: 0,
            account_id: args.account_id,
            date: args.date.clone(),
            payee: args.payee.clone(),
            notes: args.notes.clone(),
            category: args.category.clone(),
            amount: args.amount,
            ticker: args.ticker.clone(),
            shares: args.shares,
            price_per_share: args.price_per_share,
            fee: args.fee,
            currency: args.currency.clone(),
        };
        crate::rules::apply_rules_to_transaction(&mut temp_tx, &rules);

        let final_payee = temp_tx.payee;
        let final_notes = temp_tx.notes;
        let final_category_from_rules = temp_tx.category;

        let tx = conn.transaction().map_err(|e| e.to_string())?;

        let target_account = find_transfer_target(&tx, &final_payee, args.account_id)?;

        let final_category = if target_account.is_some() {
            Some("Transfer".to_string())
        } else {
            final_category_from_rules
        };

        tx.execute(
        "INSERT INTO transactions (account_id, date, payee, notes, category, amount, ticker, shares, price_per_share, fee, currency) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
        params![args.account_id, args.date, final_payee, final_notes, final_category, args.amount, args.ticker, args.shares, args.price_per_share, args.fee, args.currency],
    ).map_err(|e| e.to_string())?;

        let id = tx.last_insert_rowid() as i32;

        tx.execute(
            "UPDATE accounts SET balance = balance + ?1 WHERE id = ?2",
            params![args.amount, args.account_id],
        )
        .map_err(|e| e.to_string())?;

        adjust_account_currency_total(&tx, args.account_id, args.currency.as_deref(), args.amount)?;

        if let Some(target_id) = target_account {
            let source = LedgerRow {
                id,
                account_id: args.account_id,
                amount: args.amount,
                currency: args.currency.clone(),
            };
            insert_transfer_counterpart(
                &tx,
                &source,
                target_id,
                &args.date,
                args.notes.as_deref(),
            )?;
        }

        tx.commit().map_err(|e| e.to_string())?;

        Ok(Transaction {
            id,
            account_id: args.account_id,
            date: args.date,
            payee: final_payee,
            notes: final_notes,
            category: final_category,
            amount: args.amount,
            ticker: args.ticker,
            shares: args.shares,
            price_per_share: args.price_per_share,
            fee: args.fee,
            currency: args.currency,
        })
    })
}

/// One keyset page of the register, or the full match when `limit` is omitted.
///
/// The cursor is the last row's `(date, id)`. When the sort column is not
/// `date`, `cursor_sort` carries that column's value so the next page can
/// continue `ORDER BY <column>, id` without rereading earlier rows.
#[derive(Debug, Clone, Default)]
pub struct TransactionListQuery {
    pub account_id: Option<i32>,
    /// Skip transactions on archived accounts (`get_all_transactions`).
    pub exclude_archived: bool,
    pub search: Option<String>,
    /// Exact category match. The search text still matches category as a substring.
    pub category: Option<String>,
    pub limit: Option<i64>,
    pub cursor_date: Option<String>,
    pub cursor_id: Option<i32>,
    pub cursor_sort: Option<String>,
    pub sort_key: Option<String>,
    pub sort_dir: Option<String>,
}

/// Retrieves all transactions for a specific account, ordered by date descending.
pub fn get_transactions_db(db_path: &Path, account_id: i32) -> Result<Vec<Transaction>, String> {
    query_transactions_db(
        db_path,
        &TransactionListQuery {
            account_id: Some(account_id),
            ..TransactionListQuery::default()
        },
    )
}

/// Returns transactions of all active accounts, ordered by date descending; transactions of archived accounts are skipped.
pub fn get_all_transactions_db(db_path: &Path) -> Result<Vec<Transaction>, String> {
    query_transactions_db(
        db_path,
        &TransactionListQuery {
            exclude_archived: true,
            ..TransactionListQuery::default()
        },
    )
}

/// Queries active-account transactions for the chat tool.
pub fn query_chat_transactions_db(
    db_path: &Path,
    account_id: Option<i64>,
    category: Option<&str>,
    payee: Option<&str>,
    start_date: Option<&str>,
    end_date: Option<&str>,
    limit: i64,
) -> Result<Vec<Transaction>, String> {
    crate::db_locked!(db_path, {
        let conn = crate::db_init::open_db(db_path)?;
        let mut stmt = conn
            .prepare(
                "SELECT t.id, t.account_id, t.date, t.payee, t.notes, t.category, t.amount,
                        t.ticker, t.shares, t.price_per_share, t.fee, t.currency
                 FROM transactions t
                 WHERE t.account_id NOT IN (SELECT id FROM accounts WHERE archived = 1)
                   AND (?1 IS NULL OR t.account_id = ?1)
                   AND (?2 IS NULL OR rust_lower(t.category) = ?2)
                   AND (?3 IS NULL OR INSTR(rust_lower(t.payee), ?3) > 0)
                   AND (?4 IS NULL OR t.date >= ?4)
                   AND (?5 IS NULL OR t.date <= ?5)
                 ORDER BY t.date DESC, t.id DESC LIMIT ?6",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map(
                params![account_id, category, payee, start_date, end_date, limit],
                read_transaction,
            )
            .map_err(|e| e.to_string())?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())
    })
}

/// Computes per-ticker portfolio holdings using the same chronological average-cost
/// accounting as the transaction-based calculation.
pub fn get_portfolio_holdings_db(
    db_path: &Path,
) -> Result<crate::calculations::HoldingsResult, String> {
    crate::db_locked!(db_path, {
        let conn = crate::db_init::open_db(db_path)?;
        let mut stmt = conn.prepare(
            "WITH RECURSIVE trades AS (
                SELECT ticker, date, shares, COALESCE(price_per_share, 0) AS price,
                       COALESCE(fee, 0) AS fee,
                       ROW_NUMBER() OVER (PARTITION BY ticker ORDER BY date ASC, id ASC) AS seq
                FROM transactions
                WHERE ticker IS NOT NULL AND ticker != '' AND shares IS NOT NULL AND shares != 0
                  AND account_id NOT IN (SELECT id FROM accounts WHERE archived = 1)
             ), balances(ticker, date, seq, shares, cost) AS (
                SELECT ticker, date, seq, shares,
                       CASE WHEN shares > 0 THEN price * shares + fee ELSE 0 END
                FROM trades WHERE seq = 1
                UNION ALL
                SELECT t.ticker, b.date, t.seq, b.shares + t.shares,
                       CASE WHEN t.shares > 0 THEN b.cost + t.price * t.shares + t.fee
                            WHEN b.shares > 0 THEN b.cost - ABS(t.shares) * (b.cost / b.shares)
                            ELSE b.cost END
                FROM balances b JOIN trades t ON t.ticker = b.ticker AND t.seq = b.seq + 1
             )
             SELECT b.ticker, b.shares, b.cost, b.date
             FROM balances b
             WHERE NOT EXISTS (SELECT 1 FROM trades t WHERE t.ticker = b.ticker AND t.seq = b.seq + 1)"
        ).map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |row| {
                Ok((
                    crate::calculations::Holding {
                        ticker: row.get(0)?,
                        shares: row.get(1)?,
                        cost_basis: row.get(2)?,
                    },
                    row.get::<_, String>(3)?,
                ))
            })
            .map_err(|e| e.to_string())?;
        let mut current_holdings = Vec::new();
        let mut first_trade_date: Option<String> = None;
        for row in rows {
            let (holding, date) = row.map_err(|e| e.to_string())?;
            if first_trade_date.as_ref().is_none_or(|first| date < *first) {
                first_trade_date = Some(date);
            }
            if holding.shares > 0.0001 {
                current_holdings.push(holding);
            }
        }
        Ok(crate::calculations::HoldingsResult {
            current_holdings,
            first_trade_date,
        })
    })
}

/// Returns all distinct nonempty ticker symbols on active accounts.
pub fn get_transaction_tickers_db(db_path: &Path) -> Result<Vec<String>, String> {
    crate::db_locked!(db_path, {
        let conn = crate::db_init::open_db(db_path)?;
        let mut stmt = conn
            .prepare(
                "SELECT DISTINCT ticker FROM transactions
             WHERE ticker IS NOT NULL AND ticker != ''
               AND account_id NOT IN (SELECT id FROM accounts WHERE archived = 1)",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |row| row.get(0))
            .map_err(|e| e.to_string())?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())
    })
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct TransactionDateBounds {
    pub min_date: Option<String>,
    pub max_date: Option<String>,
}

/// Earliest and latest transaction dates on active accounts.
///
/// Archived accounts are skipped, matching [`get_all_transactions_db`]. Both
/// fields are `None` when no active-account rows exist.
pub fn get_transaction_date_bounds_db(db_path: &Path) -> Result<TransactionDateBounds, String> {
    crate::db_locked!(db_path, {
        let conn = crate::db_init::open_db(db_path)?;
        conn.query_row(
            "SELECT MIN(date), MAX(date) FROM transactions \
             WHERE account_id NOT IN (SELECT id FROM accounts WHERE archived = 1)",
            [],
            |row| {
                Ok(TransactionDateBounds {
                    min_date: row.get(0)?,
                    max_date: row.get(1)?,
                })
            },
        )
        .map_err(|e| e.to_string())
    })
}

pub fn query_transactions_db(
    db_path: &Path,
    query: &TransactionListQuery,
) -> Result<Vec<Transaction>, String> {
    let built = build_transaction_list_sql(query)?;
    crate::db_locked!(db_path, {
        let conn = crate::db_init::open_db(db_path)?;
        let mut stmt = conn.prepare(&built.sql).map_err(|e| e.to_string())?;
        let refs: Vec<&dyn ToSql> = built.params.iter().map(|p| p as &dyn ToSql).collect();
        let transaction_iter = stmt
            .query_map(rusqlite::params_from_iter(refs), read_transaction)
            .map_err(|e| e.to_string())?;

        let mut transactions = Vec::new();
        for transaction in transaction_iter {
            transactions.push(transaction.map_err(|e| e.to_string())?);
        }
        Ok(transactions)
    })
}

struct TransactionListSql {
    sql: String,
    params: Vec<SqlParam>,
}

enum SqlParam {
    Int(i32),
    Big(i64),
    Real(f64),
    Text(String),
}

impl ToSql for SqlParam {
    fn to_sql(&self, assign: rusqlite::types::Assign<'_>) -> rusqlite::Result<()> {
        match self {
            Self::Int(value) => value.to_sql(assign),
            Self::Big(value) => value.to_sql(assign),
            Self::Real(value) => value.to_sql(assign),
            Self::Text(value) => value.to_sql(assign),
        }
    }
}

#[derive(Clone, Copy)]
enum SortColumn {
    Date,
    Payee,
    Category,
    Notes,
    Amount,
    Shares,
    PricePerShare,
    Fee,
    Ticker,
    AccountName,
}

#[derive(Clone, Copy)]
enum SortDirection {
    Asc,
    Desc,
}

impl SortColumn {
    fn parse(key: Option<&str>) -> Result<Self, String> {
        match nonempty(key) {
            None | Some("date") => Ok(Self::Date),
            Some("payee") => Ok(Self::Payee),
            Some("category") => Ok(Self::Category),
            Some("notes") => Ok(Self::Notes),
            Some("amount") => Ok(Self::Amount),
            Some("shares") => Ok(Self::Shares),
            Some("price_per_share") => Ok(Self::PricePerShare),
            Some("fee") => Ok(Self::Fee),
            Some("ticker") => Ok(Self::Ticker),
            Some("account_name") => Ok(Self::AccountName),
            Some(other) => Err(format!("unsupported transaction sort column: {other}")),
        }
    }

    /// Expression placed in `ORDER BY` and on the left side of the keyset comparison.
    fn order_expr(self) -> &'static str {
        match self {
            Self::Date => "t.date",
            Self::Payee => "rust_lower(t.payee)",
            Self::Category => "rust_lower(IFNULL(t.category, ''))",
            Self::Notes => "rust_lower(IFNULL(t.notes, ''))",
            Self::Amount => "IFNULL(t.amount, 0)",
            Self::Shares => "IFNULL(t.shares, 0)",
            Self::PricePerShare => "IFNULL(t.price_per_share, 0)",
            Self::Fee => "IFNULL(t.fee, 0)",
            Self::Ticker => "rust_lower(IFNULL(t.ticker, ''))",
            Self::AccountName => "rust_lower(IFNULL(a.name, ''))",
        }
    }

    /// How the bound cursor value is written. Text is lowercased so it matches `order_expr`.
    fn cursor_expr(self) -> &'static str {
        match self {
            Self::Payee | Self::Category | Self::Notes | Self::Ticker | Self::AccountName => {
                "rust_lower(?)"
            }
            _ => "?",
        }
    }

    fn numeric(self) -> bool {
        matches!(
            self,
            Self::Amount | Self::Shares | Self::PricePerShare | Self::Fee
        )
    }

    fn needs_account(self) -> bool {
        matches!(self, Self::AccountName)
    }
}

fn nonempty(value: Option<&str>) -> Option<&str> {
    value.map(str::trim).filter(|text| !text.is_empty())
}

fn parse_sort(query: &TransactionListQuery) -> Result<(SortColumn, SortDirection), String> {
    let column = SortColumn::parse(query.sort_key.as_deref())?;
    let direction = match nonempty(query.sort_dir.as_deref()) {
        None => {
            if nonempty(query.sort_key.as_deref()).is_none() {
                // Register default: newest row first, highest id on a shared date.
                SortDirection::Desc
            } else {
                SortDirection::Asc
            }
        }
        Some("ascending" | "asc") => SortDirection::Asc,
        Some("descending" | "desc") => SortDirection::Desc,
        Some(other) => {
            return Err(format!("unsupported transaction sort direction: {other}"));
        }
    };
    Ok((column, direction))
}

fn build_transaction_list_sql(query: &TransactionListQuery) -> Result<TransactionListSql, String> {
    let (column, direction) = parse_sort(query)?;
    let mut params: Vec<SqlParam> = Vec::new();
    let mut clauses: Vec<String> = Vec::new();

    if query.exclude_archived {
        clauses
            .push("t.account_id NOT IN (SELECT id FROM accounts WHERE archived = 1)".to_string());
    }
    if let Some(account_id) = query.account_id {
        clauses.push("t.account_id = ?".to_string());
        params.push(SqlParam::Int(account_id));
    }
    if let Some(category) = nonempty(query.category.as_deref()) {
        clauses.push("t.category = ?".to_string());
        params.push(SqlParam::Text(category.to_string()));
    }
    if let Some(search) = nonempty(query.search.as_deref()) {
        // Same fields the register searched in memory: date, payee, category, notes, amount.
        clauses.push(
            "(INSTR(LOWER(t.date), LOWER(?)) > 0 \
              OR INSTR(rust_lower(t.payee), rust_lower(?)) > 0 \
              OR INSTR(rust_lower(IFNULL(t.category, '')), rust_lower(?)) > 0 \
              OR INSTR(rust_lower(IFNULL(t.notes, '')), rust_lower(?)) > 0 \
              OR INSTR(CASE WHEN t.amount = CAST(t.amount AS INTEGER) \
                            THEN CAST(CAST(t.amount AS INTEGER) AS TEXT) \
                            ELSE CAST(t.amount AS TEXT) END, ?) > 0)"
                .to_string(),
        );
        for _ in 0..5 {
            params.push(SqlParam::Text(search.to_string()));
        }
    }
    if query.cursor_date.is_some() || query.cursor_id.is_some() || query.cursor_sort.is_some() {
        let cursor_date = nonempty(query.cursor_date.as_deref())
            .ok_or_else(|| "transaction page cursor requires date and id".to_string())?;
        let cursor_id = query
            .cursor_id
            .ok_or_else(|| "transaction page cursor requires date and id".to_string())?;
        let cmp = match direction {
            SortDirection::Asc => ">",
            SortDirection::Desc => "<",
        };
        let order_expr = column.order_expr();
        let cursor_expr = column.cursor_expr();
        clauses.push(format!(
            "({order_expr} {cmp} {cursor_expr} OR ({order_expr} = {cursor_expr} AND t.id {cmp} ?))"
        ));
        match column {
            SortColumn::Date => {
                params.push(SqlParam::Text(cursor_date.to_string()));
                params.push(SqlParam::Text(cursor_date.to_string()));
            }
            _ if column.numeric() => {
                let raw = query
                    .cursor_sort
                    .as_deref()
                    .ok_or_else(|| "transaction page cursor requires the sort value".to_string())?;
                let value = raw
                    .parse::<f64>()
                    .map_err(|_| format!("invalid numeric transaction cursor: {raw}"))?;
                params.push(SqlParam::Real(value));
                params.push(SqlParam::Real(value));
            }
            _ => {
                let raw = query
                    .cursor_sort
                    .as_deref()
                    .ok_or_else(|| "transaction page cursor requires the sort value".to_string())?;
                params.push(SqlParam::Text(raw.to_string()));
                params.push(SqlParam::Text(raw.to_string()));
            }
        }
        params.push(SqlParam::Int(cursor_id));
    }

    let mut limit_sql = String::new();
    if let Some(limit) = query.limit {
        if limit <= 0 {
            return Err("transaction page limit must be positive".to_string());
        }
        limit_sql = " LIMIT ?".to_string();
        params.push(SqlParam::Big(limit));
    }

    let join = if column.needs_account() {
        " LEFT JOIN accounts a ON a.id = t.account_id"
    } else {
        ""
    };
    let where_sql = if clauses.is_empty() {
        String::new()
    } else {
        format!(" WHERE {}", clauses.join(" AND "))
    };
    let dir = match direction {
        SortDirection::Asc => "ASC",
        SortDirection::Desc => "DESC",
    };
    let expr = column.order_expr();
    let sql = format!(
        "SELECT t.id, t.account_id, t.date, t.payee, t.notes, t.category, t.amount, \
         t.ticker, t.shares, t.price_per_share, t.fee, t.currency \
         FROM transactions t{join}{where_sql} ORDER BY {expr} {dir}, t.id {dir}{limit_sql}"
    );
    Ok(TransactionListSql { sql, params })
}

fn read_transaction(row: &rusqlite::Row<'_>) -> rusqlite::Result<Transaction> {
    Ok(Transaction {
        id: row.get(0)?,
        account_id: row.get(1)?,
        date: row.get(2)?,
        payee: row.get(3)?,
        notes: row.get(4)?,
        category: row.get(5)?,
        amount: row.get(6)?,
        ticker: row.get(7)?,
        shares: row.get(8)?,
        price_per_share: row.get(9)?,
        fee: row.get(10)?,
        currency: row.get(11)?,
    })
}

/// Net shares per account and ticker.
///
/// Rows without a ticker are ignored. Transactions on archived accounts are
/// omitted, matching `get_all_transactions_db`, so sidebar and goal market
/// values stay limited to active accounts.
pub fn get_account_holdings_db(
    db_path: &Path,
) -> Result<HashMap<String, HashMap<String, f64>>, String> {
    crate::db_locked!(db_path, {
        let conn = crate::db_init::open_db(db_path)?;

        let mut stmt = conn
            .prepare(
                "SELECT account_id, ticker, SUM(shares) FROM transactions WHERE ticker IS NOT NULL AND account_id NOT IN (SELECT id FROM accounts WHERE archived = 1) GROUP BY account_id, ticker",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |row| {
                Ok((
                    row.get::<_, i32>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, Option<f64>>(2)?,
                ))
            })
            .map_err(|e| e.to_string())?;

        let mut holdings: HashMap<String, HashMap<String, f64>> = HashMap::new();
        for row in rows {
            let (account_id, ticker, shares) = row.map_err(|e| e.to_string())?;
            let Some(shares) = shares else {
                continue;
            };
            holdings
                .entry(account_id.to_string())
                .or_default()
                .insert(ticker, shares);
        }

        Ok(holdings)
    })
}

// Payees and categories helpers moved from `lib.rs` here
/// Returns a sorted list of distinct payee names from all transactions.
pub fn get_payees_db(db_path: &Path) -> Result<Vec<String>, String> {
    crate::db_locked!(db_path, {
        let conn = crate::db_init::open_db(db_path)?;

        let mut stmt = conn
            .prepare(
                "SELECT DISTINCT payee FROM transactions \
                 WHERE TRIM(payee) != '' ORDER BY payee",
            )
            .map_err(|e| e.to_string())?;
        let payee_iter = stmt
            .query_map([], |row| row.get(0))
            .map_err(|e| e.to_string())?;

        let mut payees = Vec::new();
        for payee in payee_iter {
            payees.push(payee.map_err(|e| e.to_string())?);
        }

        Ok(payees)
    })
}

/// Returns a sorted list of distinct category names, excluding "Transfer".
pub fn get_categories_db(db_path: &Path) -> Result<Vec<String>, String> {
    crate::db_locked!(db_path, {
        let conn = crate::db_init::open_db(db_path)?;

        let mut stmt = conn.prepare("SELECT DISTINCT category FROM transactions WHERE category IS NOT NULL AND category != 'Transfer' ORDER BY category").map_err(|e| e.to_string())?;
        let cat_iter = stmt
            .query_map([], |row| row.get(0))
            .map_err(|e| e.to_string())?;

        let mut categories = Vec::new();
        for cat in cat_iter {
            categories.push(cat.map_err(|e| e.to_string())?);
        }

        Ok(categories)
    })
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateInvestmentTransactionArgs {
    pub account_id: i32,
    pub date: String,
    pub ticker: String,
    pub shares: f64,
    pub price_per_share: f64,
    pub fee: f64,
    pub is_buy: bool,
    pub currency: Option<String>,
    pub payee: Option<String>,
    pub notes: Option<String>,
    pub category: Option<String>,
}

/// Creates an investment transaction (buy/sell), applying rules and updating account balance.
pub fn create_investment_transaction_db(
    db_path: &PathBuf,
    args: CreateInvestmentTransactionArgs,
) -> Result<Transaction, String> {
    crate::db_locked!(db_path, {
        let CreateInvestmentTransactionArgs {
            account_id,
            date,
            ticker,
            shares,
            price_per_share,
            fee,
            is_buy,
            currency,
            payee,
            notes,
            category,
        } = args;

        let mut conn = crate::db_init::open_db(db_path)?;

        // Apply rules
        let rules = crate::rules::get_rules_db(db_path).unwrap_or_default();
        let is_buy_local = is_buy; // avoid move issues
        let mut temp_tx = Transaction {
            id: 0,
            account_id,
            date: date.clone(),
            payee: payee.unwrap_or_else(|| {
                if is_buy_local {
                    "Buy".to_string()
                } else {
                    "Sell".to_string()
                }
            }),
            notes: notes.or_else(|| {
                Some(format!(
                    "{} {} shares of {}",
                    if is_buy_local { "Bought" } else { "Sold" },
                    shares,
                    ticker
                ))
            }),
            category: category.or_else(|| Some("Investment".to_string())),
            amount: if is_buy_local {
                -(shares * price_per_share + fee)
            } else {
                shares * price_per_share - fee
            },
            ticker: Some(ticker.clone()),
            shares: Some(if is_buy_local { shares } else { -shares }),
            price_per_share: Some(price_per_share),
            fee: Some(fee),
            currency: currency.clone(),
        };
        crate::rules::apply_rules_to_transaction(&mut temp_tx, &rules);

        let final_payee = temp_tx.payee;
        let final_notes = temp_tx.notes;
        let final_category = temp_tx.category;

        let tx = conn.transaction().map_err(|e| e.to_string())?;

        let total_price = shares * price_per_share;
        let amount = if is_buy {
            -(total_price + fee)
        } else {
            total_price - fee
        };

        let investment_shares = if is_buy { shares } else { -shares };

        tx.execute(
        "INSERT INTO transactions (account_id, date, payee, notes, category, amount, ticker, shares, price_per_share, fee, currency) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
        params![
            account_id,
            date,
            final_payee,
            final_notes,
            final_category,
            amount,
            ticker,
            investment_shares,
            price_per_share,
            fee,
            currency
        ],
    ).map_err(|e| e.to_string())?;

        let id = tx.last_insert_rowid() as i32;

        tx.execute(
            "UPDATE accounts SET balance = balance + ?1 WHERE id = ?2",
            params![amount, account_id],
        )
        .map_err(|e| e.to_string())?;

        adjust_account_currency_total(&tx, account_id, currency.as_deref(), amount)?;

        tx.commit().map_err(|e| e.to_string())?;

        Ok(Transaction {
            id,
            account_id,
            date,
            payee: final_payee,
            notes: final_notes,
            category: final_category,
            amount,
            ticker: Some(ticker),
            shares: Some(investment_shares),
            price_per_share: Some(price_per_share),
            fee: Some(fee),
            currency,
        })
    })
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateTransactionArgs {
    pub id: i32,
    pub account_id: i32,
    pub date: String,
    /// Omitted or null payees are stored as an empty string.
    #[serde(
        default,
        deserialize_with = "crate::models::deserialize_string_or_empty"
    )]
    pub payee: String,
    pub notes: Option<String>,
    pub category: Option<String>,
    pub amount: f64,
    pub currency: Option<String>,
}

/// Updates an existing transaction and adjusts account balances accordingly.
///
/// A linked transfer counterpart follows the change. Changing the payee moves
/// the counterpart to the newly named account, creates one, or deletes it.
pub fn update_transaction_db(
    db_path: &Path,
    args: UpdateTransactionArgs,
) -> Result<Transaction, String> {
    crate::db_locked!(db_path, {
        let UpdateTransactionArgs {
            id,
            account_id,
            date,
            payee,
            notes,
            mut category,
            amount,
            currency,
        } = args;

        let mut conn = crate::db_init::open_db(db_path)?;

        let tx = conn.transaction().map_err(|e| e.to_string())?;

        // Read the row before it changes.
        let (old, old_payee, ticker): (LedgerRow, String, Option<String>) = tx
            .query_row(
                "SELECT id, account_id, amount, currency, payee, ticker FROM transactions WHERE id = ?1",
                params![id],
                |row| Ok((LedgerRow::read(row)?, row.get(4)?, row.get(5)?)),
            )
            .map_err(|e| e.to_string())?;

        let counterpart = find_counterpart(&tx, id)?;
        let payee_changed = payee != old_payee;
        // Investment rows never start a transfer.
        let new_target = if payee_changed && ticker.is_none_or(|t| t.is_empty()) {
            find_transfer_target(&tx, &payee, account_id)?
        } else {
            None
        };
        let stops_transfer = payee_changed && new_target.is_none();

        if new_target.is_some() {
            category = Some("Transfer".to_string());
        } else if stops_transfer && counterpart.is_some() && category.as_deref() == Some("Transfer")
        {
            category = None;
        }

        // Update transaction including account_id to support moving between accounts
        tx.execute(
        "UPDATE transactions SET account_id = ?1, date = ?2, payee = ?3, notes = ?4, category = ?5, amount = ?6, currency = ?7 WHERE id = ?8",
        params![account_id, date, payee, notes, category, amount, currency, id],
    ).map_err(|e| e.to_string())?;

        let source = LedgerRow {
            id,
            account_id,
            amount,
            currency: currency.clone(),
        };
        move_ledger_amount(&tx, &old, &source)?;

        match counterpart {
            Some(counterpart) if stops_transfer => {
                delete_ledger_row(&tx, &counterpart)?;
                tx.execute(
                    "UPDATE transactions SET linked_tx_id = NULL WHERE id = ?1",
                    params![id],
                )
                .map_err(|e| e.to_string())?;
            }
            Some(counterpart) => {
                let target_id = new_target.unwrap_or(counterpart.account_id);
                sync_transfer_counterpart(
                    &tx,
                    &counterpart,
                    &source,
                    target_id,
                    &date,
                    notes.as_deref(),
                )?;
            }
            None => {
                if let Some(target_id) = new_target {
                    insert_transfer_counterpart(&tx, &source, target_id, &date, notes.as_deref())?;
                }
            }
        }

        tx.commit().map_err(|e| e.to_string())?;

        Ok(Transaction {
            id,
            account_id,
            date,
            payee,
            notes,
            category,
            amount,
            ticker: None,
            shares: None,
            price_per_share: None,
            fee: None,
            currency,
        })
    })
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInvestmentTransactionArgs {
    pub id: i32,
    pub account_id: i32,
    pub date: String,
    pub ticker: String,
    pub shares: f64,
    pub price_per_share: f64,
    pub fee: f64,
    pub is_buy: bool,
    pub notes: Option<String>,
    pub currency: Option<String>,
}

/// Updates an investment transaction and adjusts account balances accordingly.
pub fn update_investment_transaction_db(
    db_path: &Path,
    args: UpdateInvestmentTransactionArgs,
) -> Result<Transaction, String> {
    crate::db_locked!(db_path, {
        let UpdateInvestmentTransactionArgs {
            id,
            account_id,
            date,
            ticker,
            shares,
            price_per_share,
            fee,
            is_buy,
            notes,
            currency,
        } = args;

        let mut conn = crate::db_init::open_db(db_path)?;

        let tx = conn.transaction().map_err(|e| e.to_string())?;

        // Read the row before it changes.
        let (old, old_payee, old_category, was_investment): (
            LedgerRow,
            String,
            Option<String>,
            bool,
        ) = tx
            .query_row(
                "SELECT id, account_id, amount, currency, payee, category, shares IS NOT NULL FROM transactions WHERE id = ?1",
                params![id],
                |row| {
                    Ok((
                        LedgerRow::read(row)?,
                        row.get(4)?,
                        row.get(5)?,
                        row.get(6)?,
                    ))
                },
            )
            .map_err(|e| e.to_string())?;

        let total_price = shares * price_per_share;

        // Investment Transaction Amount
        // Buy: Money leaves -> -(Total + Fee)
        // Sell: Money enters -> (Total - Fee)
        let amount = if is_buy {
            -(total_price + fee)
        } else {
            total_price - fee
        };

        let investment_shares = if is_buy { shares } else { -shares };

        let final_notes = notes.unwrap_or_else(|| {
            format!(
                "{} {} shares of {}",
                if is_buy { "Bought" } else { "Sold" },
                shares,
                ticker
            )
        });

        // Keep the user's payee and category. Only a default "Buy"/"Sell" payee
        // follows a change of direction.
        let (default_payee, opposite_payee) = if is_buy {
            ("Buy", "Sell")
        } else {
            ("Sell", "Buy")
        };
        let payee = if was_investment && !old_payee.trim().is_empty() && old_payee != opposite_payee
        {
            old_payee
        } else {
            default_payee.to_string()
        };
        let category = if was_investment {
            old_category
        } else {
            Some("Investment".to_string())
        };

        tx.execute(
            "UPDATE transactions SET
            account_id = ?1,
            date = ?2,
            payee = ?3,
            notes = ?4,
            category = ?5,
            amount = ?6,
            ticker = ?7,
            shares = ?8,
            price_per_share = ?9,
            fee = ?10,
            currency = ?11
         WHERE id = ?12",
            params![
                account_id,
                date,
                payee,
                final_notes,
                category,
                amount,
                ticker,
                investment_shares,
                price_per_share,
                fee,
                currency,
                id
            ],
        )
        .map_err(|e| e.to_string())?;

        let updated = LedgerRow {
            id,
            account_id,
            amount,
            currency: currency.clone(),
        };
        move_ledger_amount(&tx, &old, &updated)?;

        tx.commit().map_err(|e| e.to_string())?;

        Ok(Transaction {
            id,
            account_id,
            date,
            payee,
            notes: Some(final_notes),
            category,
            amount,
            ticker: Some(ticker),
            shares: Some(investment_shares),
            price_per_share: Some(price_per_share),
            fee: Some(fee),
            currency,
        })
    })
}

/// Deletes a transaction, reverts its account balance, and removes any linked transfer counterpart.
pub fn delete_transaction_db(db_path: &Path, id: i32) -> Result<(), String> {
    crate::db_locked!(db_path, {
        let mut conn = crate::db_init::open_db(db_path)?;

        let tx = conn.transaction().map_err(|e| e.to_string())?;

        let row = tx
            .query_row(
                "SELECT id, account_id, amount, currency FROM transactions WHERE id = ?1",
                params![id],
                LedgerRow::read,
            )
            .map_err(|e| e.to_string())?;
        let counterpart = find_counterpart(&tx, id)?;

        delete_ledger_row(&tx, &row)?;
        if let Some(counterpart) = counterpart {
            delete_ledger_row(&tx, &counterpart)?;
        }

        tx.commit().map_err(|e| e.to_string())?;

        Ok(())
    })
}

/// Tauri command: creates a new transaction.
#[tauri::command]
pub fn create_transaction(
    app_handle: AppHandle,
    args: CreateTransactionArgs,
) -> Result<Transaction, String> {
    let db_path = crate::db_init::get_db_path(&app_handle)?;
    create_transaction_db(&db_path, args)
}

/// Tauri command: one page of transactions for a specific account.
#[allow(clippy::too_many_arguments)]
///
/// `limit` and the `(cursor_date, cursor_id)` cursor are optional. Omitting
/// `limit` still returns every row for that account.
#[tauri::command]
pub fn get_transactions(
    app_handle: AppHandle,
    account_id: i32,
    limit: Option<i64>,
    cursor_date: Option<String>,
    cursor_id: Option<i32>,
    cursor_sort: Option<String>,
    search: Option<String>,
    category: Option<String>,
    sort_key: Option<String>,
    sort_dir: Option<String>,
) -> Result<Vec<Transaction>, String> {
    let db_path = crate::db_init::get_db_path(&app_handle)?;
    query_transactions_db(
        &db_path,
        &TransactionListQuery {
            account_id: Some(account_id),
            exclude_archived: false,
            search,
            category,
            limit,
            cursor_date,
            cursor_id,
            cursor_sort,
            sort_key,
            sort_dir,
        },
    )
}

/// Tauri command: earliest and latest dates on active accounts.
#[tauri::command]
pub fn get_transaction_date_bounds(app_handle: AppHandle) -> Result<TransactionDateBounds, String> {
    let db_path = crate::db_init::get_db_path(&app_handle)?;
    get_transaction_date_bounds_db(&db_path)
}

/// Tauri command: one page of transactions across active accounts.
#[allow(clippy::too_many_arguments)]
///
/// `account_id` narrows the page to one account. Omitting `limit` still
/// returns every matching row.
#[tauri::command]
pub fn get_all_transactions(
    app_handle: AppHandle,
    account_id: Option<i32>,
    limit: Option<i64>,
    cursor_date: Option<String>,
    cursor_id: Option<i32>,
    cursor_sort: Option<String>,
    search: Option<String>,
    category: Option<String>,
    sort_key: Option<String>,
    sort_dir: Option<String>,
) -> Result<Vec<Transaction>, String> {
    let db_path = crate::db_init::get_db_path(&app_handle)?;
    query_transactions_db(
        &db_path,
        &TransactionListQuery {
            account_id,
            exclude_archived: true,
            search,
            category,
            limit,
            cursor_date,
            cursor_id,
            cursor_sort,
            sort_key,
            sort_dir,
        },
    )
}

/// Tauri command: returns net shares grouped by account and ticker.
#[tauri::command]
pub fn get_account_holdings(
    app_handle: AppHandle,
) -> Result<HashMap<String, HashMap<String, f64>>, String> {
    let db_path = crate::db_init::get_db_path(&app_handle)?;
    get_account_holdings_db(&db_path)
}

/// Tauri command: creates a new investment transaction.
#[tauri::command]
pub fn create_investment_transaction(
    app_handle: AppHandle,
    args: CreateInvestmentTransactionArgs,
) -> Result<Transaction, String> {
    let db_path = crate::db_init::get_db_path(&app_handle)?;
    create_investment_transaction_db(&db_path, args)
}

/// Tauri command: updates an existing transaction.
#[tauri::command]
pub fn update_transaction(
    app_handle: AppHandle,
    args: UpdateTransactionArgs,
) -> Result<Transaction, String> {
    let db_path = crate::db_init::get_db_path(&app_handle)?;
    update_transaction_db(&db_path, args)
}

/// Tauri command: updates an existing investment transaction.
#[tauri::command]
pub fn update_investment_transaction(
    app_handle: AppHandle,
    args: UpdateInvestmentTransactionArgs,
) -> Result<Transaction, String> {
    let db_path = crate::db_init::get_db_path(&app_handle)?;
    update_investment_transaction_db(&db_path, args)
}

/// Tauri command: deletes a transaction by ID.
#[tauri::command]
pub fn delete_transaction(app_handle: AppHandle, id: i32) -> Result<(), String> {
    let db_path = crate::db_init::get_db_path(&app_handle)?;
    delete_transaction_db(&db_path, id)
}

/// Tauri command: returns distinct payee names.
#[tauri::command]
pub fn get_payees(app_handle: AppHandle) -> Result<Vec<String>, String> {
    let db_path = crate::db_init::get_db_path(&app_handle)?;
    get_payees_db(&db_path)
}

/// Tauri command: returns distinct category names.
#[tauri::command]
pub fn get_categories(app_handle: AppHandle) -> Result<Vec<String>, String> {
    let db_path = crate::db_init::get_db_path(&app_handle)?;
    get_categories_db(&db_path)
}
