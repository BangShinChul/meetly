/**
 * Integration test: Two-pass transcription merge flow.
 *
 * Mocks invoke for stop_recording and transcribe_file, simulates the 2-pass flow
 * via the App component, and asserts that after 2-pass completes, the transcript
 * chunks state is replaced by the final corrected transcript and a "Final transcript"
 * indicator is visible.
 *
 * Maps to: Gen 3 AC 5 - two-pass merge frontend test
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";

// Mock @tauri-apps/api/core
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

// Mock @tauri-apps/api/event
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(),
}));

import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

const mockedInvoke = vi.mocked(invoke);
const mockedListen = vi.mocked(listen);

import App from "../App";

describe("Two-pass transcription merge", () => {
  let transcriptionCallback: ((event: { payload: { text: string; offset_secs: number; is_initial: boolean } }) => void) | null = null;
  let unlistenFn: () => void;

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    unlistenFn = vi.fn();
    transcriptionCallback = null;

    // @ts-expect-error mock implementation
    mockedListen.mockImplementation(async (_event: string, cb: unknown) => {
      transcriptionCallback = cb as typeof transcriptionCallback;
      return unlistenFn;
    });

    mockedInvoke.mockImplementation(async (cmd: string) => {
      switch (cmd) {
        case "is_model_downloaded":
          return true;
        case "load_settings":
          return JSON.stringify({
            language: "en",
            whisper_model: "small",
            llm_provider: "openai",
            api_key: "",
            two_pass_enabled: true,
          });
        case "start_recording":
          return "meeting_test.wav";
        case "stop_recording":
          return "/tmp/meeting_test.wav";
        case "transcribe_file":
          return [
            { text: "Final corrected segment one", start_secs: 0 },
            { text: "Final corrected segment two", start_secs: 2 },
          ];
        case "list_meetings":
          return [];
        case "check_network":
          return true;
        default:
          return null;
      }
    });
  });

  it("replaces interim chunks with final transcript after 2-pass completes", async () => {
    render(<App />);

    // Wait for initial render
    await waitFor(() => {
      expect(screen.getByText("Start Recording")).toBeTruthy();
    });

    // Start recording
    await act(async () => {
      fireEvent.click(screen.getByText("Start Recording"));
    });

    // Wait for recording state
    await waitFor(() => {
      expect(screen.getByTestId("banner-stop-btn")).toBeTruthy();
    });

    // Simulate real-time interim chunks arriving
    await act(async () => {
      transcriptionCallback?.({
        payload: { text: "interim chunk one", offset_secs: 0, is_initial: true },
      });
      transcriptionCallback?.({
        payload: { text: "interim chunk two", offset_secs: 1.5, is_initial: false },
      });
    });

    // Verify interim chunks are displayed
    expect(screen.getByText("interim chunk one")).toBeTruthy();
    expect(screen.getByText("interim chunk two")).toBeTruthy();

    // Stop recording - triggers 2-pass
    await act(async () => {
      fireEvent.click(screen.getByTestId("banner-stop-btn"));
    });

    // Wait for 2-pass to complete and replace chunks
    await waitFor(() => {
      expect(screen.getByText("Final corrected segment one")).toBeTruthy();
      expect(screen.getByText("Final corrected segment two")).toBeTruthy();
    });

    // Interim chunks should be gone (replaced)
    expect(screen.queryByText("interim chunk one")).toBeNull();
    expect(screen.queryByText("interim chunk two")).toBeNull();

    // "Final transcript" badge should be visible
    await waitFor(() => {
      expect(screen.getByTestId("final-transcript-badge")).toBeTruthy();
    });
  });
});
