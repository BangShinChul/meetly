import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import TwoPassStatus from "../components/TwoPassStatus";

describe("TwoPassStatus", () => {
  it("renders nothing when idle", () => {
    const { container } = render(<TwoPassStatus status="idle" language="en" />);
    expect(container.innerHTML).toBe("");
  });

  it("shows spinner when running", () => {
    render(<TwoPassStatus status="running" language="en" />);
    expect(screen.getByTestId("two-pass-status")).toBeTruthy();
    expect(screen.getByText(/Re-transcribing/)).toBeTruthy();
  });

  it("shows Korean text when language is ko", () => {
    render(<TwoPassStatus status="running" language="ko" />);
    expect(screen.getByText(/재전사/)).toBeTruthy();
  });
});
