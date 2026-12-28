use crate::models::{Account, AccountsSummary};
use rusqlite::{params, Connection, OptionalExtension};
use std::collections::{HashMap, HashSet};
use std::path::Path;
use tauri::AppHandle;

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InitialTransactionDetails {
    pub payee: String,
    pub notes: String,
    pub category: String,
}

/// Creates a new account in the database with the given name, balance, and currency.
/// If the balance is non-zero, an opening transaction is also inserted.
pub fn create_account_db(
    db_path: &Path,
    name: String,
    balance: f64,
    currency: Option<String>,
    initial_transaction: Option<InitialTransactionDetails>,
) -> Result<Account, String> {
    crate::db_locked!(db_path, {
        let mut conn = crate::db_init::open_db(db_path)?;

        // Trim name and validate non-empty
        let name_trimmed = name.trim().to_string();
        if name_trimmed.is_empty() {
            return Err("Account name cannot be empty or whitespace-only".to_string());
        }

        // Check for duplicates (case-insensitive)
        {
            let mut stmt = conn
                .prepare("SELECT id FROM accounts WHERE LOWER(name) = LOWER(?1) LIMIT 1")
                .map_err(|e| e.to_string())?;
            let dup: Option<i32> = stmt
                .query_row(params![name_trimmed], |row| row.get(0))
                .optional()
                .map_err(|e| e.to_string())?;
            if dup.is_some() {
                return Err("Account name already exists".to_string());
            }
        }

        let tx = conn.transaction().map_err(|e| e.to_string())?;

        // For unified accounts, we use the provided balance
        let balance_to_set = balance;

        tx.execute(
            "INSERT INTO accounts (name, balance, currency) VALUES (?1, ?2, ?3)",
            params![name_trimmed, balance_to_set, currency],
        )
        .map_err(|e| e.to_string())?;

        let id = tx.last_insert_rowid() as i32;

        // Create opening transaction if balance is non-zero
        if balance.abs() > f64::EPSILON {
            let (payee, notes, category) = if let Some(details) = initial_transaction {
                (details.payee, details.notes, details.category)
            } else {
                (
                    "Opening Balance".to_string(),
                    "Initial Balance".to_string(),
                    "Income".to_string(),
                )
            };

            tx.execute(
            "INSERT INTO transactions (account_id, date, payee, notes, category, amount, currency) VALUES (?1, date('now'), ?2, ?3, ?4, ?5, ?6)",
            params![
                id,
                payee,
                notes,
                category,
                balance_to_set,
                currency
            ],
        )
        .map_err(|e| e.to_string())?;

            crate::transactions::adjust_account_currency_total(
                &tx,
                id,
                currency.as_deref(),
                balance_to_set,
            )?;
        }

        tx.commit().map_err(|e| e.to_string())?;

        Ok(Account {
            id,
            name: name_trimmed,
            balance: balance_to_set,
            currency,
            exchange_rate: 1.0,
            archived: false,
        })
    })
}

/// Keeps transfers and scheduled transfers naming this account by its new name.
/// Call before the account row is renamed.
fn rename_transfer_payees(
    conn: &Connection,
    account_id: i32,
    new_name: &str,
) -> Result<(), String> {
    conn.execute(
        "UPDATE transactions SET payee = ?2
         WHERE payee = (SELECT name FROM accounts WHERE id = ?1)
           AND (linked_tx_id IN (SELECT id FROM transactions WHERE account_id = ?1)
                OR (linked_tx_id IS NULL AND category = 'Transfer'))",
        params![account_id, new_name],
    )
    .map_err(|e| e.to_string())?;
    conn.execute(
        "UPDATE scheduled_transactions SET payee = ?2
         WHERE payee = (SELECT name FROM accounts WHERE id = ?1)
           AND transaction_type = 'regular'",
        params![account_id, new_name],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

/// Renames an account by ID. Enforces case-insensitive name uniqueness.
pub fn rename_account_db(db_path: &Path, id: i32, new_name: String) -> Result<Account, String> {
    crate::db_locked!(db_path, {
        let new_trim = new_name.trim().to_string();
        if new_trim.is_empty() {
            return Err("Account name cannot be empty or whitespace-only".to_string());
        }

        let mut conn = crate::db_init::open_db(db_path)?;
        let tx = conn.transaction().map_err(|e| e.to_string())?;

        // Check for duplicate name (case-insensitive) excluding this account id
        {
            let mut stmt_check = tx
                .prepare("SELECT id FROM accounts WHERE LOWER(name) = LOWER(?1) LIMIT 1")
                .map_err(|e| e.to_string())?;
            let dup: Option<i32> = stmt_check
                .query_row(params![new_trim], |row| row.get(0))
                .optional()
                .map_err(|e| e.to_string())?;
            if let Some(existing_id) = dup {
                if existing_id != id {
                    return Err("Account name already exists".to_string());
                }
            }
        }

        rename_transfer_payees(&tx, id, &new_trim)?;

        tx.execute(
            "UPDATE accounts SET name = ?1 WHERE id = ?2",
            params![new_trim, id],
        )
        .map_err(|e| e.to_string())?;
        tx.commit().map_err(|e| e.to_string())?;

        let mut stmt = conn
            .prepare("SELECT id, name, balance, currency, archived FROM accounts WHERE id = ?1")
            .map_err(|e| e.to_string())?;

        let account = stmt
            .query_row(params![id], |row| {
                Ok(Account {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    balance: row.get(2)?,
                    currency: row.get(3)?,
                    exchange_rate: 1.0,
                    archived: row.get::<_, i32>(4)? != 0,
                })
            })
            .map_err(|e| e.to_string())?;

        Ok(account)
    })
}

/// Updates an account's name and currency. Enforces case-insensitive name uniqueness.
pub fn update_account_db(
    db_path: &Path,
    id: i32,
    name: String,
    currency: Option<String>,
) -> Result<Account, String> {
    crate::db_locked!(db_path, {
        let name_trimmed = name.trim().to_string();
        if name_trimmed.is_empty() {
            return Err("Account name cannot be empty or whitespace-only".to_string());
        }

        let mut conn = crate::db_init::open_db(db_path)?;
        let tx = conn.transaction().map_err(|e| e.to_string())?;

        // Check for duplicate name (case-insensitive) excluding this account id
        {
            let mut stmt_check = tx
                .prepare("SELECT id FROM accounts WHERE LOWER(name) = LOWER(?1) LIMIT 1")
                .map_err(|e| e.to_string())?;
            let dup: Option<i32> = stmt_check
                .query_row(params![name_trimmed], |row| row.get(0))
                .optional()
                .map_err(|e| e.to_string())?;
            if let Some(existing_id) = dup {
                if existing_id != id {
                    return Err("Account name already exists".to_string());
                }
            }
        }

        rename_transfer_payees(&tx, id, &name_trimmed)?;

        tx.execute(
            "UPDATE accounts SET name = ?1, currency = ?2 WHERE id = ?3",
            params![name_trimmed, currency, id],
        )
        .map_err(|e| e.to_string())?;
        tx.commit().map_err(|e| e.to_string())?;

        let mut stmt = conn
            .prepare("SELECT id, name, balance, currency, archived FROM accounts WHERE id = ?1")
            .map_err(|e| e.to_string())?;

        let account = stmt
            .query_row(params![id], |row| {
                Ok(Account {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    balance: row.get(2)?,
                    currency: row.get(3)?,
                    exchange_rate: 1.0,
                    archived: row.get::<_, i32>(4)? != 0,
                })
            })
            .map_err(|e| e.to_string())?;

        Ok(account)
    })
}

/// Deletes an account and all of its associated transactions.
pub fn delete_account_db(db_path: &Path, id: i32) -> Result<(), String> {
    crate::db_locked!(db_path, {
        let mut conn = crate::db_init::open_db(db_path)?;

        let tx = conn.transaction().map_err(|e| e.to_string())?;

        // Transfers in other accounts stay, but must not keep links to deleted ids.
        tx.execute(
            "UPDATE transactions SET linked_tx_id = NULL
             WHERE linked_tx_id IN (SELECT id FROM transactions WHERE account_id = ?1)",
            params![id],
        )
        .map_err(|e| e.to_string())?;

        // Delete all transactions for this account
        tx.execute(
            "DELETE FROM transactions WHERE account_id = ?1",
            params![id],
        )
        .map_err(|e| e.to_string())?;

        tx.execute(
            "DELETE FROM account_currency_totals WHERE account_id = ?1",
            params![id],
        )
        .map_err(|e| e.to_string())?;

        // Drop goal funding links that pointed at this account.
        tx.execute("DELETE FROM goal_links WHERE account_id = ?1", params![id])
            .map_err(|e| e.to_string())?;

        // Scheduled rows reference the account without ON DELETE CASCADE.
        // Foreign keys are enforced on this connection, so they must go first.
        tx.execute(
            "DELETE FROM scheduled_transactions WHERE account_id = ?1",
            params![id],
        )
        .map_err(|e| e.to_string())?;

        // Delete the account
        tx.execute("DELETE FROM accounts WHERE id = ?1", params![id])
            .map_err(|e| e.to_string())?;

        tx.commit().map_err(|e| e.to_string())?;

        Ok(())
    })
}

/// Retrieves all active (non-archived) accounts from the database.
pub fn get_accounts_db(db_path: &Path) -> Result<Vec<Account>, String> {
    get_accounts_with_archived_db(db_path, false)
}

/// Retrieves accounts, optionally including archived ones.
pub fn get_accounts_with_archived_db(
    db_path: &Path,
    include_archived: bool,
) -> Result<Vec<Account>, String> {
    crate::db_locked!(db_path, {
        let conn = crate::db_init::open_db(db_path)?;

        let mut stmt = conn
            .prepare("SELECT id, name, balance, currency, archived FROM accounts WHERE archived = 0 OR ?1")
            .map_err(|e| e.to_string())?;
        let account_iter = stmt
            .query_map(params![include_archived], |row| {
                Ok(Account {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    balance: row.get(2)?,
                    currency: row.get(3)?,
                    exchange_rate: 1.0,
                    archived: row.get::<_, i32>(4)? != 0,
                })
            })
            .map_err(|e| e.to_string())?;

        let mut accounts = Vec::new();
        for account in account_iter {
            accounts.push(account.map_err(|e| e.to_string())?);
        }

        Ok(accounts)
    })
}

/// Archives or unarchives an account. Its transactions are kept untouched.
pub fn set_account_archived_db(db_path: &Path, id: i32, archived: bool) -> Result<(), String> {
    crate::db_locked!(db_path, {
        let conn = crate::db_init::open_db(db_path)?;
        let rows = conn
            .execute(
                "UPDATE accounts SET archived = ?1 WHERE id = ?2",
                params![archived, id],
            )
            .map_err(|e| e.to_string())?;
        if rows == 0 {
            return Err("Account not found".to_string());
        }
        Ok(())
    })
}

/// Fetches active accounts together with transaction amounts grouped by account and currency.
pub fn get_accounts_summary_db(db_path: &Path, target: &str) -> Result<AccountsSummary, String> {
    get_accounts_summary_with_archived_db(db_path, target, false)
}

/// Like [`get_accounts_summary_db`], optionally including archived accounts.
///
/// `raw_data` is the per-currency total kept next to each ledger write. A blank
/// stored currency is reported as `target`, matching a NULL transaction currency.
/// [`reconcile_account_balances_db`] is the full `SUM(amount)` scan.
pub fn get_accounts_summary_with_archived_db(
    db_path: &Path,
    target: &str,
    include_archived: bool,
) -> Result<AccountsSummary, String> {
    crate::db_locked!(db_path, {
        let accounts = get_accounts_with_archived_db(db_path, include_archived)?;
        let conn = crate::db_init::open_db(db_path)?;

        let mut stmt = conn
        .prepare("SELECT account_id, currency, total FROM account_currency_totals WHERE ?1 OR account_id NOT IN (SELECT id FROM accounts WHERE archived = 1)")
        .map_err(|e| e.to_string())?;

        let rows = stmt
            .query_map(params![include_archived], |row| {
                Ok((
                    row.get::<_, i32>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, f64>(2)?,
                ))
            })
            .map_err(|e| e.to_string())?;

        let mut raw_data = Vec::new();

        for r in rows {
            let (acc_id, stored_currency, amt) = r.map_err(|e| e.to_string())?;
            let curr = if stored_currency.is_empty() {
                target.to_string()
            } else {
                stored_currency
            };
            raw_data.push((acc_id, curr, amt));
        }

        Ok(AccountsSummary { accounts, raw_data })
    })
}

/// Rebuilds per-currency totals from `SUM(amount) GROUP BY account_id, currency`.
pub fn reconcile_account_balances_db(db_path: &Path) -> Result<(), String> {
    crate::db_locked!(db_path, {
        let mut conn = crate::db_init::open_db(db_path)?;
        let tx = conn.transaction().map_err(|e| e.to_string())?;
        crate::db_init::rebuild_account_currency_totals(&tx)?;
        tx.commit().map_err(|e| e.to_string())?;
        Ok(())
    })
}

/// Tauri command: creates a new account.
#[tauri::command]
pub fn create_account(
    app_handle: AppHandle,
    name: String,
    balance: f64,
    currency: Option<String>,
    initial_transaction: Option<InitialTransactionDetails>,
) -> Result<Account, String> {
    let db_path = crate::db_init::get_db_path(&app_handle)?;
    create_account_db(&db_path, name, balance, currency, initial_transaction)
}

/// Tauri command: renames an existing account.
#[tauri::command]
pub fn rename_account(app_handle: AppHandle, id: i32, new_name: String) -> Result<Account, String> {
    let db_path = crate::db_init::get_db_path(&app_handle)?;
    rename_account_db(&db_path, id, new_name)
}

/// Tauri command: updates an account's name and currency.
#[tauri::command]
pub fn update_account(
    app_handle: AppHandle,
    id: i32,
    name: String,
    currency: Option<String>,
) -> Result<Account, String> {
    let db_path = crate::db_init::get_db_path(&app_handle)?;
    update_account_db(&db_path, id, name, currency)
}

/// Tauri command: deletes an account and its transactions.
#[tauri::command]
pub fn delete_account(app_handle: AppHandle, id: i32) -> Result<(), String> {
    let db_path = crate::db_init::get_db_path(&app_handle)?;
    delete_account_db(&db_path, id)
}

/// Tauri command: archives or unarchives an account.
#[tauri::command]
pub fn set_account_archived(app_handle: AppHandle, id: i32, archived: bool) -> Result<(), String> {
    let db_path = crate::db_init::get_db_path(&app_handle)?;
    set_account_archived_db(&db_path, id, archived)
}

/// Tauri command: rebuilds per-currency account totals from the ledger.
#[tauri::command]
pub fn reconcile_account_balances(app_handle: AppHandle) -> Result<(), String> {
    let db_path = crate::db_init::get_db_path(&app_handle)?;
    reconcile_account_balances_db(&db_path)
}

/// Tauri command: fetches accounts (active only unless `include_archived`) with balances converted using exchange rates and market data.
#[tauri::command]
pub async fn get_accounts(
    app_handle: AppHandle,
    target_currency: Option<String>,
    include_archived: Option<bool>,
) -> Result<Vec<Account>, String> {
    let db_path = crate::db_init::get_db_path(&app_handle)?;
    let target = target_currency.unwrap_or_else(|| "USD".to_string());
    let include_archived = include_archived.unwrap_or(false);

    // Move db_path and target into spawn_blocking, return them with the result
    // to avoid cloning (PathBuf and String can be large).
    let (summary, db_path, target) = tauri::async_runtime::spawn_blocking(move || {
        let result = get_accounts_summary_with_archived_db(&db_path, &target, include_archived);
        result.map(|s| (s, db_path, target))
    })
    .await
    .map_err(|e| e.to_string())??;

    let accounts = summary.accounts;
    let raw_data = summary.raw_data;

    // Load custom rates
    let custom_rates = crate::utils::get_custom_rates_map(&db_path)?;

    // Determine which rates we need to fetch
    // Each account might have a specific currency preference.
    // If set, we convert all its txs to that currency.
    // If not set, we convert to global target.

    let mut account_currency_map: HashMap<i32, String> = HashMap::new();
    for acc in &accounts {
        if let Some(c) = &acc.currency {
            account_currency_map.insert(acc.id, c.clone());
        }
    }

    let mut tickers_to_fetch = HashSet::new();

    // 1. Identify all unique currencies involved
    let mut all_currencies = HashSet::new();
    all_currencies.insert(target.clone());
    for acc in &accounts {
        if let Some(c) = &acc.currency {
            all_currencies.insert(c.clone());
        }
    }
    for (_, tx_curr, _) in &raw_data {
        all_currencies.insert(tx_curr.clone());
    }

    // 2. Identify yahoo currencies (non-USD, non-custom)
    // We treat anything not in custom_rates as potentially on Yahoo.
    // We will verify by fetching X->USD for all of them.
    let mut yahoo_currencies = HashSet::new();
    for c in &all_currencies {
        if c != "USD" && !custom_rates.contains_key(c) {
            yahoo_currencies.insert(c.clone());
        }
    }

    // 3. Always fetch USD fallback for all yahoo currencies
    for c in &yahoo_currencies {
        tickers_to_fetch.insert(format!("{c}USD=X"));
    }

    // 4. Also fetch direct pairs if both sides are likely on Yahoo (to prefer direct rate)
    for (acc_id, tx_curr, _) in &raw_data {
        let acc_currency = account_currency_map.get(acc_id).unwrap_or(&target);
        if tx_curr != acc_currency {
            // If both are yahoo currencies (or USD), try fetching direct pair
            let is_yahoo_or_usd = |c: &String| c == "USD" || yahoo_currencies.contains(c);
            if is_yahoo_or_usd(tx_curr) && is_yahoo_or_usd(acc_currency) {
                tickers_to_fetch.insert(format!("{tx_curr}{acc_currency}=X"));
            }
        }
    }

    // Also for account currency -> target currency
    for acc in &accounts {
        if let Some(acc_curr) = &acc.currency {
            if acc_curr != &target {
                let is_yahoo_or_usd = |c: &String| c == "USD" || yahoo_currencies.contains(c);
                if is_yahoo_or_usd(acc_curr) && is_yahoo_or_usd(&target) {
                    tickers_to_fetch.insert(format!("{acc_curr}{target}=X"));
                }
            }
        }
    }

    let mut rates = HashMap::new();
    if !tickers_to_fetch.is_empty() {
        let tickers: Vec<String> = tickers_to_fetch.into_iter().collect();
        let client = reqwest::Client::builder()
            .build()
            .map_err(|e| e.to_string())?;

        let quotes = crate::markets::get_stock_quotes_with_client(
            client,
            "https://query1.finance.yahoo.com".to_string(),
            app_handle.clone(),
            tickers,
        )
        .await?;

        for q in quotes {
            rates.insert(q.symbol.clone(), q.price);
        }
    }

    let accounts = crate::utils::calculate_account_balances(
        accounts,
        raw_data,
        &target,
        &rates,
        &custom_rates,
    );
    Ok(accounts)
}
