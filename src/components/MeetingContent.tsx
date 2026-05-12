import { useState, useEffect, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { LoadedMeeting } from "../stores/meetingStore";
import {
  updateMeetingTitle,
  updateMeetingNotes,
  updateMeetingSummary,
  deleteMeetingRow,
} from "../services/meetingService";
import { summarize as summarizeViaLlm, type LlmProvider } from "../services/llm";
import "./MeetingContent.css";

interface MeetingContentProps {
  meeting: LoadedMeeting | null;
  loading: boolean;
  error: string | null;
  lang?: "ko" | "en";
  /** LLM config used when the user clicks Generate / Regenerate summary. */
  llmConfig: {
    provider: LlmProvider;
    apiKey: string;
    language: string;
    endpoint: string;
    model: string;
    systemPrompt: string;
  };
  /** Called after a successful delete so the parent can clearSelection. */
  onDeleted?: () => void;
  /** Called after rename/notes change so parent can refresh selection. */
  onReload?: (id: string) => void;
  /** Called when the user clicks "Start Recording" within a meeting that
   *  has no recording yet. Parent App.tsx will clear selection + start. */
  onStartRecording?: (meetingId: string) => void;
  /** True while a recording is in progress (any meeting) — disables the
   *  Start Recording button inside other meetings to avoid double-starts. */
  recordingInProgress?: boolean;
}

function formatDuration(seconds: number): string {
  if (seconds <= 0) return "";
  const m = Math.floor(seconds / 60);
  const s = Math.round(seconds % 60);
  return `${m}m ${s}s`;
}

function formatTimestamp(secs: number): string {
  const total = Math.max(0, Math.floor(secs));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}`;
}

export default function MeetingContent({
  meeting,
  loading,
  error,
  lang = "en",
  llmConfig,
  onDeleted,
  onReload,
  onStartRecording,
  recordingInProgress = false,
}: MeetingContentProps) {
  // Local draft state for editable title + notes, seeded from meeting prop.
  const [titleDraft, setTitleDraft] = useState<string>("");
  const [notesDraft, setNotesDraft] = useState<string>("");
  const [editingTitle, setEditingTitle] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [regenerating, setRegenerating] = useState(false);
  const [regenError, setRegenError] = useState<string | null>(null);
  const notesDebounceRef = useRef<number | null>(null);

  // Seed drafts whenever a different meeting is loaded.
  useEffect(() => {
    if (meeting) {
      setTitleDraft(meeting.title);
      setNotesDraft(meeting.notes ?? "");
      setEditingTitle(false);
      setConfirmingDelete(false);
      setRegenError(null);
    }
  }, [meeting?.id]);

  if (loading) {
    return (
      <div className="meeting-content meeting-content--loading">
        <p>{lang === "ko" ? "불러오는 중…" : "Loading meeting…"}</p>
      </div>
    );
  }

  if (error) {
    return (
      <div className="meeting-content meeting-content--error">
        <p>
          {lang === "ko" ? "회의 로드 실패: " : "Failed to load meeting: "}
          {error}
        </p>
      </div>
    );
  }

  if (!meeting) {
    return (
      <div className="meeting-content meeting-content--empty">
        <p className="meeting-content__placeholder">
          {lang === "ko"
            ? "왼쪽 목록에서 회의를 선택하면 여기에 전사와 요약이 표시됩니다."
            : "Select a meeting from the sidebar to view its transcript and summary."}
        </p>
      </div>
    );
  }

  const commitTitle = async () => {
    const next = titleDraft.trim();
    if (!next || next === meeting.title) {
      setEditingTitle(false);
      setTitleDraft(meeting.title);
      return;
    }
    try {
      await updateMeetingTitle(meeting.id, next);
      setEditingTitle(false);
      onReload?.(meeting.id);
    } catch (e) {
      console.error("[meeting-content] rename failed:", e);
      setEditingTitle(false);
      setTitleDraft(meeting.title);
    }
  };

  const handleNotesChange = (val: string) => {
    setNotesDraft(val);
    if (notesDebounceRef.current !== null) {
      clearTimeout(notesDebounceRef.current);
    }
    notesDebounceRef.current = window.setTimeout(() => {
      updateMeetingNotes(meeting.id, val).catch((e) =>
        console.error("[meeting-content] notes autosave failed:", e)
      );
    }, 500);
  };

  const handleRegenerate = async () => {
    if (regenerating) return;
    const transcript = meeting.transcript.trim();
    const notes = notesDraft.trim();
    if (transcript.length < 2 && notes.length < 2) {
      setRegenError(
        lang === "ko"
          ? "전사본도 메모도 비어 있습니다."
          : "Both transcript and notes are empty — nothing to summarize."
      );
      return;
    }
    setRegenerating(true);
    setRegenError(null);
    try {
      const summary = await summarizeViaLlm(
        llmConfig.provider,
        llmConfig.apiKey,
        transcript,
        llmConfig.language,
        llmConfig.endpoint,
        llmConfig.model,
        notes,
        llmConfig.systemPrompt
      );
      await updateMeetingSummary(meeting.id, summary);
      onReload?.(meeting.id);
    } catch (e) {
      setRegenError(String(e));
    } finally {
      setRegenerating(false);
    }
  };

  const handleDelete = async () => {
    if (!confirmingDelete) {
      setConfirmingDelete(true);
      setTimeout(() => setConfirmingDelete(false), 3000);
      return;
    }
    try {
      await deleteMeetingRow(meeting.id);
      onDeleted?.();
    } catch (e) {
      console.error("[meeting-content] delete failed:", e);
    }
  };

  const playAudio = async () => {
    if (!meeting.audio_path) return;
    try {
      await invoke("play_recording", { audioPath: meeting.audio_path });
    } catch (e) {
      console.error("[meeting-content] open audio failed:", e);
    }
  };

  return (
    <div className="meeting-content">
      <header className="meeting-content__header">
        {editingTitle ? (
          <input
            className="meeting-content__title-input"
            value={titleDraft}
            onChange={(e) => setTitleDraft(e.target.value)}
            onBlur={commitTitle}
            onKeyDown={(e) => {
              if (e.key === "Enter") commitTitle();
              if (e.key === "Escape") {
                setTitleDraft(meeting.title);
                setEditingTitle(false);
              }
            }}
            autoFocus
            data-testid="meeting-title-input"
          />
        ) : (
          <h2
            className="meeting-content__title"
            onClick={() => setEditingTitle(true)}
            title={lang === "ko" ? "클릭해서 제목 편집" : "Click to edit title"}
            data-testid="meeting-title"
          >
            {meeting.title}
            <span className="meeting-content__edit-hint">✎</span>
          </h2>
        )}

        <div className="meeting-content__meta-row">
          <span className="meeting-content__meta">
            {new Date(meeting.created_at).toLocaleString()}
            {meeting.duration_seconds > 0 &&
              ` · ${formatDuration(meeting.duration_seconds)}`}
          </span>

          <div className="meeting-content__actions">
            {!meeting.audio_path && onStartRecording && (
              <button
                className="btn-inline btn-inline-record"
                onClick={() => onStartRecording(meeting.id)}
                disabled={recordingInProgress}
                data-testid="meeting-start-recording-btn"
                title={
                  recordingInProgress
                    ? lang === "ko"
                      ? "다른 회의 녹음 중"
                      : "Another recording in progress"
                    : ""
                }
              >
                🔴 {lang === "ko" ? "녹음 시작" : "Start Recording"}
              </button>
            )}
            {meeting.audio_path && (
              <button
                className="btn-inline"
                onClick={playAudio}
                data-testid="play-audio-btn"
                title={meeting.audio_path}
              >
                🔊 {lang === "ko" ? "녹음 재생" : "Play audio"}
              </button>
            )}
            <button
              className="btn-inline btn-inline-primary"
              onClick={handleRegenerate}
              disabled={regenerating}
              data-testid="regenerate-summary-btn"
            >
              {regenerating
                ? lang === "ko" ? "생성 중…" : "Generating…"
                : meeting.summary
                ? lang === "ko" ? "🔄 요약 재생성" : "🔄 Regenerate summary"
                : lang === "ko" ? "✨ 요약 생성" : "✨ Generate summary"}
            </button>
            <button
              className={`btn-inline btn-inline-danger${confirmingDelete ? " confirming" : ""}`}
              onClick={handleDelete}
              data-testid="delete-meeting-btn"
            >
              {confirmingDelete
                ? lang === "ko" ? "한번 더 클릭" : "Click again"
                : lang === "ko" ? "🗑 삭제" : "🗑 Delete"}
            </button>
          </div>
        </div>

        {regenError && <p className="meeting-content__error">{regenError}</p>}
      </header>

      {/* Notes — editable even for past meetings */}
      <section className="meeting-content__notes">
        <h3>{lang === "ko" ? "메모" : "Notes"}</h3>
        <textarea
          className="meeting-content__notes-textarea"
          value={notesDraft}
          onChange={(e) => handleNotesChange(e.target.value)}
          placeholder={
            lang === "ko"
              ? "중요한 내용을 적어두세요. 요약 재생성 시 자동으로 LLM에 전달됩니다."
              : "Jot down what matters. Included in the LLM prompt when you regenerate the summary."
          }
          data-testid="meeting-notes-edit"
        />
      </section>

      {/* Transcript */}
      <section className="meeting-content__transcript">
        <h3>{lang === "ko" ? "전사본" : "Transcript"}</h3>
        {meeting.segments.length > 0 ? (
          <div className="meeting-content__segments">
            {meeting.segments.map((seg: any, i: number) => {
              // Segments can come in two shapes depending on source:
              //   - streaming:  { text, offset_secs } / { text, start_secs }
              //   - file 2-pass: { text, start_ms, end_ms }
              const startSecs =
                typeof seg.start_secs === "number"
                  ? seg.start_secs
                  : typeof seg.offset_secs === "number"
                  ? seg.offset_secs
                  : typeof seg.start_ms === "number"
                  ? seg.start_ms / 1000
                  : 0;
              return (
                <div key={i} className="meeting-content__segment" data-index={i}>
                  <span className="meeting-content__timestamp">
                    {formatTimestamp(startSecs)}
                  </span>
                  <span className="meeting-content__speaker">
                    {meeting.speaker_assignments[i] || (lang === "ko" ? "화자" : "Speaker")}
                  </span>
                  <span className="meeting-content__text">{seg.text}</span>
                </div>
              );
            })}
          </div>
        ) : meeting.transcript ? (
          <p className="meeting-content__plain-transcript">{meeting.transcript}</p>
        ) : (
          <p className="meeting-content__no-data">
            {lang === "ko"
              ? "전사본이 없습니다. 녹음 시작 → 말하기 → 녹음 중지 순서로 진행하세요."
              : "No transcript yet. Start recording to build one."}
          </p>
        )}
      </section>

      {/* Summary */}
      {meeting.summary && (
        <section className="meeting-content__summary">
          <div className="meeting-content__summary-header">
            <h3>{lang === "ko" ? "요약" : "Summary"}</h3>
            {meeting.summary.generated_at &&
              meeting.summary.generated_at !== "" && (
                <span
                  className="meeting-content__summary-generated-at"
                  title={meeting.summary.generated_at}
                >
                  {lang === "ko" ? "생성: " : "Generated: "}
                  {(() => {
                    const d = new Date(meeting.summary.generated_at);
                    if (Number.isNaN(d.getTime())) return meeting.summary.generated_at;
                    return d.toLocaleString();
                  })()}
                </span>
              )}
          </div>
          {meeting.summary.one_liner && (
            <p className="meeting-content__one-liner">{meeting.summary.one_liner}</p>
          )}

          {meeting.summary.purpose && (
            <div className="meeting-content__summary-section">
              <h4>{lang === "ko" ? "회의 목적" : "Purpose"}</h4>
              <p>{meeting.summary.purpose}</p>
            </div>
          )}

          {meeting.summary.key_topics.length > 0 && (
            <div className="meeting-content__summary-section">
              <h4>{lang === "ko" ? "회의 내용" : "Discussion"}</h4>
              <ul>
                {meeting.summary.key_topics.map((t, i) => <li key={i}>{t}</li>)}
              </ul>
            </div>
          )}

          {meeting.summary.decisions.length > 0 && (
            <div className="meeting-content__summary-section">
              <h4>{lang === "ko" ? "결정 사항" : "Decisions"}</h4>
              <ul>
                {meeting.summary.decisions.map((d, i) => <li key={i}>{d}</li>)}
              </ul>
            </div>
          )}

          {meeting.summary.outcome && (
            <div className="meeting-content__summary-section">
              <h4>{lang === "ko" ? "결과" : "Outcome"}</h4>
              <p>{meeting.summary.outcome}</p>
            </div>
          )}

          {meeting.summary.action_items.length > 0 && (
            <div className="meeting-content__summary-section">
              <h4>{lang === "ko" ? "액션 아이템" : "Action Items"}</h4>
              <ul>
                {meeting.summary.action_items.map((a, i) => <li key={i}>{a}</li>)}
              </ul>
            </div>
          )}

          {meeting.summary.next_steps.length > 0 && (
            <div className="meeting-content__summary-section">
              <h4>{lang === "ko" ? "Next Actions" : "Next Steps"}</h4>
              <ul>
                {meeting.summary.next_steps.map((n, i) => <li key={i}>{n}</li>)}
              </ul>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
