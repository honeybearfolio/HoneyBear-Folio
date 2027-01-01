use crate::calculations::{
    compute_account_holdings_market_values_logic, compute_net_worth_logic,
    compute_portfolio_totals_logic, merge_holdings_with_quotes_logic,
};
use crate::markets;
use crate::models::YahooQuote;
use rusqlite::Connection;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::{Path, PathBuf};

const YAHOO_BASE_URL: &str = "https://query1.finance.yahoo.com";
const MAX_CHAT_CHART_POINTS: usize = 24;
const MAX_CHAT_CHART_LABEL_CHARS: usize = 80;
const MAX_CHAT_CHART_TITLE_CHARS: usize = 120;

pub fn parse_target_currency(arguments: &Value) -> String {
    arguments
        .get("target_currency")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .unwrap_or("USD")
        .to_string()
}

fn optional_lower_str(arguments: &Value, key: &str) -> Option<String> {
    arguments
        .get(key)
        .and_then(|v| v.as_str())
        .map(str::to_lowercase)
}

fn optional_str(arguments: &Value, key: &str) -> Option<String> {
    arguments
        .get(key)
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(ToOwned::to_owned)
}

fn optional_bool(arguments: &Value, key: &str, default: bool) -> bool {
    arguments
        .get(key)
        .and_then(serde_json::Value::as_bool)
        .unwrap_or(default)
}

fn parse_chat_filter(
    arguments: &Value,
) -> Result<crate::transactions::ChatTransactionFilter, String> {
    Ok(crate::transactions::ChatTransactionFilter {
        account_id: arguments
            .get("account_id")
            .and_then(serde_json::Value::as_i64),
        category: optional_lower_str(arguments, "category"),
        payee: optional_lower_str(arguments, "payee"),
        start_date: optional_str(arguments, "start_date"),
        end_date: optional_str(arguments, "end_date"),
        kind: crate::transactions::parse_chat_kind(arguments.get("kind").and_then(|v| v.as_str()))?,
    })
}

fn parse_chat_sort(arguments: &Value) -> Result<crate::transactions::ChatTransactionSort, String> {
    match arguments
        .get("sort")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_ascii_lowercase)
        .as_deref()
    {
        None | Some("date" | "newest") => Ok(crate::transactions::ChatTransactionSort::Newest),
        Some("amount" | "largest") => Ok(crate::transactions::ChatTransactionSort::LargestAbs),
        Some(other) => Err(format!("sort must be date or amount, got {other}")),
    }
}

fn parse_summary_flow(arguments: &Value) -> Result<crate::transactions::ChatSummaryFlow, String> {
    match arguments
        .get("flow")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_ascii_lowercase)
        .as_deref()
    {
        None | Some("all") => Ok(crate::transactions::ChatSummaryFlow::All),
        Some("income") => Ok(crate::transactions::ChatSummaryFlow::Income),
        Some("expense" | "expenses") => Ok(crate::transactions::ChatSummaryFlow::Expense),
        Some(other) => Err(format!("flow must be all, income, or expense, got {other}")),
    }
}

fn parse_summary_group_by(
    arguments: &Value,
) -> Result<Option<crate::transactions::ChatSummaryGroupBy>, String> {
    match arguments
        .get("group_by")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_ascii_lowercase)
        .as_deref()
    {
        None | Some("none") => Ok(None),
        Some("category") => Ok(Some(crate::transactions::ChatSummaryGroupBy::Category)),
        Some("payee") => Ok(Some(crate::transactions::ChatSummaryGroupBy::Payee)),
        Some("account") => Ok(Some(crate::transactions::ChatSummaryGroupBy::Account)),
        Some("month") => Ok(Some(crate::transactions::ChatSummaryGroupBy::Month)),
        Some("day") => Ok(Some(crate::transactions::ChatSummaryGroupBy::Day)),
        Some("kind") => Ok(Some(crate::transactions::ChatSummaryGroupBy::Kind)),
        Some(other) => Err(format!(
            "group_by must be none, category, payee, account, month, day, or kind, got {other}"
        )),
    }
}

fn tool_get_transactions(db_path: &Path, arguments: &Value) -> Result<Value, String> {
    let limit = arguments
        .get("limit")
        .and_then(serde_json::Value::as_i64)
        .unwrap_or(crate::transactions::CHAT_TRANSACTION_LIMIT_MAX);
    let page = crate::transactions::query_chat_transactions_db(
        db_path,
        &crate::transactions::ChatTransactionQuery {
            filter: parse_chat_filter(arguments)?,
            sort: parse_chat_sort(arguments)?,
            limit: crate::transactions::clamp_chat_transaction_limit(limit),
        },
    )?;
    serde_json::to_value(&page).map_err(|e| e.to_string())
}

fn tool_summarize_transactions(db_path: &Path, arguments: &Value) -> Result<Value, String> {
    let group_limit = arguments
        .get("limit")
        .and_then(serde_json::Value::as_i64)
        .unwrap_or(crate::transactions::CHAT_SUMMARY_GROUP_LIMIT_DEFAULT);
    let summary = crate::transactions::summarize_chat_transactions_db(
        db_path,
        &crate::transactions::ChatSummaryQuery {
            filter: parse_chat_filter(arguments)?,
            flow: parse_summary_flow(arguments)?,
            group_by: parse_summary_group_by(arguments)?,
            target_currency: parse_target_currency(arguments),
            include_transfers: optional_bool(arguments, "include_transfers", false),
            include_trades: optional_bool(arguments, "include_trades", false),
            group_limit: crate::transactions::clamp_chat_summary_group_limit(group_limit),
        },
    )?;
    serde_json::to_value(&summary).map_err(|e| e.to_string())
}

fn tool_generate_chart(arguments: &Value) -> Result<Value, String> {
    let chart_type = arguments
        .get("chart_type")
        .and_then(Value::as_str)
        .ok_or_else(|| "chart_type must be pie, bar, or line".to_string())?;
    if !matches!(chart_type, "pie" | "bar" | "line") {
        return Err("chart_type must be pie, bar, or line".to_string());
    }

    if let Some(title) = arguments.get("title") {
        let title = title
            .as_str()
            .ok_or_else(|| "title must be a string".to_string())?;
        if title.chars().count() > MAX_CHAT_CHART_TITLE_CHARS {
            return Err(format!(
                "title must be at most {MAX_CHAT_CHART_TITLE_CHARS} characters"
            ));
        }
    }

    let data = arguments
        .get("data")
        .and_then(Value::as_array)
        .ok_or_else(|| "data must be an array".to_string())?;
    if data.is_empty() || data.len() > MAX_CHAT_CHART_POINTS {
        return Err(format!(
            "data must contain between 1 and {MAX_CHAT_CHART_POINTS} points"
        ));
    }

    let mut pie_total = 0.0;
    for (index, point) in data.iter().enumerate() {
        match chart_type {
            "pie" => {
                let label = point
                    .get("label")
                    .and_then(Value::as_str)
                    .ok_or_else(|| format!("data[{index}].label must be a string"))?;
                if label.trim().is_empty() || label.chars().count() > MAX_CHAT_CHART_LABEL_CHARS {
                    return Err(format!(
                        "data[{index}].label must contain 1-{MAX_CHAT_CHART_LABEL_CHARS} characters"
                    ));
                }

                let value = point
                    .get("value")
                    .and_then(Value::as_f64)
                    .filter(|value| value.is_finite())
                    .ok_or_else(|| format!("data[{index}].value must be a finite number"))?;
                if value < 0.0 {
                    return Err(format!(
                        "data[{index}].value cannot be negative for a pie chart"
                    ));
                }
                pie_total += value;
            }
            "bar" | "line" => {
                let x = point
                    .get("x")
                    .ok_or_else(|| format!("data[{index}].x must be a string or number"))?;
                let valid_x = if let Some(value) = x.as_str() {
                    !value.trim().is_empty() && value.chars().count() <= MAX_CHAT_CHART_LABEL_CHARS
                } else {
                    x.as_f64().is_some_and(|value| value.is_finite())
                };
                if !valid_x {
                    return Err(format!(
                        "data[{index}].x must be a non-empty string or finite number of at most {MAX_CHAT_CHART_LABEL_CHARS} characters"
                    ));
                }

                point
                    .get("y")
                    .and_then(Value::as_f64)
                    .filter(|value| value.is_finite())
                    .ok_or_else(|| format!("data[{index}].y must be a finite number"))?;
            }
            _ => unreachable!("chart_type is checked above"),
        }
    }

    if chart_type == "pie" && (!pie_total.is_finite() || pie_total <= 0.0) {
        return Err("pie chart values must have a positive total".to_string());
    }

    Ok(json!({ "status": "chart_ready" }))
}

pub fn tool_get_assets(db_path: &PathBuf, arguments: &Value) -> Result<Value, String> {
    let target = parse_target_currency(arguments);
    let assets = crate::assets::get_assets_db(db_path, Some(&target))?;
    serde_json::to_value(&assets).map_err(|e| e.to_string())
}

pub fn tool_get_asset_valuations(db_path: &PathBuf, arguments: &Value) -> Result<Value, String> {
    let asset_id = arguments
        .get("asset_id")
        .and_then(serde_json::Value::as_i64)
        .ok_or_else(|| "asset_id is required".to_string())? as i32;
    let valuations = crate::assets::get_valuations_db(db_path, asset_id)?;
    serde_json::to_value(&valuations).map_err(|e| e.to_string())
}

pub fn tool_get_total_assets_value(db_path: &PathBuf, arguments: &Value) -> Result<Value, String> {
    let target = parse_target_currency(arguments);
    let total = crate::assets::get_total_assets_value_db(db_path, Some(&target))?;
    Ok(json!({
        "target_currency": target,
        "total_value": total,
    }))
}

pub fn tool_get_goals(db_path: &PathBuf, arguments: &Value) -> Result<Value, String> {
    let target = parse_target_currency(arguments);
    let goals = crate::goals::get_goals_db(db_path, Some(&target))?;
    serde_json::to_value(&goals).map_err(|e| e.to_string())
}

pub fn tool_get_liabilities(db_path: &PathBuf, arguments: &Value) -> Result<Value, String> {
    let target = parse_target_currency(arguments);
    let liabilities = crate::liabilities::get_liabilities_db(db_path, Some(&target))?;
    serde_json::to_value(&liabilities).map_err(|e| e.to_string())
}

pub fn tool_get_liability_valuations(
    db_path: &PathBuf,
    arguments: &Value,
) -> Result<Value, String> {
    let liability_id = arguments
        .get("liability_id")
        .and_then(serde_json::Value::as_i64)
        .ok_or_else(|| "liability_id is required".to_string())? as i32;
    let valuations = crate::liabilities::get_liability_valuations_db(db_path, liability_id)?;
    serde_json::to_value(&valuations).map_err(|e| e.to_string())
}

pub fn tool_get_total_liabilities_value(
    db_path: &PathBuf,
    arguments: &Value,
) -> Result<Value, String> {
    let target = parse_target_currency(arguments);
    let total = crate::liabilities::get_total_liabilities_value_db(db_path, Some(&target))?;
    Ok(json!({
        "target_currency": target,
        "total_value": total,
    }))
}

/// Reads cached stock prices from the database (used when network quotes are unavailable).
pub fn get_cached_quotes_db(
    db_path: &PathBuf,
    tickers: &[String],
) -> Result<Vec<YahooQuote>, String> {
    if tickers.is_empty() {
        return Ok(Vec::new());
    }

    crate::db_locked!(db_path, {
        let conn = Connection::open(db_path).map_err(|e| e.to_string())?;
        let placeholders: String = tickers.iter().map(|_| "?").collect::<Vec<_>>().join(",");
        let query = format!(
            "SELECT ticker, price FROM stock_prices WHERE ticker COLLATE NOCASE IN ({placeholders})"
        );
        let mut stmt = conn.prepare(&query).map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map(rusqlite::params_from_iter(tickers.iter()), |row| {
                Ok(YahooQuote {
                    symbol: row.get(0)?,
                    price: row.get(1)?,
                    change_percent: 0.0,
                    currency: None,
                    quote_type: None,
                })
            })
            .map_err(|e| e.to_string())?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())
    })
}

async fn fetch_investment_quotes(
    client: &reqwest::Client,
    db_path: &PathBuf,
    tickers: Vec<String>,
) -> Result<Vec<YahooQuote>, String> {
    if tickers.is_empty() {
        return Ok(Vec::new());
    }

    match markets::get_stock_quotes_with_client_and_db(
        client.clone(),
        YAHOO_BASE_URL.to_string(),
        db_path,
        tickers.clone(),
    )
    .await
    {
        Ok(quotes) => Ok(quotes),
        Err(_) => get_cached_quotes_db(db_path, &tickers),
    }
}

fn market_values_to_json_map(market_values: HashMap<String, f64>) -> HashMap<String, Value> {
    market_values
        .into_iter()
        .map(|(k, v)| (k, json!(v)))
        .collect()
}

fn accounts_with_converted_balances(
    db_path: &PathBuf,
    target_currency: &str,
    fx_rates: &HashMap<String, f64>,
) -> Result<Vec<crate::models::Account>, String> {
    let summary = crate::accounts::get_accounts_summary_db(db_path, target_currency)?;
    let custom_rates = crate::utils::get_custom_rates_map(db_path)?;
    Ok(crate::utils::calculate_account_balances(
        summary.accounts,
        summary.raw_data,
        target_currency,
        fx_rates,
        &custom_rates,
    ))
}

/// Computes a net-worth snapshot using pre-fetched quotes (sync, testable without network).
pub fn compute_net_worth_snapshot_with_quotes(
    db_path: &PathBuf,
    target_currency: &str,
    quotes: &[YahooQuote],
) -> Result<Value, String> {
    let fx_rates: HashMap<String, f64> =
        quotes.iter().map(|q| (q.symbol.clone(), q.price)).collect();
    let accounts = accounts_with_converted_balances(db_path, target_currency, &fx_rates)?;
    let holdings = crate::transactions::get_account_holdings_db(db_path)?;
    let market_values_f64 = compute_account_holdings_market_values_logic(&holdings, quotes);
    let market_values_map = market_values_to_json_map(market_values_f64);

    let accounts_total = compute_net_worth_logic(&accounts, &market_values_map, None, None);
    let tracked_assets_total =
        crate::assets::get_total_assets_value_db(db_path, Some(target_currency))?;
    let tracked_liabilities_total =
        crate::liabilities::get_total_liabilities_value_db(db_path, Some(target_currency))?;

    let account_breakdown: Vec<Value> = accounts
        .iter()
        .map(|acc| {
            let market_value = market_values_map
                .get(&acc.id.to_string())
                .and_then(serde_json::Value::as_f64)
                .unwrap_or(0.0);
            let total = (acc.balance + market_value) * acc.exchange_rate;
            json!({
                "id": acc.id,
                "name": acc.name,
                "currency": acc.currency,
                "balance": acc.balance,
                "market_value": market_value,
                "exchange_rate": acc.exchange_rate,
                "total": total,
            })
        })
        .collect();

    let total_net_worth = accounts_total + tracked_assets_total - tracked_liabilities_total;

    Ok(json!({
        "target_currency": target_currency,
        "accounts": account_breakdown,
        "accounts_and_investments_total": accounts_total,
        "tracked_assets_total": tracked_assets_total,
        "tracked_liabilities_total": tracked_liabilities_total,
        "total_net_worth": total_net_worth,
    }))
}

pub fn tool_calculate(arguments: &Value) -> Result<Value, String> {
    let expression = arguments
        .get("expression")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "missing required argument: expression".to_string())?;
    let result = crate::core::calculator::evaluate(expression)?;
    Ok(json!({ "expression": expression, "result": result }))
}

pub async fn tool_get_net_worth(
    client: &reqwest::Client,
    db_path: &PathBuf,
    arguments: &Value,
) -> Result<Value, String> {
    let target = parse_target_currency(arguments);
    let tickers = crate::transactions::get_transaction_tickers_db(db_path)?;
    let quotes = fetch_investment_quotes(client, db_path, tickers).await?;
    compute_net_worth_snapshot_with_quotes(db_path, &target, &quotes)
}

pub async fn tool_get_portfolio_holdings(
    client: &reqwest::Client,
    db_path: &PathBuf,
    arguments: &Value,
) -> Result<Value, String> {
    let target = parse_target_currency(arguments);
    let holdings_result = crate::transactions::get_portfolio_holdings_db(db_path)?;
    let tickers: Vec<String> = holdings_result
        .current_holdings
        .iter()
        .map(|h| h.ticker.clone())
        .collect();
    let quotes = fetch_investment_quotes(client, db_path, tickers).await?;
    let enriched = merge_holdings_with_quotes_logic(&holdings_result.current_holdings, &quotes);
    let totals = compute_portfolio_totals_logic(&enriched);

    Ok(json!({
        "target_currency": target,
        "first_trade_date": holdings_result.first_trade_date,
        "holdings": enriched,
        "totals": totals,
    }))
}

/// Read custom exchange rates directly from the database.
pub fn get_exchange_rates_db(db_path: &PathBuf) -> Result<Vec<Value>, String> {
    crate::db_locked!(db_path, {
        let conn = Connection::open(db_path).map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare("SELECT currency, rate FROM custom_exchange_rates")
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |row| {
                let currency: String = row.get(0)?;
                let rate: f64 = row.get(1)?;
                Ok(json!({ "currency": currency, "rate": rate }))
            })
            .map_err(|e| e.to_string())?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())
    })
}

pub async fn execute_tool(
    client: &reqwest::Client,
    db_path: &PathBuf,
    tool_name: &str,
    arguments: &Value,
) -> Result<Value, String> {
    match tool_name {
        "get_accounts" => {
            let accounts = crate::accounts::get_accounts_db(db_path)?;
            serde_json::to_value(&accounts).map_err(|e| e.to_string())
        }
        "get_transactions" => tool_get_transactions(db_path, arguments),
        "summarize_transactions" => tool_summarize_transactions(db_path, arguments),
        "get_categories" => {
            let cats = crate::transactions::get_categories_db(db_path)?;
            serde_json::to_value(&cats).map_err(|e| e.to_string())
        }
        "get_payees" => {
            let payees = crate::transactions::get_payees_db(db_path)?;
            serde_json::to_value(&payees).map_err(|e| e.to_string())
        }
        "get_scheduled_transactions" => {
            let sched = crate::scheduled::get_scheduled_transactions_db(db_path)?;
            serde_json::to_value(&sched).map_err(|e| e.to_string())
        }
        "get_rules" => {
            let rules = crate::rules::get_rules_db(db_path)?;
            serde_json::to_value(&rules).map_err(|e| e.to_string())
        }
        "get_exchange_rates" => {
            let rates = get_exchange_rates_db(db_path)?;
            serde_json::to_value(&rates).map_err(|e| e.to_string())
        }
        "get_assets" => tool_get_assets(db_path, arguments),
        "get_asset_valuations" => tool_get_asset_valuations(db_path, arguments),
        "get_total_assets_value" => tool_get_total_assets_value(db_path, arguments),
        "get_goals" => tool_get_goals(db_path, arguments),
        "get_liabilities" => tool_get_liabilities(db_path, arguments),
        "get_liability_valuations" => tool_get_liability_valuations(db_path, arguments),
        "get_total_liabilities_value" => tool_get_total_liabilities_value(db_path, arguments),
        "get_portfolio_holdings" => tool_get_portfolio_holdings(client, db_path, arguments).await,
        "get_net_worth" => tool_get_net_worth(client, db_path, arguments).await,
        "calculate" => tool_calculate(arguments),
        "generate_chart" => tool_generate_chart(arguments),
        _ => Err(format!("Unknown tool: {tool_name}")),
    }
}
