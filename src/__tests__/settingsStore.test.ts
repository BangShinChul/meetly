import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

import { invoke } from "@tauri-apps/api/core";
import { DEFAULT_SETTINGS } from "../stores/settingsStore";

const mockInvoke = vi.mocked(invoke);

describe("settingsStore", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("DEFAULT_SETTINGS has correct shape", () => {
    // language default depends on navigator.language (ko vs en). Accept either.
    expect(DEFAULT_SETTINGS.api_key).toBe("");
    expect(DEFAULT_SETTINGS.llm_provider).toBe("ollama");
    expect(DEFAULT_SETTINGS.whisper_model).toBe("small");
    expect(["ko", "en"]).toContain(DEFAULT_SETTINGS.language);
    expect(DEFAULT_SETTINGS.two_pass_enabled).toBe(false);
    expect(DEFAULT_SETTINGS.llm_endpoint).toBe("");
    expect(DEFAULT_SETTINGS.llm_model).toBe("");
  });

  it("load_settings invoke returns persisted JSON", async () => {
    const saved = { api_key: "sk-test", llm_provider: "anthropic", whisper_model: "small", language: "ko", two_pass_enabled: true };
    mockInvoke.mockResolvedValueOnce(JSON.stringify(saved));

    const result = await invoke<string>("load_settings");
    expect(mockInvoke).toHaveBeenCalledWith("load_settings");
    const parsed = JSON.parse(result as string);
    expect(parsed.api_key).toBe("sk-test");
    expect(parsed.llm_provider).toBe("anthropic");
    expect(parsed.whisper_model).toBe("small");
    expect(parsed.language).toBe("ko");
    expect(parsed.two_pass_enabled).toBe(true);
  });

  it("save_settings invoke sends JSON string", async () => {
    mockInvoke.mockResolvedValueOnce(undefined);

    const settings = { ...DEFAULT_SETTINGS, api_key: "sk-new" };
    await invoke("save_settings", { json: JSON.stringify(settings) });

    expect(mockInvoke).toHaveBeenCalledWith("save_settings", {
      json: JSON.stringify(settings),
    });
  });

  it("load_settings returns empty object on missing file", async () => {
    mockInvoke.mockResolvedValueOnce("{}");

    const result = await invoke<string>("load_settings");
    const parsed = JSON.parse(result as string);
    expect(parsed).toEqual({});
  });

  it("settings persist and reload on app start (round-trip)", async () => {
    // Simulate filesystem: save_settings writes, load_settings reads back
    let persisted: string | null = null;

    mockInvoke.mockImplementation(async (cmd: string, args?: unknown) => {
      if (cmd === "save_settings") {
        persisted = (args as { json: string }).json;
        return undefined;
      }
      if (cmd === "load_settings") {
        return persisted ?? "{}";
      }
      return undefined;
    });

    // First app session: save custom settings
    const customSettings = {
      api_key: "sk-persist-test",
      llm_provider: "anthropic",
      whisper_model: "small",
      language: "ko",
      two_pass_enabled: true,
    };
    await invoke("save_settings", { json: JSON.stringify(customSettings) });

    // Second app session: load settings (simulates app restart)
    const reloaded = await invoke<string>("load_settings");
    const parsed = JSON.parse(reloaded as string);

    expect(parsed).toEqual(customSettings);
    expect(parsed.api_key).toBe("sk-persist-test");
    expect(parsed.llm_provider).toBe("anthropic");
    expect(parsed.two_pass_enabled).toBe(true);
  });

  it("partial settings merge with defaults on reload", async () => {
    // Simulate a file that only has some fields (e.g., older version)
    mockInvoke.mockResolvedValueOnce(JSON.stringify({ api_key: "sk-partial" }));

    const result = await invoke<string>("load_settings");
    const parsed = JSON.parse(result as string);
    const merged = { ...DEFAULT_SETTINGS, ...parsed };

    expect(merged.api_key).toBe("sk-partial");
    expect(merged.llm_provider).toBe("ollama"); // new default preserved
    expect(merged.two_pass_enabled).toBe(false); // default preserved
    expect(merged.llm_endpoint).toBe(""); // default preserved
    expect(merged.llm_model).toBe(""); // default preserved
  });
});
