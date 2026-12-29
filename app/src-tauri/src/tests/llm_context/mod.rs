use crate::core::llm_context::{
    compact_messages_if_needed, context_window_override, detect_context_window_from_api,
    estimate_token_count, find_model_entry, measure_context_usage,
    measure_context_usage_with_pending, model_id_matches, ollama_native_root,
    parse_context_from_model_entry, parse_context_from_models_list, parse_context_from_ollama_show,
    parse_context_from_props, parse_num_ctx_parameter_line, resolve_context_window,
    DEFAULT_CONTEXT_WINDOW,
};
use crate::AppSettings;
use httpmock::Method;
use serde_json::json;

fn huge_conversation_messages() -> Vec<serde_json::Value> {
    let mut messages = vec![json!({ "role": "system", "content": "s".repeat(12_000) })];
    for i in 0..24 {
        messages.push(json!({
            "role": "user",
            "content": format!("question {i} {}", "u".repeat(2_500)),
        }));
        messages.push(json!({
            "role": "tool",
            "content": "t".repeat(9_000),
            "tool_call_id": format!("call-{i}"),
        }));
    }
    messages
}

#[test]
fn context_window_override_rejects_out_of_range_values() {
    let settings = AppSettings {
        llm_context_window: Some(1024),
        ..Default::default()
    };
    assert_eq!(context_window_override(&settings), None);
}

#[test]
fn ollama_native_root_requires_v1_suffix() {
    assert_eq!(
        ollama_native_root("http://localhost:11434/v1").as_deref(),
        Some("http://localhost:11434")
    );
    assert!(ollama_native_root("http://localhost:11434").is_none());
}

#[test]
fn model_id_matching_supports_partial_unsloth_ids() {
    let entry = json!({ "id": "unsloth/Qwen4-35B-GGUF" });
    assert!(model_id_matches(&entry, "Qwen4-35B-GGUF"));
    assert!(!model_id_matches(&json!({ "name": "ignored" }), "model"));
}

#[test]
fn find_model_entry_falls_back_to_single_model_listing() {
    let only = json!({ "id": "local-model", "context_length": 4096 });
    let body = json!({ "data": [only.clone()] });
    let found = find_model_entry(body["data"].as_array().unwrap(), "missing-name").unwrap();
    assert_eq!(found["id"], "local-model");
}

#[test]
fn parse_model_entry_reads_llamacpp_meta_fields() {
    let entry = json!({
        "context_length": 2048,
        "meta": { "n_ctx": 4096, "n_ctx_train": 131072 }
    });
    assert_eq!(parse_context_from_model_entry(&entry), Some(2048));

    let meta_only = json!({ "meta": { "n_ctx": 6144 } });
    assert_eq!(parse_context_from_model_entry(&meta_only), Some(6144));

    let nested = json!({
        "metadata": { "max_context_length": 8192 }
    });
    assert_eq!(parse_context_from_model_entry(&nested), Some(8192));
}

#[test]
fn measure_context_usage_reports_free_space_and_percent() {
    let messages = vec![json!({ "role": "system", "content": "hello world" })];
    let usage = measure_context_usage(&messages, &[], 10_000);
    assert!(usage.prompt_tokens > 0);
    assert_eq!(usage.context_tokens, 10_000 - 2_048);
    assert!(usage.free_tokens < usage.context_tokens);
    assert!(usage.percent_used > 0.0);
}

#[test]
fn estimate_token_count_treats_empty_as_zero() {
    assert_eq!(estimate_token_count(""), 0);
}

#[test]
fn measure_context_usage_with_pending_noops_on_empty_stream() {
    let messages = vec![json!({ "role": "system", "content": "hi" })];
    let base = measure_context_usage(&messages, &[], 8192);
    let same = measure_context_usage_with_pending(&messages, &[], 8192, "");
    assert_eq!(same.prompt_tokens, base.prompt_tokens);
}

#[test]
fn parse_ollama_show_context_length_and_details_fields() {
    let from_top_level = json!({ "context_length": 4096 });
    assert_eq!(parse_context_from_ollama_show(&from_top_level), Some(4096));

    let from_details = json!({ "details": { "context_length": 6144 } });
    assert_eq!(parse_context_from_ollama_show(&from_details), Some(6144));

    assert_eq!(
        parse_num_ctx_parameter_line("garbage\nnum_ctx 2048\n"),
        Some(2048)
    );
}

#[tokio::test]
async fn detect_context_window_skips_empty_model_name() {
    let client = reqwest::Client::new();
    assert!(
        detect_context_window_from_api(&client, "http://127.0.0.1:9/v1", None, "")
            .await
            .is_none()
    );
}

#[tokio::test]
async fn detect_context_window_uses_bearer_token_on_models_request() {
    let server = httpmock::MockServer::start();
    server.mock(|when, then| {
        when.method(Method::GET)
            .path("/v1/models")
            .header("authorization", "Bearer secret");
        then.status(200).json_body(json!({
            "data": [{ "id": "secure", "context_length": 8192 }]
        }));
    });

    let client = reqwest::Client::new();
    let base = format!("{}/v1", server.base_url());
    let detected =
        detect_context_window_from_api(&client, &base, Some("secret"), "secure").await;
    assert_eq!(detected, Some(8192));
}

#[tokio::test]
async fn compact_messages_truncates_tool_payloads_without_summary_when_enough() {
    let server = httpmock::MockServer::start();
    let client = reqwest::Client::new();
    let base = format!("{}/v1", server.base_url());
    let mut messages = vec![json!({ "role": "system", "content": "sys" })];
    messages.push(json!({
        "role": "tool",
        "content": "t".repeat(120_000),
        "tool_call_id": "call-old",
    }));
    for i in 0..12 {
        messages.push(json!({
            "role": "tool",
            "content": format!("tail-{i}"),
            "tool_call_id": format!("call-tail-{i}"),
        }));
    }
    let changed = compact_messages_if_needed(
        &client,
        &base,
        None,
        "model",
        &mut messages,
        &[],
        32_768,
    )
    .await
    .unwrap();
    assert!(changed);
    let early_tool = messages[1]["content"].as_str().unwrap();
    assert!(early_tool.contains("truncated"));
    assert_eq!(
        messages.last().unwrap()["content"].as_str().unwrap(),
        "tail-11"
    );
}

#[tokio::test]
async fn compact_messages_surfaces_summary_api_failure() {
    let server = httpmock::MockServer::start();
    server.mock(|when, then| {
        when.method(Method::POST).path("/v1/chat/completions");
        then.status(500).body("upstream error");
    });

    let client = reqwest::Client::new();
    let base = format!("{}/v1", server.base_url());
    let mut messages = huge_conversation_messages();
    let err = compact_messages_if_needed(
        &client,
        &base,
        None,
        "local",
        &mut messages,
        &[],
        8_192,
    )
    .await;
    assert!(err.is_err());
    assert!(err.unwrap_err().contains("Context compaction failed"));
}

#[tokio::test]
async fn resolve_context_window_uses_manual_override_without_network() {
    let client = reqwest::Client::new();
    let window = resolve_context_window(
        &client,
        Some(12_288),
        "http://127.0.0.1:9/v1",
        None,
        "model",
    )
    .await;
    assert_eq!(window, 12_288);
}

#[tokio::test]
async fn detect_context_window_from_openai_models_list() {
    let server = httpmock::MockServer::start();
    server.mock(|when, then| {
        when.method(Method::GET).path("/v1/models");
        then.status(200).json_body(json!({
            "data": [{ "id": "local", "context_length": 16384 }]
        }));
    });

    let client = reqwest::Client::new();
    let base = format!("{}/v1", server.base_url());
    let detected =
        detect_context_window_from_api(&client, &base, None, "local").await;
    assert_eq!(detected, Some(16_384));
    assert_eq!(
        parse_context_from_models_list(
            &json!({ "data": [{ "id": "local", "context_length": 16384 }] }),
            "local"
        ),
        Some(16_384)
    );
}

#[tokio::test]
async fn detect_context_window_from_ollama_show() {
    let server = httpmock::MockServer::start();
    server.mock(|when, then| {
        when.method(Method::POST).path("/api/show");
        then.status(200).json_body(json!({
            "parameters": "num_ctx 8192\n"
        }));
    });

    let client = reqwest::Client::new();
    let base = format!("{}/v1", server.base_url());
    let detected =
        detect_context_window_from_api(&client, &base, None, "llama3").await;
    assert_eq!(detected, Some(8192));
}

#[tokio::test]
async fn detect_context_window_from_llama_props() {
    let server = httpmock::MockServer::start();
    server.mock(|when, then| {
        when.method(Method::GET).path("/v1/models");
        then.status(404);
    });
    server.mock(|when, then| {
        when.method(Method::GET).path("/v1/props");
        then.status(200).json_body(json!({
            "default_generation_settings": { "n_ctx": 2048 }
        }));
    });

    let client = reqwest::Client::new();
    let base = format!("{}/v1", server.base_url());
    let detected =
        detect_context_window_from_api(&client, &base, None, "model").await;
    assert_eq!(detected, Some(2048));
    assert_eq!(
        parse_context_from_props(&json!({ "default_generation_settings": { "n_ctx": 2048 } })),
        Some(2048)
    );
}

#[tokio::test]
async fn detect_context_window_from_model_by_id_endpoint() {
    let server = httpmock::MockServer::start();
    server.mock(|when, then| {
        when.method(Method::GET).path("/v1/models");
        then.status(200).json_body(json!({ "data": [] }));
    });
    server.mock(|when, then| {
        when.method(Method::GET)
            .path("/v1/models/unsloth%2FQwen");
        then.status(200).json_body(json!({
            "id": "unsloth/Qwen",
            "context_length": 32768
        }));
    });

    let client = reqwest::Client::new();
    let base = format!("{}/v1", server.base_url());
    let detected =
        detect_context_window_from_api(&client, &base, None, "unsloth/Qwen").await;
    assert_eq!(detected, Some(32_768));
}

#[tokio::test]
async fn detect_context_window_returns_none_for_unreachable_server() {
    let client = reqwest::Client::new();
    let detected = detect_context_window_from_api(
        &client,
        "http://127.0.0.1:9/v1",
        None,
        "model",
    )
    .await;
    assert!(detected.is_none());
}

#[tokio::test]
async fn compact_messages_noop_when_under_threshold() {
    let server = httpmock::MockServer::start();
    let client = reqwest::Client::new();
    let base = format!("{}/v1", server.base_url());
    let mut messages = vec![json!({ "role": "system", "content": "tiny" })];
    let changed = compact_messages_if_needed(
        &client,
        &base,
        None,
        "model",
        &mut messages,
        &[],
        32_768,
    )
    .await
    .unwrap();
    assert!(!changed);
}

#[tokio::test]
async fn compact_messages_summarizes_old_turns_when_context_is_full() {
    let server = httpmock::MockServer::start();
    server.mock(|when, then| {
        when.method(Method::POST).path("/v1/chat/completions");
        then.status(200).json_body(json!({
            "choices": [{
                "message": {
                    "content": "- user asked about spending\n- assistant queried accounts"
                }
            }]
        }));
    });

    let client = reqwest::Client::new();
    let base = format!("{}/v1", server.base_url());
    let mut messages = huge_conversation_messages();
    let tools = vec![json!({
        "type": "function",
        "function": { "name": "get_accounts" }
    })];
    let changed = compact_messages_if_needed(
        &client,
        &base,
        None,
        "local",
        &mut messages,
        &tools,
        8_192,
    )
    .await
    .unwrap();
    assert!(changed);
    let system = messages[0]["content"].as_str().unwrap();
    assert!(system.contains("Earlier conversation summary"));
    assert!(messages.len() < 30);
}

#[tokio::test]
async fn resolve_context_window_falls_back_to_default_when_detection_fails() {
    let client = reqwest::Client::new();
    let window = resolve_context_window(
        &client,
        None,
        "http://127.0.0.1:9/v1",
        None,
        "model",
    )
    .await;
    assert_eq!(window, DEFAULT_CONTEXT_WINDOW);
}