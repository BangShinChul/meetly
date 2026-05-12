import { useState, useEffect } from "react";
import type { Settings } from "../stores/settingsStore";
import { DEFAULT_SUMMARY_SYSTEM_PROMPT } from "../stores/settingsStore";
import { OllamaStatusPanel } from "./OllamaStatusPanel";
import {
  BEDROCK_MODELS,
  BEDROCK_MODEL_CUSTOM,
  findBedrockModel,
  groupedBedrockModels,
} from "../data/bedrockModels";
import "./SettingsModal.css";

interface Props {
  open: boolean;
  settings: Settings;
  onSave: (s: Settings) => void;
  onClose: () => void;
}

export function SettingsModal({ open, settings, onSave, onClose }: Props) {
  const [draft, setDraft] = useState<Settings>(settings);

  useEffect(() => {
    if (open) setDraft(settings);
  }, [open, settings]);

  if (!open) return null;

  const handleSave = () => {
    // Sanitize model id: strip whitespace and any trailing "[...]" / "(...)"
    // tag text that might have accidentally been included in a copy-paste
    // (e.g. the "[1M context]" chip from the info card).
    const sanitizedModel = (draft.llm_model || "")
      .trim()
      // Cut at first whitespace, '[' or '(' — these never appear in real
      // Bedrock inference-profile IDs.
      .split(/[\s[(]/)[0];
    const cleaned = { ...draft, llm_model: sanitizedModel };
    onSave(cleaned);
    onClose();
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-content" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>Settings</h2>
          <button className="modal-close" onClick={onClose}>×</button>
        </div>
        <div className="modal-body">
          <label className="field-label">
            API Key
            <input
              type="password"
              className="field-input"
              value={draft.api_key}
              onChange={(e) => setDraft({ ...draft, api_key: e.target.value })}
              placeholder="sk-..."
              data-testid="settings-api-key"
            />
          </label>

          <label className="field-label">
            LLM Provider
            <select
              className="field-input"
              value={draft.llm_provider}
              onChange={(e) => setDraft({ ...draft, llm_provider: e.target.value as Settings["llm_provider"] })}
              data-testid="settings-llm-provider"
            >
              <option value="ollama">Ollama (local)</option>
              <option value="bedrock">Amazon Bedrock</option>
              <option value="openai">OpenAI</option>
              <option value="anthropic">Anthropic</option>
            </select>
          </label>

          {draft.llm_provider === "ollama" && (
            <>
              <OllamaStatusPanel
                endpoint={draft.llm_endpoint || "http://localhost:11434"}
                lang={(draft.language as "ko" | "en") || "en"}
                onPickModel={(m) => setDraft({ ...draft, llm_model: m })}
              />
              <label className="field-label">
                Ollama Endpoint
                <input
                  type="text"
                  className="field-input"
                  value={draft.llm_endpoint}
                  onChange={(e) => setDraft({ ...draft, llm_endpoint: e.target.value })}
                  placeholder="http://localhost:11434"
                  data-testid="settings-llm-endpoint"
                />
              </label>
              <label className="field-label">
                Ollama Model
                <input
                  type="text"
                  className="field-input"
                  value={draft.llm_model}
                  onChange={(e) => setDraft({ ...draft, llm_model: e.target.value })}
                  placeholder="llama3.1:8b"
                  data-testid="settings-llm-model"
                />
              </label>
              <p className="field-hint">
                API key is not required for Ollama. Click an installed model
                above to auto-fill the model field.
              </p>
            </>
          )}

          {draft.llm_provider === "bedrock" && (
            <>
              <label className="field-label">
                AWS Region
                <input
                  type="text"
                  className="field-input"
                  value={draft.llm_endpoint}
                  onChange={(e) => setDraft({ ...draft, llm_endpoint: e.target.value })}
                  placeholder="us-east-1"
                  data-testid="settings-llm-endpoint"
                />
              </label>
              <BedrockModelPicker
                value={draft.llm_model}
                onChange={(v) => setDraft({ ...draft, llm_model: v })}
              />
              <p className="field-hint">
                API Key above is the Bedrock bearer token (leave blank to use
                <code> AWS_BEARER_TOKEN_BEDROCK</code> env var). Only Anthropic
                Claude models are supported — other Bedrock model families
                (Nova, Llama, Mistral) use different request formats.
              </p>
            </>
          )}

          <label className="field-label">
            Whisper Model
            <select
              className="field-input"
              value={draft.whisper_model}
              onChange={(e) => setDraft({ ...draft, whisper_model: e.target.value as Settings["whisper_model"] })}
              data-testid="settings-whisper-model"
            >
              <option value="tiny">Tiny</option>
              <option value="base">Base</option>
              <option value="small">Small</option>
              <option value="medium">Medium</option>
            </select>
          </label>

          <label className="field-label">
            Language
            <select
              className="field-input"
              value={draft.language}
              onChange={(e) => setDraft({ ...draft, language: e.target.value as Settings["language"] })}
              data-testid="settings-language"
            >
              <option value="en">English</option>
              <option value="ko">한국어</option>
            </select>
          </label>

          <label className="field-label field-checkbox">
            <input
              type="checkbox"
              checked={draft.two_pass_enabled}
              onChange={(e) => setDraft({ ...draft, two_pass_enabled: e.target.checked })}
              data-testid="settings-two-pass"
            />
            Enable 2-pass transcription
          </label>

          <label className="field-label">
            <span>Transcription Glossary (optional)</span>
            <textarea
              className="field-textarea"
              rows={3}
              value={draft.transcription_prompt}
              onChange={(e) =>
                setDraft({ ...draft, transcription_prompt: e.target.value })
              }
              placeholder="회사명, 제품명, 사람 이름 등 whisper가 어려워하는 고유명사를 쉼표로 나열"
              data-testid="settings-transcription-prompt"
            />
            <p className="field-hint">
              짧은 힌트(수십 단어)가 고유명사 전사 정확도를 크게 높입니다.
              예: "Amazon Connect, SageMaker, Claude Sonnet, 김철수, 박영희"
            </p>
          </label>

          <label className="field-label">
            <div className="field-label-row">
              <span>Summary System Prompt</span>
              <button
                type="button"
                className="btn-link"
                onClick={() =>
                  setDraft({ ...draft, summary_system_prompt: "" })
                }
                data-testid="settings-reset-prompt"
                title="Reset to default template"
              >
                ↺ Reset to default
              </button>
            </div>
            <textarea
              className="field-textarea"
              rows={10}
              value={draft.summary_system_prompt}
              onChange={(e) =>
                setDraft({ ...draft, summary_system_prompt: e.target.value })
              }
              placeholder={DEFAULT_SUMMARY_SYSTEM_PROMPT}
              data-testid="settings-system-prompt"
            />
            <p className="field-hint">
              Customize how the LLM summarizes meetings. Must still produce the
              same JSON keys (one_liner, purpose, key_topics, decisions,
              action_items, next_steps, outcome). Leave empty to use the
              built-in template. Use <code>{"{language_instruction}"}</code> as
              a placeholder for the Korean/English response directive.
            </p>
          </label>
        </div>
        <div className="modal-footer">
          <button className="btn btn-cancel" onClick={onClose}>Cancel</button>
          <button className="btn btn-save" onClick={handleSave} data-testid="settings-save">Save</button>
        </div>
      </div>
    </div>
  );
}


/**
 * Bedrock model selector. Shows a grouped <select> of curated Anthropic
 * Claude models (optgroups: Flagship / Balanced / Fast / Legacy) plus a
 * "Custom…" option that flips to a free-text input for edge cases where
 * the user needs a model id not yet on our list.
 */
function BedrockModelPicker({
  value,
  onChange,
}: {
  value: string;
  onChange: (v: string) => void;
}) {
  const grouped = groupedBedrockModels();
  // Value is "custom mode" when it's empty OR when it doesn't match any
  // known model id AND the user has started typing.
  const isKnown = !!findBedrockModel(value);
  const [customMode, setCustomMode] = useState<boolean>(!isKnown && value !== "");

  // Auto-populate with the recommended model when the user first switches
  // to Bedrock (value comes in as empty string from ollama/openai defaults).
  useEffect(() => {
    if (!value && !customMode) {
      onChange(BEDROCK_MODELS[0].id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, customMode]);

  const effectiveValue = value || BEDROCK_MODELS[0].id;
  const selectedModel =
    findBedrockModel(value) ?? (value === "" ? BEDROCK_MODELS[0] : undefined);

  const handleSelectChange = (v: string) => {
    if (v === BEDROCK_MODEL_CUSTOM) {
      setCustomMode(true);
      // Don't overwrite — let the user type or paste the custom id.
      return;
    }
    setCustomMode(false);
    onChange(v);
  };

  return (
    <label className="field-label">
      Bedrock Model
      {customMode ? (
        <>
          <input
            type="text"
            className="field-input"
            value={value}
            onChange={(e) => onChange(e.target.value)}
            placeholder="e.g. us.anthropic.claude-3-5-sonnet-20241022-v2:0"
            data-testid="settings-llm-model"
            autoFocus
          />
          <div className="field-label-row" style={{ marginTop: 4 }}>
            <span className="field-hint" style={{ margin: 0 }}>
              Custom model id entered manually.
            </span>
            <button
              type="button"
              className="btn-link"
              onClick={() => {
                setCustomMode(false);
                onChange(BEDROCK_MODELS[0].id);
              }}
              data-testid="bedrock-use-list"
            >
              ← Pick from list
            </button>
          </div>
        </>
      ) : (
        <>
          <select
            className="field-input"
            value={effectiveValue}
            onChange={(e) => handleSelectChange(e.target.value)}
            data-testid="settings-llm-model"
          >
            <optgroup label="⭐ Recommended">
              {grouped.balanced.slice(0, 1).map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </optgroup>

            {grouped.flagship.length > 0 && (
              <optgroup label="🏆 Flagship (highest quality)">
                {grouped.flagship.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </optgroup>
            )}

            {grouped.balanced.length > 1 && (
              <optgroup label="⚖️ Balanced">
                {grouped.balanced.slice(1).map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </optgroup>
            )}

            {grouped.fast.length > 0 && (
              <optgroup label="⚡ Fast & cheap">
                {grouped.fast.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </optgroup>
            )}

            {grouped.legacy.length > 0 && (
              <optgroup label="🗄 Legacy (3.x)">
                {grouped.legacy.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </optgroup>
            )}

            <optgroup label="─────────────">
              <option value={BEDROCK_MODEL_CUSTOM}>
                ✏️ Custom… (type your own model id)
              </option>
            </optgroup>
          </select>
          {selectedModel && (
            <div className="bedrock-model-info" data-testid="bedrock-model-info">
              <code className="bedrock-model-id">{selectedModel.id}</code>
              <span className="bedrock-model-desc">{selectedModel.description}</span>
              {selectedModel.tags.length > 0 && (
                <div className="bedrock-model-tags">
                  {selectedModel.tags.map((tag) => (
                    <span key={tag} className="bedrock-model-tag">
                      {tag}
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}
        </>
      )}
    </label>
  );
}
