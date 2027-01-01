use crate::core::calculator::evaluate;
use crate::core::llm_tools::tool_calculate;
use serde_json::json;

#[test]
fn test_calculate_is_exact_where_floats_are_not() {
    assert_eq!(evaluate("0.1 + 0.2").unwrap(), "0.3");
    assert_eq!(evaluate("19.99 * 3").unwrap(), "59.97");
    assert_eq!(evaluate("1000000.01 - 0.01").unwrap(), "1000000");
}

#[test]
fn test_calculate_precedence_and_grouping() {
    assert_eq!(evaluate("2 + 3 * (4 - 1)").unwrap(), "11");
    assert_eq!(evaluate("-2^2").unwrap(), "-4");
    assert_eq!(evaluate("2^3^2").unwrap(), "512");
    assert_eq!(evaluate("2^-2").unwrap(), "0.25");
}

#[test]
fn test_calculate_percent_and_division() {
    assert_eq!(evaluate("200 * 12.5%").unwrap(), "25");
    assert_eq!(evaluate("10 / 4").unwrap(), "2.5");
    assert_eq!(evaluate("1 / 3").unwrap(), "0.333333333333333333");
    assert_eq!(evaluate("2 / 3").unwrap(), "0.666666666666666667");
}

#[test]
fn test_calculate_rejects_invalid_input() {
    assert!(evaluate("").is_err());
    assert!(evaluate("1 / (2 - 2)")
        .unwrap_err()
        .contains("division by zero"));
    assert!(evaluate("(1 + 2").is_err());
    assert!(evaluate("1,000 + 1")
        .unwrap_err()
        .contains("unexpected character ','"));
    assert!(evaluate("2 ^ 0.5").is_err());
    assert!(evaluate("1.2.3").is_err());
}

#[test]
fn test_tool_calculate_returns_expression_and_result() {
    let result = tool_calculate(&json!({ "expression": "1234.56 - 200" })).unwrap();
    assert_eq!(
        result,
        json!({ "expression": "1234.56 - 200", "result": "1034.56" })
    );
    assert!(tool_calculate(&json!({})).is_err());
}
