//! Integration test: LLM summarization with mock HTTP server.
//!
//! Spins up a local mock HTTP server that responds to OpenAI-style chat completion
//! endpoint with a canned structured summary. Verifies that the response can be
//! parsed into a valid MeetingSummary with expected fields.
//!
//! Maps to: Gen 3 AC 3 - summarize LLM mock integration test
//! Tests the HTTP→parse pipeline without real API keys or network.

mod common;

use common::MockLlmServer;
use meetly_lib::llm::{parse_summary, MeetingSummary};

#[test]
fn summarize_via_mock_server_returns_valid_meeting_summary() {
    let server = MockLlmServer::start();

    // Make a request to the mock server (simulating what OpenAI provider does)
    let client = reqwest::blocking::Client::new();
    let body = serde_json::json!({
        "model": "gpt-4o-mini",
        "messages": [{"role": "user", "content": "Summarize this meeting"}],
        "temperature": 0.3
    });

    let resp = client
        .post(format!("{}/v1/chat/completions", server.url))
        .header("Authorization", "Bearer test-key")
        .json(&body)
        .send()
        .expect("request to mock server");

    assert_eq!(resp.status(), 200);

    // Parse the response the same way the OpenAI provider does
    let resp_json: serde_json::Value = resp.json().expect("parse response JSON");
    let content = resp_json["choices"][0]["message"]["content"]
        .as_str()
        .expect("extract content");

    let summary: MeetingSummary = parse_summary(content).expect("parse into MeetingSummary");

    // AC 3: Assert expected fields
    assert_eq!(summary.one_liner, "Team discussed Q3 roadmap priorities");
    assert_eq!(summary.key_topics, vec!["roadmap", "hiring", "budget"]);
    assert_eq!(summary.decisions, vec!["Proceed with Plan B"]);
    assert_eq!(
        summary.action_items,
        vec!["Alice to draft proposal by Friday"]
    );
    assert_eq!(
        summary.next_steps,
        vec!["Follow-up meeting next Tuesday"]
    );
}

#[test]
fn parse_summary_handles_markdown_fenced_json_from_mock() {
    // Verify that parse_summary correctly strips markdown fences
    // (common LLM response pattern)
    let fenced = format!("```json\n{}\n```", common::CANNED_SUMMARY_JSON);
    let summary: MeetingSummary = parse_summary(&fenced).expect("parse fenced JSON");
    assert_eq!(summary.one_liner, "Team discussed Q3 roadmap priorities");
    assert_eq!(summary.key_topics.len(), 3);
}
