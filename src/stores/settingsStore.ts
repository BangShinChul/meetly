import { useState, useEffect, useCallback } from "react";
import { invoke } from "@tauri-apps/api/core";

export interface Settings {
  api_key: string;
  llm_provider: "ollama" | "bedrock" | "openai" | "anthropic";
  whisper_model: "tiny" | "base" | "small" | "medium";
  language: "ko" | "en";
  two_pass_enabled: boolean;
  /**
   * Optional endpoint override for ollama/bedrock providers.
   * - ollama: base URL, e.g. "http://localhost:11434"
   * - bedrock: AWS region, e.g. "us-east-1"
   * - openai/anthropic: ignored
   */
  llm_endpoint: string;
  /**
   * Optional model id override.
   * - ollama: e.g. "llama3.1:8b", "qwen2.5:7b"
   * - bedrock: e.g. "us.anthropic.claude-3-5-sonnet-20241022-v2:0"
   * - openai/anthropic: ignored (adapter defaults apply)
   */
  llm_model: string;
  /**
   * Custom system prompt for meeting summarization. Empty string = use
   * Rust-side DEFAULT_SYSTEM_PROMPT. Users can customize tone/format/sections
   * while the JSON shape stays the same (Rust adapter still parses the
   * response as MeetingSummary).
   *
   * The placeholder `{language_instruction}` in the user's prompt will be
   * replaced by the Rust adapter at runtime with a "Respond in Korean."
   * or "Respond in English." line depending on the meeting's language.
   */
  summary_system_prompt: string;
  /**
   * Short text passed to whisper as `initial_prompt` to bias transcription
   * toward domain-specific terminology. Useful for:
   *   - Proper nouns (people, product, company names)
   *   - Technical jargon the model doesn't know
   *   - Language/style hints (e.g. "Korean business meeting")
   *
   * Keep it under ~200 chars; whisper uses only the last 224 tokens of it.
   */
  transcription_prompt: string;
}

/**
 * Same template as Rust's DEFAULT_SYSTEM_PROMPT. Surfaced in the frontend
 * so the Settings UI can show it as placeholder / reset-target. Keep in
 * sync if you change the Rust constant.
 */
export const DEFAULT_SUMMARY_SYSTEM_PROMPT = `You are an AI assistant that summarizes business/personal meeting transcripts.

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
Output ONLY valid JSON, no markdown fences or extra commentary.`;

export interface QueuedSummary {
  meeting_id: string;
  queued_at: string;
}

/**
 * Pick a default language based on the user's system locale so first-run
 * transcription matches what they actually speak. Falls back to English.
 */
function detectDefaultLanguage(): "ko" | "en" {
  if (typeof navigator !== "undefined" && typeof navigator.language === "string") {
    if (navigator.language.toLowerCase().startsWith("ko")) return "ko";
  }
  return "en";
}

export const DEFAULT_SETTINGS: Settings = {
  api_key: "",
  llm_provider: "ollama",
  whisper_model: "small",
  language: detectDefaultLanguage(),
  two_pass_enabled: false,
  llm_endpoint: "",
  llm_model: "",
  summary_system_prompt: "",
  transcription_prompt: "",
};

const QUEUE_KEY = "queued_summaries";

function loadQueue(): QueuedSummary[] {
  try {
    const raw = localStorage.getItem(QUEUE_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function persistQueue(queue: QueuedSummary[]) {
  localStorage.setItem(QUEUE_KEY, JSON.stringify(queue));
}

export function useSettingsStore() {
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [loaded, setLoaded] = useState(false);
  const [queuedSummaries, setQueuedSummaries] = useState<QueuedSummary[]>(loadQueue);

  useEffect(() => {
    invoke<string>("load_settings")
      .then((json) => {
        try {
          const parsed = JSON.parse(json);
          setSettings({ ...DEFAULT_SETTINGS, ...parsed });
        } catch {
          setSettings(DEFAULT_SETTINGS);
        }
      })
      .catch(() => setSettings(DEFAULT_SETTINGS))
      .finally(() => setLoaded(true));
  }, []);

  const saveSettings = useCallback(async (next: Settings) => {
    setSettings(next);
    try {
      await invoke("save_settings", { json: JSON.stringify(next) });
    } catch {
      // persist failure is non-fatal
    }
  }, []);

  const enqueueSummary = useCallback((meeting_id: string) => {
    setQueuedSummaries((prev) => {
      const next = [...prev, { meeting_id, queued_at: new Date().toISOString() }];
      persistQueue(next);
      return next;
    });
  }, []);

  const dequeueSummary = useCallback((meeting_id: string) => {
    setQueuedSummaries((prev) => {
      const next = prev.filter((q) => q.meeting_id !== meeting_id);
      persistQueue(next);
      return next;
    });
  }, []);

  return { settings, loaded, saveSettings, queuedSummaries, enqueueSummary, dequeueSummary };
}
