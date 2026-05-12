import { useState, useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { t } from "../i18n";

interface DownloadProgress {
  bytes_done: number;
  bytes_total: number;
  percentage: number;
  status: string;
}

interface Props {
  open: boolean;
  modelName: string;
  language: string;
  onClose: () => void;
}

export default function ModelDownloadDialog({ open, modelName, language, onClose }: Props) {
  const [progress, setProgress] = useState<DownloadProgress>({
    bytes_done: 0,
    bytes_total: 0,
    percentage: 0,
    status: "idle",
  });

  useEffect(() => {
    if (!open) return;

    const unlisten = listen<DownloadProgress>("download_progress", (event) => {
      setProgress(event.payload);
    });

    startDownload();

    return () => {
      unlisten.then((fn) => fn());
    };
  }, [open, modelName]);

  const startDownload = async () => {
    setProgress({ bytes_done: 0, bytes_total: 0, percentage: 0, status: "downloading" });
    try {
      await invoke("download_model", { modelName });
    } catch {
      setProgress((p) => ({ ...p, status: "failed" }));
    }
  };

  if (!open) return null;

  const formatBytes = (b: number) => {
    if (b < 1024 * 1024) return `${(b / 1024).toFixed(0)} KB`;
    return `${(b / (1024 * 1024)).toFixed(1)} MB`;
  };

  return (
    <div className="modal-overlay" data-testid="model-download-dialog">
      <div className="modal-content" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>{t("downloading_model", language)}</h2>
        </div>
        <div className="modal-body">
          <p>Model: ggml-{modelName}.bin</p>
          {progress.status === "downloading" && (
            <>
              <div className="progress-bar" data-testid="download-progress-bar">
                <div
                  className="progress-fill"
                  style={{ width: `${progress.percentage}%` }}
                />
              </div>
              <p data-testid="download-progress-text">
                {formatBytes(progress.bytes_done)} / {formatBytes(progress.bytes_total)} ({progress.percentage.toFixed(1)}%)
              </p>
            </>
          )}
          {progress.status === "complete" && (
            <p data-testid="download-complete">{t("download_complete", language)}</p>
          )}
          {progress.status === "failed" && (
            <>
              <p data-testid="download-failed">{t("download_failed", language)}</p>
              <button className="btn btn-start" onClick={startDownload} data-testid="download-retry-btn">
                {t("retry", language)}
              </button>
            </>
          )}
        </div>
        <div className="modal-footer">
          {(progress.status === "complete" || progress.status === "failed") && (
            <button className="btn btn-cancel" onClick={onClose}>
              {progress.status === "complete" ? "OK" : t("cancel", language)}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
