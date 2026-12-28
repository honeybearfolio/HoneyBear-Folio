use super::ledger::{delete_ledger_row, find_counterpart, LedgerRow};
use rusqlite::params;
use std::path::Path;

/// Deletes a transaction, reverts its account balance, and removes any linked transfer counterpart.
pub fn delete_transaction_db(db_path: &Path, id: i32) -> Result<(), String> {
    crate::db_locked!(db_path, {
        let mut conn = crate::db_init::open_db(db_path)?;

        let tx = conn.transaction().map_err(|e| e.to_string())?;

        let row = tx
            .query_row(
                "SELECT id, account_id, amount_e4, currency FROM transactions WHERE id = ?1",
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
