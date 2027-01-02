use crate::core::assets::create_asset_db;
use crate::core::liabilities::create_liability_db;
use crate::core::llm::{
    create_conversation_db, current_llm_settings, default_llm_url, delete_all_conversations_db,
    delete_conversation_db, detect_llm_context_window_from_config, fetch_openai_models,
    get_conversation_messages_db, get_conversations_db, merge_llm_settings, openai_api_url,
    parse_openai_models, rename_conversation_db, save_message_db_for_test,
    validate_ollama_base_url, validate_openai_base_url,
};
use crate::create_account_db;
use crate::tests::common::setup_db;
use crate::AppSettings;
use httpmock::Method;
use serde_json::json;

#[test]
fn test_current_llm_settings_includes_context_window_override() {
    let settings = AppSettings {
        llm_url: Some("http://localhost:11434/v1".to_string()),
        llm_model: Some("qwen".to_string()),
        llm_context_window: Some(16_384),
        ..Default::default()
    };
    let config = current_llm_settings(&settings).unwrap();
    assert_eq!(config.context_window, Some(16_384));
}

#[test]
fn test_default_llm_url_points_at_local_ollama_v1() {
    assert_eq!(default_llm_url(), "http://localhost:11434/v1");
}

#[test]
fn test_validate_openai_base_url_rejects_bad_input() {
    assert!(validate_openai_base_url("").is_err());
    assert!(validate_openai_base_url("not-a-url").is_err());
    assert!(validate_openai_base_url("ftp://localhost/v1").is_err());
    assert!(validate_openai_base_url("http://localhost/v1?x=1").is_err());
    let ok = validate_openai_base_url("  http://127.0.0.1:8080/v1/  ").unwrap();
    assert_eq!(ok.as_str(), "http://127.0.0.1:8080/v1/");
}

#[test]
fn test_validate_ollama_base_url_requires_server_root() {
    assert!(validate_ollama_base_url("").is_err());
    assert!(validate_ollama_base_url("http://localhost:11434/v1").is_err());
    validate_ollama_base_url("http://localhost:11434").unwrap();
}

#[test]
fn test_current_llm_settings_legacy_ollama_and_openai_paths() {
    let ollama = AppSettings {
        ollama_url: Some("http://localhost:11434".to_string()),
        ollama_model: Some("llama3".to_string()),
        ..Default::default()
    };
    let cfg = current_llm_settings(&ollama).unwrap();
    assert_eq!(cfg.url, "http://localhost:11434/v1");
    assert_eq!(cfg.model, "llama3");
    assert!(cfg.api_key.is_none());

    let openai_compat = AppSettings {
        llm_provider: Some("openai-compatible".to_string()),
        openai_compatible_url: Some("http://lmstudio:1234/v1".to_string()),
        openai_compatible_model: Some("local".to_string()),
        llm_api_key: Some("secret".to_string()),
        ..Default::default()
    };
    let cfg2 = current_llm_settings(&openai_compat).unwrap();
    assert_eq!(cfg2.url, "http://lmstudio:1234/v1");
    assert_eq!(cfg2.model, "local");
    assert_eq!(cfg2.api_key.as_deref(), Some("secret"));

    let bad = AppSettings {
        llm_provider: Some("azure".to_string()),
        ..Default::default()
    };
    assert!(current_llm_settings(&bad).is_err());
}

#[test]
fn test_openai_api_url_appends_endpoint_to_configured_path() {
    let url = openai_api_url("http://localhost:11434/v1", "/models").unwrap();
    assert_eq!(url, "http://localhost:11434/v1/models");
    let nested = openai_api_url("http://localhost:1234/v1/chat", "/completions").unwrap();
    assert!(nested.ends_with("/v1/chat/completions"));
}

#[test]
fn test_parse_openai_models_reads_data_array() {
    let body = json!({
        "data": [
            { "id": "alpha" },
            { "id": "beta" }
        ]
    });
    let models = parse_openai_models(&body);
    assert_eq!(models.len(), 2);
    assert_eq!(models[0].name, "alpha");
    assert!(parse_openai_models(&json!({})).is_empty());
}

#[test]
fn test_merge_llm_settings_updates_context_and_api_key() {
    let mut settings = AppSettings {
        llm_url: Some("http://localhost:11434/v1".to_string()),
        llm_model: Some("qwen".to_string()),
        llm_context_window: Some(8192),
        ..Default::default()
    };
    merge_llm_settings(
        &mut settings,
        None,
        Some("other-model".to_string()),
        Some("  bearer-key  ".to_string()),
        Some(16_384),
        None,
    )
    .unwrap();
    assert_eq!(settings.llm_model.as_deref(), Some("other-model"));
    assert_eq!(settings.llm_api_key.as_deref(), Some("bearer-key"));
    assert_eq!(settings.llm_context_window, Some(16_384));

    merge_llm_settings(
        &mut settings,
        None,
        None,
        Some("   ".to_string()),
        None,
        None,
    )
    .unwrap();
    assert!(settings.llm_api_key.is_none());

    merge_llm_settings(&mut settings, None, None, None, None, Some(true)).unwrap();
    assert!(settings.llm_context_window.is_none());

    let err = merge_llm_settings(&mut settings, None, None, None, Some(1024), None);
    assert!(err.is_err());
}

#[tokio::test]
async fn test_fetch_openai_models_success_and_errors() {
    let server = httpmock::MockServer::start();
    server.mock(|when, then| {
        when.method(Method::GET)
            .path("/v1/models")
            .header("authorization", "Bearer test-key");
        then.status(200).json_body(json!({
            "data": [{ "id": "local-model" }]
        }));
    });

    let base = format!("{}/v1", server.base_url());
    let models = fetch_openai_models(&base, Some("test-key")).await.unwrap();
    assert_eq!(models[0].name, "local-model");

    let bad = fetch_openai_models("http://127.0.0.1:9/v1", None).await;
    assert!(bad.is_err());
}

#[tokio::test]
async fn test_detect_llm_context_window_from_config() {
    let server = httpmock::MockServer::start();
    server.mock(|when, then| {
        when.method(Method::GET).path("/v1/models");
        then.status(200).json_body(json!({
            "data": [{ "id": "m", "context_length": 12288 }]
        }));
    });

    let base = format!("{}/v1", server.base_url());
    let config = crate::core::llm::LlmSettings {
        url: base,
        model: "m".to_string(),
        api_key: None,
        context_window: Some(99_999),
    };
    let detected = detect_llm_context_window_from_config(&config)
        .await
        .unwrap();
    assert_eq!(detected, 12_288);

    let empty_model = crate::core::llm::LlmSettings {
        url: "http://localhost/v1".to_string(),
        model: String::new(),
        api_key: None,
        context_window: None,
    };
    assert!(detect_llm_context_window_from_config(&empty_model)
        .await
        .is_err());
}

#[test]
fn test_conversation_crud() {
    let (_dir, db_path) = setup_db();

    let conv = create_conversation_db(&db_path, "Budget review".to_string()).unwrap();
    assert_eq!(conv.title, "Budget review");
    assert!(conv.id > 0);

    let all = get_conversations_db(&db_path).unwrap();
    assert_eq!(all.len(), 1);
    assert_eq!(all[0].id, conv.id);

    rename_conversation_db(&db_path, conv.id, "Monthly budget".to_string()).unwrap();
    let updated = get_conversations_db(&db_path).unwrap();
    assert_eq!(updated[0].title, "Monthly budget");

    delete_conversation_db(&db_path, conv.id).unwrap();
    assert!(get_conversations_db(&db_path).unwrap().is_empty());
}

#[test]
fn test_conversation_messages() {
    let (_dir, db_path) = setup_db();
    let conv = create_conversation_db(&db_path, "Chat".to_string()).unwrap();

    save_message_db_for_test(&db_path, conv.id, "user", Some("Hello"), None, None, None).unwrap();
    save_message_db_for_test(
        &db_path,
        conv.id,
        "assistant",
        Some("Hi there"),
        None,
        None,
        Some("thinking..."),
    )
    .unwrap();

    let messages = get_conversation_messages_db(&db_path, conv.id).unwrap();
    assert_eq!(messages.len(), 2);
    assert_eq!(messages[0].role, "user");
    assert_eq!(messages[0].content.as_deref(), Some("Hello"));
    assert_eq!(messages[1].role, "assistant");
    assert_eq!(messages[1].thinking.as_deref(), Some("thinking..."));
}

#[test]
fn test_delete_all_conversations() {
    let (_dir, db_path) = setup_db();
    create_conversation_db(&db_path, "One".to_string()).unwrap();
    create_conversation_db(&db_path, "Two".to_string()).unwrap();

    delete_all_conversations_db(&db_path).unwrap();
    assert!(get_conversations_db(&db_path).unwrap().is_empty());
}

#[test]
fn test_build_system_prompt_includes_accounts_and_assets() {
    let (_dir, db_path) = setup_db();

    create_account_db(
        &db_path,
        "Checking".to_string(),
        1000.0,
        Some("USD".to_string()),
        None,
    )
    .unwrap();
    create_asset_db(
        &db_path,
        "House".to_string(),
        "real_estate".to_string(),
        Some("USD".to_string()),
        None,
    )
    .unwrap();
    create_liability_db(
        &db_path,
        "Mortgage".to_string(),
        "mortgage".to_string(),
        Some("USD".to_string()),
        None,
    )
    .unwrap();

    let prompt = crate::core::llm::build_system_prompt_for_test(&db_path);
    assert!(prompt.contains("Checking"));
    assert!(prompt.contains("House"));
    assert!(prompt.contains("real_estate"));
    assert!(prompt.contains("Mortgage"));
    assert!(prompt.contains("mortgage"));
    assert!(prompt.contains("Today is"));
    assert!(prompt.contains(&chrono::Utc::now().date_naive().to_string()));
    assert!(prompt.contains("summarize_transactions"));
    assert!(prompt.contains("Posted transactions on active accounts run from"));
}

#[test]
fn test_build_system_prompt_includes_transaction_date_bounds() {
    let (_dir, db_path) = setup_db();
    let account = create_account_db(&db_path, "Checking".to_string(), 0.0, None, None).unwrap();
    crate::create_transaction_db(
        &db_path,
        crate::CreateTransactionArgs {
            account_id: account.id,
            date: "2024-03-04".to_string(),
            payee: "Shop".to_string(),
            notes: None,
            category: Some("Food".to_string()),
            amount: -12.0,
            ticker: None,
            shares: None,
            price_per_share: None,
            fee: None,
            currency: None,
        },
    )
    .unwrap();
    crate::create_transaction_db(
        &db_path,
        crate::CreateTransactionArgs {
            account_id: account.id,
            date: "2024-06-07".to_string(),
            payee: "Employer".to_string(),
            notes: None,
            category: Some("Salary".to_string()),
            amount: 50.0,
            ticker: None,
            shares: None,
            price_per_share: None,
            fee: None,
            currency: None,
        },
    )
    .unwrap();

    let prompt = crate::core::llm::build_system_prompt_for_test(&db_path);
    assert!(prompt
        .contains("Posted transactions on active accounts run from 2024-03-04 to 2024-06-07."));
}

#[test]
fn test_build_tool_definitions_has_core_tools() {
    let tools = crate::core::llm::build_tool_definitions_for_test();
    assert_ne!(tools, Vec::<serde_json::Value>::new());
    let names: Vec<String> = tools
        .iter()
        .filter_map(|t| {
            t.get("function")
                .and_then(|f| f.get("name"))
                .and_then(|n| n.as_str())
                .map(str::to_string)
        })
        .collect();
    assert!(names.contains(&"get_accounts".to_string()));
    assert!(names.contains(&"get_net_worth".to_string()));
    assert!(names.contains(&"get_assets".to_string()));
    assert!(names.contains(&"get_goals".to_string()));
    assert!(names.contains(&"get_liabilities".to_string()));
    assert!(names.contains(&"summarize_transactions".to_string()));
    assert!(names.contains(&"generate_chart".to_string()));

    let description = |name: &str| -> String {
        tools
            .iter()
            .find(|tool| tool["function"]["name"] == name)
            .unwrap()["function"]["description"]
            .as_str()
            .unwrap()
            .to_string()
    };
    let transactions = description("get_transactions");
    assert!(transactions.contains("100"));
    assert!(transactions.contains("truncated"));
    assert!(transactions.contains("no offset"));
    assert!(transactions.contains("summarize_transactions"));
    assert!(transactions.contains("get_portfolio_holdings"));
    let summary = description("summarize_transactions");
    assert!(summary.contains("every matching"));
    assert!(summary.contains("group_by"));
    assert!(summary.contains("transfers"));
    let limit = &tools
        .iter()
        .find(|tool| tool["function"]["name"] == "get_transactions")
        .unwrap()["function"]["parameters"]["properties"]["limit"]["description"];
    assert!(limit.as_str().unwrap().contains("100"));
    assert!(limit.as_str().unwrap().contains("page"));

    for name in [
        "get_accounts",
        "get_categories",
        "get_payees",
        "get_scheduled_transactions",
        "get_assets",
        "get_liabilities",
        "get_portfolio_holdings",
        "get_net_worth",
    ] {
        let text = description(name);
        assert!(
            text.contains("100"),
            "{name} should say whether it is capped at 100 transactions"
        );
    }
}

#[test]
fn test_cancel_llm_chat_flag() {
    let rt = tokio::runtime::Runtime::new().unwrap();
    rt.block_on(async {
        let conv_id = 42_i64;
        crate::core::llm::cancel_llm_chat_for_test(conv_id)
            .await
            .unwrap();
        assert!(crate::core::llm::is_cancelled_for_test(conv_id));
        crate::core::llm::clear_cancelled_for_test(conv_id);
        assert!(!crate::core::llm::is_cancelled_for_test(conv_id));
    });
}
