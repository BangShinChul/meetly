import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

import { invoke } from "@tauri-apps/api/core";
import { useNetworkStatus } from "../hooks/useNetworkStatus";

const mockInvoke = vi.mocked(invoke);

describe("useNetworkStatus", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns online by default after check", async () => {
    mockInvoke.mockResolvedValue(true);
    let hook: ReturnType<typeof renderHook<ReturnType<typeof useNetworkStatus>, unknown>>;
    await act(async () => {
      hook = renderHook(() => useNetworkStatus());
    });
    expect(hook!.result.current.is_online).toBe(true);
    expect(hook!.result.current.offline_since).toBeNull();
    hook!.unmount();
  });

  it("sets offline_since when network is down", async () => {
    mockInvoke.mockResolvedValue(false);
    let hook: ReturnType<typeof renderHook<ReturnType<typeof useNetworkStatus>, unknown>>;
    await act(async () => {
      hook = renderHook(() => useNetworkStatus());
    });
    expect(hook!.result.current.is_online).toBe(false);
    expect(hook!.result.current.offline_since).not.toBeNull();
    hook!.unmount();
  });
});
