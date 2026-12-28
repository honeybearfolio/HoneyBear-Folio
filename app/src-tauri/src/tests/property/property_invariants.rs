use super::common::setup_db;
use super::ledger::assert_ledger_invariants;
use rand::rngs::StdRng;
use rand::{RngExt, SeedableRng};

#[test]
fn test_randomized_balance_invariants() {
    let (_dir, db_path) = setup_db();
    let mut rng = StdRng::seed_from_u64(42);

    let mut accounts = Vec::new();
    for i in 0..3 {
        let bal = if i == 2 {
            0.0
        } else {
            f64::from(rng.random_range(0..500))
        };
        let acc = crate::create_account_db(&db_path, format!("Acc{i}"), bal, None, None).unwrap();
        accounts.push(acc);
    }

    let mut tx_ids: Vec<i32> = Vec::new();

    for _ in 0..80 {
        let op: f64 = rng.random();
        if op < 0.45 {
            let acc_idx = rng.random_range(0..accounts.len());
            let amount = f64::from(rng.random_range(-200..200));
            if amount == 0.0 {
                continue;
            }
            let res = crate::create_transaction_db(
                &db_path,
                crate::CreateTransactionArgs {
                    account_id: accounts[acc_idx].id,
                    date: "2023-01-01".to_string(),
                    payee: "RandPay".to_string(),
                    notes: None,
                    category: None,
                    amount,
                    ticker: None,
                    shares: None,
                    price_per_share: None,
                    fee: None,
                    currency: None,
                },
            );
            if let Ok(tx) = res {
                tx_ids.push(tx.id);
            }
        } else if op < 0.65 {
            let a = rng.random_range(0..accounts.len());
            let b = (a + 1) % accounts.len();
            let res = crate::create_transaction_db(
                &db_path,
                crate::CreateTransactionArgs {
                    account_id: accounts[a].id,
                    date: "2023-01-01".to_string(),
                    payee: accounts[b].name.clone(),
                    notes: Some("XFER".to_string()),
                    category: None,
                    amount: f64::from(-rng.random_range(1..150)),
                    ticker: None,
                    shares: None,
                    price_per_share: None,
                    fee: None,
                    currency: None,
                },
            );
            if let Ok(tx) = res {
                tx_ids.push(tx.id);
            }
        } else if op < 0.85 {
            let brokerage_idx = rng.random_range(0..accounts.len());
            let args = crate::CreateInvestmentTransactionArgs {
                account_id: accounts[brokerage_idx].id,
                date: "2023-01-01".to_string(),
                ticker: "RND".to_string(),
                shares: f64::from(rng.random_range(1..10)),
                price_per_share: f64::from(rng.random_range(1..50)),
                fee: f64::from(rng.random_range(0..5)),
                is_buy: rng.random_bool(0.5),
                currency: None,
                payee: None,
                notes: None,
                category: None,
            };
            let _ = crate::create_investment_transaction_db(&db_path, args);
        } else if op < 0.9 {
            if !tx_ids.is_empty() {
                let idx = rng.random_range(0..tx_ids.len());
                let tx_id = tx_ids[idx];
                let txs = crate::get_all_transactions_db(&db_path).unwrap();
                if let Some(tx) = txs.iter().find(|t| t.id == tx_id) {
                    let new_amount = f64::from(rng.random_range(-300..300));
                    let args = crate::UpdateTransactionArgs {
                        id: tx.id,
                        account_id: tx.account_id,
                        date: tx.date.clone(),
                        payee: tx.payee.clone(),
                        notes: tx.notes.clone(),
                        category: tx.category.clone(),
                        amount: new_amount,
                        currency: None,
                    };
                    let _ = crate::update_transaction_db(&db_path, args);
                }
            }
        } else if !tx_ids.is_empty() {
            let idx = rng.random_range(0..tx_ids.len());
            let tx_id = tx_ids.remove(idx);
            let _ = crate::delete_transaction_db(&db_path, tx_id);
        }
        assert_ledger_invariants(&db_path);
    }
}
