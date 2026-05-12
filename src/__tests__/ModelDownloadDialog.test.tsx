import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(() => Promise.resolve()),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(() => Promise.resolve(() => {})),
}));

import ModelDownloadDialog from "../components/ModelDownloadDialog";

describe("ModelDownloadDialog", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders nothing when closed", () => {
    const { container } = render(
      <ModelDownloadDialog open={false} modelName="small" language="en" onClose={() => {}} />
    );
    expect(container.innerHTML).toBe("");
  });

  it("renders dialog when open", () => {
    render(
      <ModelDownloadDialog open={true} modelName="small" language="en" onClose={() => {}} />
    );
    expect(screen.getByTestId("model-download-dialog")).toBeTruthy();
    expect(screen.getByText(/ggml-small.bin/)).toBeTruthy();
  });

  it("shows retry button on failure", async () => {
    const { invoke } = await import("@tauri-apps/api/core");
    vi.mocked(invoke).mockRejectedValueOnce(new Error("network error"));

    render(
      <ModelDownloadDialog open={true} modelName="small" language="en" onClose={() => {}} />
    );

    await vi.waitFor(() => {
      expect(screen.getByTestId("download-retry-btn")).toBeTruthy();
    });
  });
});
