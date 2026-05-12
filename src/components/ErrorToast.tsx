import { useEffect, useState, useRef } from "react";
import { onAppError, type AppErrorDetail } from "../utils/safeInvoke";
import "./ErrorToast.css";

interface ToastItem extends AppErrorDetail {
  id: number;
}

/**
 * Global error toast — listens to the `app-error` event emitted by
 * `safeInvoke` and displays a stack of dismissible toast banners. Errors
 * auto-dismiss after 6s but stay if the user hovers.
 */
export function ErrorToast({ lang = "en" }: { lang?: "ko" | "en" }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const idRef = useRef(1);

  useEffect(() => {
    const unsub = onAppError((err) => {
      const id = idRef.current++;
      const toast: ToastItem = { id, ...err };
      setToasts((prev) => [...prev.slice(-4), toast]);
      // Auto-dismiss after 6 seconds
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 6000);
    });
    return unsub;
  }, []);

  const dismiss = (id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  };

  if (toasts.length === 0) return null;

  return (
    <div className="error-toast-container" role="alert" aria-live="polite">
      {toasts.map((t) => (
        <div
          key={t.id}
          className="error-toast"
          data-testid={`error-toast-${t.id}`}
        >
          <div className="error-toast-icon">⚠️</div>
          <div className="error-toast-content">
            <div className="error-toast-title">
              {t.context ?? (lang === "ko" ? "오류" : "Error")}
              <span className="error-toast-command">{t.command}</span>
            </div>
            <div className="error-toast-message">{t.message}</div>
          </div>
          <button
            className="error-toast-close"
            onClick={() => dismiss(t.id)}
            aria-label={lang === "ko" ? "닫기" : "Dismiss"}
            title={lang === "ko" ? "닫기" : "Dismiss"}
          >
            ×
          </button>
        </div>
      ))}
    </div>
  );
}
