/**
 * Tests for the pause/resume recording UX via the top RecordingBanner.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(() => Promise.resolve(() => {})),
}));

import { invoke } from "@tauri-apps/api/core";
import App from "../App";

const mockInvoke = vi.mocked(invoke);

describe("Pause/Resume recording UX (via RecordingBanner)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    mockInvoke.mockImplementation(async (cmd: string) => {
      if (cmd === "load_settings") return JSON.stringify({});
      if (cmd === "list_meetings") return [];
      if (cmd === "is_model_downloaded") return true;
      if (cmd === "check_network") return true;
      if (cmd === "start_recording") return "meeting_test.wav";
      if (cmd === "pause_recording") return undefined;
      if (cmd === "resume_recording") return undefined;
      if (cmd === "stop_recording") return "/tmp/meeting_test.wav";
      if (cmd === "save_meeting") return undefined;
      return undefined;
    });
  });

  it("shows Pause button after starting recording and not the Resume button", async () => {
    render(<App />);
    const start = await screen.findByTestId("start-recording-btn");
    await act(async () => {
      fireEvent.click(start);
    });
    await screen.findByTestId("banner-pause-btn");
    expect(screen.queryByTestId("banner-resume-btn")).toBeNull();
  });

  it("clicking Pause swaps to Resume and invokes pause_recording", async () => {
    render(<App />);
    const start = await screen.findByTestId("start-recording-btn");
    await act(async () => {
      fireEvent.click(start);
    });
    const pauseBtn = await screen.findByTestId("banner-pause-btn");
    await act(async () => {
      fireEvent.click(pauseBtn);
    });
    expect(mockInvoke).toHaveBeenCalledWith("pause_recording");
    await screen.findByTestId("banner-resume-btn");
    expect(screen.queryByTestId("banner-pause-btn")).toBeNull();
  });

  it("clicking Resume invokes resume_recording and swaps back to Pause", async () => {
    render(<App />);
    const start = await screen.findByTestId("start-recording-btn");
    await act(async () => {
      fireEvent.click(start);
    });
    await act(async () => {
      fireEvent.click(await screen.findByTestId("banner-pause-btn"));
    });
    const resumeBtn = await screen.findByTestId("banner-resume-btn");
    await act(async () => {
      fireEvent.click(resumeBtn);
    });
    expect(mockInvoke).toHaveBeenCalledWith("resume_recording");
    await screen.findByTestId("banner-pause-btn");
  });

  it("Stop button is always visible in banner while recording (paused or not)", async () => {
    render(<App />);
    const start = await screen.findByTestId("start-recording-btn");
    await act(async () => {
      fireEvent.click(start);
    });
    expect(screen.getByTestId("banner-stop-btn")).toBeTruthy();
    await act(async () => {
      fireEvent.click(await screen.findByTestId("banner-pause-btn"));
    });
    expect(screen.getByTestId("banner-stop-btn")).toBeTruthy();
  });

  it("RecordingBanner appears at top of main content only when recording", async () => {
    render(<App />);
    expect(screen.queryByTestId("recording-banner")).toBeNull();
    const start = await screen.findByTestId("start-recording-btn");
    await act(async () => {
      fireEvent.click(start);
    });
    expect(screen.getByTestId("recording-banner")).toBeTruthy();
  });
});
