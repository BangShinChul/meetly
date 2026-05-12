import type { MeetingSummary } from "../services/llm";

interface SummaryPanelProps {
  summary: MeetingSummary | null;
  hasMeeting: boolean;
  /** Optional UI language for section headers. */
  lang?: "ko" | "en";
}

function h(en: string, ko: string, lang: "ko" | "en") {
  return lang === "ko" ? ko : en;
}

/** Human-readable "when was this summary generated" label. */
function formatGeneratedAt(iso: string, lang: "ko" | "en"): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const now = Date.now();
  const diffMs = now - d.getTime();
  const diffSec = Math.floor(diffMs / 1000);
  if (diffSec < 5) return lang === "ko" ? "방금 전" : "just now";
  if (diffSec < 60) {
    return lang === "ko" ? `${diffSec}초 전` : `${diffSec}s ago`;
  }
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) {
    return lang === "ko" ? `${diffMin}분 전` : `${diffMin}m ago`;
  }
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) {
    return lang === "ko" ? `${diffHr}시간 전` : `${diffHr}h ago`;
  }
  // Older than a day → show local date + time
  const pad = (n: number) => n.toString().padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}`;
}

export default function SummaryPanel({
  summary,
  hasMeeting,
  lang = "en",
}: SummaryPanelProps) {
  if (!summary) {
    return (
      <p className="summary-placeholder">
        {hasMeeting
          ? lang === "ko"
            ? "이 회의에 대한 요약이 아직 없습니다. '요약 생성' 버튼을 눌러주세요."
            : "No summary yet. Click 'Generate Summary' to create one."
          : lang === "ko"
          ? "회의를 녹음하면 이곳에 요약이 생성됩니다."
          : "Record a meeting to generate a summary."}
      </p>
    );
  }

  return (
    <div className="summary-structured">
      {summary.generated_at && summary.generated_at !== "" && (
        <p
          className="summary-generated-at"
          data-testid="summary-generated-at"
          title={summary.generated_at}
        >
          {h("Generated", "생성됨", lang)}:{" "}
          {formatGeneratedAt(summary.generated_at, lang)}
        </p>
      )}
      {summary.one_liner && (
        <p className="summary-one-liner">{summary.one_liner}</p>
      )}

      {summary.purpose && summary.purpose.trim() !== "" && (
        <div className="summary-section" data-testid="summary-purpose">
          <h4>{h("Purpose", "회의 목적", lang)}</h4>
          <p className="summary-paragraph">{summary.purpose}</p>
        </div>
      )}

      {summary.key_topics.length > 0 && (
        <div className="summary-section" data-testid="summary-key-topics">
          <h4>{h("Discussion", "회의 내용", lang)}</h4>
          <ul>
            {summary.key_topics.map((t, i) => (
              <li key={i}>{t}</li>
            ))}
          </ul>
        </div>
      )}

      {summary.decisions.length > 0 && (
        <div className="summary-section" data-testid="summary-decisions">
          <h4>{h("Decisions", "결정 사항", lang)}</h4>
          <ul>
            {summary.decisions.map((d, i) => (
              <li key={i}>{d}</li>
            ))}
          </ul>
        </div>
      )}

      {summary.outcome && summary.outcome.trim() !== "" && (
        <div className="summary-section" data-testid="summary-outcome">
          <h4>{h("Outcome", "결과", lang)}</h4>
          <p className="summary-paragraph">{summary.outcome}</p>
        </div>
      )}

      {summary.action_items.length > 0 && (
        <div className="summary-section" data-testid="summary-action-items">
          <h4>{h("Action Items", "액션 아이템", lang)}</h4>
          <ul>
            {summary.action_items.map((a, i) => (
              <li key={i}>{a}</li>
            ))}
          </ul>
        </div>
      )}

      {summary.next_steps.length > 0 && (
        <div className="summary-section" data-testid="summary-next-steps">
          <h4>{h("Next Steps", "Next Actions", lang)}</h4>
          <ul>
            {summary.next_steps.map((n, i) => (
              <li key={i}>{n}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
