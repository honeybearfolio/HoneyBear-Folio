use crate::db_init;
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap, VecDeque};
use std::path::PathBuf;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

use super::llm::{
    build_system_prompt, build_tool_definitions, clear_cancelled, current_llm_settings,
    get_conversation_messages_db, is_cancelled, openai_api_url, save_message_db,
};
use super::llm_context::{
    compact_messages_if_needed, compaction_trigger_tokens, context_window_override,
    estimate_prompt_tokens, estimate_token_count, measure_context_usage,
    measure_context_usage_with_pending, resolve_context_window, ContextUsageSnapshot,
};
use super::llm_loop_guard::{
    ExecutedToolCall, LoopGuardDecision, ToolLoopGuard, BUDGET_ABORT_MESSAGE, LOOP_ABORT_MESSAGE,
};

/// Payload emitted to the frontend for each streamed token.
#[derive(Serialize, Clone)]
struct LlmTokenEvent {
    conversation_id: i64,
    token: String,
}

/// Payload emitted when tool calls start.
#[derive(Serialize, Clone)]
struct LlmToolCallEvent {
    conversation_id: i64,
    tool_name: String,
}

#[derive(Serialize, Clone)]
struct LlmChartEvent {
    conversation_id: i64,
    chart: Value,
}

/// Approximate performance metrics for a completed assistant response.
#[derive(Serialize, Clone)]
struct LlmMetricsPayload {
    /// Total wall-clock time, in milliseconds, from the first request sent to the
    /// LLM server for this turn to the final streamed chunk (excludes time spent
    /// waiting for the user, but includes any tool-call round trips).
    elapsed_ms: u64,
    /// Estimated number of output tokens generated across all rounds. The LLM
    /// server's streaming API does not reliably report exact token counts across
    /// the variety of OpenAI-compatible backends this app supports, so this is a
    /// rough heuristic (~4 characters per token) rather than an exact count.
    completion_tokens: u64,
    /// `completion_tokens` divided by the time actually spent generating text
    /// (i.e. excluding time spent executing tool calls between rounds).
    tokens_per_second: Option<f64>,
}

/// Payload emitted when the assistant message is done.
#[derive(Serialize, Clone)]
struct LlmDoneEvent {
    conversation_id: i64,
    full_content: String,
    metrics: Option<LlmMetricsPayload>,
}

/// Payload emitted on error.
#[derive(Serialize, Clone)]
struct LlmErrorEvent {
    conversation_id: i64,
    error: String,
}

/// Payload emitted for each streamed thinking token.
#[derive(Serialize, Clone)]
struct LlmThinkingEvent {
    conversation_id: i64,
    token: String,
}

/// Payload emitted to report status changes (thinking, querying tools, etc.).
#[derive(Serialize, Clone)]
struct LlmStatusEvent {
    conversation_id: i64,
    status: String,
}

/// Estimated prompt context usage for the chat UI.
#[derive(Serialize, Clone)]
struct LlmContextEvent {
    conversation_id: i64,
    prompt_tokens: u64,
    context_tokens: u64,
    free_tokens: u64,
    compaction_threshold_tokens: u64,
    percent_used: f64,
}

#[derive(Default)]
struct OpenAiToolCallDelta {
    id: Option<String>,
    name: String,
    arguments: String,
}

#[derive(Clone)]
struct ToolInvocation {
    id: Option<String>,
    name: String,
    arguments: Value,
}

fn emit_context_usage(
    app_handle: &AppHandle,
    conversation_id: i64,
    messages: &[Value],
    tools: &[Value],
    context_window: u32,
    pending_assistant_text: Option<&str>,
) {
    let usage = match pending_assistant_text.filter(|text| !text.is_empty()) {
        Some(pending) => {
            measure_context_usage_with_pending(messages, tools, context_window, pending)
        }
        None => measure_context_usage(messages, tools, context_window),
    };
    let _ = app_handle.emit(
        "llm-context",
        LlmContextEvent {
            conversation_id,
            prompt_tokens: usage.prompt_tokens,
            context_tokens: usage.context_tokens,
            free_tokens: usage.free_tokens,
            compaction_threshold_tokens: usage.compaction_threshold_tokens,
            percent_used: usage.percent_used,
        },
    );
}

fn streaming_pending_text(content: &str, thinking: &str) -> String {
    if content.is_empty() && thinking.is_empty() {
        return String::new();
    }
    if thinking.is_empty() {
        return content.to_string();
    }
    if content.is_empty() {
        return thinking.to_string();
    }
    format!("{thinking}\n{content}")
}

struct StreamingContextThrottle<'a> {
    content: &'a str,
    thinking: &'a str,
    last_emitted_pending_tokens: &'a mut u64,
}

fn maybe_emit_streaming_context_usage(
    app_handle: &AppHandle,
    conversation_id: i64,
    messages: &[Value],
    tools: &[Value],
    context_window: u32,
    stream: &mut StreamingContextThrottle<'_>,
) {
    let pending = streaming_pending_text(stream.content, stream.thinking);
    let pending_tokens = estimate_token_count(&pending);
    if *stream.last_emitted_pending_tokens == 0
        || pending_tokens >= stream.last_emitted_pending_tokens.saturating_add(256)
    {
        emit_context_usage(
            app_handle,
            conversation_id,
            messages,
            tools,
            context_window,
            Some(&pending),
        );
        *stream.last_emitted_pending_tokens = pending_tokens;
    }
}

fn build_prompt_messages(
    db_path: &PathBuf,
    conversation_id: i64,
) -> Result<(Vec<Value>, Vec<Value>), String> {
    let history = get_conversation_messages_db(db_path, conversation_id)?;
    let system_prompt = build_system_prompt(db_path);
    let tools = build_tool_definitions();
    let mut messages: Vec<Value> = vec![json!({
        "role": "system",
        "content": system_prompt,
    })];
    messages.extend(build_history_messages(&history)?);
    Ok((messages, tools))
}

/// Estimates how much of the model context window the conversation currently uses.
#[tauri::command]
pub async fn get_chat_context_usage(
    app_handle: AppHandle,
    conversation_id: i64,
) -> Result<ContextUsageSnapshot, String> {
    let settings = db_init::read_settings(&app_handle)?;
    let config = current_llm_settings(&settings)?;
    if config.model.is_empty() {
        return Err("No LLM model configured.".to_string());
    }
    let db_path = db_init::get_db_path(&app_handle)?;
    let (messages, tools) = build_prompt_messages(&db_path, conversation_id)?;
    let client = reqwest::Client::new();
    let context_window = resolve_context_window(
        &client,
        context_window_override(&settings),
        &config.url,
        config.api_key.as_deref(),
        &config.model,
    )
    .await;
    Ok(measure_context_usage(&messages, &tools, context_window))
}

/// Streams an LLM response from the configured backend for the given conversation.
#[tauri::command]
pub async fn llm_chat(
    app_handle: AppHandle,
    conversation_id: i64,
    user_message: String,
    think: Option<bool>,
) -> Result<(), String> {
    let settings = db_init::read_settings(&app_handle)?;
    let config = current_llm_settings(&settings)?;
    let base_url = config.url;
    let model = config.model;
    if model.is_empty() {
        return Err("No LLM model configured. Please set one in Settings.".to_string());
    }

    let db_path = db_init::get_db_path(&app_handle)?;
    let api_key = config.api_key;
    let think = think.unwrap_or(false);
    clear_cancelled(conversation_id);

    // The reply is delivered through events, not this command's return value.
    // Returning now closes the IPC request immediately. Holding it open ties the
    // generation to a webview fetch, which WebKit aborts when the window is
    // hidden or the assistant view is left — dropping the rest of the answer.
    tauri::async_runtime::spawn(async move {
        let result = async {
            save_message_db(
                &db_path,
                conversation_id,
                "user",
                Some(&user_message),
                None,
                None,
                None,
            )?;

            let (mut messages, tools) = build_prompt_messages(&db_path, conversation_id)?;

            let client = reqwest::Client::new();
            let context_window = resolve_context_window(
                &client,
                context_window_override(&settings),
                &base_url,
                api_key.as_deref(),
                &model,
            )
            .await;
            if estimate_prompt_tokens(&messages, &tools) > compaction_trigger_tokens(context_window)
            {
                let _ = app_handle.emit(
                    "llm-status",
                    LlmStatusEvent {
                        conversation_id,
                        status: "compacting_context".to_string(),
                    },
                );
            }
            let _ = compact_messages_if_needed(
                &client,
                &base_url,
                api_key.as_deref(),
                &model,
                &mut messages,
                &tools,
                context_window,
            )
            .await?;

            emit_context_usage(
                &app_handle,
                conversation_id,
                &messages,
                &tools,
                context_window,
                None,
            );

            run_chat_loop(
                &app_handle,
                &base_url,
                api_key.as_deref(),
                &model,
                &db_path,
                conversation_id,
                &mut messages,
                &tools,
                think,
                context_window,
            )
            .await
        }
        .await;

        if let Err(error) = result {
            let _ = app_handle.emit(
                "llm-error",
                LlmErrorEvent {
                    conversation_id,
                    error,
                },
            );
        }
    });

    Ok(())
}

fn build_history_messages(history: &[super::llm::ChatMessage]) -> Result<Vec<Value>, String> {
    let mut messages = Vec::with_capacity(history.len());
    let mut openai_ids_for_legacy_tools: HashMap<String, VecDeque<String>> = HashMap::new();

    for msg in history {
        let mut message = json!({ "role": msg.role });
        if let Some(content) = &msg.content {
            message["content"] = json!(content);
        }

        if let Some(tool_calls) = &msg.tool_calls {
            let calls: Value = serde_json::from_str(tool_calls)
                .map_err(|e| format!("Invalid stored LLM tool calls: {e}"))?;
            let calls = calls
                .as_array()
                .ok_or_else(|| "Stored LLM tool calls must be an array.".to_string())?;
            let mut converted = Vec::with_capacity(calls.len());

            for (index, call) in calls.iter().enumerate() {
                let name = call["function"]["name"].as_str().ok_or_else(|| {
                    "Stored LLM tool call is missing its function name.".to_string()
                })?;
                let raw_arguments = &call["function"]["arguments"];
                let arguments = if let Some(arguments) = raw_arguments.as_str() {
                    serde_json::from_str(arguments)
                        .map_err(|e| format!("Invalid stored arguments for {name}: {e}"))?
                } else {
                    raw_arguments.clone()
                };

                let id = call["id"]
                    .as_str()
                    .map_or_else(|| format!("call_{}_{}", msg.id, index), str::to_string);
                if call["id"].as_str().is_none() {
                    openai_ids_for_legacy_tools
                        .entry(name.to_string())
                        .or_default()
                        .push_back(id.clone());
                }
                converted.push(json!({
                    "id": id,
                    "type": "function",
                    "function": {
                        "name": name,
                        "arguments": arguments.to_string(),
                    }
                }));
            }
            message["tool_calls"] = json!(converted);
        }

        if msg.role == "tool" {
            if let Some(stored_id) = &msg.tool_call_id {
                let id = openai_ids_for_legacy_tools
                    .get_mut(stored_id)
                    .and_then(VecDeque::pop_front)
                    .unwrap_or_else(|| stored_id.clone());
                message["tool_call_id"] = json!(id);
            }
        } else if let Some(tool_call_id) = &msg.tool_call_id {
            message["tool_call_id"] = json!(tool_call_id);
        }

        messages.push(message);
    }

    Ok(messages)
}

#[allow(clippy::too_many_arguments)]
async fn run_chat_loop(
    app_handle: &AppHandle,
    base_url: &str,
    api_key: Option<&str>,
    model: &str,
    db_path: &PathBuf,
    conversation_id: i64,
    messages: &mut Vec<Value>,
    tools: &[Value],
    think: bool,
    context_window: u32,
) -> Result<(), String> {
    let client = reqwest::Client::new();
    let url = openai_api_url(base_url, "/chat/completions")?;

    let overall_start = Instant::now();
    let mut total_completion_tokens: u64 = 0;
    let mut total_generation_time = Duration::ZERO;
    let mut loop_guard = ToolLoopGuard::new();
    let mut round = 0_usize;

    loop {
        round = round.saturating_add(1);
        if is_cancelled(conversation_id) {
            clear_cancelled(conversation_id);
            let _ = app_handle.emit(
                "llm-done",
                LlmDoneEvent {
                    conversation_id,
                    full_content: String::new(),
                    metrics: None,
                },
            );
            return Ok(());
        }

        let _ = app_handle.emit(
            "llm-status",
            LlmStatusEvent {
                conversation_id,
                status: if round == 1 {
                    "thinking".to_string()
                } else {
                    "thinking_tools".to_string()
                },
            },
        );

        if estimate_prompt_tokens(messages, tools) > compaction_trigger_tokens(context_window) {
            let _ = app_handle.emit(
                "llm-status",
                LlmStatusEvent {
                    conversation_id,
                    status: "compacting_context".to_string(),
                },
            );
        }
        let _ = compact_messages_if_needed(
            &client,
            base_url,
            api_key,
            model,
            messages,
            tools,
            context_window,
        )
        .await?;

        emit_context_usage(
            app_handle,
            conversation_id,
            messages,
            tools,
            context_window,
            None,
        );

        let mut body = json!({
            "model": model,
            "messages": messages,
            "tools": tools,
            "stream": true,
        });
        if think {
            body["reasoning_effort"] = json!("high");
        }

        let mut request = client.post(&url).json(&body);
        if let Some(key) = api_key.filter(|key| !key.is_empty()) {
            request = request.bearer_auth(key);
        }
        let resp = request
            .send()
            .await
            .map_err(|e| format!("Failed to connect to the LLM server: {e}"))?;

        if !resp.status().is_success() {
            let status = resp.status();
            let text = resp.text().await.unwrap_or_default();
            return Err(format!("LLM server returned {status}: {text}"));
        }

        let round_start = Instant::now();
        let mut full_content = String::new();
        let mut full_thinking = String::new();
        let mut tool_calls: Vec<ToolInvocation> = Vec::new();
        let mut openai_tool_calls: BTreeMap<usize, OpenAiToolCallDelta> = BTreeMap::new();
        let mut buffer = String::new();

        let mut first_token = true;
        let mut last_streaming_context_emit = 0_u64;

        let mut stream = resp;
        while let Some(chunk) = stream.chunk().await.map_err(|e| e.to_string())? {
            if is_cancelled(conversation_id) {
                clear_cancelled(conversation_id);
                if !full_content.is_empty() || !full_thinking.is_empty() {
                    let _ = save_message_db(
                        db_path,
                        conversation_id,
                        "assistant",
                        if full_content.is_empty() {
                            None
                        } else {
                            Some(&full_content)
                        },
                        None,
                        None,
                        if full_thinking.is_empty() {
                            None
                        } else {
                            Some(&full_thinking)
                        },
                    );
                }
                let pending = streaming_pending_text(&full_content, &full_thinking);
                emit_context_usage(
                    app_handle,
                    conversation_id,
                    messages,
                    tools,
                    context_window,
                    if pending.is_empty() {
                        None
                    } else {
                        Some(&pending)
                    },
                );
                let _ = app_handle.emit(
                    "llm-done",
                    LlmDoneEvent {
                        conversation_id,
                        full_content,
                        metrics: None,
                    },
                );
                return Ok(());
            }

            buffer.push_str(&String::from_utf8_lossy(&chunk));

            while let Some(newline_pos) = buffer.find('\n') {
                let line = buffer[..newline_pos].trim().to_string();
                buffer = buffer[newline_pos + 1..].to_string();

                if line.is_empty() {
                    continue;
                }

                if let Some(data) = line.strip_prefix("data:").map(str::trim) {
                    if data == "[DONE]" {
                        continue;
                    }
                    let chunk_data: Value = serde_json::from_str(data)
                        .map_err(|e| format!("Invalid response from LLM server: {e}"))?;
                    if let Some(error) = chunk_data.get("error") {
                        return Err(format!("LLM server error: {error}"));
                    }
                    let Some(delta) = chunk_data["choices"][0]["delta"].as_object() else {
                        continue;
                    };
                    if let Some(thinking) = delta
                        .get("reasoning_content")
                        .or_else(|| delta.get("reasoning"))
                        .and_then(Value::as_str)
                        .filter(|s| !s.is_empty())
                    {
                        full_thinking.push_str(thinking);
                        let _ = app_handle.emit(
                            "llm-thinking",
                            LlmThinkingEvent {
                                conversation_id,
                                token: thinking.to_string(),
                            },
                        );
                    }
                    if let Some(content) = delta.get("content").and_then(Value::as_str) {
                        if !content.is_empty() {
                            emit_chat_content(
                                app_handle,
                                conversation_id,
                                content,
                                &mut first_token,
                                &mut full_content,
                            );
                        }
                    }
                    if let Some(calls) = delta.get("tool_calls").and_then(Value::as_array) {
                        for call in calls {
                            let Some(index) = call["index"].as_u64() else {
                                continue;
                            };
                            let index = usize::try_from(index)
                                .map_err(|e| format!("Invalid tool call index: {e}"))?;
                            let entry = openai_tool_calls.entry(index).or_default();
                            if let Some(id) = call["id"].as_str() {
                                entry.id = Some(id.to_string());
                            }
                            if let Some(name) = call["function"]["name"].as_str() {
                                entry.name.push_str(name);
                            }
                            if let Some(arguments) = call["function"]["arguments"].as_str() {
                                entry.arguments.push_str(arguments);
                            }
                        }
                    }
                    if !full_thinking.is_empty() || !full_content.is_empty() {
                        maybe_emit_streaming_context_usage(
                            app_handle,
                            conversation_id,
                            messages,
                            tools,
                            context_window,
                            &mut StreamingContextThrottle {
                                content: &full_content,
                                thinking: &full_thinking,
                                last_emitted_pending_tokens: &mut last_streaming_context_emit,
                            },
                        );
                    }
                }
            }
        }

        total_generation_time += round_start.elapsed();
        total_completion_tokens +=
            estimate_token_count(&full_content) + estimate_token_count(&full_thinking);

        for (_, call) in openai_tool_calls {
            let id = call
                .id
                .filter(|id| !id.is_empty())
                .ok_or_else(|| format!("LLM tool call {} is missing its ID.", call.name))?;
            if call.name.is_empty() {
                return Err("LLM tool call is missing its function name.".to_string());
            }
            let argument_text = if call.arguments.trim().is_empty() {
                "{}"
            } else {
                &call.arguments
            };
            let arguments = serde_json::from_str(argument_text).map_err(|e| {
                format!("LLM returned invalid tool arguments for {}: {e}", call.name)
            })?;
            tool_calls.push(ToolInvocation {
                id: Some(id),
                name: call.name,
                arguments,
            });
        }

        if !tool_calls.is_empty() {
            let _ = app_handle.emit(
                "llm-status",
                LlmStatusEvent {
                    conversation_id,
                    status: "querying_tools".to_string(),
                },
            );
            let stored_tool_calls = json!(tool_calls
                .iter()
                .map(|call| json!({
                    "id": call.id,
                    "type": "function",
                    "function": {
                        "name": call.name,
                        "arguments": call.arguments.to_string(),
                    }
                }))
                .collect::<Vec<_>>());
            let tc_json = serde_json::to_string(&stored_tool_calls).map_err(|e| e.to_string())?;
            save_message_db(
                db_path,
                conversation_id,
                "assistant",
                if full_content.is_empty() {
                    None
                } else {
                    Some(&full_content)
                },
                Some(&tc_json),
                None,
                if full_thinking.is_empty() {
                    None
                } else {
                    Some(&full_thinking)
                },
            )?;

            let mut assistant_msg = json!({ "role": "assistant" });
            if !full_content.is_empty() {
                assistant_msg["content"] = json!(full_content);
            }
            assistant_msg["tool_calls"] = stored_tool_calls;
            messages.push(assistant_msg);
            emit_context_usage(
                app_handle,
                conversation_id,
                messages,
                tools,
                context_window,
                None,
            );

            let mut executed_calls = Vec::with_capacity(tool_calls.len());
            for tc in &tool_calls {
                let tool_name = &tc.name;
                let _ = app_handle.emit(
                    "llm-tool-call",
                    LlmToolCallEvent {
                        conversation_id,
                        tool_name: tool_name.clone(),
                    },
                );

                let tool_result =
                    super::llm_tools::execute_tool(&client, db_path, tool_name, &tc.arguments)
                        .await;
                let result = match tool_result {
                    Ok(val) => {
                        if tool_name == "generate_chart"
                            && val.get("status").and_then(Value::as_str) == Some("chart_ready")
                        {
                            let _ = app_handle.emit(
                                "llm-chart",
                                LlmChartEvent {
                                    conversation_id,
                                    chart: tc.arguments.clone(),
                                },
                            );
                        }
                        serde_json::to_string(&val).unwrap_or_default()
                    }
                    Err(e) => format!("Error executing {tool_name}: {e}"),
                };

                save_message_db(
                    db_path,
                    conversation_id,
                    "tool",
                    Some(&result),
                    None,
                    Some(tc.id.as_deref().unwrap_or(tool_name)),
                    None,
                )?;

                let mut tool_message = json!({
                    "role": "tool",
                    "content": result.clone(),
                });
                if let Some(id) = &tc.id {
                    tool_message["tool_call_id"] = json!(id);
                }
                messages.push(tool_message);
                executed_calls.push(ExecutedToolCall {
                    name: tool_name.clone(),
                    arguments: tc.arguments.clone(),
                    result,
                });
                emit_context_usage(
                    app_handle,
                    conversation_id,
                    messages,
                    tools,
                    context_window,
                    None,
                );
            }

            match loop_guard.record_round(&executed_calls) {
                LoopGuardDecision::Continue => {}
                LoopGuardDecision::Nudge { reminder } => {
                    messages.push(json!({
                        "role": "system",
                        "content": reminder,
                    }));
                }
                LoopGuardDecision::AbortLoop => {
                    return Err(LOOP_ABORT_MESSAGE.to_string());
                }
                LoopGuardDecision::AbortBudget => {
                    return Err(BUDGET_ABORT_MESSAGE.to_string());
                }
            }

            full_content = String::new();
            full_thinking = String::new();
            tool_calls = Vec::new();
            continue;
        }

        if !full_content.is_empty() || !full_thinking.is_empty() {
            save_message_db(
                db_path,
                conversation_id,
                "assistant",
                if full_content.is_empty() {
                    None
                } else {
                    Some(&full_content)
                },
                None,
                None,
                if full_thinking.is_empty() {
                    None
                } else {
                    Some(&full_thinking)
                },
            )?;
        }

        let elapsed_ms = overall_start.elapsed().as_millis() as u64;
        let generation_secs = total_generation_time.as_secs_f64();
        let tokens_per_second = if generation_secs > 0.0 {
            Some(total_completion_tokens as f64 / generation_secs)
        } else {
            None
        };

        let pending = streaming_pending_text(&full_content, &full_thinking);
        emit_context_usage(
            app_handle,
            conversation_id,
            messages,
            tools,
            context_window,
            if pending.is_empty() {
                None
            } else {
                Some(&pending)
            },
        );

        let _ = app_handle.emit(
            "llm-done",
            LlmDoneEvent {
                conversation_id,
                full_content,
                metrics: Some(LlmMetricsPayload {
                    elapsed_ms,
                    completion_tokens: total_completion_tokens,
                    tokens_per_second,
                }),
            },
        );

        return Ok(());
    }
}

fn emit_chat_content(
    app_handle: &AppHandle,
    conversation_id: i64,
    content: &str,
    first_token: &mut bool,
    full_content: &mut String,
) {
    if *first_token {
        *first_token = false;
        let _ = app_handle.emit(
            "llm-status",
            LlmStatusEvent {
                conversation_id,
                status: "generating".to_string(),
            },
        );
    }

    full_content.push_str(content);
    let _ = app_handle.emit(
        "llm-token",
        LlmTokenEvent {
            conversation_id,
            token: content.to_string(),
        },
    );
}

#[cfg(test)]
mod tests {
    use super::build_history_messages;
    use crate::core::llm::ChatMessage;
    use serde_json::json;

    fn message(role: &str, tool_calls: Option<&str>, tool_call_id: Option<&str>) -> ChatMessage {
        ChatMessage {
            id: 7,
            conversation_id: 1,
            role: role.to_string(),
            content: None,
            tool_calls: tool_calls.map(str::to_string),
            tool_call_id: tool_call_id.map(str::to_string),
            created_at: String::new(),
            thinking: None,
        }
    }

    #[test]
    fn history_conversion_keeps_legacy_ollama_tool_results_linked_for_openai() {
        let history = vec![
            message(
                "assistant",
                Some(r#"[{"function":{"name":"get_accounts","arguments":{}}}]"#),
                None,
            ),
            message("tool", None, Some("get_accounts")),
        ];

        let converted = build_history_messages(&history).unwrap();
        let call_id = converted[0]["tool_calls"][0]["id"].as_str().unwrap();
        assert_eq!(converted[1]["tool_call_id"], json!(call_id));
        assert_eq!(converted[0]["tool_calls"][0]["function"]["arguments"], "{}");
    }

    #[test]
    fn history_conversion_keeps_openai_tool_call_ids() {
        let history = vec![
            message(
                "assistant",
                Some(
                    r#"[{"id":"call-1","type":"function","function":{"name":"get_accounts","arguments":"{}"}}]"#,
                ),
                None,
            ),
            message("tool", None, Some("call-1")),
        ];

        let converted = build_history_messages(&history).unwrap();
        assert_eq!(converted[0]["tool_calls"][0]["id"], "call-1");
        assert_eq!(converted[0]["tool_calls"][0]["function"]["arguments"], "{}");
        assert_eq!(converted[1]["tool_call_id"], "call-1");
        assert!(converted[1].get("tool_name").is_none());
    }

    #[test]
    fn estimate_token_count_is_zero_for_empty_text() {
        assert_eq!(super::estimate_token_count(""), 0);
    }

    #[test]
    fn estimate_token_count_scales_with_length_and_never_zero_for_nonempty_text() {
        assert_eq!(super::estimate_token_count("hi"), 1);
        let short = super::estimate_token_count("hello world");
        let long = super::estimate_token_count(&"hello world ".repeat(20));
        assert!(long > short);
    }
}
