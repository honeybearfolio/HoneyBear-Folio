use crate::money::{self, Money};
use rusqlite::{params, Connection, OptionalExtension};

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
        "INSERT INTO account_currency_totals (account_id, currency, total_e4)
         VALUES (?1, ?2, ?3)
         ON CONFLICT(account_id, currency) DO UPDATE SET total_e4 = total_e4 + excluded.total_e4",
        params![account_id, key, Money(delta)],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

pub(super) fn adjust_account_balance(
    conn: &Connection,
    account_id: i32,
    delta: f64,
) -> Result<(), String> {
    conn.execute(
        "UPDATE accounts SET balance_e4 = balance_e4 + ?1 WHERE id = ?2",
        params![Money(delta), account_id],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

/// The parts of a stored row that balances depend on.
pub(super) struct LedgerRow {
    pub(super) id: i32,
    pub(super) account_id: i32,
    pub(super) amount: f64,
    pub(super) currency: Option<String>,
}

impl LedgerRow {
    pub(super) fn read(row: &rusqlite::Row<'_>) -> rusqlite::Result<Self> {
        Ok(Self {
            id: row.get(0)?,
            account_id: row.get(1)?,
            amount: money::get(row, 2)?,
            currency: row.get(3)?,
        })
    }
}

/// Updates account balances and per-currency totals for a row changing from `old` to `new`.
pub(super) fn move_ledger_amount(
    conn: &Connection,
    old: &LedgerRow,
    new: &LedgerRow,
) -> Result<(), String> {
    adjust_account_balance(conn, old.account_id, -old.amount)?;
    adjust_account_balance(conn, new.account_id, new.amount)?;
    adjust_account_currency_total(conn, old.account_id, old.currency.as_deref(), -old.amount)?;
    adjust_account_currency_total(conn, new.account_id, new.currency.as_deref(), new.amount)
}

/// The other side of a transfer. Both rows must point at each other, so a stale
/// link to a reused id is ignored.
pub(super) fn find_counterpart(conn: &Connection, id: i32) -> Result<Option<LedgerRow>, String> {
    conn.query_row(
        "SELECT o.id, o.account_id, o.amount_e4, o.currency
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
pub(super) fn find_transfer_target(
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

pub(super) fn account_name(conn: &Connection, account_id: i32) -> Result<String, String> {
    conn.query_row(
        "SELECT name FROM accounts WHERE id = ?1",
        params![account_id],
        |row| row.get(0),
    )
    .map_err(|e| e.to_string())
}

/// Inserts the receiving side of a transfer and links it with `source`. The
/// amount is mirrored, so the counterpart keeps the source currency.
pub(super) fn insert_transfer_counterpart(
    conn: &Connection,
    source: &LedgerRow,
    target_account_id: i32,
    date: &str,
    notes: Option<&str>,
) -> Result<(), String> {
    let source_name = account_name(conn, source.account_id)?;
    conn.execute(
        "INSERT INTO transactions (account_id, date, payee, notes, category, amount_e4, currency, linked_tx_id) VALUES (?1, ?2, ?3, ?4, 'Transfer', ?5, ?6, ?7)",
        params![target_account_id, date, source_name, notes, Money(-source.amount), source.currency, source.id],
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
pub(super) fn sync_transfer_counterpart(
    conn: &Connection,
    counterpart: &LedgerRow,
    source: &LedgerRow,
    target_account_id: i32,
    date: &str,
    notes: Option<&str>,
) -> Result<(), String> {
    let source_name = account_name(conn, source.account_id)?;
    conn.execute(
        "UPDATE transactions SET account_id = ?1, date = ?2, payee = ?3, notes = ?4, category = 'Transfer', amount_e4 = ?5, currency = ?6 WHERE id = ?7",
        params![target_account_id, date, source_name, notes, Money(-source.amount), source.currency, counterpart.id],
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
pub(super) fn delete_ledger_row(conn: &Connection, row: &LedgerRow) -> Result<(), String> {
    conn.execute("DELETE FROM transactions WHERE id = ?1", params![row.id])
        .map_err(|e| e.to_string())?;
    adjust_account_balance(conn, row.account_id, -row.amount)?;
    adjust_account_currency_total(conn, row.account_id, row.currency.as_deref(), -row.amount)
}
