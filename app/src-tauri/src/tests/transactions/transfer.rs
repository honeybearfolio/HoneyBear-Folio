use std::path::{Path, PathBuf};

use super::common::setup_db;
use crate::Transaction;
use rusqlite::{params, Connection};

#[test]
fn test_transfer() {
    let (_dir, db_path) = setup_db();
    let acc1 = crate::create_account_db(&db_path, "Acc1".to_string(), 100.0, None, None).unwrap();
    let acc2 = crate::create_account_db(&db_path, "Acc2".to_string(), 0.0, None, None).unwrap();

    // Transfer 50 from Acc1 to Acc2
    // Payee should be "Acc2"
    crate::create_transaction_db(
        &db_path,
        crate::CreateTransactionArgs {
            account_id: acc1.id,
            date: "2023-01-01".to_string(),
            payee: "Acc2".to_string(),
            notes: None,
            category: None,
            amount: -50.0,
            ticker: None,
            shares: None,
            price_per_share: None,
            fee: None,
            currency: None,
        },
    )
    .unwrap();

    let accounts = crate::get_accounts_db(&db_path).unwrap();
    let acc1_new = accounts.iter().find(|a| a.id == acc1.id).unwrap();
    let acc2_new = accounts.iter().find(|a| a.id == acc2.id).unwrap();

    assert_eq!(acc1_new.balance, 50.0);
    assert_eq!(acc2_new.balance, 50.0);

    let txs1 = crate::get_transactions_db(&db_path, acc1.id).unwrap();
    let txs2 = crate::get_transactions_db(&db_path, acc2.id).unwrap();

    // txs1 has opening balance + transfer
    assert_eq!(txs1.len(), 2);
    // Opening balance is newer (date('now')) than transfer (2023-01-01)
    // So transfer is at index 1
    assert_eq!(txs1[1].category.as_deref(), Some("Transfer"));

    // txs2 has opening balance (if any, but 0 balance doesn't create one)
    assert_eq!(txs2.len(), 1);
    assert_eq!(txs2[0].category.as_deref(), Some("Transfer"));
    assert_eq!(txs2[0].amount, 50.0);
}

fn accounts_named(db_path: &Path, names: &[&str]) -> Vec<i32> {
    names
        .iter()
        .map(|name| {
            crate::create_account_db(db_path, (*name).to_string(), 0.0, None, None)
                .unwrap()
                .id
        })
        .collect()
}

fn pay(db_path: &PathBuf, account_id: i32, payee: &str, notes: Option<&str>) -> Transaction {
    crate::create_transaction_db(
        db_path,
        crate::CreateTransactionArgs {
            account_id,
            date: "2023-01-01".to_string(),
            payee: payee.to_string(),
            notes: notes.map(str::to_string),
            category: None,
            amount: -10.0,
            ticker: None,
            shares: None,
            price_per_share: None,
            fee: None,
            currency: None,
        },
    )
    .unwrap()
}

fn change_payee(db_path: &Path, tx: &Transaction, payee: &str) -> Transaction {
    crate::update_transaction_db(
        db_path,
        crate::UpdateTransactionArgs {
            id: tx.id,
            account_id: tx.account_id,
            date: tx.date.clone(),
            payee: payee.to_string(),
            notes: tx.notes.clone(),
            category: tx.category.clone(),
            amount: tx.amount,
            currency: None,
        },
    )
    .unwrap()
}

/// `(balance, transaction count)` of each account.
fn state(db_path: &Path, ids: &[i32]) -> Vec<(f64, usize)> {
    let accounts = crate::get_accounts_db(db_path).unwrap();
    ids.iter()
        .map(|id| {
            let balance = accounts.iter().find(|a| a.id == *id).unwrap().balance;
            let count = crate::get_transactions_db(db_path, *id).unwrap().len();
            (balance, count)
        })
        .collect()
}

#[test]
fn deleting_a_row_leaves_a_transfer_with_the_same_notes() {
    let (_dir, db_path) = setup_db();
    let ids = accounts_named(&db_path, &["Checking", "Savings"]);
    pay(&db_path, ids[0], "Savings", Some("rent"));
    let shop = pay(&db_path, ids[0], "Shop", Some("rent"));

    crate::delete_transaction_db(&db_path, shop.id).unwrap();

    assert_eq!(state(&db_path, &ids), [(-10.0, 1), (10.0, 1)]);
}

#[test]
fn changing_the_payee_removes_moves_or_creates_the_counterpart() {
    let (_dir, db_path) = setup_db();
    let ids = accounts_named(&db_path, &["Checking", "Savings", "Cash"]);
    let transfer = pay(&db_path, ids[0], "Savings", None);

    let plain = change_payee(&db_path, &transfer, "Amazon");
    assert_eq!(plain.category, None);
    assert_eq!(state(&db_path, &ids), [(-10.0, 1), (0.0, 0), (0.0, 0)]);

    let again = change_payee(&db_path, &plain, "Savings");
    assert_eq!(again.category.as_deref(), Some("Transfer"));
    assert_eq!(state(&db_path, &ids), [(-10.0, 1), (10.0, 1), (0.0, 0)]);

    change_payee(&db_path, &again, "Cash");
    assert_eq!(state(&db_path, &ids), [(-10.0, 1), (0.0, 0), (10.0, 1)]);
}

#[test]
fn deleting_an_account_does_not_leave_a_link_to_a_reused_id() {
    let (_dir, db_path) = setup_db();
    let ids = accounts_named(&db_path, &["Checking", "Savings"]);
    let transfer = pay(&db_path, ids[0], "Savings", None);
    crate::delete_account_db(&db_path, ids[1]).unwrap();
    pay(&db_path, ids[0], "Groceries", None);

    crate::delete_transaction_db(&db_path, transfer.id).unwrap();

    assert_eq!(state(&db_path, &ids[..1]), [(-10.0, 1)]);
}

#[test]
fn renaming_an_account_renames_transfer_payees() {
    let (_dir, db_path) = setup_db();
    let ids = accounts_named(&db_path, &["Checking", "Savings"]);
    pay(&db_path, ids[0], "Savings", None);

    crate::rename_account_db(&db_path, ids[1], "Rainy day".to_string()).unwrap();
    crate::update_account_db(&db_path, ids[0], "Main".to_string(), None).unwrap();

    let source = &crate::get_transactions_db(&db_path, ids[0]).unwrap()[0];
    let counterpart = &crate::get_transactions_db(&db_path, ids[1]).unwrap()[0];
    assert_eq!(source.payee, "Rainy day");
    assert_eq!(counterpart.payee, "Main");
}

#[test]
fn opening_an_old_database_repairs_transfers_once() {
    let (_dir, db_path) = super::common::setup_legacy_db();
    let conn = Connection::open(&db_path).unwrap();
    conn.execute(
        "INSERT INTO accounts (id, name, balance) VALUES (1, 'Checking', 0), (2, 'Savings', 0)",
        [],
    )
    .unwrap();
    // 1-2: counterpart without currency. 3: dangling link.
    // 4-6: two possible partners for row 4, so it stays unlinked.
    for (id, account, payee, amount, currency, link) in [
        (1, 1, "Savings", -5.0, Some("USD"), Some(2)),
        (2, 2, "Checking", 5.0, None, Some(1)),
        (3, 1, "Shop", -1.0, None, Some(99)),
        (4, 1, "Savings", -7.0, None, None),
        (5, 2, "Checking", 7.0, None, None),
        (6, 2, "Checking", 7.0, None, None),
    ] {
        conn.execute(
            "INSERT INTO transactions (id, account_id, date, payee, category, amount, currency, linked_tx_id) VALUES (?1, ?2, '2023-01-01', ?3, 'Transfer', ?4, ?5, ?6)",
            params![id, account, payee, amount, currency, link],
        )
        .unwrap();
    }

    crate::init_db_at_path(&db_path).unwrap();

    let rows: Vec<(Option<String>, Option<i32>)> = conn
        .prepare("SELECT currency, linked_tx_id FROM transactions ORDER BY id")
        .unwrap()
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
        .unwrap()
        .map(Result::unwrap)
        .collect();
    let usd = Some("USD".to_string());
    assert_eq!(rows[0], (usd.clone(), Some(2)));
    assert_eq!(rows[1], (usd, Some(1)));
    assert!(rows[2..].iter().all(|(_, link)| link.is_none()));
}
