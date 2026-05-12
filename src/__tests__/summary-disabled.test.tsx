import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";

// Mock Tauri APIs before importing App
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn().mockImplementation((cmd: string) => {
    if (cmd === "load_settings") {
      // Use openai (which requires api_key) with empty api_key so the disabled
      // state is triggered. Default provider is now ollama which doesn't need a key.
      return Promise.resolve(
        JSON.stringify({ api_key: "", llm_provider: "openai" })
      );
    }
    if (cmd === "list_meetings") return Promise.resolve([]);
    return Promise.resolve(null);
  }),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn().mockResolvedValue(() => {}),
}));

describe("Summary panel disabled state", () => {
  it("shows disabled message and Open Settings link when api_key is empty", async () => {
    const { default: App } = await import("../App");
    render(<App />);

    const msg = await screen.findByText("API key required to generate summaries.");
    expect(msg).toBeTruthy();

    const openBtn = screen.getByRole("button", { name: "Open Settings" });
    expect(openBtn).toBeTruthy();
  });

  it("clicking Open Settings link opens the settings modal", async () => {
    const { default: App } = await import("../App");
    render(<App />);

    const openBtn = await screen.findByRole("button", { name: "Open Settings" });
    fireEvent.click(openBtn);

    // SettingsModal should now be visible (has a Settings heading)
    const heading = await screen.findByRole("heading", { name: "Settings" });
    expect(heading).toBeTruthy();
  });
});
