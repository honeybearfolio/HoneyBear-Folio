use super::common::setup_db;
use crate::tests::property::ledger::assert_ledger_invariants;
use rusqlite::Connection;
use std::path::PathBuf;

fn cash(
    db: &PathBuf,
    name: &str,
    amount: f64,
    payee: &str,
    currency: Option<&str>,
) -> crate::Transaction {
    crate::create_transaction_db(
        db,
        crate::CreateTransactionArgs {
            account_id: crate::get_accounts_db(db)
                .unwrap()
                .into_iter()
                .find(|a| a.name == name)
                .unwrap()
                .id,
            date: "2024-03-01".to_string(),
            payee: payee.to_string(),
            notes: Some("note".to_string()),
            category: Some("Food".to_string()),
            amount,
            ticker: None,
            shares: None,
            price_per_share: None,
            fee: None,
            currency: currency.map(str::to_string),
        },
    )
    .unwrap()
}

#[test]
fn deleting_either_side_of_a_transfer_removes_the_pair() {
    let (_dir, db) = setup_db();
    crate::create_account_db(&db, "Checking".into(), 100.0, None, None).unwrap();
    crate::create_account_db(&db, "Savings".into(), 0.0, None, None).unwrap();
    let source = cash(&db, "Checking", -25.5, "Savings", None);
    assert_ledger_invariants(&db);

    let dest = crate::get_transactions_db(
        &db,
        crate::get_accounts_db(&db)
            .unwrap()
            .into_iter()
            .find(|a| a.name == "Savings")
            .unwrap()
            .id,
    )
    .unwrap()
    .into_iter()
    .find(|t| t.kind == crate::TransactionKind::Transfer)
    .unwrap();

    crate::delete_transaction_db(&db, dest.id).unwrap();
    assert_ledger_invariants(&db);
    assert!(crate::get_all_transactions_db(&db)
        .unwrap()
        .iter()
        .all(|t| t.id != source.id && t.id != dest.id));
}

#[test]
fn transfer_currency_totals_follow_both_accounts() {
    let (_dir, db) = setup_db();
    crate::create_account_db(&db, "Euro".into(), 0.0, Some("EUR".into()), None).unwrap();
    crate::create_account_db(&db, "Dollar".into(), 0.0, Some("USD".into()), None).unwrap();
    cash(&db, "Euro", -12.3456, "Dollar", Some("EUR"));
    assert_ledger_invariants(&db);

    let accounts = crate::get_accounts_db(&db).unwrap();
    let euro = accounts.iter().find(|a| a.name == "Euro").unwrap();
    let dollar = accounts.iter().find(|a| a.name == "Dollar").unwrap();
    assert_eq!(euro.balance, -12.3456);
    assert_eq!(dollar.balance, 12.3456);
}

#[test]
fn updating_a_transfer_amount_and_date_keeps_the_pair() {
    let (_dir, db) = setup_db();
    let checking = crate::create_account_db(&db, "Checking".into(), 80.0, None, None).unwrap();
    crate::create_account_db(&db, "Savings".into(), 0.0, None, None).unwrap();
    let source = cash(&db, "Checking", -10.0, "Savings", None);

    crate::update_transaction_db(
        &db,
        crate::UpdateTransactionArgs {
            id: source.id,
            account_id: checking.id,
            date: "2024-04-02".into(),
            payee: "Savings".into(),
            notes: Some("moved".into()),
            category: Some("Transfer".into()),
            amount: -33.3333,
            currency: None,
        },
    )
    .unwrap();

    assert_ledger_invariants(&db);
    let savings = crate::get_accounts_db(&db)
        .unwrap()
        .into_iter()
        .find(|a| a.name == "Savings")
        .unwrap();
    let counterpart = &crate::get_transactions_db(&db, savings.id).unwrap()[0];
    assert_eq!(counterpart.amount, 33.3333);
    assert_eq!(counterpart.date, "2024-04-02");
    assert_eq!(counterpart.notes.as_deref(), Some("moved"));
}

#[test]
fn moving_a_transfer_source_keeps_balances_and_links() {
    let (_dir, db) = setup_db();
    crate::create_account_db(&db, "Checking".into(), 50.0, None, None).unwrap();
    crate::create_account_db(&db, "Savings".into(), 0.0, None, None).unwrap();
    let cash_acc = crate::create_account_db(&db, "Cash".into(), 20.0, None, None).unwrap();
    let source = cash(&db, "Checking", -15.0, "Savings", None);

    crate::update_transaction_db(
        &db,
        crate::UpdateTransactionArgs {
            id: source.id,
            account_id: cash_acc.id,
            date: source.date.clone(),
            payee: "Savings".into(),
            notes: source.notes.clone(),
            category: Some("Transfer".into()),
            amount: -15.0,
            currency: None,
        },
    )
    .unwrap();

    assert_ledger_invariants(&db);
    let accounts = crate::get_accounts_db(&db).unwrap();
    assert_eq!(
        accounts
            .iter()
            .find(|a| a.name == "Checking")
            .unwrap()
            .balance,
        50.0
    );
    assert_eq!(
        accounts.iter().find(|a| a.name == "Cash").unwrap().balance,
        5.0
    );
    assert_eq!(
        accounts
            .iter()
            .find(|a| a.name == "Savings")
            .unwrap()
            .balance,
        15.0
    );
}

#[test]
fn blank_payee_and_same_account_name_are_not_transfers() {
    let (_dir, db) = setup_db();
    crate::create_account_db(&db, "Checking".into(), 10.0, None, None).unwrap();
    let blank = cash(&db, "Checking", -1.0, "   ", None);
    let same = cash(&db, "Checking", -2.0, "Checking", None);
    assert_ne!(blank.kind, crate::TransactionKind::Transfer);
    assert_ne!(same.kind, crate::TransactionKind::Transfer);
    assert_ledger_invariants(&db);
}

#[test]
fn stored_money_rounds_to_four_decimal_places() {
    let (_dir, db) = setup_db();
    crate::create_account_db(&db, "Cash".into(), 0.0, None, None).unwrap();
    let tx = cash(&db, "Cash", -1.23456, "Shop", None);
    assert_eq!(tx.amount, -1.2346);
    assert_ledger_invariants(&db);

    let conn = Connection::open(&db).unwrap();
    let stored: i64 = conn
        .query_row(
            "SELECT amount_e4 FROM transactions WHERE id = ?1",
            [tx.id],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(stored, -12346);
}

#[test]
fn investment_trades_keep_the_cash_balance_on_the_ledger() {
    let (_dir, db) = setup_db();
    let acc = crate::create_account_db(&db, "Brokerage".into(), 1000.0, None, None).unwrap();
    crate::create_investment_transaction_db(
        &db,
        crate::CreateInvestmentTransactionArgs {
            account_id: acc.id,
            date: "2024-01-02".into(),
            ticker: "AAPL".into(),
            shares: 2.0,
            price_per_share: 10.0,
            fee: 1.25,
            is_buy: true,
            currency: None,
            payee: None,
            notes: None,
            category: None,
        },
    )
    .unwrap();
    crate::create_investment_transaction_db(
        &db,
        crate::CreateInvestmentTransactionArgs {
            account_id: acc.id,
            date: "2024-01-03".into(),
            ticker: "AAPL".into(),
            shares: 1.0,
            price_per_share: 12.0,
            fee: 0.5,
            is_buy: false,
            currency: None,
            payee: None,
            notes: None,
            category: None,
        },
    )
    .unwrap();
    assert_ledger_invariants(&db);
    let balance = crate::get_accounts_db(&db).unwrap()[0].balance;
    // 1000 - (20 + 1.25) + (12 - 0.5) = 990.25
    assert_eq!(balance, 990.25);
}
