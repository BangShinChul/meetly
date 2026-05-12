/**
 * Curated list of Anthropic Claude models on Amazon Bedrock.
 *
 * **Source of truth**: AWS Bedrock User Guide model cards
 *   https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-anthropic-claude-*.html
 *
 * Model-ID format is intentionally NOT uniform across Claude versions —
 * each model card specifies its own exact string. Do NOT guess or add
 * suffixes like "-v1:0" if the docs don't show them.
 *
 * Examples of the variety:
 *   Sonnet 4.6 → global.anthropic.claude-sonnet-4-6            (no suffix)
 *   Opus 4.6   → global.anthropic.claude-opus-4-6-v1           (-v1 suffix)
 *   Opus 4.7   → global.anthropic.claude-opus-4-7              (no suffix)
 *   Sonnet 4.5 → global.anthropic.claude-sonnet-4-5-20250929-v1:0  (full)
 *   Haiku 4.5  → global.anthropic.claude-haiku-4-5-20251001-v1:0   (full)
 *
 * Only Anthropic models are listed because the Rust-side Bedrock adapter
 * uses the Anthropic Messages body schema.
 *
 * "Global" inference IDs route across any available AWS region for max
 * throughput — recommended unless the user has data-residency constraints.
 * Legacy 3.x models only support Geo Cross-Region (us./eu./apac.), so those
 * retain their region prefix.
 */

export type BedrockModelTier = "flagship" | "balanced" | "fast" | "legacy";

export interface BedrockModel {
  /** Exact Bedrock inference-profile ID (verified from AWS docs). */
  id: string;
  /** Short display name for the dropdown */
  label: string;
  /** 1-line description shown under the select */
  description: string;
  tier: BedrockModelTier;
  /** UI tags (newest, 1M context, etc.) */
  tags: string[];
}

export const BEDROCK_MODELS: BedrockModel[] = [
  // ---- Newest flagship (Nov 2026) ----
  {
    id: "global.anthropic.claude-opus-4-7",
    label: "Claude Opus 4.7 (newest flagship)",
    description: "Most capable Claude today. Best for critical analysis, long chains-of-thought, complex meeting synthesis.",
    tier: "flagship",
    tags: ["newest", "best quality"],
  },

  // ---- Balanced recommended (Feb 2026) ----
  {
    id: "global.anthropic.claude-sonnet-4-6",
    label: "Claude Sonnet 4.6 (recommended)",
    description: "1M-token context, strong reasoning, balanced cost. Ideal default for meeting summaries.",
    tier: "balanced",
    tags: ["1M context"],
  },

  // ---- Previous flagship (Nov 2026) ----
  {
    id: "global.anthropic.claude-opus-4-6-v1",
    label: "Claude Opus 4.6",
    description: "Flagship before 4.7. Strong coding, agents, computer use. Widely available.",
    tier: "flagship",
    tags: [],
  },

  // ---- Previous balanced (Sep 2025) — full v1:0 suffix ----
  {
    id: "global.anthropic.claude-sonnet-4-5-20250929-v1:0",
    label: "Claude Sonnet 4.5",
    description: "Previous-gen balanced model. Stable, well-tested for business use cases.",
    tier: "balanced",
    tags: [],
  },

  // ---- Flagship 4.5 (Nov 2025) ----
  {
    id: "global.anthropic.claude-opus-4-5-20251101-v1:0",
    label: "Claude Opus 4.5",
    description: "Previous flagship. Strong spreadsheet and long-running-chat capabilities.",
    tier: "flagship",
    tags: [],
  },

  // ---- Fast & cheap (Oct 2025) ----
  {
    id: "global.anthropic.claude-haiku-4-5-20251001-v1:0",
    label: "Claude Haiku 4.5 (fast)",
    description: "Lightweight. Great for short meetings, quick drafts, or low-latency use.",
    tier: "fast",
    tags: ["fastest"],
  },

  // ---- Legacy 3.x (no global inference — use Geo Cross-Region) ----
  //
  // These older models don't have `global.` inference profiles. The `us.`
  // prefix is Geo Cross-Region for US regions; `eu.` etc also available.
  {
    id: "us.anthropic.claude-3-7-sonnet-20250219-v1:0",
    label: "Claude 3.7 Sonnet (US, legacy)",
    description: "Legacy but capable. Good middle ground if 4.x not yet enabled in your account.",
    tier: "legacy",
    tags: [],
  },
  {
    id: "us.anthropic.claude-3-5-sonnet-20241022-v2:0",
    label: "Claude 3.5 Sonnet v2 (US, legacy)",
    description: "Widely-available legacy Sonnet. Good for cross-account compatibility.",
    tier: "legacy",
    tags: [],
  },
  {
    id: "us.anthropic.claude-3-5-haiku-20241022-v1:0",
    label: "Claude 3.5 Haiku (US, legacy)",
    description: "Legacy fast model. Cheap and quick for simple summaries.",
    tier: "legacy",
    tags: [],
  },
];

/**
 * Sentinel value representing "let me type my own model id" in the dropdown.
 */
export const BEDROCK_MODEL_CUSTOM = "__custom__";

/** Look up a model by id. Returns undefined for custom ids. */
export function findBedrockModel(id: string): BedrockModel | undefined {
  return BEDROCK_MODELS.find((m) => m.id === id);
}

/**
 * Group models by tier for <optgroup> rendering. Order within each group
 * preserves the author-curated order in BEDROCK_MODELS.
 */
export function groupedBedrockModels(): Record<BedrockModelTier, BedrockModel[]> {
  const groups: Record<BedrockModelTier, BedrockModel[]> = {
    flagship: [],
    balanced: [],
    fast: [],
    legacy: [],
  };
  for (const m of BEDROCK_MODELS) {
    groups[m.tier].push(m);
  }
  return groups;
}
