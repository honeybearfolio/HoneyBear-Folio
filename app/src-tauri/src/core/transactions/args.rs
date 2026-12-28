#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateTransactionArgs {
    pub account_id: i32,
    pub date: String,
    /// Omitted or null payees are stored as an empty string.
    #[serde(
        default,
        deserialize_with = "crate::models::deserialize_string_or_empty"
    )]
    pub payee: String,
    pub notes: Option<String>,
    pub category: Option<String>,
    pub amount: f64,
    pub ticker: Option<String>,
    pub shares: Option<f64>,
    pub price_per_share: Option<f64>,
    pub fee: Option<f64>,
    pub currency: Option<String>,
}

/// One keyset page of the register, or the full match when `limit` is omitted.
///
/// The cursor is the last row's `(date, id)`. When the sort column is not
/// `date`, `cursor_sort` carries that column's value so the next page can
/// continue `ORDER BY <column>, id` without rereading earlier rows.
#[derive(Debug, Clone, Default)]
pub struct TransactionListQuery {
    pub account_id: Option<i32>,
    /// Skip transactions on archived accounts (`get_all_transactions`).
    pub exclude_archived: bool,
    pub search: Option<String>,
    /// Exact category match. The search text still matches category as a substring.
    pub category: Option<String>,
    pub limit: Option<i64>,
    pub cursor_date: Option<String>,
    pub cursor_id: Option<i32>,
    pub cursor_sort: Option<String>,
    pub sort_key: Option<String>,
    pub sort_dir: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct TransactionDateBounds {
    pub min_date: Option<String>,
    pub max_date: Option<String>,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateInvestmentTransactionArgs {
    pub account_id: i32,
    pub date: String,
    pub ticker: String,
    pub shares: f64,
    pub price_per_share: f64,
    pub fee: f64,
    pub is_buy: bool,
    pub currency: Option<String>,
    pub payee: Option<String>,
    pub notes: Option<String>,
    pub category: Option<String>,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateTransactionArgs {
    pub id: i32,
    pub account_id: i32,
    pub date: String,
    /// Omitted or null payees are stored as an empty string.
    #[serde(
        default,
        deserialize_with = "crate::models::deserialize_string_or_empty"
    )]
    pub payee: String,
    pub notes: Option<String>,
    pub category: Option<String>,
    pub amount: f64,
    pub currency: Option<String>,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInvestmentTransactionArgs {
    pub id: i32,
    pub account_id: i32,
    pub date: String,
    pub ticker: String,
    pub shares: f64,
    pub price_per_share: f64,
    pub fee: f64,
    pub is_buy: bool,
    pub notes: Option<String>,
    pub currency: Option<String>,
}
