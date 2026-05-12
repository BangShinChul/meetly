pub mod openai;
pub mod anthropic;
pub mod ollama;
pub mod bedrock;

use serde::{Deserialize, Serialize};
use std::fmt;

/// Error types for LLM API interactions
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "kind", content = "message")]
pub enum LlmError {
    /// API key is invalid or unauthorized (401/403)
    InvalidKey(String),
    /// Rate limit exceeded (429)
    RateLimit(String),
    /// Network failure (connection error, timeout, DNS)
    NetworkError(String),
    /// API returned an unexpected error (5xx or other)
    ApiError(String),
    /// Failed to parse the LLM response into a MeetingSummary
    ParseError(String),
}

impl fmt::Display for LlmError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            LlmError::InvalidKey(msg) => write!(f, "Invalid API key: {msg}"),
            LlmError::RateLimit(msg) => write!(f, "Rate limit exceeded: {msg}"),
            LlmError::NetworkError(msg) => write!(f, "Network error: {msg}"),
            LlmError::ApiError(msg) => write!(f, "API error: {msg}"),
            LlmError::ParseError(msg) => write!(f, "Parse error: {msg}"),
        }
    }
}

impl std::error::Error for LlmError {}

/// Classify an HTTP status code + body into the appropriate LlmError
pub fn classify_http_error(status: u16, body: &str) -> LlmError {
    match status {
        401 | 403 => LlmError::InvalidKey(format!("HTTP {status}: {body}")),
        429 => LlmError::RateLimit(format!("HTTP {status}: {body}")),
        500..=599 => LlmError::ApiError(format!("HTTP {status}: {body}")),
        _ => LlmError::ApiError(format!("HTTP {status}: {body}")),
    }
}

/// Parse LLM text output into a MeetingSummary, stripping markdown fences if present
pub fn parse_summary(content: &str) -> Result<MeetingSummary, LlmError> {
    let trimmed = content.trim();
    let json_str = trimmed
        .strip_prefix("```json")
        .or_else(|| trimmed.strip_prefix("```"))
        .unwrap_or(trimmed);
    let json_str = json_str.strip_suffix("```").unwrap_or(json_str).trim();

    serde_json::from_str(json_str)
        .map_err(|e| LlmError::ParseError(format!("{e}\nRaw: {content}")))
}

/// Structured meeting summary produced by the LLM.
///
/// All fields default to empty via `serde(default)` so that older stored
/// summaries (pre-purpose/outcome) can still be loaded without migration.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MeetingSummary {
    pub one_liner: String,
    /// Why the meeting was held / its goal. Populated by the new prompt; old
    /// summaries will have an empty string here.
    #[serde(default)]
    pub purpose: String,
    pub key_topics: Vec<String>,
    pub decisions: Vec<String>,
    pub action_items: Vec<String>,
    pub next_steps: Vec<String>,
    /// Outcome of the meeting (what was resolved / concluded). New field;
    /// backward compatible via serde default.
    #[serde(default)]
    pub outcome: String,
    /// ISO 8601 UTC timestamp of when this summary was generated.
    /// Injected by `summarize_transcript_with` after a successful provider call.
    /// Empty for legacy summaries loaded from disk that didn't have it.
    #[serde(default)]
    pub generated_at: String,
}

/// Configuration for an LLM request.
#[derive(Debug, Clone, Default)]
pub struct LlmRequest {
    /// API key / bearer token. For Ollama this can be empty.
    pub api_key: String,
    pub transcript: String,
    pub language: String,
    /// Optional endpoint override.
    /// - Ollama: base URL, e.g. "http://localhost:11434" (default if None)
    /// - Bedrock: AWS region, e.g. "us-east-1" (default if None)
    /// - OpenAI / Anthropic: ignored
    pub endpoint: Option<String>,
    /// Optional model id.
    /// - Ollama: model tag, e.g. "llama3.1:8b", "qwen2.5:7b" (default: llama3.1)
    /// - Bedrock: Bedrock model id, e.g. "anthropic.claude-3-5-sonnet-20241022-v2:0"
    /// - OpenAI / Anthropic: ignored (adapter has its own default)
    pub model: Option<String>,
    /// Optional user-authored notes taken during the meeting. Injected into
    /// the summarization prompt as a supplementary signal alongside the
    /// transcript. Often cleaner than the transcript because it reflects
    /// what the user deemed important.
    pub notes: Option<String>,
    /// Optional user-customized system prompt. When present, overrides the
    /// default prompt template. See DEFAULT_SYSTEM_PROMPT for the baseline.
    pub custom_system_prompt: Option<String>,
}

/// Adapter trait for LLM summarization backends
pub trait LlmProvider: Send + Sync {
    fn summarize(&self, request: &LlmRequest) -> Result<MeetingSummary, LlmError>;
}

/// Default system prompt. Users can override via Settings → "Summary System
/// Prompt" textarea. The {language_instruction} placeholder is replaced at
/// build time with a per-language instruction.
pub const DEFAULT_SYSTEM_PROMPT: &str = r#"You are an AI assistant that summarizes business/personal meeting transcripts.

Produce a JSON object with exactly these keys:
- "one_liner":    One-sentence overall summary.
- "purpose":      Why the meeting was held / its goal (1-2 sentences).
- "key_topics":   Array of bullet-style strings: main topics actually discussed.
- "decisions":    Array of concrete decisions or agreements reached.
- "action_items": Array of actionable items; include the owner when stated (e.g. "[Alice] Send design doc by Friday").
- "next_steps":   Array of follow-up items scheduled after the meeting.
- "outcome":      1-3 sentences on what was resolved / the conclusion.

Rules:
- Base your output on BOTH the transcript AND the user's notes (if provided). The notes reflect what the user considered important — treat them as high-signal.
- If a field has no content, return an empty string ("") for scalars or an empty array ([]) for arrays. Never omit keys.
- Do NOT invent names, numbers, or decisions not grounded in the transcript or notes.
- Keep each bullet concise (one line preferred).
{language_instruction}
Output ONLY valid JSON, no markdown fences or extra commentary."#;

/// Build the summarization user-message content. If `custom_system_prompt`
/// is supplied it replaces the default template.
pub fn build_prompt(
    transcript: &str,
    language: &str,
    notes: Option<&str>,
    custom_system_prompt: Option<&str>,
) -> String {
    let lang_instruction = match language {
        "ko" => "- Respond entirely in Korean.",
        _ => "- Respond entirely in English.",
    };

    let base = custom_system_prompt
        .filter(|s| !s.trim().is_empty())
        .map(|s| s.to_string())
        .unwrap_or_else(|| DEFAULT_SYSTEM_PROMPT.to_string());
    let header = base.replace("{language_instruction}", lang_instruction);

    let notes_section = match notes {
        Some(n) if !n.trim().is_empty() => format!(
            "\n\n---\nUser-authored notes (treat as high-signal guidance):\n{n}\n",
            n = n.trim()
        ),
        _ => String::new(),
    };

    format!(
        "{header}\n\n---\nTranscript:\n{transcript}{notes_section}"
    )
}

/// Create an LLM provider by name
pub fn create_provider(provider: &str) -> Result<Box<dyn LlmProvider>, LlmError> {
    match provider {
        "openai" => Ok(Box::new(openai::OpenAiProvider)),
        "anthropic" => Ok(Box::new(anthropic::AnthropicProvider)),
        "ollama" => Ok(Box::new(ollama::OllamaProvider)),
        "bedrock" => Ok(Box::new(bedrock::BedrockProvider)),
        _ => Err(LlmError::ApiError(format!("Unknown LLM provider: {provider}"))),
    }
}

/// Top-level function: summarize a transcript using the specified provider and API key
pub fn summarize_transcript(
    provider: &str,
    api_key: &str,
    transcript: &str,
    language: &str,
) -> Result<MeetingSummary, LlmError> {
    summarize_transcript_with(
        provider,
        api_key,
        transcript,
        language,
        None,
        None,
        None,
        None,
    )
}

/// Extended variant allowing endpoint + model overrides (needed for ollama + bedrock)
/// plus user notes and a custom system prompt.
#[allow(clippy::too_many_arguments)]
pub fn summarize_transcript_with(
    provider: &str,
    api_key: &str,
    transcript: &str,
    language: &str,
    endpoint: Option<String>,
    model: Option<String>,
    notes: Option<String>,
    custom_system_prompt: Option<String>,
) -> Result<MeetingSummary, LlmError> {
    let llm = create_provider(provider)?;
    let request = LlmRequest {
        api_key: api_key.to_string(),
        transcript: transcript.to_string(),
        language: language.to_string(),
        endpoint,
        model,
        notes,
        custom_system_prompt,
    };
    let mut summary = llm.summarize(&request)?;
    // Stamp generation time in ISO 8601 UTC so the UI can show "generated X
    // minutes ago" or the exact timestamp next to the summary.
    summary.generated_at = chrono::Utc::now()
        .format("%Y-%m-%dT%H:%M:%S%.3fZ")
        .to_string();
    Ok(summary)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_classify_http_error_invalid_key() {
        let err = classify_http_error(401, "Unauthorized");
        assert!(matches!(err, LlmError::InvalidKey(_)));

        let err = classify_http_error(403, "Forbidden");
        assert!(matches!(err, LlmError::InvalidKey(_)));
    }

    #[test]
    fn test_classify_http_error_rate_limit() {
        let err = classify_http_error(429, "Too Many Requests");
        assert!(matches!(err, LlmError::RateLimit(_)));
    }

    #[test]
    fn test_classify_http_error_server() {
        let err = classify_http_error(500, "Internal Server Error");
        assert!(matches!(err, LlmError::ApiError(_)));

        let err = classify_http_error(503, "Service Unavailable");
        assert!(matches!(err, LlmError::ApiError(_)));
    }

    #[test]
    fn test_parse_summary_valid_json() {
        let json = r#"{"one_liner":"Test","purpose":"Weekly sync","key_topics":["A"],"decisions":["B"],"action_items":["C"],"next_steps":["D"],"outcome":"Team aligned"}"#;
        let result = parse_summary(json);
        assert!(result.is_ok());
        let s = result.unwrap();
        assert_eq!(s.one_liner, "Test");
        assert_eq!(s.purpose, "Weekly sync");
        assert_eq!(s.key_topics, vec!["A"]);
        assert_eq!(s.outcome, "Team aligned");
    }

    #[test]
    fn test_parse_summary_legacy_without_purpose_outcome() {
        // Old summaries (pre-purpose/outcome) should still load cleanly.
        let json = r#"{"one_liner":"Legacy","key_topics":["A"],"decisions":[],"action_items":[],"next_steps":[]}"#;
        let result = parse_summary(json);
        assert!(result.is_ok());
        let s = result.unwrap();
        assert_eq!(s.purpose, "");
        assert_eq!(s.outcome, "");
    }

    #[test]
    fn test_parse_summary_with_markdown_fences() {
        let json = "```json\n{\"one_liner\":\"Test\",\"purpose\":\"\",\"key_topics\":[],\"decisions\":[],\"action_items\":[],\"next_steps\":[],\"outcome\":\"\"}\n```";
        let result = parse_summary(json);
        assert!(result.is_ok());
    }

    #[test]
    fn test_build_prompt_injects_notes_and_custom_system() {
        let p = build_prompt(
            "we shipped X",
            "en",
            Some("remember to ship X on Friday"),
            Some("CUSTOM_HEADER {language_instruction}"),
        );
        assert!(p.contains("CUSTOM_HEADER"));
        assert!(p.contains("Respond entirely in English"));
        assert!(p.contains("User-authored notes"));
        assert!(p.contains("remember to ship X on Friday"));
        assert!(p.contains("we shipped X"));
    }

    #[test]
    fn test_build_prompt_defaults_when_no_notes() {
        let p = build_prompt("hello world", "ko", None, None);
        assert!(p.contains("Respond entirely in Korean"));
        assert!(!p.contains("User-authored notes"));
        assert!(p.contains("hello world"));
    }

    #[test]
    fn test_parse_summary_invalid_json() {
        let result = parse_summary("not json at all");
        assert!(matches!(result, Err(LlmError::ParseError(_))));
    }

    #[test]
    fn test_llm_error_display() {
        let err = LlmError::InvalidKey("bad key".into());
        assert_eq!(err.to_string(), "Invalid API key: bad key");

        let err = LlmError::RateLimit("slow down".into());
        assert_eq!(err.to_string(), "Rate limit exceeded: slow down");

        let err = LlmError::NetworkError("timeout".into());
        assert_eq!(err.to_string(), "Network error: timeout");
    }

    #[test]
    fn test_create_provider_unknown() {
        let result = create_provider("unknown");
        assert!(matches!(result, Err(LlmError::ApiError(_))));
    }
}
