use crate::{log_error, log_info};
use super::{build_prompt, classify_http_error, parse_summary, LlmError, LlmProvider, LlmRequest, MeetingSummary};
use reqwest::blocking::Client;
use serde::{Deserialize, Serialize};

pub struct OpenAiProvider;

#[derive(Serialize)]
struct ChatRequest {
    model: String,
    messages: Vec<Message>,
    temperature: f32,
}

#[derive(Serialize)]
struct Message {
    role: String,
    content: String,
}

#[derive(Deserialize)]
struct ChatResponse {
    choices: Vec<Choice>,
}

#[derive(Deserialize)]
struct Choice {
    message: ResponseMessage,
}

#[derive(Deserialize)]
struct ResponseMessage {
    content: String,
}

impl LlmProvider for OpenAiProvider {
    fn summarize(&self, request: &LlmRequest) -> Result<MeetingSummary, LlmError> {
        log_info!("[openai] summarize transcript_chars={} model={:?}", request.transcript.chars().count(), request.model);
        let prompt = build_prompt(&request.transcript, &request.language, request.notes.as_deref(), request.custom_system_prompt.as_deref());

        let body = ChatRequest {
            model: "gpt-4o-mini".to_string(),
            messages: vec![Message {
                role: "user".to_string(),
                content: prompt,
            }],
            temperature: 0.3,
        };

        let resp = Client::new()
            .post("https://api.openai.com/v1/chat/completions")
            .header("Authorization", format!("Bearer {}", request.api_key))
            .json(&body)
            .send()
            .map_err(|e| LlmError::NetworkError(e.to_string()))?;

        let status = resp.status().as_u16();
        log_info!("[openai] response status={}", status);
        if !resp.status().is_success() {
            let body_text = resp.text().unwrap_or_default();
            log_error!("[openai] HTTP {} body: {}", status, &body_text.chars().take(400).collect::<String>());
            return Err(classify_http_error(status, &body_text));
        }

        let chat_resp: ChatResponse = resp
            .json()
            .map_err(|e| LlmError::ParseError(format!("Failed to deserialize OpenAI response: {e}")))?;

        let content = chat_resp
            .choices
            .first()
            .map(|c| c.message.content.clone())
            .unwrap_or_default();

        parse_summary(&content)
    }
}
