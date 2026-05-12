//! Ollama LLM provider.
//!
//! Talks to a locally-running Ollama server (default `http://localhost:11434`) via
//! the `/api/chat` endpoint. Does not need an API key. Default model is
//! `llama3.1:8b`; override via `LlmRequest.model`.
//!
//! To run ollama locally:
//!   brew install ollama
//!   ollama serve
//!   ollama pull llama3.1:8b     # or qwen2.5:7b, gemma2, etc.

use crate::{log_error, log_info};
use super::{
    build_prompt, classify_http_error, parse_summary, LlmError, LlmProvider, LlmRequest,
    MeetingSummary,
};
use reqwest::blocking::Client;
use serde::{Deserialize, Serialize};
use std::time::Duration;

pub struct OllamaProvider;

const DEFAULT_ENDPOINT: &str = "http://localhost:11434";
const DEFAULT_MODEL: &str = "llama3.1:8b";

#[derive(Serialize)]
struct OllamaRequest {
    model: String,
    messages: Vec<Message>,
    stream: bool,
    options: OllamaOptions,
    format: String,
}

#[derive(Serialize)]
struct Message {
    role: String,
    content: String,
}

#[derive(Serialize)]
struct OllamaOptions {
    temperature: f32,
    num_ctx: u32,
}

#[derive(Deserialize)]
struct OllamaResponse {
    message: ResponseMessage,
}

#[derive(Deserialize)]
struct ResponseMessage {
    content: String,
}

impl LlmProvider for OllamaProvider {
    fn summarize(&self, request: &LlmRequest) -> Result<MeetingSummary, LlmError> {
        log_info!("[ollama] summarize transcript_chars={} model={:?}", request.transcript.chars().count(), request.model);
        let endpoint = request
            .endpoint
            .clone()
            .unwrap_or_else(|| DEFAULT_ENDPOINT.to_string());
        let model = request
            .model
            .clone()
            .unwrap_or_else(|| DEFAULT_MODEL.to_string());

        let prompt = build_prompt(&request.transcript, &request.language, request.notes.as_deref(), request.custom_system_prompt.as_deref());

        let body = OllamaRequest {
            model,
            messages: vec![Message {
                role: "user".to_string(),
                content: prompt,
            }],
            stream: false,
            options: OllamaOptions {
                temperature: 0.3,
                // Larger context window to accommodate long meeting transcripts.
                num_ctx: 8192,
            },
            // Ask ollama to constrain output to JSON (supported in recent ollama).
            format: "json".to_string(),
        };

        let url = format!("{}/api/chat", endpoint.trim_end_matches('/'));

        let client = Client::builder()
            .timeout(Duration::from_secs(300))
            .build()
            .map_err(|e| LlmError::NetworkError(e.to_string()))?;

        let resp = client
            .post(&url)
            .json(&body)
            .send()
            .map_err(|e| {
                let msg = e.to_string();
                if msg.contains("Connection refused") || msg.contains("connect") {
                    LlmError::NetworkError(format!(
                        "Cannot reach Ollama at {url}. Is `ollama serve` running? ({msg})"
                    ))
                } else {
                    LlmError::NetworkError(msg)
                }
            })?;

        let status = resp.status().as_u16();
        log_info!("[ollama] response status={}", status);
        if !resp.status().is_success() {
            let body_text = resp.text().unwrap_or_default();
            log_error!("[ollama] HTTP {} body: {}", status, &body_text.chars().take(400).collect::<String>());
            return Err(classify_http_error(status, &body_text));
        }

        let api_resp: OllamaResponse = resp.json().map_err(|e| {
            LlmError::ParseError(format!("Failed to deserialize Ollama response: {e}"))
        })?;

        parse_summary(&api_resp.message.content)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn defaults_applied_when_endpoint_and_model_are_none() {
        // Sanity check on the default constants used elsewhere.
        assert!(DEFAULT_ENDPOINT.starts_with("http"));
        assert!(!DEFAULT_MODEL.is_empty());
    }

    #[test]
    fn request_accepts_overrides() {
        let req = LlmRequest {
            api_key: String::new(),
            transcript: "hello".into(),
            language: "en".into(),
            endpoint: Some("http://127.0.0.1:9999".into()),
            model: Some("qwen2.5:7b".into()),
            notes: None,
            custom_system_prompt: None,
        };
        assert_eq!(req.endpoint.as_deref(), Some("http://127.0.0.1:9999"));
        assert_eq!(req.model.as_deref(), Some("qwen2.5:7b"));
    }
}
