import { useState, useEffect, useCallback } from "react";
import type { MeetingListItem } from "../stores/meetingStore";
import {
  listMeetings,
  deleteMeetingRow,
  createEmptyMeeting,
  onMeetingsChanged,
} from "../services/meetingService";

interface MeetingListProps {
  selectedId: string | null;
  onSelect: (id: string) => void;
  /** Optional UI language for delete-confirmation labels. */
  lang?: "ko" | "en";
}

function formatDuration(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}`;
}

function formatDate(isoString: string): string {
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return isoString.slice(0, 10);
  const pad = (n: number) => n.toString().padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}`;
}

export default function MeetingList({
  selectedId,
  onSelect,
  lang = "en",
}: MeetingListProps) {
  const [meetings, setMeetings] = useState<MeetingListItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const list = await listMeetings();
      setMeetings(list);
      setError(null);
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh();
    const unsubscribe = onMeetingsChanged(() => {
      refresh();
    });
    return unsubscribe;
  }, [refresh]);

  const handleCreateNew = async () => {
    if (creating) return;
    setCreating(true);
    try {
      const id = await createEmptyMeeting(lang);
      onSelect(id);
    } catch (e) {
      setError(String(e));
    } finally {
      setCreating(false);
    }
  };

  const handleDelete = async (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (confirmingId !== id) {
      setConfirmingId(id);
      setTimeout(() => {
        setConfirmingId((curr) => (curr === id ? null : curr));
      }, 3000);
      return;
    }
    try {
      await deleteMeetingRow(id);
      setConfirmingId(null);
    } catch (err) {
      setError(String(err));
    }
  };

  const newBtnLabel = lang === "ko" ? "+ 새 회의" : "+ New Meeting";

  return (
    <div className="meeting-list-wrapper">
      <button
        className="btn-new-meeting"
        onClick={handleCreateNew}
        disabled={creating}
        data-testid="new-meeting-btn"
      >
        {creating
          ? lang === "ko" ? "생성 중…" : "Creating…"
          : newBtnLabel}
      </button>

      {loading ? (
        <p className="sidebar-empty">{lang === "ko" ? "불러오는 중…" : "Loading…"}</p>
      ) : error ? (
        <p className="sidebar-empty">
          {lang === "ko" ? "회의 목록 로드 실패" : "Failed to load meetings"}
        </p>
      ) : meetings.length === 0 ? (
        <div className="sidebar-empty-state" data-testid="meetings-empty">
          <p>
            {lang === "ko"
              ? "아직 저장된 회의가 없습니다."
              : "No meetings yet."}
          </p>
          <p className="sidebar-empty-hint">
            {lang === "ko"
              ? "위의 '+ 새 회의' 버튼을 누르거나 녹음을 시작하세요."
              : "Click '+ New Meeting' above, or start recording."}
          </p>
        </div>
      ) : (
        <ul className="meeting-list" data-testid="meeting-list">
          {meetings.map((m) => {
            const confirming = confirmingId === m.id;
            return (
              <li
                key={m.id}
                className={`meeting-list-item${selectedId === m.id ? " active" : ""}`}
                onClick={() => onSelect(m.id)}
                data-testid="meeting-list-item"
              >
                <div className="meeting-list-item-main">
                  <span className="meeting-list-title">{m.title}</span>
                  <span className="meeting-list-meta">
                    {formatDate(m.created_at)}
                    {m.duration_seconds > 0 && ` · ${formatDuration(m.duration_seconds)}`}
                  </span>
                </div>
                <button
                  className={`meeting-delete-btn${confirming ? " confirming" : ""}`}
                  onClick={(e) => handleDelete(m.id, e)}
                  title={
                    confirming
                      ? lang === "ko"
                        ? "한번 더 클릭하여 삭제"
                        : "Click again to delete"
                      : lang === "ko"
                      ? "회의 삭제"
                      : "Delete meeting"
                  }
                  data-testid={`delete-meeting-${m.id}`}
                >
                  {confirming ? "⚠︎" : "🗑"}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
