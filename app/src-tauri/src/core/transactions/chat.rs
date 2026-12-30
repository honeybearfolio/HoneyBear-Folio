//! Chat lookups and cash-flow summaries over posted transactions.

use super::query::{read_transaction, TRANSACTION_COLUMNS};
use crate::models::Transaction;
use crate::money;
use rusqlite::{params, Connection};
use serde::Serialize;
use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::path::Path;

/// Hard cap on rows returned by the chat `get_transactions` tool.
pub const CHAT_TRANSACTION_LIMIT_MAX: i64 = 100;
/// Default number of grouped rows in `summarize_transactions`.
pub const CHAT_SUMMARY_GROUP_LIMIT_DEFAULT: i64 = 50;
/// Hard cap on grouped rows in `summarize_transactions`.
pub const CHAT_SUMMARY_GROUP_LIMIT_MAX: i64 = 100;

const UNCATEGORIZED: &str = "Uncategorized";
const UNKNOWN_PAYEE: &str = "Unknown";

/// Shared filters for chat transaction tools.
#[derive(Debug, Clone, Default)]
pub struct ChatTransactionFilter {
    pub account_id: Option<i64>,
    pub category: Option<String>,
    pub payee: Option<String>,
    pub start_date: Option<String>,
    pub end_date: Option<String>,
    pub kind: Option<String>,
}

/// Sort order for a chat transaction page.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum ChatTransactionSort {
    #[default]
    Newest,
    LargestAbs,
}

/// One page of chat transactions.
#[derive(Debug, Clone)]
pub struct ChatTransactionQuery {
    pub filter: ChatTransactionFilter,
    pub sort: ChatTransactionSort,
    pub limit: i64,
}

/// Envelope returned to the model so a full page is not mistaken for the ledger.
#[derive(Debug, Clone, Serialize)]
pub struct ChatTransactionPage {
    pub transactions: Vec<Transaction>,
    pub returned: usize,
    pub match_count: i64,
    pub truncated: bool,
    pub limit: i64,
}

/// How to break a cash-flow summary into groups.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ChatSummaryGroupBy {
    Category,
    Payee,
    Account,
    Month,
    Day,
    Kind,
}

/// Which signed amounts to keep after cash-flow classification.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum ChatSummaryFlow {
    #[default]
    All,
    Income,
    Expense,
}

/// Arguments for [`summarize_chat_transactions_db`].
#[derive(Debug, Clone)]
pub struct ChatSummaryQuery {
    pub filter: ChatTransactionFilter,
    pub flow: ChatSummaryFlow,
    pub group_by: Option<ChatSummaryGroupBy>,
    pub target_currency: String,
    pub include_transfers: bool,
    pub include_trades: bool,
    pub group_limit: i64,
}

#[derive(Debug, Clone, Serialize)]
pub struct ChatSummaryExcluded {
    pub transfers: i64,
    pub trades: i64,
}

#[derive(Debug, Clone, Serialize)]
pub struct ChatSummaryGroup {
    pub key: String,
    pub count: i64,
    pub income: f64,
    pub expenses: f64,
    pub net: f64,
}

/// Totals computed from every matching row, not from a 100-row page.
#[derive(Debug, Clone, Serialize)]
pub struct ChatTransactionSummary {
    pub target_currency: String,
    pub start_date: Option<String>,
    pub end_date: Option<String>,
    pub transaction_count: i64,
    pub income: f64,
    pub expenses: f64,
    pub net: f64,
    pub excluded: ChatSummaryExcluded,
    pub unconverted_currencies: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub group_by: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub groups: Option<Vec<ChatSummaryGroup>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub groups_truncated: Option<bool>,
}

struct ChatLedgerRow {
    account_id: i32,
    account_name: String,
    account_currency: Option<String>,
    date: String,
    payee: String,
    category: Option<String>,
    amount: f64,
    ticker: Option<String>,
    shares: Option<f64>,
    kind: crate::models::TransactionKind,
}

impl ChatLedgerRow {
    fn as_transaction(&self) -> Transaction {
        Transaction {
            account_id: self.account_id,
            date: self.date.clone(),
            payee: self.payee.clone(),
            category: self.category.clone(),
            amount: self.amount,
            ticker: self.ticker.clone(),
            shares: self.shares,
            kind: self.kind,
            ..Transaction::default()
        }
    }
}

#[derive(Default)]
struct Totals {
    count: i64,
    income: f64,
    expenses: f64,
}

impl Totals {
    fn add(&mut self, converted: f64) {
        self.count += 1;
        if converted > 0.0 {
            self.income += converted;
        } else {
            self.expenses += converted.abs();
        }
    }

    fn net(&self) -> f64 {
        self.income - self.expenses
    }
}

struct FxBook {
    daily: HashMap<String, Vec<(String, f64)>>,
    latest: HashMap<String, f64>,
    custom: HashMap<String, f64>,
}

/// Clamp a requested chat page size to `0..=CHAT_TRANSACTION_LIMIT_MAX`.
#[must_use]
pub fn clamp_chat_transaction_limit(limit: i64) -> i64 {
    limit.clamp(0, CHAT_TRANSACTION_LIMIT_MAX)
}

/// Clamp a requested group cap to `0..=CHAT_SUMMARY_GROUP_LIMIT_MAX`.
#[must_use]
pub fn clamp_chat_summary_group_limit(limit: i64) -> i64 {
    limit.clamp(0, CHAT_SUMMARY_GROUP_LIMIT_MAX)
}

/// Parse a ledger `kind` filter. Empty values are treated as omitted.
pub fn parse_chat_kind(value: Option<&str>) -> Result<Option<String>, String> {
    let Some(raw) = value.map(str::trim).filter(|text| !text.is_empty()) else {
        return Ok(None);
    };
    let kind = raw.to_ascii_lowercase();
    match kind.as_str() {
        "regular" | "transfer" | "buy" | "sell" => Ok(Some(kind)),
        _ => Err(format!(
            "kind must be regular, transfer, buy, or sell, got {raw}"
        )),
    }
}

const CHAT_FILTER_SQL: &str = "t.account_id NOT IN (SELECT id FROM accounts WHERE archived = 1)
                   AND (?1 IS NULL OR t.account_id = ?1)
                   AND (?2 IS NULL OR rust_lower(t.category) = ?2)
                   AND (?3 IS NULL OR INSTR(rust_lower(t.payee), ?3) > 0)
                   AND (?4 IS NULL OR t.date >= ?4)
                   AND (?5 IS NULL OR t.date <= ?5)
                   AND (?6 IS NULL OR t.kind = ?6)";

struct FilterParams<'a> {
    account_id: Option<i64>,
    category: Option<&'a str>,
    payee: Option<&'a str>,
    start_date: Option<&'a str>,
    end_date: Option<&'a str>,
    kind: Option<&'a str>,
}

fn filter_params(filter: &ChatTransactionFilter) -> FilterParams<'_> {
    FilterParams {
        account_id: filter.account_id,
        category: filter.category.as_deref(),
        payee: filter.payee.as_deref(),
        start_date: filter.start_date.as_deref(),
        end_date: filter.end_date.as_deref(),
        kind: filter.kind.as_deref(),
    }
}

/// Queries active-account transactions for the chat lookup tool.
pub fn query_chat_transactions_db(
    db_path: &Path,
    query: &ChatTransactionQuery,
) -> Result<ChatTransactionPage, String> {
    let limit = clamp_chat_transaction_limit(query.limit);
    crate::db_locked!(db_path, {
        let conn = crate::db_init::open_db(db_path)?;
        let bound = filter_params(&query.filter);
        let match_count: i64 = conn
            .query_row(
                &format!("SELECT COUNT(*) FROM transactions t WHERE {CHAT_FILTER_SQL}"),
                params![
                    bound.account_id,
                    bound.category,
                    bound.payee,
                    bound.start_date,
                    bound.end_date,
                    bound.kind
                ],
                |row| row.get(0),
            )
            .map_err(|e| e.to_string())?;

        let order_sql = match query.sort {
            ChatTransactionSort::Newest => "t.date DESC, t.id DESC",
            ChatTransactionSort::LargestAbs => "ABS(t.amount_e4) DESC, t.date DESC, t.id DESC",
        };
        let mut stmt = conn
            .prepare(&format!(
                "SELECT {TRANSACTION_COLUMNS}
                 FROM transactions t
                 WHERE {CHAT_FILTER_SQL}
                 ORDER BY {order_sql} LIMIT ?7"
            ))
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map(
                params![
                    bound.account_id,
                    bound.category,
                    bound.payee,
                    bound.start_date,
                    bound.end_date,
                    bound.kind,
                    limit
                ],
                read_transaction,
            )
            .map_err(|e| e.to_string())?;
        let transactions = rows
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?;
        let returned = transactions.len();
        Ok(ChatTransactionPage {
            truncated: match_count > returned as i64,
            transactions,
            returned,
            match_count,
            limit,
        })
    })
}

fn load_summary_rows(
    conn: &Connection,
    filter: &ChatTransactionFilter,
) -> Result<Vec<ChatLedgerRow>, String> {
    let bound = filter_params(filter);
    let mut stmt = conn
        .prepare(&format!(
            "SELECT t.account_id, a.name, a.currency, t.date, t.payee, t.category,
                    t.amount_e4, t.ticker, t.shares, t.kind
             FROM transactions t
             JOIN accounts a ON a.id = t.account_id
             WHERE {CHAT_FILTER_SQL}
             ORDER BY t.date ASC, t.id ASC"
        ))
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(
            params![
                bound.account_id,
                bound.category,
                bound.payee,
                bound.start_date,
                bound.end_date,
                bound.kind
            ],
            |row| {
                Ok(ChatLedgerRow {
                    account_id: row.get(0)?,
                    account_name: row.get(1)?,
                    account_currency: row.get(2)?,
                    date: row.get(3)?,
                    payee: row.get(4)?,
                    category: row.get(5)?,
                    amount: money::get(row, 6)?,
                    ticker: row.get(7)?,
                    shares: row.get(8)?,
                    kind: row.get(9)?,
                })
            },
        )
        .map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())
}

fn load_custom_rates(conn: &Connection) -> Result<HashMap<String, f64>, String> {
    let mut stmt = conn
        .prepare("SELECT currency, rate FROM custom_exchange_rates")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, f64>(1)?))
        })
        .map_err(|e| e.to_string())?;
    let mut map = HashMap::new();
    for row in rows {
        let (currency, rate) = row.map_err(|e| e.to_string())?;
        map.insert(currency, rate);
    }
    Ok(map)
}

fn placeholders(count: usize) -> String {
    std::iter::repeat_n("?", count)
        .collect::<Vec<_>>()
        .join(",")
}

fn load_fx_book(
    conn: &Connection,
    currencies: &BTreeSet<String>,
    target: &str,
) -> Result<FxBook, String> {
    let mut tickers = BTreeSet::new();
    for currency in currencies {
        if currency != target {
            tickers.insert(format!("{currency}{target}=X"));
        }
        if currency != "USD" {
            tickers.insert(format!("{currency}USD=X"));
        }
    }
    if target != "USD" {
        tickers.insert(format!("{target}USD=X"));
    }

    let mut daily: HashMap<String, Vec<(String, f64)>> = HashMap::new();
    let mut latest: HashMap<String, f64> = HashMap::new();
    if !tickers.is_empty() {
        let ticker_list: Vec<&String> = tickers.iter().collect();
        for chunk in ticker_list.chunks(400) {
            let sql = format!(
                "SELECT ticker, date, price FROM daily_stock_prices WHERE ticker IN ({}) ORDER BY ticker, date",
                placeholders(chunk.len())
            );
            let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
            let params: Vec<&dyn rusqlite::types::ToSql> = chunk
                .iter()
                .map(|ticker| *ticker as &dyn rusqlite::types::ToSql)
                .collect();
            let rows = stmt
                .query_map(rusqlite::params_from_iter(params), |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, f64>(2)?,
                    ))
                })
                .map_err(|e| e.to_string())?;
            for row in rows {
                let (ticker, date, price) = row.map_err(|e| e.to_string())?;
                daily.entry(ticker).or_default().push((date, price));
            }

            let latest_sql = format!(
                "SELECT ticker, price FROM stock_prices WHERE ticker IN ({})",
                placeholders(chunk.len())
            );
            let mut latest_stmt = conn.prepare(&latest_sql).map_err(|e| e.to_string())?;
            let latest_params: Vec<&dyn rusqlite::types::ToSql> = chunk
                .iter()
                .map(|ticker| *ticker as &dyn rusqlite::types::ToSql)
                .collect();
            let latest_rows = latest_stmt
                .query_map(rusqlite::params_from_iter(latest_params), |row| {
                    Ok((row.get::<_, String>(0)?, row.get::<_, f64>(1)?))
                })
                .map_err(|e| e.to_string())?;
            for row in latest_rows {
                let (ticker, price) = row.map_err(|e| e.to_string())?;
                latest.insert(ticker, price);
            }
        }
    }

    Ok(FxBook {
        daily,
        latest,
        custom: load_custom_rates(conn)?,
    })
}

fn daily_price(book: &FxBook, ticker: &str, date: &str) -> Option<f64> {
    let list = book.daily.get(ticker)?;
    match list.binary_search_by(|(probe, _)| probe.as_str().cmp(date)) {
        Ok(index) => Some(list[index].1),
        Err(0) => None,
        Err(index) => Some(list[index - 1].1),
    }
    .filter(|price| price.abs() > f64::EPSILON)
}

fn latest_price(book: &FxBook, ticker: &str) -> Option<f64> {
    book.latest
        .get(ticker)
        .copied()
        .filter(|price| price.abs() > f64::EPSILON)
}

fn pair_rate(book: &FxBook, from: &str, to: &str, date: &str) -> Option<f64> {
    let ticker = format!("{from}{to}=X");
    daily_price(book, &ticker, date).or_else(|| latest_price(book, &ticker))
}

fn rate_to_usd(book: &FxBook, currency: &str, date: &str) -> Option<f64> {
    if currency == "USD" {
        return Some(1.0);
    }
    if let Some(rate) = book
        .custom
        .get(currency)
        .copied()
        .filter(|rate| *rate > 0.0)
    {
        return Some(rate);
    }
    pair_rate(book, currency, "USD", date)
}

fn conversion_rate(book: &FxBook, from: &str, to: &str, date: &str) -> Option<f64> {
    if from == to {
        return Some(1.0);
    }
    if let Some(rate) = pair_rate(book, from, to, date) {
        return Some(rate);
    }
    let from_usd = rate_to_usd(book, from, date)?;
    let to_usd = rate_to_usd(book, to, date)?;
    if to_usd.abs() <= f64::EPSILON {
        return None;
    }
    Some(from_usd / to_usd)
}

fn currency_of(value: Option<&str>, fallback: &str) -> String {
    match value {
        Some(text) if !text.is_empty() => text.to_string(),
        _ => fallback.to_string(),
    }
}

fn group_key(row: &ChatLedgerRow, group_by: ChatSummaryGroupBy) -> String {
    match group_by {
        ChatSummaryGroupBy::Category => row
            .category
            .as_deref()
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .unwrap_or(UNCATEGORIZED)
            .to_string(),
        ChatSummaryGroupBy::Payee => {
            let payee = row.payee.trim();
            if payee.is_empty() {
                UNKNOWN_PAYEE.to_string()
            } else {
                payee.to_string()
            }
        }
        ChatSummaryGroupBy::Account => row.account_name.clone(),
        ChatSummaryGroupBy::Month => row.date.chars().take(7).collect(),
        ChatSummaryGroupBy::Day => row.date.clone(),
        ChatSummaryGroupBy::Kind => match row.kind {
            crate::models::TransactionKind::Regular => "regular".to_string(),
            crate::models::TransactionKind::Transfer => "transfer".to_string(),
            crate::models::TransactionKind::Buy => "buy".to_string(),
            crate::models::TransactionKind::Sell => "sell".to_string(),
        },
    }
}

fn group_by_name(group_by: ChatSummaryGroupBy) -> &'static str {
    match group_by {
        ChatSummaryGroupBy::Category => "category",
        ChatSummaryGroupBy::Payee => "payee",
        ChatSummaryGroupBy::Account => "account",
        ChatSummaryGroupBy::Month => "month",
        ChatSummaryGroupBy::Day => "day",
        ChatSummaryGroupBy::Kind => "kind",
    }
}

fn include_row(
    row: &ChatLedgerRow,
    include_transfers: bool,
    include_trades: bool,
    excluded: &mut ChatSummaryExcluded,
) -> bool {
    let tx = row.as_transaction();
    if tx.is_transfer() {
        if include_transfers {
            return true;
        }
        excluded.transfers += 1;
        return false;
    }
    if tx.is_trade() {
        if include_trades {
            return true;
        }
        excluded.trades += 1;
        return false;
    }
    true
}

fn keep_flow(converted: f64, flow: ChatSummaryFlow) -> bool {
    match flow {
        ChatSummaryFlow::All => true,
        ChatSummaryFlow::Income => converted > 0.0,
        ChatSummaryFlow::Expense => converted < 0.0,
    }
}

fn sort_groups(groups: &mut [ChatSummaryGroup], flow: ChatSummaryFlow) {
    groups.sort_by(|left, right| {
        let left_rank = match flow {
            ChatSummaryFlow::Income => left.income,
            ChatSummaryFlow::Expense => left.expenses,
            ChatSummaryFlow::All => left.net.abs(),
        };
        let right_rank = match flow {
            ChatSummaryFlow::Income => right.income,
            ChatSummaryFlow::Expense => right.expenses,
            ChatSummaryFlow::All => right.net.abs(),
        };
        right_rank
            .partial_cmp(&left_rank)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| left.key.cmp(&right.key))
    });
}

/// Aggregate matching posted transactions into cash-flow totals.
pub fn summarize_chat_transactions_db(
    db_path: &Path,
    query: &ChatSummaryQuery,
) -> Result<ChatTransactionSummary, String> {
    let target = if query.target_currency.trim().is_empty() {
        "USD".to_string()
    } else {
        query.target_currency.trim().to_string()
    };
    let mut include_transfers = query.include_transfers;
    let mut include_trades = query.include_trades;
    match query.filter.kind.as_deref() {
        Some("transfer") => include_transfers = true,
        Some("buy" | "sell") => include_trades = true,
        _ => {}
    }

    crate::db_locked!(db_path, {
        let conn = crate::db_init::open_db(db_path)?;
        let rows = load_summary_rows(&conn, &query.filter)?;
        let currencies: BTreeSet<String> = rows
            .iter()
            .map(|row| currency_of(row.account_currency.as_deref(), &target))
            .collect();
        let book = load_fx_book(&conn, &currencies, &target)?;

        let mut totals = Totals::default();
        let mut excluded = ChatSummaryExcluded {
            transfers: 0,
            trades: 0,
        };
        let mut unconverted = BTreeSet::new();
        let mut grouped: BTreeMap<String, Totals> = BTreeMap::new();

        for row in &rows {
            if !include_row(row, include_transfers, include_trades, &mut excluded) {
                continue;
            }
            let currency = currency_of(row.account_currency.as_deref(), &target);
            let rate = if let Some(rate) = conversion_rate(&book, &currency, &target, &row.date) {
                rate
            } else {
                unconverted.insert(currency);
                1.0
            };
            let converted = row.amount * rate;
            if !keep_flow(converted, query.flow) {
                continue;
            }
            totals.add(converted);
            if let Some(group_by) = query.group_by {
                grouped
                    .entry(group_key(row, group_by))
                    .or_default()
                    .add(converted);
            }
        }

        let (groups, groups_truncated, group_by) = if let Some(group_by) = query.group_by {
            let mut groups: Vec<ChatSummaryGroup> = grouped
                .into_iter()
                .map(|(key, totals)| ChatSummaryGroup {
                    key,
                    count: totals.count,
                    income: totals.income,
                    expenses: totals.expenses,
                    net: totals.net(),
                })
                .collect();
            sort_groups(&mut groups, query.flow);
            let limit = clamp_chat_summary_group_limit(query.group_limit) as usize;
            let truncated = groups.len() > limit;
            groups.truncate(limit);
            (
                Some(groups),
                Some(truncated),
                Some(group_by_name(group_by).to_string()),
            )
        } else {
            (None, None, None)
        };

        Ok(ChatTransactionSummary {
            target_currency: target,
            start_date: query.filter.start_date.clone(),
            end_date: query.filter.end_date.clone(),
            transaction_count: totals.count,
            income: totals.income,
            expenses: totals.expenses,
            net: totals.net(),
            excluded,
            unconverted_currencies: unconverted.into_iter().collect(),
            group_by,
            groups,
            groups_truncated,
        })
    })
}
