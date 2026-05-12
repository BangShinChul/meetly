use crate::{log_error, log_info};
use super::{build_prompt, classify_http_error, parse_summary, LlmError, LlmProvider, LlmRequest, MeetingSummary};
use reqwest::blocking::Client;
use serde::{Deserialize, Serialize};

pub struct AnthropicProvider;

#[derive(Serialize)]
struct AnthropicRequest {
    model: String,
    max_tokens: u32,
    messages: Vec<AnthropicMessage>,
    temperature: f32,
}

#[derive(Serialize)]
struct AnthropicMessage {
    role: String,
    content: String,
}

#[derive(Deserialize)]
struct AnthropicResponse {
    content: Vec<ContentBlock>,
}

#[derive(Deserialize)]
struct ContentBlock {
    text: String,
}

impl LlmProvider for AnthropicProvider {
    fn summarize(&self, request: &LlmRequest) -> Result<MeetingSummary, LlmError> {
        log_info!("[anthropic] summarize transcript_chars={} model={:?}", request.transcript.chars().count(), request.model);
        let prompt = build_prompt(&request.transcript, &request.language, request.notes.as_deref(), request.custom_system_prompt.as_deref());

        let body = AnthropicRequest {
            model: "claude-sonnet-4-20250514".to_string(),
            max_tokens: 2048,
            messages: vec![AnthropicMessage {
                role: "user".to_string(),
                content: prompt,
            }],
            temperature: 0.3,
        };

        let resp = Client::new()
            .post("https://api.anthropic.com/v1/messages")
            .header("x-api-key", &request.api_key)
            .header("anthropic-version", "2023-06-01")
            .header("content-type", "application/json")
            .json(&body)
            .send()
            .map_err(|e| LlmError::NetworkError(e.to_string()))?;

        let status = resp.status().as_u16();
        log_info!("[anthropic] response status={}", status);
        if !resp.status().is_success() {
            let body_text = resp.text().unwrap_or_default();
            log_error!("[anthropic] HTTP {} body: {}", status, &body_text.chars().take(400).collect::<String>());
            return Err(classify_http_error(status, &body_text));
        }

        let api_resp: AnthropicResponse = resp
            .json()
            .map_err(|e| LlmError::ParseError(format!("Failed to deserialize Anthropic response: {e}")))?;

        let content = api_resp
            .content
            .first()
            .map(|b| b.text.clone())
            .unwrap_or_default();

        parse_summary(&content)
    }
}
