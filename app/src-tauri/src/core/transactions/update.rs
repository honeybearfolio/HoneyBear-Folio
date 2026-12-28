use super::args::UpdateTransactionArgs;
use super::ledger::{
    delete_ledger_row, find_counterpart, find_transfer_target, insert_transfer_counterpart,
    move_ledger_amount, sync_transfer_counterpart, LedgerRow,
};
use super::query::load_transaction;
use crate::models::Transaction;
use crate::money::Money;
use rusqlite::params;
use std::path::Path;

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
                "SELECT id, account_id, amount_e4, currency, payee, ticker FROM transactions WHERE id = ?1",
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
        "UPDATE transactions SET account_id = ?1, date = ?2, payee = ?3, notes = ?4, category = ?5, amount_e4 = ?6, currency = ?7 WHERE id = ?8",
        params![account_id, date, payee, notes, category, Money(amount), currency, id],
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

        let updated = load_transaction(&tx, id)?;
        tx.commit().map_err(|e| e.to_string())?;

        Ok(updated)
    })
}
