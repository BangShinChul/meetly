import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";

type Lang = "ko" | "en";

type OllamaStatus = {
  running: boolean;
  models: string[];
  error: string | null;
  endpoint: string;
};

interface Props {
  endpoint: string;
  lang: Lang;
  /** Called when user picks a model from the installed models list. */
  onPickModel?: (model: string) => void;
}

/**
 * Live health indicator for the local Ollama LLM server. Shows:
 *   - ✓ running + list of installed models (click to use)
 *   - ✗ not reachable + install instructions (brew / official link)
 *
 * Re-checks every 5 s while visible, and on every endpoint change.
 */
export function OllamaStatusPanel({ endpoint, lang, onPickModel }: Props) {
  const [status, setStatus] = useState<OllamaStatus | null>(null);
  const [checking, setChecking] = useState(false);
  const [copied, setCopied] = useState(false);

  const refresh = async () => {
    setChecking(true);
    try {
      const s = await invoke<OllamaStatus>("check_ollama_status", {
        endpoint: endpoint || null,
      });
      setStatus(s);
    } catch (e) {
      setStatus({
        running: false,
        models: [],
        error: String(e),
        endpoint,
      });
    } finally {
      setChecking(false);
    }
  };

  useEffect(() => {
    refresh();
    const id = setInterval(refresh, 5000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [endpoint]);

  const openUrl = async (url: string) => {
    try {
      await invoke("open_external_url", { url });
    } catch (e) {
      console.error("[ollama] open url failed", e);
    }
  };

  const copyCmd = async (cmd: string) => {
    try {
      await navigator.clipboard.writeText(cmd);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // ignore
    }
  };

  if (!status) {
    return (
      <div className="ollama-status" data-testid="ollama-status">
        <span className="ollama-badge checking">…</span>
        <span>{lang === "ko" ? "Ollama 확인 중…" : "Checking Ollama…"}</span>
      </div>
    );
  }

  if (status.running) {
    return (
      <div className="ollama-status running" data-testid="ollama-status">
        <div className="ollama-header">
          <span className="ollama-badge ok">✓</span>
          <span>
            {lang === "ko"
              ? `Ollama 실행 중 (${status.endpoint})`
              : `Ollama running at ${status.endpoint}`}
          </span>
          <button className="btn-mini" onClick={refresh} disabled={checking}>
            ↻
          </button>
        </div>
        {status.models.length > 0 ? (
          <div className="ollama-models">
            <span className="ollama-models-label">
              {lang === "ko" ? "설치된 모델:" : "Installed models:"}
            </span>
            {status.models.map((m) => (
              <button
                key={m}
                className="ollama-model-chip"
                onClick={() => onPickModel?.(m)}
                title={lang === "ko" ? "이 모델 사용" : "Use this model"}
              >
                {m}
              </button>
            ))}
          </div>
        ) : (
          <div className="ollama-hint">
            {lang === "ko"
              ? "설치된 모델이 없습니다. 터미널에서:"
              : "No models installed. In a terminal:"}
            <code>ollama pull llama3.1:8b</code>
          </div>
        )}
      </div>
    );
  }

  // Not running — show install helper
  const brewCmd = "brew install ollama && ollama serve";
  return (
    <div className="ollama-status stopped" data-testid="ollama-status">
      <div className="ollama-header">
        <span className="ollama-badge bad">✗</span>
        <span>
          {lang === "ko"
            ? "Ollama에 연결할 수 없습니다"
            : "Ollama not reachable"}
        </span>
        <button className="btn-mini" onClick={refresh} disabled={checking}>
          ↻
        </button>
      </div>
      {status.error && (
        <div className="ollama-error">
          <code>{status.error}</code>
        </div>
      )}
      <div className="ollama-install">
        <p>
          {lang === "ko"
            ? "설치 방법 (macOS):"
            : "Install (macOS):"}
        </p>
        <div className="ollama-install-row">
          <code data-testid="ollama-brew-cmd">{brewCmd}</code>
          <button
            className="btn-mini"
            onClick={() => copyCmd(brewCmd)}
            data-testid="ollama-copy-cmd"
          >
            {copied
              ? lang === "ko"
                ? "복사됨!"
                : "Copied!"
              : lang === "ko"
              ? "복사"
              : "Copy"}
          </button>
        </div>
        <p>
          {lang === "ko" ? "또는 " : "Or "}
          <a
            href="#"
            onClick={(e) => {
              e.preventDefault();
              openUrl("https://ollama.com/download");
            }}
            data-testid="ollama-download-link"
          >
            ollama.com/download
          </a>
          {lang === "ko" ? " 에서 다운로드" : " to download the installer"}
        </p>
      </div>
    </div>
  );
}
