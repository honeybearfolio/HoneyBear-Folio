// Pedantic lints listed in `[lints.clippy]` in Cargo.toml; crate-level allows
// so `-W clippy::pedantic` on the CLI does not re-enable them.
#![allow(
    clippy::missing_errors_doc,
    clippy::missing_panics_doc,
    clippy::unreadable_literal,
    clippy::too_many_lines,
    clippy::needless_pass_by_value,
    clippy::implicit_hasher,
    clippy::cast_possible_truncation,
    clippy::cast_precision_loss,
    clippy::cast_sign_loss,
    clippy::cast_possible_wrap
)]

mod core;
pub use crate::core::{
    accounts, assets, backups, calculations, dashboard, db_init, goals, io, liabilities, llm,
    llm_chat, markets, migrations, models, money, pdf, preferences, rules, scheduled, session,
    transactions, utils,
};

pub use crate::models::{
    Account, AppSettings, DailyPrice, DatabaseBackup, RecentDb, Rule, ScheduledOccurrence,
    ScheduledTransaction, Transaction, TransactionKind, YahooChartResponse, YahooQuote,
    YahooSearchQuote, YahooSearchResponse,
};

// Re-export utility helpers used by tests
pub use crate::utils::{
    calculate_account_balances, get_custom_exchange_rate_db,
    get_system_theme as get_system_theme_fn, set_custom_exchange_rate_db,
};

// Re-export transactions helpers
pub use crate::transactions::{get_categories_db, get_payees_db};

pub use crate::transactions::{
    create_investment_transaction_db,
    // re-export module helpers for tests
    create_transaction_db,
    delete_transaction_db,
    get_account_holdings_db,
    get_all_transactions_db,
    get_transaction_date_bounds_db,
    get_transactions_db,
    update_investment_transaction_db,
    update_transaction_db,
    CreateInvestmentTransactionArgs,
    CreateTransactionArgs,
    UpdateInvestmentTransactionArgs,
    UpdateTransactionArgs,
};

// Re-export accounts helpers used by tests
pub use crate::accounts::{
    create_account_db, delete_account_db, get_accounts_db, get_accounts_summary_db,
    get_accounts_summary_with_archived_db, get_accounts_with_archived_db,
    reconcile_account_balances_db, rename_account_db, set_account_archived_db, update_account_db,
};

// Re-export rules helpers used by tests
pub use crate::rules::{
    create_rule_db, delete_rule_db, get_rules_db, update_rule_db, update_rules_order_db,
};

// Re-export scheduled helpers used by tests
pub use crate::scheduled::{
    apply_scheduled_occurrence_db, compute_occurrences, create_scheduled_transaction_db,
    delete_scheduled_transaction_db, get_pending_occurrences_db, get_scheduled_transactions_db,
    skip_scheduled_occurrence_db, update_scheduled_transaction_db, CreateScheduledTransactionArgs,
    UpdateScheduledTransactionArgs,
};

// Re-export assets helpers used by tests
pub use crate::assets::{
    create_asset_db, create_valuation_db, delete_asset_db, delete_valuation_db, get_assets_db,
    get_assets_with_archived_db, get_total_assets_value_db, get_valuations_db,
    set_asset_archived_db, update_asset_db, update_valuation_db,
};

// Re-export liabilities helpers used by tests
pub use crate::liabilities::{
    create_liability_db, create_liability_valuation_db, delete_liability_db,
    delete_liability_valuation_db, get_liabilities_db, get_liabilities_with_archived_db,
    get_liability_valuations_db, get_total_liabilities_value_db, set_liability_archived_db,
    update_liability_db, update_liability_valuation_db,
};

// Re-export markets helpers used by tests
pub use crate::markets::{
    get_daily_stock_prices_from_path, get_stock_quotes_with_client_and_db,
    search_ticker_with_client, update_daily_stock_prices_with_client_and_base,
};

// Test-only helpers
#[cfg(test)]
pub(crate) use crate::tests::test_helpers::{
    create_account_in_dir, create_transaction_in_dir, get_db_path_for_dir, init_db_at_path,
    read_settings_from_dir, write_settings_to_dir,
};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_shell::init())
        .setup(|app| {
            // Migrate: if there's an active db_path but it's not in recent_dbs yet,
            // add it so existing users see their session in the picker.
            if let Ok(mut settings) = db_init::read_settings(app.handle()) {
                if let Some(ref path) = settings.db_path.clone() {
                    if !settings.recent_dbs.iter().any(|r| r.path == *path) {
                        session::upsert_recent_public(&mut settings, path, None);
                        let _ = db_init::write_settings(app.handle(), &settings);
                    }
                }
            }

            // Only initialize the DB if an active session is configured.
            // If no db_path is set (fresh install), the frontend will show the
            // session picker and call create_session / open_session which runs init_db.
            let has_session =
                db_init::read_settings(app.handle()).is_ok_and(|s| s.db_path.is_some());
            if has_session {
                db_init::init_db(app.handle())?;
            }

            #[cfg(target_os = "linux")]
            {
                use tauri::Emitter;
                let handle = app.handle().clone();
                std::thread::spawn(move || {
                    use std::time::Duration;
                    let mut last =
                        utils::get_system_theme().unwrap_or_else(|_| "light".to_string());
                    loop {
                        std::thread::sleep(Duration::from_secs(2));
                        let current =
                            utils::get_system_theme().unwrap_or_else(|_| "light".to_string());
                        if current != last {
                            last.clone_from(&current);
                            let _ = handle.emit("system-theme-changed", current);
                        }
                    }
                });
            }

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            accounts::create_account,
            accounts::rename_account,
            accounts::update_account,
            accounts::delete_account,
            accounts::set_account_archived,
            accounts::get_accounts,
            accounts::reconcile_account_balances,
            transactions::create_transaction,
            transactions::get_transactions,
            transactions::get_all_transactions,
            transactions::get_transaction_date_bounds,
            transactions::get_account_holdings,
            transactions::create_investment_transaction,
            transactions::update_transaction,
            io::read_xlsx,
            io::write_xlsx,
            transactions::update_investment_transaction,
            transactions::delete_transaction,
            transactions::get_payees,
            transactions::get_categories,
            markets::search_ticker,
            markets::get_stock_quotes,
            markets::update_daily_stock_prices,
            markets::get_daily_stock_prices,
            markets::check_currency_availability,
            db_init::set_db_path,
            db_init::reset_db_path,
            db_init::get_db_path_command,
            utils::get_system_theme,
            utils::set_custom_exchange_rate,
            utils::get_custom_exchange_rate,
            utils::get_all_exchange_rates,
            utils::delete_custom_exchange_rate,
            rules::get_rules,
            rules::create_rule,
            rules::update_rule,
            rules::delete_rule,
            rules::update_rules_order,
            scheduled::get_scheduled_transactions,
            scheduled::create_scheduled_transaction,
            scheduled::update_scheduled_transaction,
            scheduled::delete_scheduled_transaction,
            scheduled::get_pending_occurrences,
            scheduled::apply_scheduled_occurrence,
            scheduled::skip_scheduled_occurrence,
            calculations::compute_net_worth,
            dashboard::get_dashboard_chart_series,
            dashboard::query_dashboard_transactions,
            calculations::build_holdings_from_transactions,
            calculations::merge_holdings_with_quotes,
            calculations::compute_portfolio_totals,
            calculations::compute_net_worth_market_values,
            calculations::calculate_deterministic_projection,
            calculations::run_monte_carlo_simulation,
            calculations::compute_report_data,
            pdf::generate_pdf_report,
            session::get_recent_sessions,
            session::get_active_session,
            session::create_session,
            session::open_session,
            session::remove_recent_session,
            session::rename_session,
            backups::get_session_backups,
            backups::get_backup_retention,
            backups::restore_session_backup,
            backups::set_backup_retention,
            preferences::get_portfolio_preferences,
            preferences::set_portfolio_preference,
            llm::get_llm_settings,
            llm::set_llm_settings,
            llm::detect_llm_context_window,
            llm::list_ollama_models,
            llm::check_ollama_connection,
            llm::list_llm_models,
            llm::check_llm_connection,
            llm::get_conversations,
            llm::get_conversation_messages,
            llm::create_conversation,
            llm::delete_conversation,
            llm::rename_conversation,
            llm::delete_all_conversations,
            llm_chat::llm_chat,
            llm_chat::get_chat_context_usage,
            llm::cancel_llm_chat,
            assets::create_asset,
            assets::get_assets,
            assets::update_asset,
            assets::delete_asset,
            assets::set_asset_archived,
            assets::create_valuation,
            assets::get_valuations,
            assets::update_valuation,
            assets::delete_valuation,
            assets::get_total_assets_value,
            goals::get_goals,
            goals::create_goal,
            goals::update_goal,
            goals::delete_goal,
            liabilities::create_liability,
            liabilities::get_liabilities,
            liabilities::update_liability,
            liabilities::delete_liability,
            liabilities::set_liability_archived,
            liabilities::create_liability_valuation,
            liabilities::get_liability_valuations,
            liabilities::update_liability_valuation,
            liabilities::delete_liability_valuation,
            liabilities::get_total_liabilities_value,
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application");

    app.run(|app_handle, event| {
        if matches!(event, tauri::RunEvent::ExitRequested { .. }) {
            if let Err(error) = backups::create_backup_for_active_session(app_handle) {
                eprintln!("Automatic database backup failed: {error}");
                use tauri_plugin_dialog::{DialogExt, MessageDialogKind};
                app_handle
                    .dialog()
                    .message(format!(
                        "Automatic database backup failed. The app will close without a new backup.\n\n{error}"
                    ))
                    .title("Database backup failed")
                    .kind(MessageDialogKind::Error)
                    .blocking_show();
            }
        }
    });
}

#[cfg(test)]
mod tests;
