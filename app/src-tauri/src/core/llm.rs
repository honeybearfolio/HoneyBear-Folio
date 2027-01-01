use crate::db_init;
use crate::AppSettings;
use chrono::Utc;
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::AppHandle;

// Global set of conversation IDs that should be cancelled.
static CANCELLED: std::sync::LazyLock<Mutex<HashSet<i64>>> =
    std::sync::LazyLock::new(|| Mutex::new(HashSet::new()));

// ── Models ──────────────────────────────────────────────────────────

#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct LlmSettings {
    pub url: String,
    pub model: String,
    pub api_key: Option<String>,
    /// Manual override in tokens; `None` = auto-detect from the server when chatting.
    pub context_window: Option<u32>,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct OllamaModel {
    pub name: String,
    pub size: Option<u64>,
    pub modified_at: Option<String>,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct Conversation {
    pub id: i64,
    pub title: String,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct ChatMessage {
    pub id: i64,
    pub conversation_id: i64,
    pub role: String,
    pub content: Option<String>,
    pub tool_calls: Option<String>,
    pub tool_call_id: Option<String>,
    pub created_at: String,
    pub thinking: Option<String>,
}

// ── Settings Commands ───────────────────────────────────────────────

pub(crate) fn default_llm_url() -> String {
    "http://localhost:11434/v1".to_string()
}

pub(crate) fn current_llm_settings(settings: &AppSettings) -> Result<LlmSettings, String> {
    if settings.llm_url.is_none() {
        if let Some(provider) = settings.llm_provider.as_deref() {
            if !matches!(provider, "ollama" | "openai-compatible") {
                return Err(format!("Unsupported legacy LLM provider: {provider}"));
            }
        }
    }

    let (url, model) = if let Some(url) = &settings.llm_url {
        (url.clone(), settings.llm_model.clone().unwrap_or_default())
    } else if settings.llm_provider.as_deref() == Some("openai-compatible") {
        (
            settings
                .openai_compatible_url
                .clone()
                .or_else(|| settings.ollama_url.clone())
                .unwrap_or_else(default_llm_url),
            settings
                .openai_compatible_model
                .clone()
                .or_else(|| settings.ollama_model.clone())
                .unwrap_or_default(),
        )
    } else {
        let legacy_url = settings
            .ollama_url
            .as_deref()
            .unwrap_or("http://localhost:11434");
        let mut url = validate_ollama_base_url(legacy_url)?;
        url.set_path("/v1");
        (
            url.to_string(),
            settings.ollama_model.clone().unwrap_or_default(),
        )
    };

    let api_key = if settings.llm_url.is_some()
        || settings.llm_provider.as_deref() == Some("openai-compatible")
    {
        settings.llm_api_key.clone()
    } else {
        None
    };

    Ok(LlmSettings {
        url,
        model,
        api_key,
        context_window: super::llm_context::context_window_override(settings),
    })
}

pub(crate) fn validate_ollama_base_url(base_url: &str) -> Result<reqwest::Url, String> {
    let trimmed = base_url.trim();
    if trimmed.is_empty() {
        return Err("Ollama URL cannot be empty.".to_string());
    }

    let parsed = reqwest::Url::parse(trimmed).map_err(|_| {
        "Invalid Ollama URL. Please provide a valid absolute URL (for example: http://localhost:11434)."
            .to_string()
    })?;

    if !matches!(parsed.scheme(), "http" | "https") {
        return Err(
            "Invalid Ollama URL scheme. Only http:// or https:// URLs are allowed.".to_string(),
        );
    }

    if parsed.host_str().is_none() {
        return Err("Invalid Ollama URL host.".to_string());
    }

    if !matches!(parsed.path(), "" | "/")
        || parsed.query().is_some()
        || parsed.fragment().is_some()
        || !parsed.username().is_empty()
        || parsed.password().is_some()
    {
        return Err(
            "Invalid Ollama URL. Provide only the server base URL (for example: http://localhost:11434)."
                .to_string(),
        );
    }

    Ok(parsed)
}

pub(crate) fn validate_openai_base_url(base_url: &str) -> Result<reqwest::Url, String> {
    let trimmed = base_url.trim();
    if trimmed.is_empty() {
        return Err("LLM URL cannot be empty.".to_string());
    }

    let parsed = reqwest::Url::parse(trimmed).map_err(|_| {
        "Invalid LLM URL. Please provide a valid absolute URL (for example: http://localhost:1234/v1)."
            .to_string()
    })?;

    if !matches!(parsed.scheme(), "http" | "https") {
        return Err(
            "Invalid LLM URL scheme. Only http:// or https:// URLs are allowed.".to_string(),
        );
    }

    if parsed.host_str().is_none() {
        return Err("Invalid LLM URL host.".to_string());
    }

    if parsed.query().is_some()
        || parsed.fragment().is_some()
        || !parsed.username().is_empty()
        || parsed.password().is_some()
    {
        return Err(
            "Invalid LLM URL. Do not include credentials, a query, or a fragment.".to_string(),
        );
    }

    Ok(parsed)
}

pub(crate) fn openai_api_url(base_url: &str, endpoint: &str) -> Result<String, String> {
    let mut parsed = validate_openai_base_url(base_url)?;
    let path = format!("{}{}", parsed.path().trim_end_matches('/'), endpoint);
    parsed.set_path(&path);
    Ok(parsed.to_string())
}

/// Retrieves the current LLM server URL, model, and API key settings.
#[tauri::command]
pub fn get_llm_settings(app_handle: AppHandle) -> Result<LlmSettings, String> {
    let settings = db_init::read_settings(&app_handle)?;
    current_llm_settings(&settings)
}

/// Applies LLM settings fields onto persisted app settings (shared by the Tauri command and tests).
pub(crate) fn merge_llm_settings(
    settings: &mut AppSettings,
    url: Option<String>,
    model: Option<String>,
    api_key: Option<String>,
    context_window: Option<u32>,
    context_window_auto: Option<bool>,
) -> Result<(), String> {
    let current = current_llm_settings(settings)?;
    let configured_url = url.unwrap_or(current.url);
    settings.llm_url = Some(validate_openai_base_url(&configured_url)?.to_string());
    if let Some(model) = model {
        settings.llm_model = Some(model);
    } else if settings.llm_model.is_none() {
        settings.llm_model = Some(current.model);
    }
    if let Some(key) = api_key {
        let trimmed = key.trim();
        settings.llm_api_key = (!trimmed.is_empty()).then(|| trimmed.to_string());
    }
    if context_window_auto == Some(true) {
        settings.llm_context_window = None;
    } else if let Some(window) = context_window {
        if !(2048..=2_000_000).contains(&window) {
            return Err("Context window must be between 2048 and 2000000 tokens.".to_string());
        }
        settings.llm_context_window = Some(window);
    }
    Ok(())
}

/// Sets and validates the OpenAI-compatible server URL, model, and API key.
#[tauri::command]
pub fn set_llm_settings(
    app_handle: AppHandle,
    url: Option<String>,
    model: Option<String>,
    api_key: Option<String>,
    context_window: Option<u32>,
    context_window_auto: Option<bool>,
) -> Result<(), String> {
    let mut settings = db_init::read_settings(&app_handle)?;
    merge_llm_settings(
        &mut settings,
        url,
        model,
        api_key,
        context_window,
        context_window_auto,
    )?;
    db_init::write_settings(&app_handle, &settings)?;
    Ok(())
}

/// Returns the context window the server reports for the configured model (ignores manual override).
pub(crate) async fn detect_llm_context_window_from_config(
    config: &LlmSettings,
) -> Result<u32, String> {
    if config.model.is_empty() {
        return Err("No LLM model configured.".to_string());
    }
    let client = reqwest::Client::new();
    super::llm_context::detect_context_window_from_api(
        &client,
        &config.url,
        config.api_key.as_deref(),
        &config.model,
    )
    .await
    .ok_or_else(|| {
        "Could not detect context window from the server. Set it manually in Settings if needed."
            .to_string()
    })
}

/// Returns the context window the server reports for the configured model (ignores manual override).
#[tauri::command]
pub async fn detect_llm_context_window(app_handle: AppHandle) -> Result<u32, String> {
    let settings = db_init::read_settings(&app_handle)?;
    let config = current_llm_settings(&settings)?;
    detect_llm_context_window_from_config(&config).await
}

pub(crate) async fn fetch_openai_models(
    base_url: &str,
    api_key: Option<&str>,
) -> Result<Vec<OllamaModel>, String> {
    let url = openai_api_url(base_url, "/models")?;
    let client = reqwest::Client::new();
    let mut request = client.get(&url);
    if let Some(key) = api_key.filter(|key| !key.is_empty()) {
        request = request.bearer_auth(key);
    }
    let response = request
        .send()
        .await
        .map_err(|e| format!("Failed to connect to the LLM server: {e}"))?;

    if !response.status().is_success() {
        let status = response.status();
        let text = response.text().await.unwrap_or_default();
        return Err(format!("LLM server returned {status}: {text}"));
    }

    let body: Value = response
        .json()
        .await
        .map_err(|e| format!("Invalid response from the LLM server: {e}"))?;
    Ok(parse_openai_models(&body))
}

pub(crate) fn parse_openai_models(body: &Value) -> Vec<OllamaModel> {
    let Some(models) = body["data"].as_array() else {
        return Vec::new();
    };
    models
        .iter()
        .filter_map(|model| {
            model["id"].as_str().map(|name| OllamaModel {
                name: name.to_string(),
                size: None,
                modified_at: None,
            })
        })
        .collect()
}

/// Backward-compatible command alias for fetching configured LLM models.
#[tauri::command]
pub async fn list_ollama_models(app_handle: AppHandle) -> Result<Vec<OllamaModel>, String> {
    list_llm_models(app_handle).await
}

/// Backward-compatible command alias for checking the configured LLM provider.
#[tauri::command]
pub async fn check_ollama_connection(app_handle: AppHandle) -> Result<bool, String> {
    check_llm_connection(app_handle).await
}

/// Fetches models from the configured LLM provider.
#[tauri::command]
pub async fn list_llm_models(app_handle: AppHandle) -> Result<Vec<OllamaModel>, String> {
    let settings = db_init::read_settings(&app_handle)?;
    let config = current_llm_settings(&settings)?;
    fetch_openai_models(&config.url, config.api_key.as_deref()).await
}

/// Checks whether the configured LLM provider is reachable.
#[tauri::command]
pub async fn check_llm_connection(app_handle: AppHandle) -> Result<bool, String> {
    let settings = db_init::read_settings(&app_handle)?;
    let config = current_llm_settings(&settings)?;
    Ok(fetch_openai_models(&config.url, config.api_key.as_deref())
        .await
        .is_ok())
}

// ── Conversation CRUD ───────────────────────────────────────────────

/// Retrieves all chat conversations.
#[tauri::command]
pub fn get_conversations(app_handle: AppHandle) -> Result<Vec<Conversation>, String> {
    let db_path = db_init::get_db_path(&app_handle)?;
    get_conversations_db(&db_path)
}

/// Queries all conversations from the database, ordered by most recent first.
pub fn get_conversations_db(db_path: &Path) -> Result<Vec<Conversation>, String> {
    crate::db_locked!(db_path, {
        let conn = Connection::open(db_path).map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare(
                "SELECT id, title, created_at, updated_at FROM chat_conversations ORDER BY updated_at DESC",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |row| {
                Ok(Conversation {
                    id: row.get(0)?,
                    title: row.get(1)?,
                    created_at: row.get(2)?,
                    updated_at: row.get(3)?,
                })
            })
            .map_err(|e| e.to_string())?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())
    })
}

/// Creates a new chat conversation with the given title.
#[tauri::command]
pub fn create_conversation(app_handle: AppHandle, title: String) -> Result<Conversation, String> {
    let db_path = db_init::get_db_path(&app_handle)?;
    create_conversation_db(&db_path, title)
}

/// Inserts a new conversation into the database and returns it.
pub fn create_conversation_db(db_path: &Path, title: String) -> Result<Conversation, String> {
    crate::db_locked!(db_path, {
        let conn = Connection::open(db_path).map_err(|e| e.to_string())?;
        let now = Utc::now().to_rfc3339();
        conn.execute(
            "INSERT INTO chat_conversations (title, created_at, updated_at) VALUES (?1, ?2, ?3)",
            params![title, now, now],
        )
        .map_err(|e| e.to_string())?;
        let id = conn.last_insert_rowid();
        Ok(Conversation {
            id,
            title,
            created_at: now.clone(),
            updated_at: now,
        })
    })
}

/// Deletes a conversation and all its associated messages.
#[tauri::command]
pub fn delete_conversation(app_handle: AppHandle, conversation_id: i64) -> Result<(), String> {
    let db_path = db_init::get_db_path(&app_handle)?;
    delete_conversation_db(&db_path, conversation_id)
}

/// Deletes a conversation and all its associated messages from the database.
pub fn delete_conversation_db(db_path: &Path, conversation_id: i64) -> Result<(), String> {
    crate::db_locked!(db_path, {
        let conn = Connection::open(db_path).map_err(|e| e.to_string())?;
        conn.execute("PRAGMA foreign_keys = ON", [])
            .map_err(|e| e.to_string())?;
        conn.execute(
            "DELETE FROM chat_conversations WHERE id = ?1",
            params![conversation_id],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    })
}

/// Updates the title of an existing conversation.
#[tauri::command]
pub fn rename_conversation(
    app_handle: AppHandle,
    conversation_id: i64,
    title: String,
) -> Result<(), String> {
    let db_path = db_init::get_db_path(&app_handle)?;
    rename_conversation_db(&db_path, conversation_id, title)
}

/// Updates the title of an existing conversation in the database.
pub fn rename_conversation_db(
    db_path: &Path,
    conversation_id: i64,
    title: String,
) -> Result<(), String> {
    crate::db_locked!(db_path, {
        let conn = Connection::open(db_path).map_err(|e| e.to_string())?;
        let now = Utc::now().to_rfc3339();
        conn.execute(
            "UPDATE chat_conversations SET title = ?1, updated_at = ?2 WHERE id = ?3",
            params![title, now, conversation_id],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    })
}

/// Fetches all messages for a given conversation.
#[tauri::command]
pub fn get_conversation_messages(
    app_handle: AppHandle,
    conversation_id: i64,
) -> Result<Vec<ChatMessage>, String> {
    let db_path = db_init::get_db_path(&app_handle)?;
    get_conversation_messages_db(&db_path, conversation_id)
}

/// Queries all messages for a conversation from the database, ordered chronologically.
pub fn get_conversation_messages_db(
    db_path: &Path,
    conversation_id: i64,
) -> Result<Vec<ChatMessage>, String> {
    crate::db_locked!(db_path, {
        let conn = Connection::open(db_path).map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare(
                "SELECT id, conversation_id, role, content, tool_calls, tool_call_id, created_at, thinking
                 FROM chat_messages WHERE conversation_id = ?1 ORDER BY id ASC",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map(params![conversation_id], |row| {
                Ok(ChatMessage {
                    id: row.get(0)?,
                    conversation_id: row.get(1)?,
                    role: row.get(2)?,
                    content: row.get(3)?,
                    tool_calls: row.get(4)?,
                    tool_call_id: row.get(5)?,
                    created_at: row.get(6)?,
                    thinking: row.get(7)?,
                })
            })
            .map_err(|e| e.to_string())?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())
    })
}

pub(crate) fn save_message_db(
    db_path: &Path,
    conversation_id: i64,
    role: &str,
    content: Option<&str>,
    tool_calls: Option<&str>,
    tool_call_id: Option<&str>,
    thinking: Option<&str>,
) -> Result<i64, String> {
    crate::db_locked!(db_path, {
        let conn = Connection::open(db_path).map_err(|e| e.to_string())?;
        let now = Utc::now().to_rfc3339();
        conn.execute(
            "INSERT INTO chat_messages (conversation_id, role, content, tool_calls, tool_call_id, thinking, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![conversation_id, role, content, tool_calls, tool_call_id, thinking, now],
        )
        .map_err(|e| e.to_string())?;
        let id = conn.last_insert_rowid();
        // Touch conversation updated_at
        conn.execute(
            "UPDATE chat_conversations SET updated_at = ?1 WHERE id = ?2",
            params![now, conversation_id],
        )
        .map_err(|e| e.to_string())?;
        Ok(id)
    })
}

/// Deletes all conversations and their messages from the database.
#[tauri::command]
pub fn delete_all_conversations(app_handle: AppHandle) -> Result<(), String> {
    let db_path = db_init::get_db_path(&app_handle)?;
    delete_all_conversations_db(&db_path)
}

/// Deletes all conversations and their messages from the database.
pub fn delete_all_conversations_db(db_path: &Path) -> Result<(), String> {
    crate::db_locked!(db_path, {
        let conn = Connection::open(db_path).map_err(|e| e.to_string())?;
        conn.execute("PRAGMA foreign_keys = ON", [])
            .map_err(|e| e.to_string())?;
        conn.execute("DELETE FROM chat_conversations", [])
            .map_err(|e| e.to_string())?;
        Ok(())
    })
}

// ── Tool Definitions ────────────────────────────────────────────────

pub(crate) fn build_tool_definitions() -> Vec<Value> {
    vec![
        json!({
            "type": "function",
            "function": {
                "name": "get_accounts",
                "description": "List every bank, cash, and brokerage account: id, name, currency, and cash balance. The balance is cash only, not the market value of investments. This is the complete account list, not a 100-row sample. Use get_portfolio_holdings for positions and get_net_worth for total wealth.",
                "parameters": {
                    "type": "object",
                    "properties": {},
                    "required": []
                }
            }
        }),
        json!({
            "type": "function",
            "function": {
                "name": "get_transactions",
                "description": "List individual posted transactions for inspection. Returns an envelope: transactions, returned, match_count, truncated, and limit. At most `limit` rows; when `limit` is omitted the maximum is 100. There is no offset, cursor, or page argument. If truncated is true, the page is only a slice and can omit other matches — do not sum it into total income, spending, holdings, or net worth. For totals, averages, category or payee breakdowns, and trends, call summarize_transactions instead. To look further back, call again with a tighter filter or an earlier end_date (the day before the oldest date already returned). Archived accounts are excluded. amount < 0 is money out (expense, transfer out, or buy); amount > 0 is money in. kind is regular, transfer, buy, or sell. Investment rows may include ticker, shares, price_per_share, and fee; current positions come from get_portfolio_holdings, upcoming bills from get_scheduled_transactions. Call get_categories or get_payees first if you need an exact category or payee string.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "account_id": {
                            "type": "integer",
                            "description": "Only this account id, from get_accounts. Omit to search every active account."
                        },
                        "category": {
                            "type": "string",
                            "description": "Exact category match, case-insensitive. Use a value from get_categories. Empty string matches nothing."
                        },
                        "payee": {
                            "type": "string",
                            "description": "Case-insensitive substring of the payee name, not an exact match. Empty string matches every payee."
                        },
                        "kind": {
                            "type": "string",
                            "description": "Only this ledger kind: regular, transfer, buy, or sell."
                        },
                        "start_date": {
                            "type": "string",
                            "description": "Include transactions on or after this date (YYYY-MM-DD). Inclusive."
                        },
                        "end_date": {
                            "type": "string",
                            "description": "Include transactions on or before this date (YYYY-MM-DD). Inclusive. Set this earlier to page backward; there is no offset."
                        },
                        "sort": {
                            "type": "string",
                            "description": "date (default, newest first) or amount (largest absolute amount first). Use amount to inspect the biggest charges; do not use it to page history."
                        },
                        "limit": {
                            "type": "integer",
                            "description": "How many matches to return. Omit to use the maximum of 100. Values above 100 are clamped to 100. Not a page number. Do not raise this to dump the whole history; use summarize_transactions for totals, or narrow the dates and call again."
                        }
                    },
                    "required": []
                }
            }
        }),
        json!({
            "type": "function",
            "function": {
                "name": "summarize_transactions",
                "description": "Compute cash-flow totals from every matching posted transaction, not from a 100-row page. Returns transaction_count, income, expenses, and net in target_currency. By default transfers and buys/sells are excluded, matching the dashboard income and expense charts; set include_transfers or include_trades to count them. Use group_by for a breakdown by category, payee, account, month, day, or kind. This is the tool for spending, income, averages, and trends. Use get_transactions only to inspect individual rows. Archived accounts are excluded. Amounts are converted with stored daily FX rates, then custom rates.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "account_id": {
                            "type": "integer",
                            "description": "Only this account id, from get_accounts. Omit to include every active account."
                        },
                        "category": {
                            "type": "string",
                            "description": "Exact category match, case-insensitive. Use a value from get_categories."
                        },
                        "payee": {
                            "type": "string",
                            "description": "Case-insensitive substring of the payee name, not an exact match."
                        },
                        "kind": {
                            "type": "string",
                            "description": "Only this ledger kind: regular, transfer, buy, or sell. Filtering to transfer, buy, or sell includes those rows even when include_transfers or include_trades is false."
                        },
                        "start_date": {
                            "type": "string",
                            "description": "Include transactions on or after this date (YYYY-MM-DD). Inclusive."
                        },
                        "end_date": {
                            "type": "string",
                            "description": "Include transactions on or before this date (YYYY-MM-DD). Inclusive."
                        },
                        "flow": {
                            "type": "string",
                            "description": "all (default), income (money in), or expense (money out)."
                        },
                        "group_by": {
                            "type": "string",
                            "description": "Optional breakdown: category, payee, account, month, day, or kind. Omit for totals only."
                        },
                        "target_currency": {
                            "type": "string",
                            "description": "Currency for converted totals (default USD)."
                        },
                        "include_transfers": {
                            "type": "boolean",
                            "description": "Count transfers in the totals. Default false."
                        },
                        "include_trades": {
                            "type": "boolean",
                            "description": "Count buys and sells in the totals. Default false."
                        },
                        "limit": {
                            "type": "integer",
                            "description": "When group_by is set, how many groups to return, largest first. Omit for 50. Maximum 100. Totals still cover every matching row."
                        }
                    },
                    "required": []
                }
            }
        }),
        json!({
            "type": "function",
            "function": {
                "name": "get_categories",
                "description": "List every distinct category on posted transactions. The list is complete and is not capped at 100. Use a returned string as the exact category filter for get_transactions.",
                "parameters": {
                    "type": "object",
                    "properties": {},
                    "required": []
                }
            }
        }),
        json!({
            "type": "function",
            "function": {
                "name": "get_payees",
                "description": "List every distinct payee name on posted transactions. The list is complete and is not capped at 100. get_transactions matches payee as a case-insensitive substring of these names.",
                "parameters": {
                    "type": "object",
                    "properties": {},
                    "required": []
                }
            }
        }),
        json!({
            "type": "function",
            "function": {
                "name": "get_scheduled_transactions",
                "description": "List recurring templates and their rules (interval, weekday, start and end, enabled). These are schedules, not posted ledger rows, and they are not capped at 100. Use get_transactions for charges that already posted.",
                "parameters": {
                    "type": "object",
                    "properties": {},
                    "required": []
                }
            }
        }),
        json!({
            "type": "function",
            "function": {
                "name": "get_rules",
                "description": "List auto-categorization rules (match conditions and the fields they set). Rules are not transaction history and are not capped at 100.",
                "parameters": {
                    "type": "object",
                    "properties": {},
                    "required": []
                }
            }
        }),
        json!({
            "type": "function",
            "function": {
                "name": "get_exchange_rates",
                "description": "List exchange rates the user typed in (currency and rate). Not live market FX, and not a list of transactions.",
                "parameters": {
                    "type": "object",
                    "properties": {},
                    "required": []
                }
            }
        }),
        json!({
            "type": "function",
            "function": {
                "name": "get_assets",
                "description": "List tracked physical assets (real estate, vehicles, jewelry, art, collectibles) with the latest valuation. Categories: real_estate, vehicle, jewelry, art, collectible, other. Returns id, name, category, currency, notes, latest_value, latest_date. Not bank accounts, not stocks, and not capped at 100. Use get_asset_valuations for one asset's history.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "target_currency": {
                            "type": "string",
                            "description": "Currency for converted values (default USD)"
                        }
                    },
                    "required": []
                }
            }
        }),
        json!({
            "type": "function",
            "function": {
                "name": "get_asset_valuations",
                "description": "Full dated valuation history for one physical asset. Pass asset_id from get_assets. These are appraisal records, not transactions, and they are not capped at 100.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "asset_id": {
                            "type": "integer",
                            "description": "The asset ID"
                        }
                    },
                    "required": ["asset_id"]
                }
            }
        }),
        json!({
            "type": "function",
            "function": {
                "name": "get_total_assets_value",
                "description": "Sum of each physical asset's latest valuation, converted to target_currency (default USD). Excludes bank accounts and investments. This is a total, not a 100-row transaction sample.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "target_currency": {
                            "type": "string",
                            "description": "Currency for the total (default USD)"
                        }
                    },
                    "required": []
                }
            }
        }),
        json!({
            "type": "function",
            "function": {
                "name": "get_goals",
                "description": "List savings goals: name, target amount, optional target date, monthly contribution, and linked accounts or investments. Returns those stored fields only. Does not compute live progress and does not return transactions. Not limited to 100 rows.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "target_currency": {
                            "type": "string",
                            "description": "Currency for the exchange rate on each goal (default USD)"
                        }
                    },
                    "required": []
                }
            }
        }),
        json!({
            "type": "function",
            "function": {
                "name": "get_liabilities",
                "description": "List tracked debts with their latest balance. Categories: mortgage, auto_loan, credit_card, student_loan, personal_loan, other. Returns id, name, category, currency, notes, latest_value, latest_date. These are balances, not the individual charges; use get_transactions for posted activity. The list is complete and not capped at 100.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "target_currency": {
                            "type": "string",
                            "description": "Currency for converted values (default USD)"
                        }
                    },
                    "required": []
                }
            }
        }),
        json!({
            "type": "function",
            "function": {
                "name": "get_liability_valuations",
                "description": "Full dated balance history for one liability. Pass liability_id from get_liabilities. These are balance snapshots, not transactions, and they are not capped at 100.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "liability_id": {
                            "type": "integer",
                            "description": "The liability ID"
                        }
                    },
                    "required": ["liability_id"]
                }
            }
        }),
        json!({
            "type": "function",
            "function": {
                "name": "get_total_liabilities_value",
                "description": "Sum of each liability's latest balance, converted to target_currency (default USD). This is a total, not a 100-row transaction sample.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "target_currency": {
                            "type": "string",
                            "description": "Currency for the total (default USD)"
                        }
                    },
                    "required": []
                }
            }
        }),
        json!({
            "type": "function",
            "function": {
                "name": "get_portfolio_holdings",
                "description": "Current open investment positions, aggregated from the full trade history, with price, market value, cost, and ROI. Uses live quotes when available, otherwise cached prices. Not limited to the newest 100 transactions — do not rebuild holdings by summing get_transactions. Closed positions are omitted. target_currency labels the response and does not convert each holding.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "target_currency": {
                            "type": "string",
                            "description": "Label currency stored on the response (default USD). Holding amounts are not converted to it."
                        }
                    },
                    "required": []
                }
            }
        }),
        json!({
            "type": "function",
            "function": {
                "name": "get_net_worth",
                "description": "One complete net-worth snapshot: each account's cash balance plus investment market value, plus physical assets, minus liabilities. Computed from full data, not from the 100-row get_transactions window. Uses live quotes when available, otherwise cached prices. Do not add up a transaction page and present it as net worth.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "target_currency": {
                            "type": "string",
                            "description": "Currency for all totals (default USD)"
                        }
                    },
                    "required": []
                }
            }
        }),
        json!({
            "type": "function",
            "function": {
                "name": "calculate",
                "description": "Evaluate an arithmetic expression with exact decimal arithmetic. Use it for any sum, difference, product, quotient, percentage, or power you need to get exactly right, instead of computing in your head. Supports + - * / ^, parentheses, and postfix % (50% means 0.5). ^ takes an integer exponent. Results are rounded to 18 decimal places when a division does not terminate. Pass numbers as plain decimals without thousands separators, e.g. 1234.56 not 1,234.56.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "expression": {
                            "type": "string",
                            "description": "The arithmetic expression, e.g. \"(1234.56 - 200) * 12.5%\"."
                        }
                    },
                    "required": ["expression"]
                }
            }
        }),
        json!({
            "type": "function",
            "function": {
                "name": "generate_chart",
                "description": "Render a chart in the chat for data you have already retrieved from the user's financial tools. Never invent, estimate, or alter values for a chart. Use chart_type pie with data items {label, value}, or bar/line with data items {x, y}; x may be a category, number, or date string such as YYYY-MM-DD. Limit charts to 24 points. A pie chart requires non-negative values with a positive total.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "chart_type": {
                            "type": "string",
                            "enum": ["pie", "bar", "line"],
                            "description": "pie for proportions, bar for category comparisons, or line for ordered trends."
                        },
                        "title": {
                            "type": "string",
                            "description": "Optional concise chart title (up to 120 characters)."
                        },
                        "data": {
                            "type": "array",
                            "description": "1-24 points. For pie, each item has label (string) and value (number). For bar or line, each item has x (string, date, or number) and y (number).",
                            "items": {
                                "type": "object",
                                "properties": {
                                    "label": {
                                        "type": "string",
                                        "description": "Pie slice label."
                                    },
                                    "value": {
                                        "type": "number",
                                        "description": "Pie slice value."
                                    },
                                    "x": {
                                        "type": ["string", "number"],
                                        "description": "Bar/line category, date, or numeric x value."
                                    },
                                    "y": {
                                        "type": "number",
                                        "description": "Bar/line numeric y value."
                                    }
                                },
                                "additionalProperties": false
                            }
                        }
                    },
                    "required": ["chart_type", "data"],
                    "additionalProperties": false
                }
            }
        }),
    ]
}

// ── Tool Execution ──────────────────────────────────────────────────
// Implemented in llm_tools.rs

// ── System Prompt ───────────────────────────────────────────────────

pub(crate) fn build_system_prompt(db_path: &PathBuf) -> String {
    let today = Utc::now().date_naive().to_string();
    let mut context_parts = vec![
        "You are a helpful financial assistant for HoneyBear Folio, a personal finance app.".to_string(),
        "You can query the user's financial data using the available tools.".to_string(),
        "Always use tools to look up data rather than making assumptions about the user's finances.".to_string(),
        "Present financial data clearly with amounts and currencies.".to_string(),
        "You can only read data — you cannot modify accounts, transactions, or settings.".to_string(),
        "When presenting monetary amounts, format them nicely and include the currency.".to_string(),
        "If the user asks about something you cannot determine from the available tools, let them know.".to_string(),
        format!("Today is {today}."),
        "Use calculate for any arithmetic on amounts (totals, differences, percentages, projections) instead of computing it yourself.".to_string(),
        "Use get_net_worth for total wealth; use get_assets / get_asset_valuations for physical assets; use get_liabilities / get_liability_valuations for debts; use get_portfolio_holdings for investments. Use get_goals for savings goals and the accounts or investments linked to them. get_goals returns stored targets and links, not live progress.".to_string(),
        "Use summarize_transactions for totals, averages, category or payee breakdowns, and trends over a date range. Use get_transactions only to list or inspect individual rows. get_transactions returns at most 100 rows when limit is omitted, and has no page or offset. If truncated is true, that page is not the complete history: narrow the date range and call it again to look further back. Do not add up that page and call it total income, spending, holdings, or net worth. summarize_transactions, get_categories, get_payees, get_scheduled_transactions, get_accounts, get_assets, get_liabilities, get_goals, get_portfolio_holdings, and get_net_worth compute from the full matching data, not from a 100-row sample.".to_string(),
        "When a user asks for a chart, retrieve the relevant data first, then use generate_chart with values taken directly from tool results. Never fabricate or change chart values.".to_string(),
    ];

    if let Ok(bounds) = crate::transactions::get_transaction_date_bounds_db(db_path) {
        match (bounds.min_date, bounds.max_date) {
            (Some(min_date), Some(max_date)) => context_parts.push(format!(
                "Posted transactions on active accounts run from {min_date} to {max_date}."
            )),
            _ => context_parts
                .push("There are no posted transactions on active accounts yet.".to_string()),
        }
    }

    // Add account context so the LLM knows what accounts exist
    if let Ok(accounts) = crate::accounts::get_accounts_db(db_path) {
        if !accounts.is_empty() {
            let account_list: Vec<String> = accounts
                .iter()
                .map(|a| {
                    format!(
                        "- {} (ID: {}, currency: {})",
                        a.name,
                        a.id,
                        a.currency.as_deref().unwrap_or("USD")
                    )
                })
                .collect();
            context_parts.push(format!(
                "\nThe user has the following accounts:\n{}",
                account_list.join("\n")
            ));
        }
    }

    if let Ok(assets) = crate::assets::get_assets_db(db_path, None) {
        if !assets.is_empty() {
            let asset_list: Vec<String> = assets
                .iter()
                .map(|a| {
                    let value_str = a
                        .latest_value
                        .map_or_else(|| "no valuation".to_string(), |v| format!("{v:.2}"));
                    let date_str = a.latest_date.as_deref().unwrap_or("unknown");
                    format!(
                        "- {} (ID: {}, category: {}, latest value: {} {}, as of {})",
                        a.name,
                        a.id,
                        a.category,
                        value_str,
                        a.currency.as_deref().unwrap_or("USD"),
                        date_str
                    )
                })
                .collect();
            context_parts.push(format!(
                "\nThe user has the following tracked assets:\n{}",
                asset_list.join("\n")
            ));
        }
    }

    if let Ok(liabilities) = crate::liabilities::get_liabilities_db(db_path, None) {
        if !liabilities.is_empty() {
            let liability_list: Vec<String> = liabilities
                .iter()
                .map(|l| {
                    let value_str = l
                        .latest_value
                        .map_or_else(|| "no valuation".to_string(), |v| format!("{v:.2}"));
                    let date_str = l.latest_date.as_deref().unwrap_or("unknown");
                    format!(
                        "- {} (ID: {}, category: {}, latest balance: {} {}, as of {})",
                        l.name,
                        l.id,
                        l.category,
                        value_str,
                        l.currency.as_deref().unwrap_or("USD"),
                        date_str
                    )
                })
                .collect();
            context_parts.push(format!(
                "\nThe user has the following tracked liabilities:\n{}",
                liability_list.join("\n")
            ));
        }
    }

    context_parts.join("\n")
}

/// Marks a conversation's LLM chat stream as cancelled.
#[tauri::command]
pub async fn cancel_llm_chat(conversation_id: i64) -> Result<(), String> {
    CANCELLED
        .lock()
        .map_err(|e| e.to_string())?
        .insert(conversation_id);
    Ok(())
}

pub(crate) fn is_cancelled(conversation_id: i64) -> bool {
    CANCELLED
        .lock()
        .is_ok_and(|set| set.contains(&conversation_id))
}

pub(crate) fn clear_cancelled(conversation_id: i64) {
    if let Ok(mut set) = CANCELLED.lock() {
        set.remove(&conversation_id);
    }
}

#[cfg(test)]
pub(crate) fn save_message_db_for_test(
    db_path: &Path,
    conversation_id: i64,
    role: &str,
    content: Option<&str>,
    tool_calls: Option<&str>,
    tool_call_id: Option<&str>,
    thinking: Option<&str>,
) -> Result<i64, String> {
    save_message_db(
        db_path,
        conversation_id,
        role,
        content,
        tool_calls,
        tool_call_id,
        thinking,
    )
}

#[cfg(test)]
pub(crate) fn build_system_prompt_for_test(db_path: &PathBuf) -> String {
    build_system_prompt(db_path)
}

#[cfg(test)]
pub(crate) fn build_tool_definitions_for_test() -> Vec<Value> {
    build_tool_definitions()
}

#[cfg(test)]
pub(crate) fn is_cancelled_for_test(conversation_id: i64) -> bool {
    is_cancelled(conversation_id)
}

#[cfg(test)]
pub(crate) fn clear_cancelled_for_test(conversation_id: i64) {
    clear_cancelled(conversation_id);
}

#[cfg(test)]
pub(crate) async fn cancel_llm_chat_for_test(conversation_id: i64) -> Result<(), String> {
    cancel_llm_chat(conversation_id).await
}

#[cfg(test)]
mod tests {
    use super::{
        current_llm_settings, fetch_openai_models, openai_api_url, parse_openai_models,
        validate_ollama_base_url, validate_openai_base_url,
    };
    use crate::AppSettings;
    use serde_json::json;

    #[test]
    fn validate_ollama_base_url_accepts_http_and_https_hosts() {
        assert!(validate_ollama_base_url("http://localhost:11434").is_ok());
        assert!(validate_ollama_base_url("https://example.com").is_ok());
    }

    #[test]
    fn validate_ollama_base_url_rejects_empty_string() {
        let err = validate_ollama_base_url("   ").unwrap_err();
        assert!(err.contains("empty"));
    }

    #[test]
    fn validate_ollama_base_url_rejects_invalid_scheme_or_missing_host() {
        assert!(validate_ollama_base_url("ftp://localhost:11434").is_err());
        let missing_host_err = validate_ollama_base_url("http:///api/tags").unwrap_err();
        assert!(missing_host_err.contains("host"));
        assert!(validate_ollama_base_url("localhost:11434").is_err());
    }

    #[test]
    fn validate_ollama_base_url_rejects_non_base_urls() {
        assert!(validate_ollama_base_url("http://localhost:11434/api/tags").is_err());
        assert!(validate_ollama_base_url("http://localhost:11434?x=1").is_err());
        assert!(validate_ollama_base_url("http://user:pass@localhost:11434").is_err());
    }

    #[test]
    fn validate_openai_base_url_accepts_api_prefix_and_rejects_credentials() {
        assert!(validate_openai_base_url("http://localhost:1234/v1").is_ok());
        assert!(validate_openai_base_url("https://example.com/api/v1").is_ok());
        assert!(validate_openai_base_url("http://user:pass@localhost:1234/v1").is_err());
        assert!(validate_openai_base_url("http://localhost:1234/v1?token=x").is_err());
    }

    #[test]
    fn openai_api_url_preserves_base_path() {
        let url = openai_api_url("http://localhost:1234/v1", "/models").unwrap();
        assert_eq!(url, "http://localhost:1234/v1/models");
    }

    #[test]
    fn current_llm_settings_migrates_provider_profiles_to_compatible_urls() {
        let settings = AppSettings {
            ollama_url: Some("http://ollama.local:11434".to_string()),
            ollama_model: Some("llama3".to_string()),
            llm_provider: Some("openai-compatible".to_string()),
            llm_api_key: Some("openai-key".to_string()),
            openai_compatible_url: Some("http://studio.local:1234/v1".to_string()),
            openai_compatible_model: Some("qwen".to_string()),
            ..AppSettings::default()
        };

        let openai = current_llm_settings(&settings).unwrap();
        assert_eq!(openai.url, "http://studio.local:1234/v1");
        assert_eq!(openai.model, "qwen");
        assert_eq!(openai.api_key.as_deref(), Some("openai-key"));

        let mut ollama_settings = settings;
        ollama_settings.llm_provider = Some("ollama".to_string());
        let ollama = current_llm_settings(&ollama_settings).unwrap();
        assert_eq!(ollama.url, "http://ollama.local:11434/v1");
        assert_eq!(ollama.model, "llama3");
        assert_eq!(ollama.api_key, None);
    }

    #[test]
    fn current_llm_settings_reads_legacy_openai_configuration() {
        let settings = AppSettings {
            llm_provider: Some("openai-compatible".to_string()),
            ollama_url: Some("https://api.example.com/v1".to_string()),
            ollama_model: Some("gpt-model".to_string()),
            llm_api_key: Some("legacy-key".to_string()),
            ..AppSettings::default()
        };

        let config = current_llm_settings(&settings).unwrap();
        assert_eq!(config.url, "https://api.example.com/v1");
        assert_eq!(config.model, "gpt-model");
        assert_eq!(config.api_key.as_deref(), Some("legacy-key"));
    }

    #[test]
    fn current_llm_settings_migrates_legacy_ollama_url() {
        let settings = AppSettings {
            ollama_url: Some("http://ollama.local:11434".to_string()),
            ollama_model: Some("llama3".to_string()),
            ..AppSettings::default()
        };
        let config = current_llm_settings(&settings).unwrap();
        assert_eq!(config.url, "http://ollama.local:11434/v1");
        assert_eq!(config.model, "llama3");
    }

    #[test]
    fn current_llm_settings_prefers_unified_configuration() {
        let settings = AppSettings {
            llm_url: Some("https://api.example.com/v1".to_string()),
            llm_model: Some("new-model".to_string()),
            llm_api_key: Some("new-key".to_string()),
            ollama_url: Some("http://legacy.local:11434".to_string()),
            ollama_model: Some("legacy-model".to_string()),
            ..AppSettings::default()
        };
        let config = current_llm_settings(&settings).unwrap();
        assert_eq!(config.url, "https://api.example.com/v1");
        assert_eq!(config.model, "new-model");
        assert_eq!(config.api_key.as_deref(), Some("new-key"));
    }

    #[test]
    fn current_llm_settings_rejects_unknown_legacy_provider() {
        let settings = AppSettings {
            llm_provider: Some("unknown".to_string()),
            ..AppSettings::default()
        };
        assert!(current_llm_settings(&settings)
            .unwrap_err()
            .contains("Unsupported legacy LLM provider"));
    }

    #[test]
    fn parse_openai_models_reads_model_ids() {
        let models = parse_openai_models(&json!({
            "data": [{"id": "local-model"}, {"name": "ignored"}]
        }));
        assert_eq!(models.len(), 1);
        assert_eq!(models[0].name, "local-model");
        assert!(parse_openai_models(&json!({})).is_empty());
    }

    #[tokio::test]
    async fn fetch_openai_models_uses_v1_path_and_bearer_auth() {
        let server = httpmock::MockServer::start();
        server.mock(|when, then| {
            when.method(httpmock::Method::GET)
                .path("/v1/models")
                .header("authorization", "Bearer test-key");
            then.status(200).body(r#"{"data":[{"id":"local-model"}]}"#);
        });

        let models = fetch_openai_models(&format!("{}/v1", server.base_url()), Some("test-key"))
            .await
            .unwrap();
        assert_eq!(models.len(), 1);
        assert_eq!(models[0].name, "local-model");
    }
}
