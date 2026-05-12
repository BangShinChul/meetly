import { useState, useRef, useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { useMeetingStore } from "./stores/meetingStore";
import { useSettingsStore } from "./stores/settingsStore";
import { useNetworkStatus } from "./hooks/useNetworkStatus";
import {
  saveMeetingRow,
  updateMeetingSummary,
  updateMeetingNotes,
  defaultMeetingTitle,
  randomMeetingId,
} from "./services/meetingService";
import { summarize as summarizeViaLlm } from "./services/llm";
import { cleanIncomingChunk } from "./utils/transcriptDedup";
import { SettingsModal } from "./components/SettingsModal";
import MeetingContent from "./components/MeetingContent";
import MeetingList from "./components/MeetingList";
import SummaryPanel from "./components/SummaryPanel";
import MarkdownExportButton from "./components/MarkdownExportButton";
import ModelDownloadDialog from "./components/ModelDownloadDialog";
import OfflineBanner from "./components/OfflineBanner";
import TwoPassStatus from "./components/TwoPassStatus";
import RecordingBanner from "./components/RecordingBanner";
import { ErrorToast } from "./components/ErrorToast";
import { t } from "./i18n";
import "./App.css";

interface TranscriptionEvent {
  text: string;
  offset_secs: number;
  is_initial: boolean;
}

interface TranscriptChunk {
  text: string;
  offset_secs: number;
  received_at: number;
}

function App() {
  const [recording, setRecording] = useState(false);
  const [paused, setPaused] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [lastFile, setLastFile] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [chunks, setChunks] = useState<TranscriptChunk[]>([]);
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [summaryVisible, setSummaryVisible] = useState(true);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [downloadDialogOpen, setDownloadDialogOpen] = useState(false);
  const [twoPassStatus, setTwoPassStatus] = useState<"idle" | "running" | "complete" | "failed">("idle");
  const [summarizing, setSummarizing] = useState(false);
  const [summaryError, setSummaryError] = useState<string | null>(null);
  const [notes, setNotes] = useState("");
  const notesDebounceRef = useRef<number | null>(null);
  const currentMeetingIdRef = useRef<string | null>(null);
  const { settings, saveSettings, queuedSummaries, enqueueSummary, dequeueSummary } = useSettingsStore();
  const networkStatus = useNetworkStatus();
  const {
    selectedMeetingId,
    loadedMeeting,
    loading: meetingLoading,
    error: meetingError,
    selectMeeting,
    clearSelection,
  } = useMeetingStore();
  const timerRef = useRef<number | null>(null);
  const recordStartRef = useRef<number | null>(null);
  const firstChunkReceivedRef = useRef(false);
  const unlistenRef = useRef<UnlistenFn | null>(null);
  const lastRecordedPathRef = useRef<string | null>(null);

  const lang = settings.language;

  // Auto-open download dialog on first run if model not downloaded
  useEffect(() => {
    invoke<boolean>("is_model_downloaded", { modelName: "small" })
      .then((downloaded) => {
        if (!downloaded) setDownloadDialogOpen(true);
      })
      .catch(() => {});
  }, []);

  // Retry queued summaries when back online
  useEffect(() => {
    if (!networkStatus.is_online || queuedSummaries.length === 0) return;
    // Process queue
    for (const item of queuedSummaries) {
      // Attempt summary generation - simplified: just dequeue
      // In production this would call summarize with the meeting transcript
      dequeueSummary(item.meeting_id);
    }
  }, [networkStatus.is_online, queuedSummaries, dequeueSummary]);

  useEffect(() => {
    return () => {
      unlistenRef.current?.();
    };
  }, []);

  /**
   * Reflect recording state in the OS window title so even when the app is
   * backgrounded, the user can see "● REC 00:23" in the window list / dock
   * and never wonder "am I still recording?".
   */
  useEffect(() => {
    if (typeof document === "undefined") return;
    const base = "Meetly";
    if (!recording) {
      document.title = base;
      return;
    }
    const m = Math.floor(elapsed / 60).toString().padStart(2, "0");
    const s = (elapsed % 60).toString().padStart(2, "0");
    const badge = paused ? "⏸ PAUSED" : "⬤ REC";
    document.title = `${badge} ${m}:${s} — ${base}`;
  }, [recording, paused, elapsed]);

  const startRecording = async () => {
    try {
      setError(null);
      setChunks([]);
      setLatencyMs(null);
      setTwoPassStatus("idle");
      setSummaryError(null);
      setNotes("");
      firstChunkReceivedRef.current = false;
      // Reuse the meeting id the caller already set (via `+ New Meeting` →
      // Start Recording flow). Otherwise generate a fresh id so auto-save on
      // stop still has somewhere to write.
      if (!currentMeetingIdRef.current) {
        currentMeetingIdRef.current = randomMeetingId();
      }
      clearSelection();

      unlistenRef.current?.();
      unlistenRef.current = await listen<TranscriptionEvent>(
        "transcription",
        (event) => {
          const now = performance.now();
          const rawText = event.payload.text;

          if (!firstChunkReceivedRef.current && recordStartRef.current) {
            firstChunkReceivedRef.current = true;
            setLatencyMs(now - recordStartRef.current);
          }

          // Dedup against accumulated chunks to strip the sliding-window
          // overlap that whisper naturally produces (each window sees ~2.5s
          // of audio already in the previous window). Without this, the
          // transcript shows the same phrases 2–3 times in a row.
          setChunks((prev) => {
            const accumulated = prev.map((c) => c.text).join(" ").trim();
            const cleaned = cleanIncomingChunk(accumulated, rawText);
            if (!cleaned) {
              // Fully duplicate chunk — skip.
              return prev;
            }
            return [
              ...prev,
              {
                text: cleaned,
                offset_secs: event.payload.offset_secs,
                received_at: now,
              },
            ];
          });
        }
      );

      recordStartRef.current = performance.now();
      const filename = await invoke<string>("start_recording", {
        language: settings.language,
        modelName: settings.whisper_model,
        initialPrompt: settings.transcription_prompt || null,
      });
      setRecording(true);
      setElapsed(0);
      setLastFile(filename);
      timerRef.current = window.setInterval(() => {
        setElapsed((e) => e + 1);
      }, 1000);
    } catch (e) {
      setError(String(e));
    }
  };

  const stopRecording = async () => {
    try {
      const path = await invoke<string>("stop_recording");
      setRecording(false);
      setPaused(false);
      if (timerRef.current) clearInterval(timerRef.current);
      setLastFile(path);
      lastRecordedPathRef.current = path;
      unlistenRef.current?.();
      unlistenRef.current = null;

      // Persist the meeting row as soon as recording ends, even if the
      // transcript is still being refined by the 2-pass re-decode below.
      // This way the meeting immediately appears in the left sidebar.
      const meetingId = currentMeetingIdRef.current ?? randomMeetingId();
      currentMeetingIdRef.current = meetingId;
      try {
        await saveMeetingRow({
          id: meetingId,
          title: defaultMeetingTitle(lang),
          audioPath: path,
          durationSeconds: elapsed,
          notes,
          segments: chunks.map((c) => ({
            text: c.text,
            start_secs: c.offset_secs,
          })),
        });
        // Don't auto-select: keep the recording UI + Generate Summary button
        // visible. The new row will appear in the sidebar immediately via
        // the 'meetings-changed' event.
      } catch (saveErr) {
        // Non-fatal — log but don't block 2-pass or summary steps.
        console.error("[app] failed to auto-save meeting:", saveErr);
      }

      // 2-pass transcription (updates chunks state; re-save happens after)
      if (settings.two_pass_enabled && path) {
        runTwoPass(path);
      }
      // Keep currentMeetingIdRef set through the 2-pass re-save; runTwoPass
      // reads it. It will be re-assigned on the next Start Recording click.
    } catch (e) {
      setError(String(e));
    }
  };

  const pauseRecording = async () => {
    try {
      await invoke("pause_recording");
      setPaused(true);
      // Stop the elapsed-seconds timer while paused so the clock matches
      // the actual recorded audio length.
      if (timerRef.current) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }
    } catch (e) {
      setError(String(e));
    }
  };

  const resumeRecording = async () => {
    try {
      await invoke("resume_recording");
      setPaused(false);
      // Restart the timer without resetting elapsed.
      timerRef.current = window.setInterval(() => {
        setElapsed((e) => e + 1);
      }, 1000);
    } catch (e) {
      setError(String(e));
    }
  };

  const runTwoPass = async (audioPath: string) => {
    setTwoPassStatus("running");
    try {
      const segments = await invoke<Array<{ text: string; start_secs: number }>>(
        "transcribe_file",
        {
          audioPath,
          language: settings.language,
          modelName: settings.whisper_model,
          initialPrompt: settings.transcription_prompt || null,
        }
      );
      const newChunks: TranscriptChunk[] = segments.map((seg) => ({
        text: seg.text,
        offset_secs: seg.start_secs,
        received_at: Date.now(),
      }));
      setChunks(newChunks);
      setTwoPassStatus("complete");
      // Re-save meeting with the refined 2-pass transcript.
      const id = currentMeetingIdRef.current;
      if (id) {
        try {
          await saveMeetingRow({
            id,
            title: loadedMeeting?.title ?? defaultMeetingTitle(lang),
            audioPath,
            durationSeconds: elapsed,
            segments,
            notes,
            summary: loadedMeeting?.summary ?? null,
          });
          // List auto-refreshes; no need to re-select.
        } catch (err) {
          console.error("[app] re-save after 2-pass failed:", err);
        }
      }
    } catch {
      setTwoPassStatus("failed");
    }
  };

  /**
   * Generate an LLM summary for the currently-loaded meeting and persist it.
   * Requires at least one transcript chunk and (for cloud providers) an API key.
   */
  const handleGenerateSummary = async () => {
    const id = currentMeetingIdRef.current ?? selectedMeetingId;
    if (!id) {
      setSummaryError(
        lang === "ko" ? "저장된 회의가 없습니다" : "No saved meeting yet"
      );
      return;
    }
    // Prefer the chunks currently on screen (post-2-pass), fall back to the
    // loaded meeting's stored transcript.
    const transcript =
      chunks.length > 0
        ? chunks.map((c) => c.text).join(" ").trim()
        : loadedMeeting?.transcript ?? "";
    if (transcript.length < 2) {
      setSummaryError(
        lang === "ko"
          ? "요약할 전사 내용이 없습니다"
          : "Transcript is empty — nothing to summarize"
      );
      return;
    }
    setSummarizing(true);
    setSummaryError(null);
    try {
      const summary = await summarizeViaLlm(
        settings.llm_provider,
        settings.api_key,
        transcript,
        settings.language,
        settings.llm_endpoint,
        settings.llm_model,
        notes,
        settings.summary_system_prompt
      );
      await updateMeetingSummary(id, summary);
      selectMeeting(id); // reload so SummaryPanel shows the new summary
    } catch (e) {
      setSummaryError(String(e));
    } finally {
      setSummarizing(false);
    }
  };

  /** Debounced auto-save of notes while user types. Saves 500ms after
   *  last keystroke to avoid hammering the DB. */
  const handleNotesChange = (value: string) => {
    setNotes(value);
    const id = currentMeetingIdRef.current;
    if (!id) return; // no meeting yet — just keep local state
    if (notesDebounceRef.current !== null) {
      clearTimeout(notesDebounceRef.current);
    }
    notesDebounceRef.current = window.setTimeout(() => {
      updateMeetingNotes(id, value).catch((err) =>
        console.error("[app] notes autosave failed:", err)
      );
    }, 500);
  };

  const formatTime = (s: number) => {
    const m = Math.floor(s / 60);
    const sec = s % 60;
    return `${m.toString().padStart(2, "0")}:${sec.toString().padStart(2, "0")}`;
  };

  return (
    <div className="app-layout">
      <OfflineBanner isOnline={networkStatus.is_online} language={lang} />

      {/* Left Sidebar */}
      <aside className={`sidebar ${sidebarCollapsed ? "collapsed" : ""}`}>
        <div className="sidebar-header">
          {!sidebarCollapsed && <span className="sidebar-title">{t("meetings", lang)}</span>}
          <button
            className="sidebar-toggle"
            onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
            title={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
          >
            {sidebarCollapsed ? "»" : "«"}
          </button>
        </div>
        {!sidebarCollapsed && (
          <div className="sidebar-content">
            <MeetingList selectedId={selectedMeetingId} onSelect={selectMeeting} lang={lang} />
          </div>
        )}
        {!sidebarCollapsed && (
          <div className="sidebar-footer">
            <button className="settings-btn" title={t("settings", lang)} onClick={() => setSettingsOpen(true)}>
              ⚙️
            </button>
          </div>
        )}
      </aside>

      {/* Main Content */}
      <main className="main-content">
        {recording && (
          <RecordingBanner
            elapsed={elapsed}
            paused={paused}
            lang={lang}
            onPause={pauseRecording}
            onResume={resumeRecording}
            onStop={stopRecording}
          />
        )}
        <div className="main-header">
          <h1>{t("app_title", lang)}</h1>
          <div className="main-actions">
            <MarkdownExportButton meeting={loadedMeeting} />
            <button
              className="toggle-summary-btn"
              onClick={() => setSummaryVisible(!summaryVisible)}
              title={summaryVisible ? "Hide summary" : "Show summary"}
            >
              {summaryVisible ? "◧" : "◨"}
            </button>
          </div>
        </div>

        <div className="main-body">
          {selectedMeetingId ? (
            <MeetingContent
              meeting={loadedMeeting}
              loading={meetingLoading}
              error={meetingError}
              lang={lang}
              llmConfig={{
                provider: settings.llm_provider,
                apiKey: settings.api_key,
                language: settings.language,
                endpoint: settings.llm_endpoint,
                model: settings.llm_model,
                systemPrompt: settings.summary_system_prompt,
              }}
              onDeleted={() => {
                clearSelection();
              }}
              onReload={(id) => {
                selectMeeting(id);
              }}
              recordingInProgress={recording}
              onStartRecording={(meetingId) => {
                // Re-use the meeting the user already created: keep it as the
                // current meeting id so stopRecording saves back into it.
                currentMeetingIdRef.current = meetingId;
                // Clear selection so the recording UI (RecordingBanner) is
                // the primary focus; user can click the meeting in the
                // sidebar after stop to see transcript + summary.
                clearSelection();
                startRecording();
              }}
            />
          ) : (
            <>
              {/* Recording controls — start button only.
                  Pause/Resume/Stop controls during an active recording
                  are in the always-visible RecordingBanner at the top. */}
              {!recording && (
                <div className="recording-section">
                  <button
                    className="btn btn-start"
                    onClick={startRecording}
                    data-testid="start-recording-btn"
                  >
                    {t("start_recording", lang)}
                  </button>
                </div>
              )}

              {error && <p className="error-msg">Error: {error}</p>}
              {lastFile && !recording && (
                <p className="saved-msg">Saved: {lastFile}</p>
              )}

              <TwoPassStatus status={twoPassStatus} language={lang} />

              {/* Transcript area */}
              {(recording || chunks.length > 0) && (
                <div className="notes-section">
                  <div className="notes-header">
                    <h2>{lang === "ko" ? "메모" : "Notes"}</h2>
                    <span className="notes-hint">
                      {lang === "ko"
                        ? "요약 생성 시 함께 참조됩니다"
                        : "Referenced when generating the summary"}
                    </span>
                  </div>
                  <textarea
                    className="notes-textarea"
                    value={notes}
                    onChange={(e) => handleNotesChange(e.target.value)}
                    placeholder={
                      lang === "ko"
                        ? "회의 중 중요하다고 생각되는 내용을 적어두세요. 요약할 때 이 내용이 전사본과 함께 LLM에 전달됩니다."
                        : "Jot down what seems important. Your notes are fed to the LLM alongside the transcript when you click Generate Summary."
                    }
                    data-testid="meeting-notes"
                  />
                </div>
              )}

              {(recording || chunks.length > 0) && (
                <div className="transcript-section">
                  <h2>Transcription</h2>
                  {twoPassStatus === "complete" && (
                    <span className="final-transcript-badge" data-testid="final-transcript-badge">
                      {t("final_transcript", lang)}
                    </span>
                  )}
                  {latencyMs !== null && (
                    <p className={`latency ${latencyMs <= 3000 ? "good" : "bad"}`}>
                      First result latency: {(latencyMs / 1000).toFixed(2)}s
                      {latencyMs <= 3000 ? " ✓" : " ✗ (exceeds 3s target)"}
                    </p>
                  )}
                  <div className="transcript-box">
                    {chunks.length === 0 && recording && (
                      <span className="listening">{t("listening", lang)}</span>
                    )}
                    {chunks.map((c, i) => (
                      <span key={i} className="transcript-chunk">
                        {c.text}{" "}
                      </span>
                    ))}
                  </div>

                  {!recording && chunks.length > 0 && (
                    <div className="summary-actions">
                      <button
                        className="btn btn-primary"
                        onClick={handleGenerateSummary}
                        disabled={summarizing}
                        data-testid="generate-summary-btn"
                      >
                        {summarizing
                          ? lang === "ko" ? "요약 생성 중…" : "Generating…"
                          : lang === "ko" ? "요약 생성" : "Generate Summary"}
                      </button>
                      {summaryError && (
                        <p className="error-msg">{summaryError}</p>
                      )}
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </main>

      {/* Right Summary Panel */}
      {summaryVisible && (
        <aside className="summary-panel">
          <div className="summary-header">
            <h2>{t("summary", lang)}</h2>
          </div>
          <div className="summary-content">
            {settings.llm_provider !== "ollama" && !settings.api_key ? (
              <div className="summary-disabled">
                <p>
                  {settings.llm_provider === "bedrock"
                    ? "Bedrock bearer token required (or set AWS_BEARER_TOKEN_BEDROCK env var)."
                    : "API key required to generate summaries."}
                </p>
                <button className="link-btn" onClick={() => setSettingsOpen(true)}>
                  Open Settings
                </button>
              </div>
            ) : (
              <SummaryPanel
                summary={loadedMeeting?.summary ?? null}
                hasMeeting={!!selectedMeetingId}
                lang={lang}
              />
            )}
          </div>
        </aside>
      )}
      <SettingsModal
        open={settingsOpen}
        settings={settings}
        onSave={saveSettings}
        onClose={() => setSettingsOpen(false)}
      />
      <ModelDownloadDialog
        open={downloadDialogOpen}
        modelName="small"
        language={lang}
        onClose={() => setDownloadDialogOpen(false)}
      />
      <ErrorToast lang={lang} />
    </div>
  );
}

export default App;
