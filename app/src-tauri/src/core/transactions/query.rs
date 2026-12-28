use super::args::{TransactionDateBounds, TransactionListQuery};
use crate::models::Transaction;
use crate::money::{self, Money};
use rusqlite::{params, types::ToSql, Connection};
use std::collections::HashMap;
use std::path::Path;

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
            .prepare(&format!(
                "SELECT {TRANSACTION_COLUMNS}
                 FROM transactions t
                 WHERE t.account_id NOT IN (SELECT id FROM accounts WHERE archived = 1)
                   AND (?1 IS NULL OR t.account_id = ?1)
                   AND (?2 IS NULL OR rust_lower(t.category) = ?2)
                   AND (?3 IS NULL OR INSTR(rust_lower(t.payee), ?3) > 0)
                   AND (?4 IS NULL OR t.date >= ?4)
                   AND (?5 IS NULL OR t.date <= ?5)
                 ORDER BY t.date DESC, t.id DESC LIMIT ?6",
            ))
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
                       COALESCE(fee_e4, 0) / 10000.0 AS fee,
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
            Self::Amount => "t.amount_e4",
            Self::Shares => "IFNULL(t.shares, 0)",
            Self::PricePerShare => "IFNULL(t.price_per_share, 0)",
            Self::Fee => "IFNULL(t.fee_e4, 0)",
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

    /// Stored as integer money units rather than as a decimal.
    fn money(self) -> bool {
        matches!(self, Self::Amount | Self::Fee)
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
              OR INSTR(CASE WHEN t.amount_e4 % 10000 = 0 \
                            THEN CAST(t.amount_e4 / 10000 AS TEXT) \
                            ELSE CAST(t.amount_e4 / 10000.0 AS TEXT) END, ?) > 0)"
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
                for _ in 0..2 {
                    params.push(if column.money() {
                        SqlParam::Big(Money(value).units().map_err(|e| e.to_string())?)
                    } else {
                        SqlParam::Real(value)
                    });
                }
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
        "SELECT {TRANSACTION_COLUMNS} \
         FROM transactions t{join}{where_sql} ORDER BY {expr} {dir}, t.id {dir}{limit_sql}"
    );
    Ok(TransactionListSql { sql, params })
}

/// Columns read by [`read_transaction`], from `transactions t`.
pub(crate) const TRANSACTION_COLUMNS: &str =
    "t.id, t.account_id, t.date, t.payee, t.notes, t.category, \
     t.amount_e4, t.ticker, t.shares, t.price_per_share, t.fee_e4, t.currency, t.kind";

pub(crate) fn read_transaction(row: &rusqlite::Row<'_>) -> rusqlite::Result<Transaction> {
    Ok(Transaction {
        id: row.get(0)?,
        account_id: row.get(1)?,
        date: row.get(2)?,
        payee: row.get(3)?,
        notes: row.get(4)?,
        category: row.get(5)?,
        amount: money::get(row, 6)?,
        ticker: row.get(7)?,
        shares: row.get(8)?,
        price_per_share: row.get(9)?,
        fee: money::get_optional(row, 10)?,
        currency: row.get(11)?,
        kind: row.get(12)?,
    })
}

pub(super) fn load_transaction(conn: &Connection, id: i32) -> Result<Transaction, String> {
    conn.query_row(
        &format!("SELECT {TRANSACTION_COLUMNS} FROM transactions t WHERE t.id = ?1"),
        params![id],
        read_transaction,
    )
    .map_err(|e| e.to_string())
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
