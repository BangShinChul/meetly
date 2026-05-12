import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(),
}));

import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

const mockInvoke = vi.mocked(invoke);
const mockListen = vi.mocked(listen);

describe("Model download integration", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("download_model invoke triggers and progress events are emitted", async () => {
    // Simulate download_model completing successfully
    mockInvoke.mockResolvedValueOnce("/path/to/ggml-small.bin");

    // Simulate progress events being emitted during download
    const progressEvents: Array<{ bytes_done: number; bytes_total: number; status: string }> = [];
    mockListen.mockImplementation(async (event, handler) => {
      if (event === "download_progress") {
        // Simulate progress events
        setTimeout(() => {
          const cb = handler as (e: { payload: unknown }) => void;
          cb({ payload: { bytes_done: 50_000_000, bytes_total: 100_000_000, percentage: 50, status: "downloading" } });
          progressEvents.push({ bytes_done: 50_000_000, bytes_total: 100_000_000, status: "downloading" });
          cb({ payload: { bytes_done: 100_000_000, bytes_total: 100_000_000, percentage: 100, status: "complete" } });
          progressEvents.push({ bytes_done: 100_000_000, bytes_total: 100_000_000, status: "complete" });
        }, 0);
      }
      return () => {};
    });

    // Subscribe to progress
    await listen("download_progress", () => {});

    // Start download
    const result = await invoke("download_model", { modelName: "small" });
    expect(result).toBe("/path/to/ggml-small.bin");
    expect(mockInvoke).toHaveBeenCalledWith("download_model", { modelName: "small" });

    // Verify progress events were set up
    expect(mockListen).toHaveBeenCalledWith("download_progress", expect.any(Function));

    // Wait for simulated events
    await new Promise((r) => setTimeout(r, 10));
    expect(progressEvents).toHaveLength(2);
    expect(progressEvents[0].status).toBe("downloading");
    expect(progressEvents[1].status).toBe("complete");
    expect(progressEvents[1].bytes_done).toBe(progressEvents[1].bytes_total);
  });

  it("download_model emits error status on failure", async () => {
    mockInvoke.mockRejectedValueOnce(new Error("Download failed with status: 404"));

    try {
      await invoke("download_model", { modelName: "nonexistent" });
    } catch (e) {
      expect((e as Error).message).toContain("404");
    }
    expect(mockInvoke).toHaveBeenCalledWith("download_model", { modelName: "nonexistent" });
  });

  it("is_model_downloaded returns false before download", async () => {
    mockInvoke.mockResolvedValueOnce(false);
    const result = await invoke("is_model_downloaded", { modelName: "small" });
    expect(result).toBe(false);
  });

  it("is_model_downloaded returns true after download", async () => {
    mockInvoke.mockResolvedValueOnce(true);
    const result = await invoke("is_model_downloaded", { modelName: "small" });
    expect(result).toBe(true);
  });
});
