import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";

// Mock @tauri-apps/api/core
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

// Mock @tauri-apps/api/event
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(() => Promise.resolve(() => {})),
}));

import { invoke } from "@tauri-apps/api/core";
import App from "../App";

const mockInvoke = vi.mocked(invoke);

describe("App E2E smoke test", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    mockInvoke.mockImplementation(async (cmd: string) => {
      if (cmd === "load_settings") return JSON.stringify({});
      if (cmd === "list_meetings") return [];
      if (cmd === "is_model_downloaded") return true;
      if (cmd === "check_network") return true;
      if (cmd === "start_recording") return "meeting_test.wav";
      return undefined;
    });
  });

  it("renders sidebar, main header, Start Recording button, and summary panel", () => {
    render(<App />);
    // Sidebar
    expect(screen.getByText("Meetings")).toBeTruthy();
    // Main header
    expect(screen.getByText("Meetly")).toBeTruthy();
    // Start Recording button
    expect(screen.getByText("Start Recording")).toBeTruthy();
    // Summary panel
    expect(screen.getByText("Summary")).toBeTruthy();
  });

  it("clicking Start Recording calls invoke with start_recording", async () => {
    render(<App />);
    const btn = screen.getByText("Start Recording");
    fireEvent.click(btn);
    // Wait for async invoke
    await vi.waitFor(() => {
      expect(mockInvoke).toHaveBeenCalledWith(
        "start_recording",
        expect.objectContaining({
          language: expect.any(String),
          modelName: expect.any(String),
        })
      );
    });
  });

  it("opening Settings modal renders api_key and whisper_model fields", async () => {
    render(<App />);
    const settingsBtn = screen.getByTitle("Settings");
    fireEvent.click(settingsBtn);
    await vi.waitFor(() => {
      expect(screen.getByTestId("settings-api-key")).toBeTruthy();
      expect(screen.getByTestId("settings-whisper-model")).toBeTruthy();
    });
  });
});
