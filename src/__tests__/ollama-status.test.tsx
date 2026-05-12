/**
 * Tests for the OllamaStatusPanel.
 * Verifies running/stopped states, install helper, and model-chip interaction.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

import { invoke } from "@tauri-apps/api/core";
import { OllamaStatusPanel } from "../components/OllamaStatusPanel";

const mockInvoke = vi.mocked(invoke);

describe("OllamaStatusPanel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("shows running state with installed models", async () => {
    mockInvoke.mockImplementation(async (cmd: string) => {
      if (cmd === "check_ollama_status") {
        return {
          running: true,
          models: ["llama3.1:8b", "qwen2.5:7b"],
          error: null,
          endpoint: "http://localhost:11434",
        };
      }
      return undefined;
    });

    render(<OllamaStatusPanel endpoint="http://localhost:11434" lang="en" />);
    await waitFor(() => {
      expect(screen.getByText(/Ollama running/)).toBeTruthy();
    });
    expect(screen.getByText("llama3.1:8b")).toBeTruthy();
    expect(screen.getByText("qwen2.5:7b")).toBeTruthy();
  });

  it("shows install helper when Ollama is not reachable", async () => {
    mockInvoke.mockImplementation(async (cmd: string) => {
      if (cmd === "check_ollama_status") {
        return {
          running: false,
          models: [],
          error: "connection refused",
          endpoint: "http://localhost:11434",
        };
      }
      return undefined;
    });

    render(<OllamaStatusPanel endpoint="http://localhost:11434" lang="en" />);
    await waitFor(() => {
      expect(screen.getByText(/Ollama not reachable/)).toBeTruthy();
    });
    expect(screen.getByTestId("ollama-brew-cmd").textContent).toContain(
      "brew install ollama"
    );
    expect(screen.getByTestId("ollama-download-link")).toBeTruthy();
  });

  it("clicking a model chip calls onPickModel", async () => {
    mockInvoke.mockImplementation(async (cmd: string) => {
      if (cmd === "check_ollama_status") {
        return {
          running: true,
          models: ["llama3.1:8b"],
          error: null,
          endpoint: "http://localhost:11434",
        };
      }
      return undefined;
    });

    const onPick = vi.fn();
    render(
      <OllamaStatusPanel
        endpoint="http://localhost:11434"
        lang="en"
        onPickModel={onPick}
      />
    );
    const chip = await screen.findByText("llama3.1:8b");
    fireEvent.click(chip);
    expect(onPick).toHaveBeenCalledWith("llama3.1:8b");
  });

  it("opens external URL when clicking download link", async () => {
    mockInvoke.mockImplementation(async (cmd: string) => {
      if (cmd === "check_ollama_status") {
        return {
          running: false,
          models: [],
          error: "ECONNREFUSED",
          endpoint: "http://localhost:11434",
        };
      }
      if (cmd === "open_external_url") return undefined;
      return undefined;
    });

    render(<OllamaStatusPanel endpoint="http://localhost:11434" lang="en" />);
    const link = await screen.findByTestId("ollama-download-link");
    fireEvent.click(link);
    await waitFor(() => {
      expect(mockInvoke).toHaveBeenCalledWith("open_external_url", {
        url: "https://ollama.com/download",
      });
    });
  });

  it("shows Korean labels when lang=ko", async () => {
    mockInvoke.mockImplementation(async (cmd: string) => {
      if (cmd === "check_ollama_status") {
        return {
          running: false,
          models: [],
          error: null,
          endpoint: "http://localhost:11434",
        };
      }
      return undefined;
    });

    render(<OllamaStatusPanel endpoint="http://localhost:11434" lang="ko" />);
    await waitFor(() => {
      expect(screen.getByText(/Ollama에 연결할 수 없습니다/)).toBeTruthy();
    });
    expect(screen.getByText(/설치 방법/)).toBeTruthy();
  });
});
