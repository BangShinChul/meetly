import { describe, it, expect, vi } from "vitest";

// Mock @tauri-apps/api/core
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

import { invoke } from "@tauri-apps/api/core";
import { renderHook, act, waitFor } from "@testing-library/react";
import { useMeetingStore } from "../stores/meetingStore";

const mockInvoke = vi.mocked(invoke);

describe("useMeetingStore", () => {
  it("selectMeeting loads meeting data via get_meeting command", async () => {
    const mockMeeting = {
      id: "test-123",
      title: "Test Meeting",
      created_at: "2025-01-01T10:00:00Z",
      duration_seconds: 300,
      audio_path: "/path/to/audio.wav",
      transcript: "Hello world",
      segments_json: JSON.stringify([
        { start_ms: 0, end_ms: 5000, text: "Hello world" },
      ]),
      summary_json: JSON.stringify({
        one_liner: "A test meeting",
        key_topics: ["testing"],
        decisions: [],
        action_items: [],
        next_steps: [],
      }),
      speaker_assignments_json: JSON.stringify({ 0: "Alice" }),
    };

    mockInvoke.mockResolvedValueOnce(mockMeeting);

    const { result } = renderHook(() => useMeetingStore());

    expect(result.current.selectedMeetingId).toBeNull();
    expect(result.current.loadedMeeting).toBeNull();

    await act(async () => {
      await result.current.selectMeeting("test-123");
    });

    expect(mockInvoke).toHaveBeenCalledWith("get_meeting", { id: "test-123" });
    expect(result.current.selectedMeetingId).toBe("test-123");
    expect(result.current.loadedMeeting).not.toBeNull();
    expect(result.current.loadedMeeting!.title).toBe("Test Meeting");
    expect(result.current.loadedMeeting!.segments).toHaveLength(1);
    expect(result.current.loadedMeeting!.summary?.one_liner).toBe("A test meeting");
    expect(result.current.loadedMeeting!.speaker_assignments[0]).toBe("Alice");
  });

  it("handles error when meeting not found", async () => {
    mockInvoke.mockRejectedValueOnce("Meeting not found");

    const { result } = renderHook(() => useMeetingStore());

    await act(async () => {
      await result.current.selectMeeting("nonexistent");
    });

    expect(result.current.error).toBe("Meeting not found");
    expect(result.current.loadedMeeting).toBeNull();
  });

  it("clearSelection resets state", async () => {
    const mockMeeting = {
      id: "m1",
      title: "M",
      created_at: "2025-01-01T00:00:00Z",
      duration_seconds: 60,
      audio_path: "",
      transcript: "hi",
      segments_json: "[]",
      summary_json: null,
      speaker_assignments_json: null,
    };
    mockInvoke.mockResolvedValueOnce(mockMeeting);

    const { result } = renderHook(() => useMeetingStore());

    await act(async () => {
      await result.current.selectMeeting("m1");
    });
    expect(result.current.loadedMeeting).not.toBeNull();

    act(() => {
      result.current.clearSelection();
    });

    expect(result.current.selectedMeetingId).toBeNull();
    expect(result.current.loadedMeeting).toBeNull();
  });
});
