use super::args::CreateTransactionArgs;
use super::ledger::{
    adjust_account_balance, adjust_account_currency_total, find_transfer_target,
    insert_transfer_counterpart, LedgerRow,
};
use super::query::load_transaction;
use crate::models::{Transaction, TransactionKind};
use crate::money::Money;
use rusqlite::params;
use std::path::PathBuf;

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
            kind: TransactionKind::default(),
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
        "INSERT INTO transactions (account_id, date, payee, notes, category, amount_e4, ticker, shares, price_per_share, fee_e4, currency) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
        params![args.account_id, args.date, final_payee, final_notes, final_category, Money(args.amount), args.ticker, args.shares, args.price_per_share, args.fee.map(Money), args.currency],
    ).map_err(|e| e.to_string())?;

        let id = tx.last_insert_rowid() as i32;

        adjust_account_balance(&tx, args.account_id, args.amount)?;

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

        let created = load_transaction(&tx, id)?;
        tx.commit().map_err(|e| e.to_string())?;

        Ok(created)
    })
}
