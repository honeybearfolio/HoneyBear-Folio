use super::args::{CreateInvestmentTransactionArgs, UpdateInvestmentTransactionArgs};
use super::ledger::{
    adjust_account_balance, adjust_account_currency_total, move_ledger_amount, LedgerRow,
};
use super::query::load_transaction;
use crate::models::{Transaction, TransactionKind};
use crate::money::Money;
use rusqlite::params;
use std::path::{Path, PathBuf};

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
            kind: TransactionKind::default(),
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
        "INSERT INTO transactions (account_id, date, payee, notes, category, amount_e4, ticker, shares, price_per_share, fee_e4, currency) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
        params![
            account_id,
            date,
            final_payee,
            final_notes,
            final_category,
            Money(amount),
            ticker,
            investment_shares,
            price_per_share,
            Money(fee),
            currency
        ],
    ).map_err(|e| e.to_string())?;

        let id = tx.last_insert_rowid() as i32;

        adjust_account_balance(&tx, account_id, amount)?;

        adjust_account_currency_total(&tx, account_id, currency.as_deref(), amount)?;

        let created = load_transaction(&tx, id)?;
        tx.commit().map_err(|e| e.to_string())?;

        Ok(created)
    })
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
                "SELECT id, account_id, amount_e4, currency, payee, category, shares IS NOT NULL FROM transactions WHERE id = ?1",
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
            amount_e4 = ?6,
            ticker = ?7,
            shares = ?8,
            price_per_share = ?9,
            fee_e4 = ?10,
            currency = ?11
         WHERE id = ?12",
            params![
                account_id,
                date,
                payee,
                final_notes,
                category,
                Money(amount),
                ticker,
                investment_shares,
                price_per_share,
                Money(fee),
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

        let updated = load_transaction(&tx, id)?;
        tx.commit().map_err(|e| e.to_string())?;

        Ok(updated)
    })
}
