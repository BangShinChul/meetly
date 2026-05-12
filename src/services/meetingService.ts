/**
 * Meeting persistence service.
 *
 * Simple functional wrapper over the Rust `save_meeting` / `delete_meeting` /
 * `list_meetings` Tauri commands, with a global event-dispatch pattern so any
 * list-rendering component can auto-refresh when meetings change.
 *
 * Components listen with:
 *   useEffect(() => {
 *     const onChange = () => loadList();
 *     window.addEventListener("meetings-changed", onChange);
 *     return () => window.removeEventListener("meetings-changed", onChange);
 *   }, []);
 */

import { safeInvoke } from "../utils/safeInvoke";
import type { MeetingListItem } from "../stores/meetingStore";
import type { MeetingSummary } from "./llm";

/**
 * Compact segment shape matching what Rust's transcribe_file / streaming
 * events emit. Stored as segments_json in the meetings table.
 */
export interface StoredSegment {
  text: string;
  start_secs: number;
}

const CHANGED_EVENT = "meetings-changed";

/** Dispatch to all listeners that a meeting was created/updated/deleted. */
function notifyChanged(reason: string): void {
  window.dispatchEvent(new CustomEvent(CHANGED_EVENT, { detail: { reason } }));
}

export function onMeetingsChanged(cb: (reason: string) => void): () => void {
  const handler = (ev: Event) => {
    const detail = (ev as CustomEvent).detail;
    cb(detail?.reason ?? "unknown");
  };
  window.addEventListener(CHANGED_EVENT, handler);
  return () => window.removeEventListener(CHANGED_EVENT, handler);
}

export async function listMeetings(): Promise<MeetingListItem[]> {
  return await safeInvoke<MeetingListItem[]>("list_meetings");
}

export interface NewMeetingInput {
  id: string;
  title: string;
  audioPath: string;
  durationSeconds: number;
  segments: StoredSegment[];
  summary?: MeetingSummary | null;
  speakerAssignments?: Record<number, string>;
  notes?: string;
}

/**
 * Persist a new or existing meeting. The full `Meeting` row (matching
 * Rust `db::Meeting`) is constructed from the lighter-weight input here.
 */
export async function saveMeetingRow(input: NewMeetingInput): Promise<void> {
  const transcript = input.segments.map((s) => s.text).join(" ").trim();
  await safeInvoke("save_meeting", {
    meeting: {
      id: input.id,
      title: input.title,
      created_at: new Date().toISOString(),
      duration_seconds: input.durationSeconds,
      audio_path: input.audioPath,
      transcript,
      segments_json: JSON.stringify(input.segments),
      summary_json: input.summary ? JSON.stringify(input.summary) : null,
      speaker_assignments_json: input.speakerAssignments
        ? JSON.stringify(input.speakerAssignments)
        : null,
      notes: input.notes ?? "",
    },
  });
  notifyChanged("saved");
}

/**
 * Lightweight partial update for just the notes text. Used while the user
 * is typing so we don't have to re-serialize the full meeting row each
 * keystroke. Caller is expected to debounce.
 */
export async function updateMeetingNotes(id: string, notes: string): Promise<void> {
  await safeInvoke("update_meeting_notes", { id, notes });
  notifyChanged("notes_updated");
}

export async function deleteMeetingRow(id: string): Promise<void> {
  await safeInvoke("delete_meeting", { id });
  notifyChanged("deleted");
}

export async function updateMeetingSummary(
  id: string,
  summary: MeetingSummary
): Promise<void> {
  await safeInvoke("update_meeting_summary", {
    id,
    summaryJson: JSON.stringify(summary),
  });
  notifyChanged("summary_updated");
}

export async function updateMeetingTitle(id: string, title: string): Promise<void> {
  await safeInvoke("update_meeting_title", { id, title });
  notifyChanged("title_updated");
}

/**
 * Generate a sensible default title when the user hasn't entered one.
 * Uses current local date/time in the user's locale.
 */
export function defaultMeetingTitle(lang: "ko" | "en" = "en"): string {
  const now = new Date();
  const pad = (n: number) => n.toString().padStart(2, "0");
  const ymd = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const hm = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
  return lang === "ko" ? `${ymd} ${hm} 회의` : `Meeting ${ymd} ${hm}`;
}

export function randomMeetingId(): string {
  // Match Rust uuid v4 format approximately; suffice for client-side generation.
  return `m-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Create a fresh empty meeting row. Used by the '+ New Meeting' button when
 * the user wants to start a meeting for notes-only use or just set things
 * up before recording begins.
 *
 * Returns the new meeting's id so the caller can immediately selectMeeting(id).
 */
export async function createEmptyMeeting(lang: "ko" | "en" = "en"): Promise<string> {
  const id = randomMeetingId();
  await safeInvoke("save_meeting", {
    meeting: {
      id,
      title: defaultMeetingTitle(lang),
      created_at: new Date().toISOString(),
      duration_seconds: 0,
      audio_path: "",
      transcript: "",
      segments_json: "[]",
      summary_json: null,
      speaker_assignments_json: null,
      notes: "",
    },
  });
  notifyChanged("created");
  return id;
}
