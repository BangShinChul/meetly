import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import MarkdownExportButton, { formatMeetingMarkdown } from "../components/MarkdownExportButton";
import type { LoadedMeeting } from "../stores/meetingStore";

const mockMeeting: LoadedMeeting = {
  id: "test-123",
  title: "Sprint Planning",
  created_at: "2025-01-15T10:00:00Z",
  duration_seconds: 1800,
  audio_path: "/tmp/test.wav",
  transcript: "Full transcript text",
  segments: [
    { start_ms: 0, end_ms: 5000, text: "Hello everyone" },
    { start_ms: 5000, end_ms: 12000, text: "Let's discuss the roadmap" },
  ],
  summary: {
    one_liner: "Sprint planning for Q1",
    key_topics: ["Roadmap", "Hiring"],
    decisions: ["Approve budget"],
    action_items: ["Draft plan by Friday"],
    next_steps: ["Review next week"],
  },
  speaker_assignments: { 0: "Alice", 1: "Bob" },
};

describe("formatMeetingMarkdown", () => {
  it("produces markdown with title, transcript, and summary", () => {
    const md = formatMeetingMarkdown(mockMeeting);
    expect(md).toContain("# Sprint Planning");
    expect(md).toContain("## Transcript");
    expect(md).toContain("**[00:00] Alice:** Hello everyone");
    expect(md).toContain("**[00:05] Bob:** Let's discuss the roadmap");
    expect(md).toContain("## Summary");
    expect(md).toContain("Sprint planning for Q1");
    expect(md).toContain("### Key Topics");
    expect(md).toContain("- Roadmap");
    expect(md).toContain("### Decisions");
    expect(md).toContain("- Approve budget");
    expect(md).toContain("### Action Items");
    expect(md).toContain("- Draft plan by Friday");
    expect(md).toContain("### Next Steps");
    expect(md).toContain("- Review next week");
  });

  it("falls back to plain transcript when no segments", () => {
    const meeting: LoadedMeeting = {
      ...mockMeeting,
      segments: [],
      transcript: "Plain text transcript",
    };
    const md = formatMeetingMarkdown(meeting);
    expect(md).toContain("Plain text transcript");
  });

  it("uses 'Speaker' when no speaker assignment", () => {
    const meeting: LoadedMeeting = {
      ...mockMeeting,
      speaker_assignments: {},
    };
    const md = formatMeetingMarkdown(meeting);
    expect(md).toContain("**[00:00] Speaker:** Hello everyone");
  });
});

describe("MarkdownExportButton", () => {
  beforeEach(() => {
    Object.assign(navigator, {
      clipboard: { writeText: vi.fn().mockResolvedValue(undefined) },
    });
  });

  it("is disabled when no meeting is loaded", () => {
    render(<MarkdownExportButton meeting={null} />);
    const btn = screen.getByTestId("markdown-export-btn") as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
  });

  it("copies markdown to clipboard on click", async () => {
    render(<MarkdownExportButton meeting={mockMeeting} />);
    const btn = screen.getByTestId("markdown-export-btn");
    fireEvent.click(btn);

    await waitFor(() => {
      expect(navigator.clipboard.writeText).toHaveBeenCalledTimes(1);
    });

    const calledWith = (navigator.clipboard.writeText as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(calledWith).toContain("# Sprint Planning");
    expect(calledWith).toContain("## Transcript");
    expect(calledWith).toContain("## Summary");
  });

  it("shows copied feedback after click", async () => {
    render(<MarkdownExportButton meeting={mockMeeting} />);
    const btn = screen.getByTestId("markdown-export-btn");
    fireEvent.click(btn);

    await waitFor(() => {
      expect(btn.textContent).toContain("Copied");
    });
  });
});
