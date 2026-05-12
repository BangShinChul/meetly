import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import MeetingContent from "../components/MeetingContent";
import type { LoadedMeeting } from "../stores/meetingStore";

describe("MeetingContent", () => {
  it("shows placeholder when no meeting is selected", () => {
    render(<MeetingContent meeting={null} loading={false} error={null} />);
    expect(screen.getByText(/select a meeting/i)).toBeTruthy();
  });

  it("shows loading state", () => {
    render(<MeetingContent meeting={null} loading={true} error={null} />);
    expect(screen.getByText(/loading meeting/i)).toBeTruthy();
  });

  it("shows error state", () => {
    render(<MeetingContent meeting={null} loading={false} error="Not found" />);
    expect(screen.getByText(/not found/i)).toBeTruthy();
  });

  it("renders transcript segments and summary from loaded meeting", () => {
    const meeting: LoadedMeeting = {
      id: "m1",
      title: "Sprint Planning",
      created_at: "2025-06-01T09:00:00Z",
      duration_seconds: 1800,
      audio_path: "/audio.wav",
      transcript: "Hello everyone",
      segments: [
        { start_ms: 0, end_ms: 5000, text: "Hello everyone" },
        { start_ms: 5000, end_ms: 10000, text: "Let's start" },
      ],
      summary: {
        one_liner: "Sprint planning for Q3",
        key_topics: ["roadmap"],
        decisions: ["Ship by Friday"],
        action_items: ["Write tests"],
        next_steps: ["Follow up Monday"],
      },
      speaker_assignments: { 0: "Alice", 1: "Bob" },
    };

    render(<MeetingContent meeting={meeting} loading={false} error={null} />);

    expect(screen.getByText("Sprint Planning")).toBeTruthy();
    expect(screen.getByText("Hello everyone")).toBeTruthy();
    expect(screen.getByText("Let's start")).toBeTruthy();
    expect(screen.getByText("Alice")).toBeTruthy();
    expect(screen.getByText("Bob")).toBeTruthy();
    expect(screen.getByText("Sprint planning for Q3")).toBeTruthy();
    expect(screen.getByText("Ship by Friday")).toBeTruthy();
    expect(screen.getByText("Write tests")).toBeTruthy();
  });
});
