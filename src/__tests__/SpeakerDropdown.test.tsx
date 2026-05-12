import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import SpeakerDropdown from "../components/SpeakerDropdown";

describe("SpeakerDropdown", () => {
  const defaultProps = {
    chunkIndex: 2,
    currentSpeaker: "Alice",
    knownSpeakers: ["Alice", "Bob", "Charlie"],
    onAssign: vi.fn(),
    onClose: vi.fn(),
  };

  it("renders with current speaker in input", () => {
    render(<SpeakerDropdown {...defaultProps} />);
    const input = screen.getByTestId("speaker-dropdown-input") as HTMLInputElement;
    expect(input.value).toBe("Alice");
  });

  it("calls onAssign with chunkIndex and typed name on Enter", () => {
    const onAssign = vi.fn();
    render(<SpeakerDropdown {...defaultProps} onAssign={onAssign} />);
    const input = screen.getByTestId("speaker-dropdown-input");
    fireEvent.change(input, { target: { value: "Dave" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onAssign).toHaveBeenCalledWith(2, "Dave");
  });

  it("calls onClose on Escape", () => {
    const onClose = vi.fn();
    render(<SpeakerDropdown {...defaultProps} onClose={onClose} />);
    const input = screen.getByTestId("speaker-dropdown-input");
    fireEvent.keyDown(input, { key: "Escape" });
    expect(onClose).toHaveBeenCalled();
  });

  it("calls onAssign when clicking a known speaker option", () => {
    const onAssign = vi.fn();
    const onClose = vi.fn();
    render(<SpeakerDropdown {...defaultProps} onAssign={onAssign} onClose={onClose} />);
    // "Bob" and "Charlie" should appear (Alice is filtered out as current value)
    fireEvent.click(screen.getByText("Bob"));
    expect(onAssign).toHaveBeenCalledWith(2, "Bob");
    expect(onClose).toHaveBeenCalled();
  });

  it("calls onAssign on confirm button click", () => {
    const onAssign = vi.fn();
    const onClose = vi.fn();
    render(<SpeakerDropdown {...defaultProps} onAssign={onAssign} onClose={onClose} />);
    fireEvent.click(screen.getByText("✓"));
    expect(onAssign).toHaveBeenCalledWith(2, "Alice");
    expect(onClose).toHaveBeenCalled();
  });
});
