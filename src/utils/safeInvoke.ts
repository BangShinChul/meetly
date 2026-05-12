/**
 * Safe wrapper around Tauri's `invoke()`.
 *
 * Provides:
 *   - Centralized `console.error` logging on failure with command + args.
 *   - Optional user-facing toast via a custom `app-error` window event.
 *   - Typed success return; rethrows so callers can still handle specific cases.
 *
 * Usage:
 *   const meetings = await safeInvoke<MeetingListItem[]>("list_meetings");
 *
 *   // With toast disabled (e.g. expected-to-fail probe):
 *   const ok = await safeInvoke<boolean>("is_model_downloaded",
 *     { modelName: "small" }, { toastOnError: false });
 *
 *   // Subscribe to errors anywhere (e.g. the global toast component):
 *   window.addEventListener("app-error", (e) => showToast(e.detail));
 */

import { invoke } from "@tauri-apps/api/core";

export interface SafeInvokeOptions {
  /** Show a user-visible toast on error. Default: true. */
  toastOnError?: boolean;
  /** Suppress console.error (rare — only for expected failures). Default: false. */
  silent?: boolean;
  /** Optional human-readable context label used in the toast title. */
  context?: string;
}

export interface AppErrorDetail {
  command: string;
  message: string;
  context?: string;
  timestamp: number;
}

const ERROR_EVENT = "app-error";

/**
 * Dispatch a global error event. The global toast component listens for this.
 */
function emitError(detail: AppErrorDetail): void {
  try {
    window.dispatchEvent(new CustomEvent<AppErrorDetail>(ERROR_EVENT, { detail }));
  } catch {
    // Older envs may fail CustomEvent constructor; fall back silently.
  }
}

/**
 * Listen to invoke-failure events. Returns an unsubscribe function.
 */
export function onAppError(cb: (detail: AppErrorDetail) => void): () => void {
  const handler = (ev: Event) => {
    const d = (ev as CustomEvent<AppErrorDetail>).detail;
    if (d) cb(d);
  };
  window.addEventListener(ERROR_EVENT, handler);
  return () => window.removeEventListener(ERROR_EVENT, handler);
}

/**
 * Invoke with centralized logging + optional toast. Rethrows the original
 * error so individual callers can still catch and handle it.
 */
export async function safeInvoke<T>(
  command: string,
  args?: Record<string, unknown>,
  options: SafeInvokeOptions = {}
): Promise<T> {
  const { toastOnError = true, silent = false, context } = options;
  try {
    return await invoke<T>(command, args);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (!silent) {
      // Truncate huge arg payloads for readability.
      const previewArgs = args
        ? Object.fromEntries(
            Object.entries(args).map(([k, v]) => [
              k,
              typeof v === "string" && v.length > 120
                ? v.slice(0, 120) + "…"
                : v,
            ])
          )
        : {};
      console.error(
        `[safeInvoke] command=${command} failed: ${message}`,
        previewArgs
      );
    }
    if (toastOnError) {
      emitError({
        command,
        message,
        context,
        timestamp: Date.now(),
      });
    }
    throw err;
  }
}
