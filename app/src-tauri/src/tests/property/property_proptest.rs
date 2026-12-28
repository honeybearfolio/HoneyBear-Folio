use super::common::setup_db;
use super::ledger::assert_ledger_invariants;
use proptest::prelude::*;
use rand::rngs::StdRng;
use rand::{RngExt, SeedableRng};

fn amount(rng: &mut StdRng) -> f64 {
    f64::from(rng.random_range(-20_000..20_000)) / 100.0
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(24))]

    #[test]
    fn prop_transfers_stay_paired_and_balances_match_the_ledger(seed in any::<u64>()) {
        let (_dir, db_path) = setup_db();
        let mut rng = StdRng::seed_from_u64(seed);

        let mut accounts = Vec::new();
        for i in 0..3 {
            let bal = f64::from(rng.random_range(0..500));
            let acc = crate::create_account_db(&db_path, format!("Acc{i}"), bal, None, None).unwrap();
            accounts.push(acc);
        }
        assert_ledger_invariants(&db_path);

        for _ in 0..40 {
            let op: f64 = rng.random();
            if op < 0.4 {
                let a = rng.random_range(0..accounts.len());
                let payee = if rng.random_bool(0.35) {
                    let b = (a + 1 + rng.random_range(0..accounts.len() - 1)) % accounts.len();
                    accounts[b].name.clone()
                } else {
                    "Payee".to_string()
                };
                let value = amount(&mut rng);
                if value == 0.0 {
                    continue;
                }
                let _ = crate::create_transaction_db(&db_path, crate::CreateTransactionArgs {
                    account_id: accounts[a].id,
                    date: "2023-01-01".to_string(),
                    payee,
                    notes: Some("prop".to_string()),
                    category: None,
                    amount: value,
                    ticker: None,
                    shares: None,
                    price_per_share: None,
                    fee: None,
                    currency: None,
                });
            } else if op < 0.6 {
                let a = rng.random_range(0..accounts.len());
                let _ = crate::create_investment_transaction_db(&db_path, crate::CreateInvestmentTransactionArgs {
                    account_id: accounts[a].id,
                    date: "2023-01-01".to_string(),
                    ticker: "P".to_string(),
                    shares: f64::from(rng.random_range(1..5)),
                    price_per_share: f64::from(rng.random_range(1..20)),
                    fee: f64::from(rng.random_range(0..3)),
                    is_buy: rng.random_bool(0.5),
                    currency: None,
                    payee: None,
                    notes: None,
                    category: None,
                });
            } else {
                let all = crate::get_all_transactions_db(&db_path).unwrap();
                if all.is_empty() {
                    continue;
                }
                let tx = all[rng.random_range(0..all.len())].clone();
                if tx.ticker.as_deref().is_some_and(|t| !t.is_empty()) {
                    continue;
                }
                if rng.random_bool(0.5) {
                    let payee = if rng.random_bool(0.4) {
                        let other = accounts.iter().find(|a| a.id != tx.account_id).unwrap();
                        other.name.clone()
                    } else {
                        tx.payee.clone()
                    };
                    let _ = crate::update_transaction_db(&db_path, crate::UpdateTransactionArgs {
                        id: tx.id,
                        account_id: tx.account_id,
                        date: tx.date.clone(),
                        payee,
                        notes: tx.notes.clone(),
                        category: tx.category.clone(),
                        amount: amount(&mut rng),
                        currency: tx.currency.clone(),
                    });
                } else {
                    let _ = crate::delete_transaction_db(&db_path, tx.id);
                }
            }
            assert_ledger_invariants(&db_path);
        }
    }
}
