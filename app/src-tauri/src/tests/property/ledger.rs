use crate::models::TransactionKind;
use rusqlite::Connection;
use std::collections::HashMap;
use std::path::Path;

/// Stored money is exact to 1/10000 of a currency unit.
const UNIT: f64 = 1e-4;

struct LedgerLink {
    id: i32,
    account_id: i32,
    amount_e4: i64,
    currency: Option<String>,
    linked_tx_id: Option<i32>,
    kind: String,
}

fn units(amount: f64) -> i64 {
    (amount / UNIT).round() as i64
}

/// Account balances, per-currency totals, and transfer pairs all match the ledger.
pub fn assert_ledger_invariants(db_path: &Path) {
    let conn = Connection::open(db_path).unwrap();
    let accounts = crate::get_accounts_db(db_path).unwrap();

    for acc in &accounts {
        let txs = crate::get_transactions_db(db_path, acc.id).unwrap();
        let sum: f64 = txs.iter().map(|t| t.amount).sum();
        assert_eq!(
            units(acc.balance),
            units(sum),
            "account {} balance {} != ledger sum {}",
            acc.id,
            acc.balance,
            sum
        );

        let mut by_currency: HashMap<String, i64> = HashMap::new();
        for tx in &txs {
            *by_currency
                .entry(tx.currency.clone().unwrap_or_default())
                .or_default() += units(tx.amount);
        }

        let mut stmt = conn
            .prepare("SELECT currency, total_e4 FROM account_currency_totals WHERE account_id = ?1")
            .unwrap();
        let stored: HashMap<String, i64> = stmt
            .query_map([acc.id], |row| Ok((row.get(0)?, row.get(1)?)))
            .unwrap()
            .map(Result::unwrap)
            .collect();

        for (currency, total) in &by_currency {
            assert_eq!(
                stored.get(currency).copied().unwrap_or(0),
                *total,
                "account {} currency {:?} totals drifted",
                acc.id,
                currency
            );
        }
        for (currency, total) in &stored {
            if *total == 0 {
                continue;
            }
            assert_eq!(
                by_currency.get(currency).copied().unwrap_or(0),
                *total,
                "account {} has a leftover currency total for {:?}",
                acc.id,
                currency
            );
        }
    }

    let mut stmt = conn
        .prepare(
            "SELECT id, account_id, amount_e4, currency, linked_tx_id, kind
             FROM transactions",
        )
        .unwrap();
    let rows: Vec<LedgerLink> = stmt
        .query_map([], |row| {
            Ok(LedgerLink {
                id: row.get(0)?,
                account_id: row.get(1)?,
                amount_e4: row.get(2)?,
                currency: row.get(3)?,
                linked_tx_id: row.get(4)?,
                kind: row.get(5)?,
            })
        })
        .unwrap()
        .map(Result::unwrap)
        .collect();

    let by_id: HashMap<i32, &LedgerLink> = rows.iter().map(|row| (row.id, row)).collect();

    for row in &rows {
        if row.kind == "transfer" {
            let linked = row.linked_tx_id.expect("transfer rows stay linked");
            let counterpart = by_id
                .get(&linked)
                .unwrap_or_else(|| panic!("transfer {} links to missing row {linked}", row.id));
            assert_eq!(
                counterpart.linked_tx_id,
                Some(row.id),
                "transfer {} and {linked} must point at each other",
                row.id
            );
            assert_ne!(
                counterpart.account_id, row.account_id,
                "transfer {} counterpart stays on another account",
                row.id
            );
            assert_eq!(
                counterpart.amount_e4, -row.amount_e4,
                "transfer {} amounts must cancel",
                row.id
            );
            assert_eq!(
                counterpart.currency, row.currency,
                "transfer {} keeps the source currency on both sides",
                row.id
            );
            assert_eq!(counterpart.kind, "transfer");
        } else if let Some(linked) = row.linked_tx_id {
            panic!("non-transfer row {} still links to {linked}", row.id);
        }
    }

    let all = crate::get_all_transactions_db(db_path).unwrap();
    for tx in all.iter().filter(|t| t.kind == TransactionKind::Transfer) {
        assert!(tx.is_transfer());
    }
}
