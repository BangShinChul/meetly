/**
 * Tests that the end-to-end pipeline orchestration connects
 * record→transcribe→summarize steps sequentially and completes without error.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";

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
import {
  MeetingPipeline,
  type PipelineStatus,
  type PipelineConfig,
} from "../services/pipeline";

const mockedInvoke = vi.mocked(invoke);
const mockedListen = vi.mocked(listen);

const TEST_CONFIG: PipelineConfig = {
  language: "en",
  whisper_model: "small",
  llm_provider: "openai",
  api_key: "test-key-123",
};

describe("MeetingPipeline end-to-end orchestration", () => {
  let unlistenFn: () => void;

  beforeEach(() => {
    vi.clearAllMocks();
    unlistenFn = vi.fn();
    // @ts-expect-error mock return type
    mockedListen.mockResolvedValue(unlistenFn);
  });

  it("executes record→transcribe→summarize sequentially and completes", async () => {
    const statusHistory: PipelineStatus[] = [];

    // Setup mocks for each sequential step
    mockedInvoke.mockImplementation(async (cmd: string) => {
      switch (cmd) {
        case "start_recording":
          return "meeting_20240101_120000.wav";
        case "stop_recording":
          return "/path/to/meeting_20240101_120000.wav";
        case "transcribe_file":
          return [
            { start_ms: 0, end_ms: 3000, text: "Hello everyone" },
            { start_ms: 3000, end_ms: 6000, text: "Let's discuss the project" },
          ];
        case "summarize":
          return {
            one_liner: "Project discussion meeting",
            key_topics: ["project status"],
            decisions: ["proceed with plan"],
            action_items: ["review docs"],
            next_steps: ["follow up next week"],
          };
        default:
          throw new Error(`Unexpected command: ${cmd}`);
      }
    });

    const pipeline = new MeetingPipeline(TEST_CONFIG, {
      onStatus: (s) => statusHistory.push(s),
    });

    // Step 1: Start recording
    await pipeline.startRecording();
    expect(pipeline.getStatus()).toBe("recording");
    expect(mockedListen).toHaveBeenCalledWith("transcription", expect.any(Function));
    expect(mockedInvoke).toHaveBeenCalledWith("start_recording", {
      language: "en",
      modelName: "small",
    });

    // Step 2+3: Stop and process
    const result = await pipeline.stopAndProcess();

    // Verify sequential status transitions
    expect(statusHistory).toEqual([
      "recording",
      "transcribing",
      "summarizing",
      "complete",
    ]);

    // Verify each command was called in order
    const calls = mockedInvoke.mock.calls.map((c) => c[0]);
    expect(calls).toEqual([
      "start_recording",
      "stop_recording",
      "transcribe_file",
      "summarize",
    ]);

    // Verify transcribe_file was called with correct params
    expect(mockedInvoke).toHaveBeenCalledWith("transcribe_file", {
      audioPath: "/path/to/meeting_20240101_120000.wav",
      language: "en",
      modelName: "small",
    });

    // Verify summarize was called with joined transcript
    expect(mockedInvoke).toHaveBeenCalledWith("summarize", {
      provider: "openai",
      apiKey: "test-key-123",
      transcript: "Hello everyone Let's discuss the project",
      language: "en",
      endpoint: null,
      model: null,
    });

    // Verify complete result
    expect(result.audio_path).toBe("/path/to/meeting_20240101_120000.wav");
    expect(result.segments).toHaveLength(2);
    expect(result.final_transcript).toBe("Hello everyone Let's discuss the project");
    expect(result.summary).not.toBeNull();
    expect(result.summary!.one_liner).toBe("Project discussion meeting");
    expect(result.is_offline).toBe(false);
  });

  it("handles offline mode when API key is missing", async () => {
    const offlineConfig: PipelineConfig = { ...TEST_CONFIG, api_key: "" };
    const statusHistory: PipelineStatus[] = [];

    mockedInvoke.mockImplementation(async (cmd: string) => {
      switch (cmd) {
        case "start_recording":
          return "file.wav";
        case "stop_recording":
          return "/path/file.wav";
        case "transcribe_file":
          return [{ start_ms: 0, end_ms: 2000, text: "Some speech" }];
        default:
          throw new Error(`Unexpected: ${cmd}`);
      }
    });

    const pipeline = new MeetingPipeline(offlineConfig, {
      onStatus: (s) => statusHistory.push(s),
    });

    await pipeline.startRecording();
    const result = await pipeline.stopAndProcess();

    // Should skip summarization entirely
    expect(statusHistory).toEqual(["recording", "transcribing", "complete"]);
    expect(result.summary).toBeNull();
    expect(result.is_offline).toBe(true);
    expect(result.final_transcript).toBe("Some speech");
  });

  it("marks offline when summarization fails (network error)", async () => {
    const statusHistory: PipelineStatus[] = [];

    mockedInvoke.mockImplementation(async (cmd: string) => {
      switch (cmd) {
        case "start_recording":
          return "file.wav";
        case "stop_recording":
          return "/path/file.wav";
        case "transcribe_file":
          return [{ start_ms: 0, end_ms: 2000, text: "Meeting content" }];
        case "summarize":
          throw new Error("Network error: connection refused");
        default:
          throw new Error(`Unexpected: ${cmd}`);
      }
    });

    const pipeline = new MeetingPipeline(TEST_CONFIG, {
      onStatus: (s) => statusHistory.push(s),
    });

    await pipeline.startRecording();
    const result = await pipeline.stopAndProcess();

    // Pipeline still completes, but marks offline
    expect(statusHistory).toEqual([
      "recording",
      "transcribing",
      "summarizing",
      "complete",
    ]);
    expect(result.summary).toBeNull();
    expect(result.is_offline).toBe(true);
  });

  it("collects real-time transcription chunks during recording", async () => {
    let transcriptionCallback: ((event: { payload: { text: string; offset_secs: number } }) => void) | null = null;

    // @ts-expect-error mock implementation type
    mockedListen.mockImplementation(async (_event, cb) => {
      transcriptionCallback = cb as typeof transcriptionCallback;
      return unlistenFn;
    });

    mockedInvoke.mockImplementation(async (cmd: string) => {
      switch (cmd) {
        case "start_recording":
          return "file.wav";
        case "stop_recording":
          return "/path/file.wav";
        case "transcribe_file":
          return [{ start_ms: 0, end_ms: 5000, text: "Full transcript" }];
        case "summarize":
          return {
            one_liner: "Summary",
            key_topics: [],
            decisions: [],
            action_items: [],
            next_steps: [],
          };
        default:
          throw new Error(`Unexpected: ${cmd}`);
      }
    });

    const receivedChunks: { text: string; offset_secs: number }[] = [];
    const pipeline = new MeetingPipeline(TEST_CONFIG, {
      onChunk: (c) => receivedChunks.push(c),
    });

    await pipeline.startRecording();

    // Simulate real-time chunks arriving
    transcriptionCallback!({ payload: { text: "Hello", offset_secs: 0 } });
    transcriptionCallback!({ payload: { text: "world", offset_secs: 1.5 } });

    expect(receivedChunks).toHaveLength(2);

    const result = await pipeline.stopAndProcess();
    expect(result.chunks).toHaveLength(2);
    expect(result.chunks[0].text).toBe("Hello");
  });

  it("prevents starting recording when not idle", async () => {
    mockedInvoke.mockResolvedValue("file.wav");

    const pipeline = new MeetingPipeline(TEST_CONFIG);
    await pipeline.startRecording();

    await expect(pipeline.startRecording()).rejects.toThrow(
      "Cannot start recording in state: recording"
    );
  });

  it("prevents stopping when not recording", async () => {
    const pipeline = new MeetingPipeline(TEST_CONFIG);

    await expect(pipeline.stopAndProcess()).rejects.toThrow(
      "Cannot stop in state: idle"
    );
  });

  it("cleans up listener on dispose", async () => {
    mockedInvoke.mockResolvedValue("file.wav");

    const pipeline = new MeetingPipeline(TEST_CONFIG);
    await pipeline.startRecording();
    pipeline.dispose();

    expect(unlistenFn).toHaveBeenCalled();
    expect(pipeline.getStatus()).toBe("idle");
  });
});
