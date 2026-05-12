import { describe, it, expect } from "vitest";

// Test the formatting logic used by MeetingList
// These mirror the internal functions in MeetingList.tsx

function formatDuration(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}`;
}

function formatDate(isoString: string): string {
  return isoString.slice(0, 10);
}

describe("MeetingList formatting", () => {
  it("formats duration as MM:SS", () => {
    expect(formatDuration(0)).toBe("00:00");
    expect(formatDuration(65)).toBe("01:05");
    expect(formatDuration(3600)).toBe("60:00");
    expect(formatDuration(125.7)).toBe("02:05");
  });

  it("formats date as YYYY-MM-DD from ISO string", () => {
    expect(formatDate("2025-03-15T10:30:00Z")).toBe("2025-03-15");
    expect(formatDate("2024-12-01")).toBe("2024-12-01");
  });
});
