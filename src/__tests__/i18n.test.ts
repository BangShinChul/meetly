import { describe, it, expect } from "vitest";
import { t } from "../i18n";

describe("i18n", () => {
  it("returns English translation by default", () => {
    expect(t("app_title")).toBe("Meetly");
    expect(t("start_recording")).toBe("Start Recording");
  });

  it("returns Korean translation", () => {
    expect(t("app_title", "ko")).toBe("Meetly");
    expect(t("start_recording", "ko")).toBe("녹음 시작");
  });

  it("falls back to English for unknown language", () => {
    expect(t("app_title", "fr")).toBe("Meetly");
  });

  it("returns key if not found in any language", () => {
    expect(t("nonexistent_key", "en")).toBe("nonexistent_key");
  });

  it("covers all required keys in both languages", () => {
    const requiredKeys = [
      "app_title", "start_recording", "stop_recording", "meetings",
      "summary", "settings", "api_key", "model_size", "language",
      "export_md", "no_meetings", "listening", "waiting_for_network",
    ];
    for (const key of requiredKeys) {
      expect(t(key, "en")).not.toBe(key);
      expect(t(key, "ko")).not.toBe(key);
    }
  });
});
