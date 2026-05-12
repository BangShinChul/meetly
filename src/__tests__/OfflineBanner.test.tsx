import { describe, it, expect } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import OfflineBanner from "../components/OfflineBanner";

describe("OfflineBanner", () => {
  it("renders nothing when online", () => {
    const { container } = render(<OfflineBanner isOnline={true} language="en" />);
    expect(container.innerHTML).toBe("");
  });

  it("renders banner when offline", () => {
    render(<OfflineBanner isOnline={false} language="en" />);
    expect(screen.getByTestId("offline-banner")).toBeTruthy();
    expect(screen.getByText(/You are offline/)).toBeTruthy();
  });

  it("can be dismissed", () => {
    render(<OfflineBanner isOnline={false} language="en" />);
    fireEvent.click(screen.getByTestId("offline-dismiss"));
    expect(screen.queryByTestId("offline-banner")).toBeNull();
  });

  it("shows Korean text when language is ko", () => {
    render(<OfflineBanner isOnline={false} language="ko" />);
    expect(screen.getByText(/오프라인/)).toBeTruthy();
  });
});
