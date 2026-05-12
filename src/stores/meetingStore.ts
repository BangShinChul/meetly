import { useState, useCallback } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { MeetingSummary } from "../services/llm";
import type { TranscriptSegment } from "../services/pipeline";

export interface Meeting {
  id: string;
  title: string;
  created_at: string;
  duration_seconds: number;
  audio_path: string;
  transcript: string;
  segments_json: string;
  summary_json: string | null;
  speaker_assignments_json: string | null;
  notes: string;
}

export interface MeetingListItem {
  id: string;
  title: string;
  created_at: string;
  duration_seconds: number;
}

export interface LoadedMeeting {
  id: string;
  title: string;
  created_at: string;
  duration_seconds: number;
  audio_path: string;
  transcript: string;
  segments: TranscriptSegment[];
  summary: MeetingSummary | null;
  speaker_assignments: Record<number, string>;
  notes: string;
}

export function useMeetingStore() {
  const [selectedMeetingId, setSelectedMeetingId] = useState<string | null>(null);
  const [loadedMeeting, setLoadedMeeting] = useState<LoadedMeeting | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [speakerAssignments, setSpeakerAssignments] = useState<Record<number, string>>({});

  const selectMeeting = useCallback(async (id: string) => {
    setSelectedMeetingId(id);
    setLoading(true);
    setError(null);
    try {
      const meeting = await invoke<Meeting>("get_meeting", { id });
      const segments: TranscriptSegment[] = JSON.parse(meeting.segments_json || "[]");
      const summary: MeetingSummary | null = meeting.summary_json
        ? JSON.parse(meeting.summary_json)
        : null;
      const speaker_assignments: Record<number, string> = meeting.speaker_assignments_json
        ? JSON.parse(meeting.speaker_assignments_json)
        : {};

      setSpeakerAssignments(speaker_assignments);
      setLoadedMeeting({
        id: meeting.id,
        title: meeting.title,
        created_at: meeting.created_at,
        duration_seconds: meeting.duration_seconds,
        audio_path: meeting.audio_path,
        transcript: meeting.transcript,
        segments,
        summary,
        speaker_assignments,
        notes: meeting.notes ?? "",
      });
    } catch (e) {
      setError(String(e));
      setLoadedMeeting(null);
    } finally {
      setLoading(false);
    }
  }, []);

  const assignSpeaker = useCallback(async (chunkIndex: number, speakerName: string) => {
    const updated = { ...speakerAssignments, [chunkIndex]: speakerName };
    setSpeakerAssignments(updated);
    if (loadedMeeting) {
      setLoadedMeeting({ ...loadedMeeting, speaker_assignments: updated });
      await invoke("save_meeting", {
        meeting: {
          id: loadedMeeting.id,
          title: loadedMeeting.title,
          created_at: loadedMeeting.created_at,
          duration_seconds: loadedMeeting.duration_seconds,
          audio_path: loadedMeeting.audio_path,
          transcript: loadedMeeting.transcript,
          segments_json: JSON.stringify(loadedMeeting.segments),
          summary_json: loadedMeeting.summary ? JSON.stringify(loadedMeeting.summary) : null,
          speaker_assignments_json: JSON.stringify(updated),
          notes: loadedMeeting.notes ?? "",
        },
      });
    }
  }, [speakerAssignments, loadedMeeting]);

  const clearSelection = useCallback(() => {
    setSelectedMeetingId(null);
    setLoadedMeeting(null);
    setSpeakerAssignments({});
    setError(null);
  }, []);

  return {
    selectedMeetingId,
    loadedMeeting,
    loading,
    error,
    speakerAssignments,
    selectMeeting,
    clearSelection,
    assignSpeaker,
  };
}
