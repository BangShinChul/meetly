import { safeInvoke } from "../utils/safeInvoke";

export interface MeetingSummary {
  one_liner: string;
  /** Why the meeting was held. Optional in TS to stay backward-compatible
   *  with legacy stored summaries and older test fixtures. Rust adapter
   *  always emits it (as empty string when unspecified). */
  purpose?: string;
  key_topics: string[];
  decisions: string[];
  action_items: string[];
  next_steps: string[];
  /** What was resolved / the conclusion. Optional for same reason as purpose. */
  outcome?: string;
  /** ISO 8601 UTC timestamp of when Rust generated this summary. Empty for
   *  legacy summaries that predate this field. */
  generated_at?: string;
}

export type LlmProvider = "ollama" | "bedrock" | "openai" | "anthropic";

/**
 * Send transcript text to an LLM provider for summarization.
 *
 * Optional parameters:
 * - endpoint / model: provider-specific overrides
 * - notes: user-written notes captured during the meeting (improves summary
 *   quality significantly because the LLM sees both the speech and the
 *   user's attention signal)
 * - customSystemPrompt: user-customized summarization prompt template.
 *   Empty string or undefined → Rust falls back to DEFAULT_SYSTEM_PROMPT.
 */
export async function summarize(
  provider: LlmProvider,
  apiKey: string,
  transcript: string,
  language: string,
  endpoint?: string,
  model?: string,
  notes?: string,
  customSystemPrompt?: string
): Promise<MeetingSummary> {
  return safeInvoke<MeetingSummary>("summarize", {
    provider,
    apiKey,
    transcript,
    language,
    endpoint: endpoint && endpoint.length > 0 ? endpoint : null,
    model: model && model.length > 0 ? model : null,
    notes: notes && notes.length > 0 ? notes : null,
    customSystemPrompt:
      customSystemPrompt && customSystemPrompt.trim().length > 0
        ? customSystemPrompt
        : null,
  });
}
