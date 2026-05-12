//! Amazon Bedrock LLM provider.
//!
//! Uses Bedrock Runtime's `InvokeModel` endpoint with the new simplified
//! **Bedrock API Key** authentication (Bearer token), which avoids a full
//! AWS SigV4 dependency.
//!
//! Auth precedence:
//!   1. `LlmRequest.api_key` if non-empty
//!   2. `AWS_BEARER_TOKEN_BEDROCK` environment variable
//!
//! Region precedence:
//!   1. `LlmRequest.endpoint` if set (e.g. "us-east-1" or full URL)
//!   2. `AWS_REGION` / `AWS_DEFAULT_REGION` env var
//!   3. Default: `us-east-1`
//!
//! Default model id: `us.anthropic.claude-3-5-sonnet-20241022-v2:0`.
//! Set `LlmRequest.model` to override (e.g. `anthropic.claude-3-5-haiku-20241022-v1:0`).
//!
//! This adapter uses the Anthropic Messages body schema on Bedrock. Other model
//! families (Amazon Titan, Meta Llama on Bedrock, Mistral) use different body
//! formats and are out of scope.

use super::{
    build_prompt, classify_http_error, parse_summary, LlmError, LlmProvider, LlmRequest,
    MeetingSummary,
};
use crate::{log_error, log_info, log_warn};
use reqwest::blocking::Client;
use serde::{Deserialize, Serialize};
use std::time::Duration;

pub struct BedrockProvider;

const DEFAULT_REGION: &str = "us-east-1";
const DEFAULT_MODEL: &str = "us.anthropic.claude-3-5-sonnet-20241022-v2:0";

#[derive(Serialize)]
struct AnthropicOnBedrockRequest {
    anthropic_version: String,
    max_tokens: u32,
    messages: Vec<Message>,
    /// Some models (Claude Opus 4.7+ reasoning) reject this field.
    /// We omit it entirely via serde when None.
    #[serde(skip_serializing_if = "Option::is_none")]
    temperature: Option<f32>,
}

#[derive(Serialize)]
struct Message {
    role: String,
    content: String,
}

#[derive(Deserialize)]
struct AnthropicOnBedrockResponse {
    content: Vec<ContentBlock>,
}

#[derive(Deserialize)]
struct ContentBlock {
    text: String,
}

fn resolve_bearer_token(request: &LlmRequest) -> Result<String, LlmError> {
    if !request.api_key.is_empty() {
        return Ok(request.api_key.clone());
    }
    if let Ok(token) = std::env::var("AWS_BEARER_TOKEN_BEDROCK") {
        if !token.is_empty() {
            return Ok(token);
        }
    }
    Err(LlmError::InvalidKey(
        "No Bedrock bearer token provided. Set AWS_BEARER_TOKEN_BEDROCK or pass api_key."
            .to_string(),
    ))
}

fn resolve_region(request: &LlmRequest) -> String {
    if let Some(ref ep) = request.endpoint {
        if !ep.is_empty() {
            // If the caller passed a full URL, extract region or just use the URL as-is later.
            // Here we only need the region portion when the caller passes a short region.
            if !ep.starts_with("http") {
                return ep.clone();
            }
        }
    }
    std::env::var("AWS_REGION")
        .or_else(|_| std::env::var("AWS_DEFAULT_REGION"))
        .unwrap_or_else(|_| DEFAULT_REGION.to_string())
}

fn invoke_url(endpoint: &Option<String>, region: &str, model_id: &str) -> String {
    if let Some(ep) = endpoint {
        if ep.starts_with("http") {
            return format!(
                "{}/model/{}/invoke",
                ep.trim_end_matches('/'),
                urlencode(model_id)
            );
        }
    }
    format!(
        "https://bedrock-runtime.{}.amazonaws.com/model/{}/invoke",
        region,
        urlencode(model_id)
    )
}

fn urlencode(s: &str) -> String {
    // Model ids contain : and . which are safe, but : needs encoding in some path positions.
    s.replace(':', "%3A")
}

/// Whether a given model accepts the `temperature` request field.
/// Newer Anthropic "reasoning" models (Opus 4.7+, likely 4.8+, 5.x too)
/// reject it with HTTP 400 "`temperature` is deprecated for this model."
///
/// Heuristic: parse the version number out of a `claude-<family>-<major>-<minor>`
/// segment and return false if major.minor >= 4.7. Models that don't match the
/// expected pattern default to "supported" (old behavior).
pub(crate) fn model_supports_temperature(model_id: &str) -> bool {
    let id = model_id.to_lowercase();

    // Explicit denylist for exact known-bad ids (covers cases where version
    // parsing might miss).
    const EXPLICIT_DENY: &[&str] = &[
        "claude-opus-4-7",
        "claude-sonnet-4-7",
        "claude-haiku-4-7",
    ];
    if EXPLICIT_DENY.iter().any(|p| id.contains(p)) {
        return false;
    }

    // Parse version: look for "claude-<family>-<major>-<minor>" and treat
    // any major.minor >= 4.7 as reasoning-mode.
    for fam in ["opus", "sonnet", "haiku"] {
        if let Some(rest) = id.split(&format!("claude-{fam}-")).nth(1) {
            let head: String = rest
                .chars()
                .take_while(|c| c.is_ascii_digit() || *c == '-')
                .collect();
            let parts: Vec<&str> = head.split('-').filter(|s| !s.is_empty()).collect();
            if parts.len() >= 2 {
                if let (Ok(maj), Ok(min)) =
                    (parts[0].parse::<u32>(), parts[1].parse::<u32>())
                {
                    // Anything 5.x and up, or 4.7+ within 4.x → no temperature
                    if maj > 4 || (maj == 4 && min >= 7) {
                        return false;
                    }
                }
            }
        }
    }

    true
}

/// Normalize a Bedrock model id by stripping:
///   - leading/trailing whitespace
///   - any trailing bracketed tag like " [1M context]" that might have been
///     accidentally copy-pasted from a UI chip/label into the id text box
///   - any characters after the first whitespace
///
/// A valid Bedrock inference-profile id matches roughly
/// `^[a-z0-9.-]+(:[0-9]+)?$`, so we trim any suffix that breaks that shape.
pub(crate) fn sanitize_model_id(raw: &str) -> String {
    let trimmed = raw.trim();
    // Cut at first whitespace OR first '[' so " [1m]" style suffixes are removed.
    let cut: String = trimmed
        .chars()
        .take_while(|c| !c.is_whitespace() && *c != '[' && *c != '(')
        .collect();
    cut
}

impl LlmProvider for BedrockProvider {
    fn summarize(&self, request: &LlmRequest) -> Result<MeetingSummary, LlmError> {
        let token = resolve_bearer_token(request)?;
        let region = resolve_region(request);
        let raw_model = request
            .model
            .clone()
            .unwrap_or_else(|| DEFAULT_MODEL.to_string());
        let model_id = sanitize_model_id(&raw_model);
        if model_id != raw_model {
            log_warn!(
                "[bedrock] WARN: model id '{}' contained garbage; sanitized to '{}'",
                raw_model, model_id
            );
        }

        let prompt = build_prompt(&request.transcript, &request.language, request.notes.as_deref(), request.custom_system_prompt.as_deref());

        let body = AnthropicOnBedrockRequest {
            anthropic_version: "bedrock-2023-05-31".to_string(),
            max_tokens: 2048,
            messages: vec![Message {
                role: "user".to_string(),
                content: prompt.clone(),
            }],
            // Newer reasoning models (Opus 4.7+) reject `temperature` entirely.
            // Omit for any model id containing "opus-4-7" or higher; keep 0.3
            // for everything else where determinism helps summary stability.
            temperature: if model_supports_temperature(&model_id) {
                Some(0.3)
            } else {
                None
            },
        };

        let url = invoke_url(&request.endpoint, &region, &model_id);

        log_info!(
            "[bedrock] POST {} | model={} region={} prompt_chars={} token_prefix={}…",
            url,
            model_id,
            region,
            prompt.chars().count(),
            &token.chars().take(8).collect::<String>()
        );

        let client = Client::builder()
            .timeout(Duration::from_secs(300))
            .build()
            .map_err(|e| LlmError::NetworkError(e.to_string()))?;

        let resp = client
            .post(&url)
            .header("Authorization", format!("Bearer {token}"))
            .header("Content-Type", "application/json")
            .header("Accept", "application/json")
            .json(&body)
            .send()
            .map_err(|e| {
                log_error!("[bedrock] network error: {e}");
                LlmError::NetworkError(e.to_string())
            })?;

        let status = resp.status().as_u16();
        log_info!("[bedrock] response status={status}");

        if !resp.status().is_success() {
            let body_text = resp.text().unwrap_or_default();
            // Dump full error body so users can diagnose 400 "invalid model",
            // auth issues, region mismatches, etc.
            log_error!(
                "[bedrock] ERROR body (first 800 chars): {}",
                &body_text.chars().take(800).collect::<String>()
            );
            log_info!(
                "[bedrock] request body that was sent (first 400 chars): {}",
                serde_json::to_string(&body)
                    .unwrap_or_default()
                    .chars()
                    .take(400)
                    .collect::<String>()
            );
            return Err(classify_http_error(status, &body_text));
        }

        // Capture raw response for debugging parse errors.
        let raw_body = resp.text().map_err(|e| {
            log_error!("[bedrock] failed to read response body: {e}");
            LlmError::NetworkError(e.to_string())
        })?;
        log_info!(
            "[bedrock] success body length={} first_200={}",
            raw_body.len(),
            &raw_body.chars().take(200).collect::<String>()
        );

        let api_resp: AnthropicOnBedrockResponse = serde_json::from_str(&raw_body).map_err(|e| {
            log_error!("[bedrock] deserialize failed: {e} / body={}", raw_body);
            LlmError::ParseError(format!("Failed to deserialize Bedrock response: {e}"))
        })?;

        let content = api_resp
            .content
            .first()
            .map(|b| b.text.clone())
            .unwrap_or_default();

        parse_summary(&content).map_err(|e| {
            log_error!(
                "[bedrock] parse_summary failed: {e} / content_first_200={}",
                content.chars().take(200).collect::<String>()
            );
            e
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn invoke_url_builds_region_default_when_endpoint_is_none() {
        let url = invoke_url(&None, "eu-central-1", "anthropic.claude-3-5-haiku-20241022-v1:0");
        assert_eq!(
            url,
            "https://bedrock-runtime.eu-central-1.amazonaws.com/model/anthropic.claude-3-5-haiku-20241022-v1%3A0/invoke"
        );
    }

    #[test]
    fn invoke_url_uses_explicit_http_endpoint_when_provided() {
        let url = invoke_url(
            &Some("http://localhost:9090".into()),
            "us-east-1",
            "test-model",
        );
        assert_eq!(url, "http://localhost:9090/model/test-model/invoke");
    }

    #[test]
    fn bearer_token_falls_back_to_env() {
        std::env::set_var("AWS_BEARER_TOKEN_BEDROCK", "env_token_value");
        let req = LlmRequest::default();
        let token = resolve_bearer_token(&req).expect("should resolve");
        assert_eq!(token, "env_token_value");
        std::env::remove_var("AWS_BEARER_TOKEN_BEDROCK");
    }

    #[test]
    fn bearer_token_error_when_missing() {
        std::env::remove_var("AWS_BEARER_TOKEN_BEDROCK");
        let req = LlmRequest::default();
        let err = resolve_bearer_token(&req).expect_err("should fail");
        assert!(matches!(err, LlmError::InvalidKey(_)));
    }

    #[test]
    fn region_resolution_priority_explicit_short_region() {
        let req = LlmRequest {
            endpoint: Some("ap-northeast-2".into()),
            ..Default::default()
        };
        assert_eq!(resolve_region(&req), "ap-northeast-2");
    }

    #[test]
    fn sanitize_strips_bracket_tag_suffix() {
        // User-reported bug: settings.json had "us.anthropic.claude-opus-4-7[1m]"
        assert_eq!(
            sanitize_model_id("us.anthropic.claude-opus-4-7[1m]"),
            "us.anthropic.claude-opus-4-7"
        );
    }

    #[test]
    fn sanitize_strips_whitespace_and_tail() {
        assert_eq!(
            sanitize_model_id("  global.anthropic.claude-sonnet-4-6  "),
            "global.anthropic.claude-sonnet-4-6"
        );
        assert_eq!(
            sanitize_model_id("global.anthropic.claude-sonnet-4-6 (recommended)"),
            "global.anthropic.claude-sonnet-4-6"
        );
    }

    #[test]
    fn sanitize_leaves_valid_id_alone() {
        assert_eq!(
            sanitize_model_id("us.anthropic.claude-3-5-sonnet-20241022-v2:0"),
            "us.anthropic.claude-3-5-sonnet-20241022-v2:0"
        );
    }

    #[test]
    fn opus_4_7_does_not_support_temperature() {
        assert!(!model_supports_temperature("global.anthropic.claude-opus-4-7"));
        assert!(!model_supports_temperature("us.anthropic.claude-opus-4-7"));
    }

    #[test]
    fn older_models_support_temperature() {
        assert!(model_supports_temperature("global.anthropic.claude-sonnet-4-6"));
        assert!(model_supports_temperature("us.anthropic.claude-3-5-sonnet-20241022-v2:0"));
        assert!(model_supports_temperature("global.anthropic.claude-opus-4-6-v1"));
        assert!(model_supports_temperature("global.anthropic.claude-haiku-4-5-20251001-v1:0"));
    }

    #[test]
    fn future_v5_models_skip_temperature() {
        // Heuristic: any 4.7+ or 5.x+ reasoning model should skip temperature.
        assert!(!model_supports_temperature("global.anthropic.claude-sonnet-4-7"));
        assert!(!model_supports_temperature("global.anthropic.claude-opus-5-0"));
        assert!(!model_supports_temperature("us.anthropic.claude-haiku-5-2-v1"));
    }

    #[test]
    fn unknown_model_defaults_to_supporting_temperature() {
        // Non-claude or unparseable id falls back to "supports" (safe default).
        assert!(model_supports_temperature("meta.llama3-70b-instruct-v1:0"));
        assert!(model_supports_temperature("random-gibberish"));
    }
}
