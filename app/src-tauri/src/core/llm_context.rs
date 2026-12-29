use serde::Serialize;
use serde_json::{json, Value};

use super::llm::{openai_api_url, validate_openai_base_url};

/// Fallback when the server does not report a context size (OpenAI-compatible `/v1/models` usually does not).
pub const DEFAULT_CONTEXT_WINDOW: u32 = 32_768;
/// Reserve headroom for the model's reply and request overhead.
pub const COMPLETION_TOKEN_RESERVE: u64 = 2_048;
/// Compact when estimated prompt usage crosses this fraction of the usable window.
/// ~70–80% is a common rule of thumb (including Cursor-style agents); 75% is the default here.
pub const COMPACTION_THRESHOLD: f64 = 0.75;
/// After compaction, aim for this fraction of the usable window so tool rounds do not immediately re-trigger.
pub const POST_COMPACTION_TARGET: f64 = 0.55;
/// Recent messages kept verbatim at the tail of history (includes multi-step tool chains).
const TAIL_MESSAGES_TO_KEEP: usize = 12;
/// Tool payloads older than the tail and longer than this are replaced with a short placeholder.
const TOOL_CONTENT_TRUNCATE_CHARS: usize = 2_000;
/// Max characters fed into a single summarization request.
const SUMMARY_SOURCE_MAX_CHARS: usize = 48_000;

/// Roughly estimates token count (~4 chars per token), shared with chat metrics.
pub fn estimate_token_count(text: &str) -> u64 {
    if text.is_empty() {
        return 0;
    }
    ((text.chars().count() as f64) / 4.0).round().max(1.0) as u64
}

pub fn estimate_value_tokens(value: &Value) -> u64 {
    serde_json::to_string(value)
        .map(|serialized| estimate_token_count(&serialized))
        .unwrap_or(0)
}

pub fn estimate_prompt_tokens(messages: &[Value], tools: &[Value]) -> u64 {
    let message_tokens = messages.iter().map(estimate_value_tokens).sum::<u64>();
    let tool_tokens = tools.iter().map(estimate_value_tokens).sum::<u64>();
    message_tokens.saturating_add(tool_tokens)
}

pub fn usable_context_tokens(context_window: u32) -> u64 {
    (context_window as u64).saturating_sub(COMPLETION_TOKEN_RESERVE)
}

pub fn compaction_trigger_tokens(context_window: u32) -> u64 {
    ((usable_context_tokens(context_window) as f64) * COMPACTION_THRESHOLD).floor() as u64
}

pub fn compaction_target_tokens(context_window: u32) -> u64 {
    ((usable_context_tokens(context_window) as f64) * POST_COMPACTION_TARGET).floor() as u64
}

/// Estimated prompt fill level for the UI (same heuristic as compaction).
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct ContextUsageSnapshot {
    pub prompt_tokens: u64,
    pub context_tokens: u64,
    pub free_tokens: u64,
    pub compaction_threshold_tokens: u64,
    pub percent_used: f64,
}

pub fn measure_context_usage(
    messages: &[Value],
    tools: &[Value],
    context_window: u32,
) -> ContextUsageSnapshot {
    let prompt_tokens = estimate_prompt_tokens(messages, tools);
    let context_tokens = usable_context_tokens(context_window);
    let free_tokens = context_tokens.saturating_sub(prompt_tokens);
    let compaction_threshold_tokens = compaction_trigger_tokens(context_window);
    let percent_used = if context_tokens == 0 {
        0.0
    } else {
        ((prompt_tokens as f64) / (context_tokens as f64) * 100.0).min(100.0)
    };
    ContextUsageSnapshot {
        prompt_tokens,
        context_tokens,
        free_tokens,
        compaction_threshold_tokens,
        percent_used,
    }
}

/// Includes in-flight assistant text that is streaming but not yet stored in `messages`.
pub fn measure_context_usage_with_pending(
    messages: &[Value],
    tools: &[Value],
    context_window: u32,
    pending_assistant_text: &str,
) -> ContextUsageSnapshot {
    let extra = estimate_token_count(pending_assistant_text);
    if extra == 0 {
        return measure_context_usage(messages, tools, context_window);
    }
    let mut usage = measure_context_usage(messages, tools, context_window);
    usage.prompt_tokens = usage.prompt_tokens.saturating_add(extra);
    usage.free_tokens = usage.context_tokens.saturating_sub(usage.prompt_tokens);
    usage.percent_used = if usage.context_tokens == 0 {
        0.0
    } else {
        ((usage.prompt_tokens as f64) / (usage.context_tokens as f64) * 100.0).min(100.0)
    };
    usage
}

pub fn context_window_override(settings: &crate::AppSettings) -> Option<u32> {
    settings
        .llm_context_window
        .filter(|&n| (2048..=2_000_000).contains(&n))
}

/// Picks manual override, else asks the server (Ollama `/api/show`), else a conservative default.
pub async fn resolve_context_window(
    client: &reqwest::Client,
    override_tokens: Option<u32>,
    openai_base_url: &str,
    api_key: Option<&str>,
    model: &str,
) -> u32 {
    if let Some(window) = override_tokens {
        return window;
    }
    detect_context_window_from_api(client, openai_base_url, api_key, model)
        .await
        .unwrap_or(DEFAULT_CONTEXT_WINDOW)
}

/// Probes provider-specific APIs for the model context length.
pub async fn detect_context_window_from_api(
    client: &reqwest::Client,
    openai_base_url: &str,
    api_key: Option<&str>,
    model: &str,
) -> Option<u32> {
    if model.is_empty() {
        return None;
    }
    // llama.cpp and Unsloth expose runtime context on OpenAI-compatible `/v1/models`.
    if let Some(ctx) = fetch_openai_models_context(client, openai_base_url, api_key, model).await {
        return Some(ctx);
    }
    if let Some(ctx) = fetch_openai_model_by_id(client, openai_base_url, api_key, model).await {
        return Some(ctx);
    }
    // llama-server `GET /v1/props` → `default_generation_settings.n_ctx` (older builds).
    if let Some(ctx) = fetch_llama_server_props(client, openai_base_url, api_key).await {
        return Some(ctx);
    }
    // Ollama native API when the server URL ends with `/v1`.
    fetch_ollama_num_ctx(client, openai_base_url, model).await
}

async fn fetch_ollama_num_ctx(
    client: &reqwest::Client,
    openai_base_url: &str,
    model: &str,
) -> Option<u32> {
    let root = ollama_native_root(openai_base_url)?;
    let url = format!("{root}/api/show");
    let response = client
        .post(&url)
        .json(&json!({ "model": model }))
        .send()
        .await
        .ok()?;
    if !response.status().is_success() {
        return None;
    }
    let body: Value = response.json().await.ok()?;
    parse_context_from_ollama_show(&body)
}

pub(crate) fn ollama_native_root(openai_base_url: &str) -> Option<String> {
    let mut parsed = validate_openai_base_url(openai_base_url).ok()?;
    let path = parsed.path().trim_end_matches('/');
    if !path.ends_with("/v1") {
        return None;
    }
    parsed.set_path("/");
    Some(parsed.as_str().trim_end_matches('/').to_string())
}

pub(crate) fn parse_context_from_ollama_show(body: &Value) -> Option<u32> {
    if let Some(parameters) = body.get("parameters").and_then(Value::as_str) {
        if let Some(ctx) = parse_num_ctx_parameter_line(parameters) {
            return Some(ctx);
        }
    }
    if let Some(info) = body.get("model_info").and_then(Value::as_object) {
        for (key, value) in info {
            if key.ends_with(".context_length") {
                if let Some(n) = value.as_u64().filter(|&n| n >= 2048) {
                    return Some(n as u32);
                }
            }
        }
    }
    body.get("context_length")
        .or_else(|| body.pointer("/details/context_length"))
        .and_then(Value::as_u64)
        .filter(|&n| n >= 2048)
        .map(|n| n as u32)
}

pub(crate) fn parse_num_ctx_parameter_line(parameters: &str) -> Option<u32> {
    for line in parameters.lines() {
        let line = line.trim();
        let Some(rest) = line.strip_prefix("num_ctx") else {
            continue;
        };
        let Some(digits) = rest
            .split_whitespace()
            .find(|part| part.chars().all(|c| c.is_ascii_digit()))
        else {
            continue;
        };
        let Ok(value) = digits.parse::<u32>() else {
            continue;
        };
        if (2048..=2_000_000).contains(&value) {
            return Some(value);
        }
    }
    None
}

async fn authed_get(client: &reqwest::Client, url: &str, api_key: Option<&str>) -> Option<Value> {
    let mut request = client.get(url);
    if let Some(key) = api_key.filter(|key| !key.is_empty()) {
        request = request.bearer_auth(key);
    }
    let response = request.send().await.ok()?;
    if !response.status().is_success() {
        return None;
    }
    response.json().await.ok()
}

async fn fetch_openai_models_context(
    client: &reqwest::Client,
    openai_base_url: &str,
    api_key: Option<&str>,
    model: &str,
) -> Option<u32> {
    let url = openai_api_url(openai_base_url, "/models").ok()?;
    let body = authed_get(client, &url, api_key).await?;
    parse_context_from_models_list(&body, model)
}

async fn fetch_openai_model_by_id(
    client: &reqwest::Client,
    openai_base_url: &str,
    api_key: Option<&str>,
    model: &str,
) -> Option<u32> {
    let path = format!("/models/{}", percent_encode_model_id(model));
    let url = openai_api_url(openai_base_url, &path).ok()?;
    let body = authed_get(client, &url, api_key).await?;
    parse_context_from_model_entry(&body)
}

async fn fetch_llama_server_props(
    client: &reqwest::Client,
    openai_base_url: &str,
    api_key: Option<&str>,
) -> Option<u32> {
    let url = openai_api_url(openai_base_url, "/props").ok()?;
    let body = authed_get(client, &url, api_key).await?;
    parse_context_from_props(&body)
}

fn percent_encode_model_id(model: &str) -> String {
    model
        .chars()
        .map(|ch| match ch {
            'A'..='Z' | 'a'..='z' | '0'..='9' | '-' | '_' | '.' | '~' => ch.to_string(),
            _ => format!("%{:02X}", ch as u32),
        })
        .collect()
}

pub(crate) fn parse_context_from_models_list(body: &Value, model: &str) -> Option<u32> {
    let models = body.get("data")?.as_array()?;
    if let Some(entry) = find_model_entry(models, model) {
        return parse_context_from_model_entry(entry);
    }
    None
}

pub(crate) fn find_model_entry<'a>(models: &'a [Value], configured: &str) -> Option<&'a Value> {
    models
        .iter()
        .find(|item| model_id_matches(item, configured))
        .or_else(|| (models.len() == 1).then(|| &models[0]))
}

pub(crate) fn model_id_matches(entry: &Value, configured: &str) -> bool {
    let Some(id) = entry.get("id").and_then(Value::as_str) else {
        return false;
    };
    if id == configured {
        return true;
    }
    let id_tail = id.rsplit('/').next().unwrap_or(id);
    let configured_tail = configured.rsplit('/').next().unwrap_or(configured);
    id.ends_with(configured)
        || configured.ends_with(id)
        || id_tail == configured_tail
        || id.contains(configured_tail)
}

pub(crate) fn parse_context_from_props(body: &Value) -> Option<u32> {
    body.pointer("/default_generation_settings/n_ctx")
        .and_then(json_number_as_u32)
}

pub(crate) fn parse_context_from_model_entry(entry: &Value) -> Option<u32> {
    for key in [
        "context_length",
        "context_window",
        "context_size",
        "num_ctx",
    ] {
        if let Some(n) = entry.get(key).and_then(json_number_as_u32) {
            return Some(n);
        }
    }
    if let Some(meta) = entry.get("meta") {
        if let Some(n) = meta.get("n_ctx").and_then(json_number_as_u32) {
            return Some(n);
        }
    }
    for key in [
        "max_model_len",
        "max_context_length",
        "vram_fit_context_length",
    ] {
        if let Some(n) = entry.get(key).and_then(json_number_as_u32) {
            return Some(n);
        }
    }
    if let Some(meta) = entry.get("meta") {
        if let Some(n) = meta.get("n_ctx_train").and_then(json_number_as_u32) {
            return Some(n);
        }
    }
    if let Some(n) = entry
        .get("native_context_length")
        .and_then(json_number_as_u32)
    {
        return Some(n);
    }
    entry
        .get("metadata")
        .and_then(|meta| parse_context_from_model_entry(meta))
}

fn json_number_as_u32(value: &Value) -> Option<u32> {
    let n = value
        .as_u64()
        .or_else(|| value.as_i64().and_then(|n| u64::try_from(n).ok()))?;
    u32::try_from(n)
        .ok()
        .filter(|&n| (2048..=2_000_000).contains(&n))
}

/// Shrinks tool outputs and, if needed, summarizes dropped history via the configured LLM.
pub async fn compact_messages_if_needed(
    client: &reqwest::Client,
    base_url: &str,
    api_key: Option<&str>,
    model: &str,
    messages: &mut Vec<Value>,
    tools: &[Value],
    context_window: u32,
) -> Result<bool, String> {
    let trigger = compaction_trigger_tokens(context_window);
    if estimate_prompt_tokens(messages, tools) <= trigger {
        return Ok(false);
    }

    truncate_stale_tool_payloads(messages);

    let target = compaction_target_tokens(context_window);
    if estimate_prompt_tokens(messages, tools) > trigger {
        summarize_old_history(client, base_url, api_key, model, messages, tools, target).await?;
    }

    Ok(true)
}

fn truncate_stale_tool_payloads(messages: &mut [Value]) {
    if messages.len() <= TAIL_MESSAGES_TO_KEEP + 1 {
        return;
    }
    let tail_start = messages.len().saturating_sub(TAIL_MESSAGES_TO_KEEP);
    for message in messages.iter_mut().take(tail_start).skip(1) {
        let Some(role) = message.get("role").and_then(Value::as_str) else {
            continue;
        };
        if role != "tool" {
            continue;
        }
        let Some(content) = message.get_mut("content") else {
            continue;
        };
        let Some(text) = content.as_str() else {
            continue;
        };
        if text.chars().count() <= TOOL_CONTENT_TRUNCATE_CHARS {
            continue;
        }
        let truncated: String = text.chars().take(TOOL_CONTENT_TRUNCATE_CHARS).collect();
        let omitted = text
            .chars()
            .count()
            .saturating_sub(TOOL_CONTENT_TRUNCATE_CHARS);
        *content = json!(format!(
            "{truncated}\n\n[Tool output truncated to save context: {omitted} characters omitted. Ask again if you need the full data.]"
        ));
    }
}

async fn summarize_old_history(
    client: &reqwest::Client,
    base_url: &str,
    api_key: Option<&str>,
    model: &str,
    messages: &mut Vec<Value>,
    tools: &[Value],
    target_tokens: u64,
) -> Result<(), String> {
    while estimate_prompt_tokens(messages, tools) > target_tokens
        && messages.len() > TAIL_MESSAGES_TO_KEEP + 1
    {
        let split = messages.len().saturating_sub(TAIL_MESSAGES_TO_KEEP);
        if split <= 1 {
            break;
        }
        let to_summarize: Vec<Value> = messages[1..split].to_vec();
        if to_summarize.is_empty() {
            break;
        }
        let tail: Vec<Value> = messages[split..].to_vec();

        let summary =
            request_history_summary(client, base_url, api_key, model, &to_summarize).await?;

        let system_content = messages[0]
            .get("content")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string();
        let mut system_message = messages[0].clone();
        system_message["content"] = json!(format!(
            "{system_content}\n\n---\nEarlier conversation summary (context was compacted):\n{summary}"
        ));

        let mut rebuilt = vec![system_message];
        rebuilt.extend(tail);
        *messages = rebuilt;
    }
    Ok(())
}

async fn request_history_summary(
    client: &reqwest::Client,
    base_url: &str,
    api_key: Option<&str>,
    model: &str,
    excerpt: &[Value],
) -> Result<String, String> {
    let mut source = String::new();
    for message in excerpt {
        let role = message
            .get("role")
            .and_then(Value::as_str)
            .unwrap_or("unknown");
        let body = message_text_for_summary(message);
        source.push_str(&format!("\n[{role}]\n{body}\n"));
        if source.chars().count() > SUMMARY_SOURCE_MAX_CHARS {
            source.push_str("\n[... excerpt truncated for summarization ...]\n");
            break;
        }
    }

    let url = openai_api_url(base_url, "/chat/completions")?;
    let body = json!({
        "model": model,
        "stream": false,
        "temperature": 0.2,
        "max_tokens": 800,
        "messages": [
            {
                "role": "system",
                "content": "Summarize the conversation excerpt for the assistant's continuity. Preserve user goals, numbers, account names, decisions, and open questions. Use concise bullet points."
            },
            {
                "role": "user",
                "content": source,
            }
        ]
    });

    let mut request = client.post(url).json(&body);
    if let Some(key) = api_key.filter(|key| !key.is_empty()) {
        request = request.bearer_auth(key);
    }

    let response = request
        .send()
        .await
        .map_err(|e| format!("Failed to compact context (summary request): {e}"))?;

    if !response.status().is_success() {
        let status = response.status();
        let text = response.text().await.unwrap_or_default();
        return Err(format!("Context compaction failed ({status}): {text}"));
    }

    let payload: Value = response
        .json()
        .await
        .map_err(|e| format!("Invalid summary response while compacting context: {e}"))?;

    payload["choices"][0]["message"]["content"]
        .as_str()
        .map(str::trim)
        .filter(|text| !text.is_empty())
        .map(str::to_string)
        .ok_or_else(|| "Context compaction returned an empty summary.".to_string())
}

fn message_text_for_summary(message: &Value) -> String {
    let mut parts = Vec::new();
    if let Some(content) = message.get("content").and_then(Value::as_str) {
        if !content.is_empty() {
            parts.push(truncate_for_summary(content, 6_000));
        }
    }
    if let Some(calls) = message.get("tool_calls").and_then(Value::as_array) {
        for call in calls {
            let name = call["function"]["name"].as_str().unwrap_or("tool");
            parts.push(format!("(tool call: {name})"));
        }
    }
    if parts.is_empty() {
        "(no text content)".to_string()
    } else {
        parts.join("\n")
    }
}

fn truncate_for_summary(text: &str, max_chars: usize) -> String {
    if text.chars().count() <= max_chars {
        return text.to_string();
    }
    let truncated: String = text.chars().take(max_chars).collect();
    format!("{truncated}\n[... truncated ...]")
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn compaction_threshold_is_three_quarters_of_usable_window() {
        let window = 10_000_u32;
        let usable = usable_context_tokens(window);
        assert_eq!(
            compaction_trigger_tokens(window),
            (usable as f64 * 0.75).floor() as u64
        );
    }

    #[test]
    fn truncate_stale_tool_payloads_skips_recent_tail() {
        let mut messages = vec![json!({"role": "system", "content": "sys"})];
        for i in 0..20 {
            messages.push(json!({
                "role": "tool",
                "content": "x".repeat(5_000),
                "tool_call_id": format!("call-{i}"),
            }));
        }
        truncate_stale_tool_payloads(&mut messages);
        let first_tool = messages[1]["content"].as_str().unwrap();
        assert!(first_tool.contains("truncated"));
        let last_tool = messages.last().unwrap()["content"].as_str().unwrap();
        assert_eq!(last_tool.chars().count(), 5_000);
    }

    #[test]
    fn parse_num_ctx_from_ollama_parameters() {
        let params = "temperature 0.7\nnum_ctx\t8192\n";
        assert_eq!(parse_num_ctx_parameter_line(params), Some(8192));
    }

    #[test]
    fn parse_ollama_show_reads_model_info_context_length() {
        let body = json!({
            "parameters": "",
            "model_info": { "llama.context_length": 32768 }
        });
        assert_eq!(parse_context_from_ollama_show(&body), Some(32768));
    }

    #[test]
    fn parse_models_list_reads_context_window_metadata() {
        let body = json!({
            "data": [{ "id": "local", "context_window": 16384 }]
        });
        assert_eq!(parse_context_from_models_list(&body, "local"), Some(16384));
    }

    #[test]
    fn parse_llamacpp_entry_prefers_runtime_context_length() {
        let entry = json!({
            "id": "model.gguf",
            "context_length": 4096,
            "meta": { "n_ctx_train": 131072, "n_ctx": 4096 }
        });
        assert_eq!(parse_context_from_model_entry(&entry), Some(4096));
    }

    #[test]
    fn parse_unsloth_entry_and_fuzzy_model_id_match() {
        let body = json!({
            "data": [{
                "id": "unsloth/Qwen4-35B-A3B-GGUF",
                "loaded": true,
                "context_length": 8192,
                "max_context_length": 1048576
            }]
        });
        assert_eq!(
            parse_context_from_models_list(&body, "Qwen4-35B-A3B-GGUF"),
            Some(8192)
        );
    }

    #[test]
    fn parse_props_reads_default_generation_settings_n_ctx() {
        let body = json!({ "default_generation_settings": { "n_ctx": 2048 } });
        assert_eq!(parse_context_from_props(&body), Some(2048));
    }

    #[test]
    fn measure_context_usage_with_pending_adds_streaming_text() {
        let messages = vec![json!({"role": "system", "content": "x".repeat(400)})];
        let tools = Vec::<Value>::new();
        let base = measure_context_usage(&messages, &tools, 8192);
        let with_pending =
            measure_context_usage_with_pending(&messages, &tools, 8192, &"y".repeat(400));
        assert!(with_pending.prompt_tokens > base.prompt_tokens);
        assert!(with_pending.percent_used > base.percent_used);
    }

    #[test]
    fn estimate_prompt_tokens_counts_tools_and_messages() {
        let messages = vec![
            json!({"role": "system", "content": "hello"}),
            json!({"role": "user", "content": "question"}),
        ];
        let tools = vec![json!({"type": "function", "function": {"name": "get_accounts"}})];
        assert!(estimate_prompt_tokens(&messages, &tools) > 0);
    }
}
