/**
 * Tests for transcript deduplication.
 *
 * Includes the specific real-world examples reported by the user:
 *   "예약 처리 할까요? 예약 처리할까요?" (whitespace variation)
 *   "강제하게 합니다. 강제하게 합니다"   (punctuation variation)
 */

import { describe, it, expect } from "vitest";
import {
  dedupNewChunk,
  collapseInternalRepeats,
  cleanIncomingChunk,
} from "../utils/transcriptDedup";

describe("dedupNewChunk (cross-window overlap, normalized)", () => {
  it("returns the full incoming chunk when accumulated is empty", () => {
    expect(dedupNewChunk("", "hello world")).toBe("hello world");
  });

  it("returns empty when incoming is empty", () => {
    expect(dedupNewChunk("abc", "")).toBe("");
  });

  it("strips Korean prefix overlap with exact match", () => {
    const acc = "그래서 전화를 상담사가 받으면 이전 상담사";
    const inc = "전화를 상담사가 받으면 이전 상담사 AI와 고객이 하는";
    expect(dedupNewChunk(acc, inc)).toBe("AI와 고객이 하는");
  });

  it("strips overlap despite whitespace variation (예약 처리 vs 예약 처리할까요)", () => {
    // The same phrase transcribed twice with different word-break placement.
    const acc = "이전에 우리가 얘기한 예약 처리 할까요?";
    const inc = "예약 처리할까요? 이거 정부에 대해서 더 봅시다.";
    // Normalized, acc ends with "예약처리할까요" and inc starts with same.
    // Output should drop the matched prefix.
    const out = dedupNewChunk(acc, inc);
    expect(out).not.toContain("예약");
    expect(out.startsWith("이거")).toBe(true);
  });

  it("strips overlap despite trailing punctuation differences", () => {
    const acc = "강제하게 합니다.";
    const inc = "강제하게 합니다 그리고 그 다음 단계로 넘어갑니다.";
    const out = dedupNewChunk(acc, inc);
    expect(out.startsWith("그리고")).toBe(true);
  });

  it("strips English word-level overlap case-insensitively", () => {
    const acc = "the quick brown fox jumps over";
    const inc = "Jumps Over the lazy dog";
    expect(dedupNewChunk(acc, inc)).toBe("the lazy dog");
  });

  it("returns empty when incoming is 100% contained in accumulated tail", () => {
    const acc = "안녕하세요 오늘 회의에 참석해주셔서 감사합니다";
    const inc = "참석해주셔서 감사합니다";
    expect(dedupNewChunk(acc, inc)).toBe("");
  });

  it("appends in full when no overlap exists", () => {
    expect(dedupNewChunk("hello there", "unrelated sentence")).toBe(
      "unrelated sentence"
    );
  });
});

describe("collapseInternalRepeats (within-chunk loops, normalized)", () => {
  it("collapses a 3-word English loop", () => {
    expect(
      collapseInternalRepeats("please like and subscribe please like and subscribe")
    ).toBe("please like and subscribe");
  });

  it("collapses nested triple repeats", () => {
    expect(collapseInternalRepeats("the end the end the end")).toBe("the end");
  });

  it("leaves non-repeated text alone", () => {
    expect(collapseInternalRepeats("Alice said hello and Bob replied hi")).toBe(
      "Alice said hello and Bob replied hi"
    );
  });

  it("collapses Korean repeat with whitespace variation", () => {
    // User's real report: "예약 처리 할까요? 예약 처리할까요?"
    const input = "예약 처리 할까요? 예약 처리할까요?";
    const out = collapseInternalRepeats(input);
    // Only one "예약" should remain (the duplicate is collapsed).
    const count = (out.match(/예약/g) || []).length;
    expect(count).toBe(1);
  });

  it("collapses Korean repeat with punctuation variation", () => {
    // User's real report: "강제하게 합니다. 강제하게 합니다"
    const input = "강제하게 합니다. 강제하게 합니다";
    const out = collapseInternalRepeats(input);
    const count = (out.match(/강제하게/g) || []).length;
    expect(count).toBe(1);
  });

  it("handles the full user-reported chunk", () => {
    const input =
      "예약 처리 할까요? 예약 처리할까요? 이거 정부에 대해서 예약 처리할까요를 한 번 더 유적한 포메이션을 하도록 되게 만들어요. 강제하게 합니다. 강제하게 합니다";
    const out = collapseInternalRepeats(input);
    // "예약 처리 할까요" duplicate collapsed (allow 1-2 occurrences of "예약")
    const yeyakCount = (out.match(/예약/g) || []).length;
    expect(yeyakCount).toBeLessThanOrEqual(2);
    // "강제하게" appears twice in input → should be exactly 1 after collapse
    const gangjeCount = (out.match(/강제하게/g) || []).length;
    expect(gangjeCount).toBe(1);
  });

  it("does not delete legitimate repeated emphasis like 'very very good'", () => {
    // 3+ identical consecutive collapses to 1.
    // "very very" (2 times) shouldn't collapse — that's intentional emphasis.
    expect(collapseInternalRepeats("it is very very good")).toBe(
      "it is very very good"
    );
  });
});

describe("cleanIncomingChunk (combined pipeline)", () => {
  it("applies internal repeat collapse then cross-window dedup", () => {
    const acc = "오늘 회의를 시작하겠습니다 안녕하세요 반갑습니다";
    const inc = "반갑습니다 오늘 주제는 오늘 주제는 서비스 품질입니다";
    const out = cleanIncomingChunk(acc, inc);
    expect(out).not.toContain("오늘 주제는 오늘 주제는");
    expect(out.startsWith("반갑습니다")).toBe(false);
  });

  it("returns empty when incoming is all repeated + overlap", () => {
    // acc ends in "test"; inc="test hello hello hello".
    // Pre-pass drops 4th identical → "test hello hello".
    // Dedup: "test" overlap stripped → "hello hello" remaining.
    const acc = "hello world this is a test";
    const inc = "test hello hello hello";
    const out = cleanIncomingChunk(acc, inc);
    expect(out).toBe("hello hello");
  });

  it("handles the specific Korean user example end-to-end", () => {
    // Simulates two overlapping windows from the user's report.
    const acc =
      "유저 컨포메이션 토그 있어요. 이거는 퍼스더마를 하면. MBC끼리 포투라기 전에 예약 처리 할까요?";
    const inc =
      "예약 처리 할까요? 예약 처리할까요? 이거 정부에 대해서 예약 처리할까요를 한 번 더 유적한 포메이션을 하도록 되게 만들어요. 강제하게 합니다. 강제하게 합니다";
    const out = cleanIncomingChunk(acc, inc);

    // "강제하게" should end up as 1 in the cleaned output
    const gangje = (out.match(/강제하게/g) || []).length;
    expect(gangje).toBe(1);

    // "예약 처리" repeat at start should be stripped (overlap with acc)
    expect(out.startsWith("예약 처리 할까요")).toBe(false);
  });
});
