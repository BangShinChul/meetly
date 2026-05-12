import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import SummaryPanel from "../components/SummaryPanel";
import type { MeetingSummary } from "../services/llm";

const fullSummary: MeetingSummary = {
  one_liner: "Discussed Q3 roadmap priorities",
  purpose: "Weekly product sync",
  key_topics: ["Budget allocation", "Hiring plan"],
  decisions: ["Approve new headcount"],
  action_items: ["Draft job descriptions by Friday"],
  next_steps: ["Follow-up meeting next Tuesday"],
  outcome: "Team aligned on Q3 priorities",
};

describe("SummaryPanel", () => {
  it("shows placeholder when no summary and no meeting selected", () => {
    render(<SummaryPanel summary={null} hasMeeting={false} />);
    expect(screen.getByText(/record a meeting/i)).toBeTruthy();
  });

  it("shows prompt to generate when meeting selected but no summary", () => {
    render(<SummaryPanel summary={null} hasMeeting={true} />);
    expect(screen.getByText(/no summary yet/i)).toBeTruthy();
  });

  it("renders one-liner when summary is available", () => {
    render(<SummaryPanel summary={fullSummary} hasMeeting={true} />);
    expect(screen.getByText("Discussed Q3 roadmap priorities")).toBeTruthy();
  });

  it("renders purpose section when purpose is populated", () => {
    render(<SummaryPanel summary={fullSummary} hasMeeting={true} />);
    expect(screen.getByTestId("summary-purpose")).toBeTruthy();
    expect(screen.getByText("Weekly product sync")).toBeTruthy();
  });

  it("renders outcome section when outcome is populated", () => {
    render(<SummaryPanel summary={fullSummary} hasMeeting={true} />);
    expect(screen.getByTestId("summary-outcome")).toBeTruthy();
    expect(screen.getByText("Team aligned on Q3 priorities")).toBeTruthy();
  });

  it("renders key topics section", () => {
    render(<SummaryPanel summary={fullSummary} hasMeeting={true} />);
    expect(screen.getByTestId("summary-key-topics")).toBeTruthy();
    expect(screen.getByText("Budget allocation")).toBeTruthy();
    expect(screen.getByText("Hiring plan")).toBeTruthy();
  });

  it("renders decisions section", () => {
    render(<SummaryPanel summary={fullSummary} hasMeeting={true} />);
    expect(screen.getByTestId("summary-decisions")).toBeTruthy();
    expect(screen.getByText("Approve new headcount")).toBeTruthy();
  });

  it("renders action items section", () => {
    render(<SummaryPanel summary={fullSummary} hasMeeting={true} />);
    expect(screen.getByTestId("summary-action-items")).toBeTruthy();
    expect(screen.getByText("Draft job descriptions by Friday")).toBeTruthy();
  });

  it("renders next steps section", () => {
    render(<SummaryPanel summary={fullSummary} hasMeeting={true} />);
    expect(screen.getByTestId("summary-next-steps")).toBeTruthy();
    expect(screen.getByText("Follow-up meeting next Tuesday")).toBeTruthy();
  });

  it("omits empty sections", () => {
    const partial: MeetingSummary = {
      one_liner: "Short meeting",
      purpose: "",
      key_topics: ["One topic"],
      decisions: [],
      action_items: [],
      next_steps: [],
      outcome: "",
    };
    render(<SummaryPanel summary={partial} hasMeeting={true} />);
    expect(screen.getByTestId("summary-key-topics")).toBeTruthy();
    expect(screen.queryByTestId("summary-purpose")).toBeNull();
    expect(screen.queryByTestId("summary-outcome")).toBeNull();
    expect(screen.queryByTestId("summary-decisions")).toBeNull();
    expect(screen.queryByTestId("summary-action-items")).toBeNull();
    expect(screen.queryByTestId("summary-next-steps")).toBeNull();
  });

  it("renders Korean section headers when lang=ko", () => {
    render(<SummaryPanel summary={fullSummary} hasMeeting={true} lang="ko" />);
    expect(screen.getByText("회의 목적")).toBeTruthy();
    expect(screen.getByText("회의 내용")).toBeTruthy();
    expect(screen.getByText("결정 사항")).toBeTruthy();
    expect(screen.getByText("결과")).toBeTruthy();
    expect(screen.getByText("액션 아이템")).toBeTruthy();
    expect(screen.getByText("Next Actions")).toBeTruthy();
  });
});
