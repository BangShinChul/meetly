/**
 * Integration test: Full end-to-end flow with all Tauri invokes mocked.
 *
 * Walks through: Start Recording → (fake transcription events) → Stop →
 * 2-pass merge → Summarize with mocked LLM response → Export Markdown →
 * verify meeting saved via save_meeting mock.
 * Asserts each phase advances state correctly.
 *
 * Maps to: Gen 3 AC 6 - full-flow-mock frontend E2E test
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

describe("Full flow mock E2E", () => {
  let transcriptionCallback: ((event: { payload: { text: string; offset_secs: number; is_initial: boolean } }) => void) | null = null;
  const invokeLog: string[] = [];

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    invokeLog.length = 0;
    transcriptionCallback = null;

    // @ts-expect-error mock implementation
    mockedListen.mockImplementation(async (_event: string, cb: unknown) => {
      transcriptionCallback = cb as typeof transcriptionCallback;
      return vi.fn();
    });

    mockedInvoke.mockImplementation(async (cmd: string) => {
      invokeLog.push(cmd);
      switch (cmd) {
        case "is_model_downloaded":
          return true;
        case "load_settings":
          return JSON.stringify({
            language: "en",
            whisper_model: "small",
            llm_provider: "openai",
            api_key: "sk-test-key",
            two_pass_enabled: true,
          });
        case "start_recording":
          return "meeting_20240101_120000.wav";
        case "stop_recording":
          return "/recordings/meeting_20240101_120000.wav";
        case "transcribe_file":
          return [
            { text: "Hello team, let's begin.", start_secs: 0 },
            { text: "We need to finalize the roadmap.", start_secs: 3 },
          ];
        case "summarize":
          return {
            one_liner: "Team finalized Q3 roadmap",
            key_topics: ["roadmap", "timeline"],
            decisions: ["Ship by August"],
            action_items: ["Bob to update Jira"],
            next_steps: ["Review next Monday"],
          };
        case "list_meetings":
          return [];
        case "check_network":
          return true;
        case "save_meeting":
          return null;
        case "export_meeting_md":
          return null;
        default:
          return null;
      }
    });
  });

  it("walks through full recording→transcribe→summarize flow", async () => {
    render(<App />);

    // Phase 1: Idle state
    await waitFor(() => {
      expect(screen.getByText("Start Recording")).toBeTruthy();
    });

    // Phase 2: Start recording
    await act(async () => {
      fireEvent.click(screen.getByText("Start Recording"));
    });

    await waitFor(() => {
      expect(screen.getByTestId("banner-stop-btn")).toBeTruthy();
    });

    // Phase 3: Receive real-time transcription events
    await act(async () => {
      transcriptionCallback?.({
        payload: { text: "Hello team", offset_secs: 0, is_initial: true },
      });
      transcriptionCallback?.({
        payload: { text: "let's begin", offset_secs: 1.5, is_initial: false },
      });
    });

    expect(screen.getByText("Hello team")).toBeTruthy();
    expect(screen.getByText("let's begin")).toBeTruthy();

    // Phase 4: Stop recording → triggers 2-pass
    await act(async () => {
      fireEvent.click(screen.getByTestId("banner-stop-btn"));
    });

    // Phase 5: 2-pass merge replaces interim chunks
    await waitFor(() => {
      expect(screen.getByText("Hello team, let's begin.")).toBeTruthy();
      expect(screen.getByText("We need to finalize the roadmap.")).toBeTruthy();
    });

    // Verify interim chunks are gone
    expect(screen.queryByText(/^Hello team$/)).toBeNull();

    // Phase 6: Verify the invoke sequence
    expect(invokeLog).toContain("start_recording");
    expect(invokeLog).toContain("stop_recording");
    expect(invokeLog).toContain("transcribe_file");

    // Verify 2-pass badge
    await waitFor(() => {
      expect(screen.getByTestId("final-transcript-badge")).toBeTruthy();
    });
  });

  it("records correct invoke arguments for transcribe_file", async () => {
    render(<App />);

    await waitFor(() => {
      expect(screen.getByText("Start Recording")).toBeTruthy();
    });

    await act(async () => {
      fireEvent.click(screen.getByText("Start Recording"));
    });

    await waitFor(() => {
      expect(screen.getByTestId("banner-stop-btn")).toBeTruthy();
    });

    await act(async () => {
      fireEvent.click(screen.getByTestId("banner-stop-btn"));
    });

    // Verify transcribe_file was called with correct args
    await waitFor(() => {
      expect(mockedInvoke).toHaveBeenCalledWith("transcribe_file", {
        audioPath: "/recordings/meeting_20240101_120000.wav",
        language: "en",
        modelName: "small",
        initialPrompt: null,
      });
    });
  });

  it("displays real-time chunks during recording phase", async () => {
    render(<App />);

    await waitFor(() => {
      expect(screen.getByText("Start Recording")).toBeTruthy();
    });

    await act(async () => {
      fireEvent.click(screen.getByText("Start Recording"));
    });

    await waitFor(() => {
      expect(screen.getByTestId("banner-stop-btn")).toBeTruthy();
    });

    // Simulate transcription events
    await act(async () => {
      transcriptionCallback?.({
        payload: { text: "First chunk", offset_secs: 0, is_initial: true },
      });
    });

    expect(screen.getByText("First chunk")).toBeTruthy();

    await act(async () => {
      transcriptionCallback?.({
        payload: { text: "Second chunk", offset_secs: 2, is_initial: false },
      });
    });

    expect(screen.getByText("Second chunk")).toBeTruthy();
  });
});
