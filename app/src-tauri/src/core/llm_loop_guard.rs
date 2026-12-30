//! Detects stalled tool-calling turns without treating long, progressing lookups as loops.

use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::hash::{Hash, Hasher};

/// Hard cap on tool-calling rounds in one assistant turn.
pub const MAX_TOOL_ROUNDS: usize = 40;
/// Consecutive stall rounds required before the first recovery nudge.
const STALL_STREAK_TO_NUDGE: usize = 2;

/// Returned when repeated lookups continue after a recovery nudge.
pub const LOOP_ABORT_MESSAGE: &str =
    "The assistant repeated the same lookups without new information, so this turn was stopped.";
/// Returned when a turn hits the tool-round safety budget while still making progress.
pub const BUDGET_ABORT_MESSAGE: &str =
    "This answer needed too many tool lookups. Ask a narrower question or continue from here.";

/// One tool invocation after it has been executed.
#[derive(Debug, Clone)]
pub struct ExecutedToolCall {
    pub name: String,
    pub arguments: Value,
    pub result: String,
}

/// What the chat loop should do after a tool-calling round.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LoopGuardDecision {
    Continue,
    Nudge { reminder: String },
    AbortLoop,
    AbortBudget,
}

#[derive(Debug, Clone, PartialEq, Eq, Hash)]
struct CallFingerprint {
    name: String,
    canonical_args: String,
    result_hash: u64,
}

/// Tracks tool fingerprints for the current user turn and decides whether to continue.
#[derive(Debug, Default)]
pub struct ToolLoopGuard {
    seen_calls: HashSet<CallFingerprint>,
    seen_transaction_windows: HashMap<String, u64>,
    round_signatures: Vec<Vec<CallFingerprint>>,
    stall_streak: usize,
    nudged: bool,
    tool_rounds: usize,
    last_stall_tools: Vec<String>,
}

impl ToolLoopGuard {
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    /// Records one executed tool round and returns the next loop action.
    pub fn record_round(&mut self, calls: &[ExecutedToolCall]) -> LoopGuardDecision {
        self.tool_rounds = self.tool_rounds.saturating_add(1);

        let fingerprints: Vec<CallFingerprint> = calls.iter().map(fingerprint_call).collect();
        let round_is_stall = !calls.is_empty()
            && calls
                .iter()
                .zip(fingerprints.iter())
                .all(|(call, fingerprint)| self.call_is_repeat(call, fingerprint));
        let cycle_stall = self.would_complete_cycle(&fingerprints);
        let stalled = round_is_stall || cycle_stall;

        if stalled {
            self.stall_streak = self.stall_streak.saturating_add(1);
            self.last_stall_tools = unique_tool_names(calls);
        } else {
            self.stall_streak = 0;
            self.nudged = false;
            self.last_stall_tools.clear();
        }

        for (call, fingerprint) in calls.iter().zip(fingerprints.iter()) {
            self.seen_calls.insert(fingerprint.clone());
            if let Some(window) = transaction_window_key(call) {
                self.seen_transaction_windows
                    .insert(window, fingerprint.result_hash);
            }
        }
        self.round_signatures.push(fingerprints);

        let mut decision = if self.nudged && stalled {
            LoopGuardDecision::AbortLoop
        } else if stalled && self.stall_streak >= STALL_STREAK_TO_NUDGE {
            self.nudged = true;
            LoopGuardDecision::Nudge {
                reminder: stall_reminder(&self.last_stall_tools),
            }
        } else {
            LoopGuardDecision::Continue
        };

        if self.tool_rounds >= MAX_TOOL_ROUNDS {
            decision = match decision {
                LoopGuardDecision::AbortLoop | LoopGuardDecision::Nudge { .. } => {
                    LoopGuardDecision::AbortLoop
                }
                LoopGuardDecision::Continue | LoopGuardDecision::AbortBudget => {
                    if stalled {
                        LoopGuardDecision::AbortLoop
                    } else {
                        LoopGuardDecision::AbortBudget
                    }
                }
            };
        }

        decision
    }

    fn call_is_repeat(&self, call: &ExecutedToolCall, fingerprint: &CallFingerprint) -> bool {
        if self.seen_calls.contains(fingerprint) {
            return true;
        }
        transaction_window_key(call).is_some_and(|window| {
            self.seen_transaction_windows
                .get(&window)
                .is_some_and(|previous_hash| *previous_hash == fingerprint.result_hash)
        })
    }

    fn would_complete_cycle(&self, fingerprints: &[CallFingerprint]) -> bool {
        let history = &self.round_signatures;
        if history.len() >= 3 {
            let a = &history[history.len() - 3];
            let b = &history[history.len() - 2];
            let c = &history[history.len() - 1];
            if a == c && a != b && fingerprints == b {
                return true;
            }
        }
        if history.len() >= 2 {
            let previous = &history[history.len() - 1];
            let before_previous = &history[history.len() - 2];
            if previous == before_previous && fingerprints == previous {
                return true;
            }
        }
        false
    }
}

fn fingerprint_call(call: &ExecutedToolCall) -> CallFingerprint {
    CallFingerprint {
        name: call.name.clone(),
        canonical_args: canonicalize_json(&call.arguments),
        result_hash: hash_result(&call.result),
    }
}

fn canonicalize_json(value: &Value) -> String {
    serde_json::to_string(&canonicalize_value(value)).unwrap_or_else(|_| value.to_string())
}

fn canonicalize_value(value: &Value) -> Value {
    match value {
        Value::Object(map) => {
            let mut keys: Vec<&String> = map.keys().collect();
            keys.sort();
            let mut ordered = serde_json::Map::new();
            for key in keys {
                if let Some(child) = map.get(key) {
                    ordered.insert(key.clone(), canonicalize_value(child));
                }
            }
            Value::Object(ordered)
        }
        Value::Array(items) => Value::Array(items.iter().map(canonicalize_value).collect()),
        other => other.clone(),
    }
}

fn hash_result(result: &str) -> u64 {
    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    result.hash(&mut hasher);
    hasher.finish()
}

fn transaction_window_key(call: &ExecutedToolCall) -> Option<String> {
    if call.name != "get_transactions" {
        return None;
    }
    let args = call.arguments.as_object();
    let field = |name: &str| -> String {
        args.and_then(|map| map.get(name))
            .map_or_else(|| "null".to_string(), canonicalize_json)
    };
    Some(format!(
        "account_id={}|category={}|payee={}|kind={}|start_date={}|end_date={}|sort={}",
        field("account_id"),
        field("category"),
        field("payee"),
        field("kind"),
        field("start_date"),
        field("end_date"),
        field("sort"),
    ))
}

fn unique_tool_names(calls: &[ExecutedToolCall]) -> Vec<String> {
    let mut names = Vec::new();
    for call in calls {
        if !names.iter().any(|name| name == &call.name) {
            names.push(call.name.clone());
        }
    }
    names
}

fn stall_reminder(tool_names: &[String]) -> String {
    let tools = if tool_names.is_empty() {
        "the same tools".to_string()
    } else {
        tool_names.join(", ")
    };
    format!(
        "You already called {tools} with the same arguments and received the same results. Use those previous results, change the query if you still need different data, or answer the user with what you already have. Do not repeat the same lookups."
    )
}

#[cfg(test)]
mod tests {
    use super::{
        ExecutedToolCall, LoopGuardDecision, ToolLoopGuard, BUDGET_ABORT_MESSAGE,
        LOOP_ABORT_MESSAGE, MAX_TOOL_ROUNDS,
    };
    use serde_json::json;

    fn call(name: &str, arguments: serde_json::Value, result: &str) -> ExecutedToolCall {
        ExecutedToolCall {
            name: name.to_string(),
            arguments,
            result: result.to_string(),
        }
    }

    fn accounts(result: &str) -> Vec<ExecutedToolCall> {
        vec![call("get_accounts", json!({}), result)]
    }

    fn transactions_page(end_date: &str, result: &str) -> Vec<ExecutedToolCall> {
        vec![call(
            "get_transactions",
            json!({ "end_date": end_date, "limit": 100 }),
            result,
        )]
    }

    #[test]
    fn canonical_arguments_ignore_object_key_order() {
        let mut guard = ToolLoopGuard::new();
        assert_eq!(
            guard.record_round(&[call(
                "get_transactions",
                json!({ "limit": 100, "end_date": "2024-01-31" }),
                "page",
            )]),
            LoopGuardDecision::Continue
        );
        assert_eq!(
            guard.record_round(&[call(
                "get_transactions",
                json!({ "end_date": "2024-01-31", "limit": 100 }),
                "page",
            )]),
            LoopGuardDecision::Continue
        );
        assert_eq!(guard.stall_streak, 1);
    }

    #[test]
    fn distinct_transaction_pages_are_progress() {
        let mut guard = ToolLoopGuard::new();
        for day in 1..=15 {
            let end_date = format!("2024-01-{day:02}");
            assert_eq!(
                guard.record_round(&transactions_page(&end_date, &format!("page-{day}"))),
                LoopGuardDecision::Continue
            );
        }
        assert_eq!(guard.stall_streak, 0);
        assert_eq!(guard.tool_rounds, 15);
    }

    #[test]
    fn identical_get_accounts_nudges_then_aborts() {
        let mut guard = ToolLoopGuard::new();
        assert_eq!(
            guard.record_round(&accounts("[]")),
            LoopGuardDecision::Continue
        );
        assert_eq!(
            guard.record_round(&accounts("[]")),
            LoopGuardDecision::Continue
        );
        match guard.record_round(&accounts("[]")) {
            LoopGuardDecision::Nudge { reminder } => {
                assert!(reminder.contains("get_accounts"));
            }
            other => panic!("expected nudge after three identical lookups, got {other:?}"),
        }
        assert_eq!(
            guard.record_round(&accounts("[]")),
            LoopGuardDecision::AbortLoop
        );
        assert!(LOOP_ABORT_MESSAGE.contains("repeated the same lookups"));
    }

    #[test]
    fn alternating_cycle_nudges_then_aborts() {
        let mut guard = ToolLoopGuard::new();
        let round_a = accounts("[]");
        let round_b = vec![call("get_categories", json!({}), "[\"Food\"]")];

        assert_eq!(guard.record_round(&round_a), LoopGuardDecision::Continue);
        assert_eq!(guard.record_round(&round_b), LoopGuardDecision::Continue);
        assert_eq!(guard.record_round(&round_a), LoopGuardDecision::Continue);
        match guard.record_round(&round_b) {
            LoopGuardDecision::Nudge { reminder } => {
                assert!(reminder.contains("get_categories"));
            }
            other => panic!("expected nudge after A/B/A/B cycle, got {other:?}"),
        }
        assert_eq!(guard.record_round(&round_a), LoopGuardDecision::AbortLoop);
    }

    #[test]
    fn same_transaction_window_is_a_pagination_stall() {
        let mut guard = ToolLoopGuard::new();
        let first = vec![call(
            "get_transactions",
            json!({ "end_date": "2024-01-31", "limit": 50 }),
            "same-page",
        )];
        let same_window_different_limit = vec![call(
            "get_transactions",
            json!({ "limit": 100, "end_date": "2024-01-31" }),
            "same-page",
        )];

        assert_eq!(guard.record_round(&first), LoopGuardDecision::Continue);
        assert_eq!(
            guard.record_round(&same_window_different_limit),
            LoopGuardDecision::Continue
        );
        assert_eq!(guard.stall_streak, 1);
        match guard.record_round(&same_window_different_limit) {
            LoopGuardDecision::Nudge { reminder } => {
                assert!(reminder.contains("get_transactions"));
            }
            other => panic!("expected pagination stall to nudge, got {other:?}"),
        }
    }

    #[test]
    fn moved_transaction_window_is_progress() {
        let mut guard = ToolLoopGuard::new();
        assert_eq!(
            guard.record_round(&transactions_page("2024-03-31", "march")),
            LoopGuardDecision::Continue
        );
        assert_eq!(
            guard.record_round(&transactions_page("2024-02-29", "february")),
            LoopGuardDecision::Continue
        );
        assert_eq!(guard.stall_streak, 0);
    }

    #[test]
    fn same_arguments_with_a_new_result_are_progress() {
        let mut guard = ToolLoopGuard::new();
        assert_eq!(
            guard.record_round(&accounts("[1]")),
            LoopGuardDecision::Continue
        );
        assert_eq!(
            guard.record_round(&accounts("[1,2]")),
            LoopGuardDecision::Continue
        );
        assert_eq!(guard.stall_streak, 0);
    }

    #[test]
    fn identical_failed_retries_stall() {
        let mut guard = ToolLoopGuard::new();
        let failed = vec![call(
            "get_payees",
            json!({}),
            "Error executing get_payees: db locked",
        )];
        assert_eq!(guard.record_round(&failed), LoopGuardDecision::Continue);
        assert_eq!(guard.record_round(&failed), LoopGuardDecision::Continue);
        assert!(matches!(
            guard.record_round(&failed),
            LoopGuardDecision::Nudge { .. }
        ));
    }

    #[test]
    fn progress_after_a_nudge_resets_the_stall() {
        let mut guard = ToolLoopGuard::new();
        let _ = guard.record_round(&accounts("[]"));
        let _ = guard.record_round(&accounts("[]"));
        assert!(matches!(
            guard.record_round(&accounts("[]")),
            LoopGuardDecision::Nudge { .. }
        ));
        assert_eq!(
            guard.record_round(&[call("get_categories", json!({}), "[]")]),
            LoopGuardDecision::Continue
        );
        assert!(!guard.nudged);
        assert_eq!(guard.stall_streak, 0);
    }

    #[test]
    fn safety_budget_uses_the_budget_error_after_progress_rounds() {
        let mut guard = ToolLoopGuard::new();
        for round in 1..MAX_TOOL_ROUNDS {
            let end_date = format!("2024-01-{round:02}");
            assert_eq!(
                guard.record_round(&transactions_page(&end_date, &format!("page-{round}"))),
                LoopGuardDecision::Continue
            );
        }
        assert_eq!(
            guard.record_round(&transactions_page("2023-12-01", "last-page")),
            LoopGuardDecision::AbortBudget
        );
        assert!(BUDGET_ABORT_MESSAGE.contains("too many tool lookups"));
        assert!(!BUDGET_ABORT_MESSAGE.contains("infinite loop"));
        assert!(!LOOP_ABORT_MESSAGE.contains("infinite loop"));
    }
}
