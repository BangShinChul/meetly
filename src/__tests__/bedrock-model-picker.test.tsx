/**
 * Tests for the Bedrock model selector in SettingsModal.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

import { invoke } from "@tauri-apps/api/core";
import { SettingsModal } from "../components/SettingsModal";
import { BEDROCK_MODELS, findBedrockModel } from "../data/bedrockModels";

const mockInvoke = vi.mocked(invoke);

const bedrockSettings = {
  api_key: "",
  llm_provider: "bedrock" as const,
  whisper_model: "small" as const,
  language: "en" as const,
  two_pass_enabled: false,
  llm_endpoint: "us-east-1",
  llm_model: BEDROCK_MODELS[0].id, // Sonnet 4.6
  summary_system_prompt: "",
};

describe("BedrockModelPicker", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockInvoke.mockResolvedValue(undefined);
  });

  it("renders a <select> with the known model id selected", () => {
    render(
      <SettingsModal
        open
        settings={bedrockSettings}
        onSave={() => {}}
        onClose={() => {}}
      />
    );
    const select = screen.getByTestId("settings-llm-model") as HTMLSelectElement;
    expect(select.tagName.toLowerCase()).toBe("select");
    expect(select.value).toBe(BEDROCK_MODELS[0].id);
  });

  it("shows a description card for the selected model", () => {
    render(
      <SettingsModal
        open
        settings={bedrockSettings}
        onSave={() => {}}
        onClose={() => {}}
      />
    );
    const info = screen.getByTestId("bedrock-model-info");
    expect(info).toBeTruthy();
    // The info card shows the full model id
    expect(info.textContent).toContain(BEDROCK_MODELS[0].id);
    // And the description
    expect(info.textContent).toContain(BEDROCK_MODELS[0].description.slice(0, 20));
  });

  it("switches to a different model when user selects from dropdown", () => {
    const onSave = vi.fn();
    render(
      <SettingsModal
        open
        settings={bedrockSettings}
        onSave={onSave}
        onClose={() => {}}
      />
    );
    const select = screen.getByTestId("settings-llm-model") as HTMLSelectElement;
    const second = BEDROCK_MODELS[1];
    act(() => {
      fireEvent.change(select, { target: { value: second.id } });
    });
    // Save and check that onSave gets the new id
    act(() => {
      fireEvent.click(screen.getByTestId("settings-save"));
    });
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ llm_model: second.id })
    );
  });

  it("enters custom mode when 'Custom…' is picked", async () => {
    render(
      <SettingsModal
        open
        settings={bedrockSettings}
        onSave={() => {}}
        onClose={() => {}}
      />
    );
    const select = screen.getByTestId("settings-llm-model") as HTMLSelectElement;
    act(() => {
      fireEvent.change(select, { target: { value: "__custom__" } });
    });
    // The same testid now points to a text input
    const input = await screen.findByTestId("settings-llm-model") as HTMLInputElement;
    expect(input.tagName.toLowerCase()).toBe("input");
    expect(screen.getByTestId("bedrock-use-list")).toBeTruthy();
  });

  it("renders custom mode if initial model id is not in the curated list", () => {
    const customSettings = {
      ...bedrockSettings,
      llm_model: "eu.anthropic.claude-experimental-v1:0",
    };
    render(
      <SettingsModal
        open
        settings={customSettings}
        onSave={() => {}}
        onClose={() => {}}
      />
    );
    const el = screen.getByTestId("settings-llm-model");
    // Should be a text input, not select
    expect(el.tagName.toLowerCase()).toBe("input");
    expect((el as HTMLInputElement).value).toBe(
      "eu.anthropic.claude-experimental-v1:0"
    );
  });

  it("clicking ← Pick from list switches back to dropdown", async () => {
    const customSettings = {
      ...bedrockSettings,
      llm_model: "eu.anthropic.claude-experimental-v1:0",
    };
    render(
      <SettingsModal
        open
        settings={customSettings}
        onSave={() => {}}
        onClose={() => {}}
      />
    );
    const backBtn = screen.getByTestId("bedrock-use-list");
    act(() => {
      fireEvent.click(backBtn);
    });
    // Now the field should be a select again
    const el = await screen.findByTestId("settings-llm-model");
    expect(el.tagName.toLowerCase()).toBe("select");
    // And the value should be the first recommended model
    expect((el as HTMLSelectElement).value).toBe(BEDROCK_MODELS[0].id);
  });

  it("bedrockModels data file has at least one of each tier except possibly fast", () => {
    const tiers = new Set(BEDROCK_MODELS.map((m) => m.tier));
    expect(tiers.has("balanced")).toBe(true);
    expect(tiers.has("flagship")).toBe(true);
    expect(tiers.has("legacy")).toBe(true);
  });

  it("findBedrockModel returns undefined for unknown id", () => {
    expect(findBedrockModel("not-a-real-id")).toBeUndefined();
  });
});
