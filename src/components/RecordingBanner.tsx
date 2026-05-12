import "./RecordingBanner.css";

interface RecordingBannerProps {
  /** Seconds elapsed since recording started. */
  elapsed: number;
  /** True if recording is paused. */
  paused: boolean;
  lang: "ko" | "en";
  onPause: () => void;
  onResume: () => void;
  onStop: () => void;
}

function formatTime(s: number): string {
  const m = Math.floor(s / 60);
  const sec = s % 60;
  return `${m.toString().padStart(2, "0")}:${sec.toString().padStart(2, "0")}`;
}

/**
 * Sticky top banner shown whenever a recording session is active.
 * Designed to be unmistakably visible regardless of what content is
 * below it — pulsing red backdrop, large timer, prominent controls.
 *
 * Mounted OUTSIDE the selectedMeetingId conditional in App.tsx, so users
 * keep access to pause/stop even if they navigate to a past meeting
 * while actively recording.
 */
export default function RecordingBanner({
  elapsed,
  paused,
  lang,
  onPause,
  onResume,
  onStop,
}: RecordingBannerProps) {
  return (
    <div
      className={`recording-banner${paused ? " paused" : ""}`}
      role="status"
      aria-live="polite"
      data-testid="recording-banner"
    >
      <div className="recording-banner-left">
        <span className="recording-banner-dot" aria-hidden="true" />
        <span className="recording-banner-label">
          {paused
            ? lang === "ko"
              ? "일시중지됨"
              : "PAUSED"
            : lang === "ko"
            ? "녹음 중"
            : "RECORDING"}
        </span>
        <span className="recording-banner-timer">{formatTime(elapsed)}</span>
      </div>

      <div className="recording-banner-actions">
        {paused ? (
          <button
            className="recording-banner-btn recording-banner-btn-resume"
            onClick={onResume}
            data-testid="banner-resume-btn"
          >
            ▶ {lang === "ko" ? "재개" : "Resume"}
          </button>
        ) : (
          <button
            className="recording-banner-btn recording-banner-btn-pause"
            onClick={onPause}
            data-testid="banner-pause-btn"
          >
            ⏸ {lang === "ko" ? "일시중지" : "Pause"}
          </button>
        )}
        <button
          className="recording-banner-btn recording-banner-btn-stop"
          onClick={onStop}
          data-testid="banner-stop-btn"
        >
          ⏹ {lang === "ko" ? "중지" : "Stop"}
        </button>
      </div>
    </div>
  );
}
