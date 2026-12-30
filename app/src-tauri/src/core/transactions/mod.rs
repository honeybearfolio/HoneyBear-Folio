mod args;
mod chat;
mod create;
mod delete;
mod investment;
mod ledger;
mod query;
mod update;

pub use args::{
    CreateInvestmentTransactionArgs, CreateTransactionArgs, TransactionDateBounds,
    TransactionListQuery, UpdateInvestmentTransactionArgs, UpdateTransactionArgs,
};
pub use chat::{
    clamp_chat_summary_group_limit, clamp_chat_transaction_limit, parse_chat_kind,
    query_chat_transactions_db, summarize_chat_transactions_db, ChatSummaryFlow,
    ChatSummaryGroupBy, ChatSummaryQuery, ChatTransactionFilter, ChatTransactionQuery,
    ChatTransactionSort, CHAT_SUMMARY_GROUP_LIMIT_DEFAULT, CHAT_TRANSACTION_LIMIT_MAX,
};
pub use create::create_transaction_db;
pub use delete::delete_transaction_db;
pub use investment::{create_investment_transaction_db, update_investment_transaction_db};
pub(crate) use ledger::adjust_account_currency_total;
pub use query::{
    get_account_holdings_db, get_all_transactions_db, get_categories_db, get_payees_db,
    get_portfolio_holdings_db, get_transaction_date_bounds_db, get_transaction_tickers_db,
    get_transactions_db, query_transactions_db,
};
pub(crate) use query::{read_transaction, TRANSACTION_COLUMNS};
pub use update::update_transaction_db;

use crate::models::Transaction;
use std::collections::HashMap;
use tauri::AppHandle;

/// Tauri command: creates a new transaction.
#[tauri::command]
pub fn create_transaction(
    app_handle: AppHandle,
    args: CreateTransactionArgs,
) -> Result<Transaction, String> {
    let db_path = crate::db_init::get_db_path(&app_handle)?;
    create_transaction_db(&db_path, args)
}

/// Tauri command: one page of transactions for a specific account.
#[allow(clippy::too_many_arguments)]
///
/// `limit` and the `(cursor_date, cursor_id)` cursor are optional. Omitting
/// `limit` still returns every row for that account.
#[tauri::command]
pub fn get_transactions(
    app_handle: AppHandle,
    account_id: i32,
    limit: Option<i64>,
    cursor_date: Option<String>,
    cursor_id: Option<i32>,
    cursor_sort: Option<String>,
    search: Option<String>,
    category: Option<String>,
    sort_key: Option<String>,
    sort_dir: Option<String>,
) -> Result<Vec<Transaction>, String> {
    let db_path = crate::db_init::get_db_path(&app_handle)?;
    query_transactions_db(
        &db_path,
        &TransactionListQuery {
            account_id: Some(account_id),
            exclude_archived: false,
            search,
            category,
            limit,
            cursor_date,
            cursor_id,
            cursor_sort,
            sort_key,
            sort_dir,
        },
    )
}

/// Tauri command: earliest and latest dates on active accounts.
#[tauri::command]
pub fn get_transaction_date_bounds(app_handle: AppHandle) -> Result<TransactionDateBounds, String> {
    let db_path = crate::db_init::get_db_path(&app_handle)?;
    get_transaction_date_bounds_db(&db_path)
}

/// Tauri command: one page of transactions across active accounts.
#[allow(clippy::too_many_arguments)]
///
/// `account_id` narrows the page to one account. Omitting `limit` still
/// returns every matching row.
#[tauri::command]
pub fn get_all_transactions(
    app_handle: AppHandle,
    account_id: Option<i32>,
    limit: Option<i64>,
    cursor_date: Option<String>,
    cursor_id: Option<i32>,
    cursor_sort: Option<String>,
    search: Option<String>,
    category: Option<String>,
    sort_key: Option<String>,
    sort_dir: Option<String>,
) -> Result<Vec<Transaction>, String> {
    let db_path = crate::db_init::get_db_path(&app_handle)?;
    query_transactions_db(
        &db_path,
        &TransactionListQuery {
            account_id,
            exclude_archived: true,
            search,
            category,
            limit,
            cursor_date,
            cursor_id,
            cursor_sort,
            sort_key,
            sort_dir,
        },
    )
}

/// Tauri command: returns net shares grouped by account and ticker.
#[tauri::command]
pub fn get_account_holdings(
    app_handle: AppHandle,
) -> Result<HashMap<String, HashMap<String, f64>>, String> {
    let db_path = crate::db_init::get_db_path(&app_handle)?;
    get_account_holdings_db(&db_path)
}

/// Tauri command: creates a new investment transaction.
#[tauri::command]
pub fn create_investment_transaction(
    app_handle: AppHandle,
    args: CreateInvestmentTransactionArgs,
) -> Result<Transaction, String> {
    let db_path = crate::db_init::get_db_path(&app_handle)?;
    create_investment_transaction_db(&db_path, args)
}

/// Tauri command: updates an existing transaction.
#[tauri::command]
pub fn update_transaction(
    app_handle: AppHandle,
    args: UpdateTransactionArgs,
) -> Result<Transaction, String> {
    let db_path = crate::db_init::get_db_path(&app_handle)?;
    update_transaction_db(&db_path, args)
}

/// Tauri command: updates an existing investment transaction.
#[tauri::command]
pub fn update_investment_transaction(
    app_handle: AppHandle,
    args: UpdateInvestmentTransactionArgs,
) -> Result<Transaction, String> {
    let db_path = crate::db_init::get_db_path(&app_handle)?;
    update_investment_transaction_db(&db_path, args)
}

/// Tauri command: deletes a transaction by ID.
#[tauri::command]
pub fn delete_transaction(app_handle: AppHandle, id: i32) -> Result<(), String> {
    let db_path = crate::db_init::get_db_path(&app_handle)?;
    delete_transaction_db(&db_path, id)
}

/// Tauri command: returns distinct payee names.
#[tauri::command]
pub fn get_payees(app_handle: AppHandle) -> Result<Vec<String>, String> {
    let db_path = crate::db_init::get_db_path(&app_handle)?;
    get_payees_db(&db_path)
}

/// Tauri command: returns distinct category names.
#[tauri::command]
pub fn get_categories(app_handle: AppHandle) -> Result<Vec<String>, String> {
    let db_path = crate::db_init::get_db_path(&app_handle)?;
    get_categories_db(&db_path)
}
