import { safeInvoke } from "../utils/safeInvoke";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { type MeetingSummary, type LlmProvider } from "./llm";

/** A real-time transcription chunk received during recording */
export interface TranscriptChunk {
  text: string;
  offset_secs: number;
}

/** Timestamped segment from full-file transcription */
export interface TranscriptSegment {
  start_ms: number;
  end_ms: number;
  text: string;
}

/** Pipeline status transitions: record → transcribe → summarize → complete */
export type PipelineStatus =
  | "idle"
  | "recording"
  | "transcribing"
  | "summarizing"
  | "complete"
  | "error";

/** Complete meeting result after pipeline finishes */
export interface MeetingResult {
  audio_path: string;
  duration_seconds: number;
  chunks: TranscriptChunk[];
  segments: TranscriptSegment[];
  final_transcript: string;
  summary: MeetingSummary | null;
  is_offline: boolean;
}

/** Configuration for the pipeline */
export interface PipelineConfig {
  language: string;
  whisper_model: string;
  llm_provider: LlmProvider;
  api_key: string;
  /** Optional LLM endpoint override (Ollama base URL or Bedrock region) */
  llm_endpoint?: string;
  /** Optional LLM model id override */
  llm_model?: string;
}

/** Callback for status changes */
export type StatusCallback = (status: PipelineStatus) => void;
/** Callback for real-time transcription chunks */
export type ChunkCallback = (chunk: TranscriptChunk) => void;

/**
 * MeetingPipeline orchestrates the full record→transcribe→summarize flow.
 * Each step runs sequentially; errors at any stage are propagated.
 */
export class MeetingPipeline {
  private status: PipelineStatus = "idle";
  private chunks: TranscriptChunk[] = [];
  private unlisten: UnlistenFn | null = null;
  private recordStart: number = 0;
  private onStatus: StatusCallback | null = null;
  private onChunk: ChunkCallback | null = null;

  constructor(
    private config: PipelineConfig,
    callbacks?: { onStatus?: StatusCallback; onChunk?: ChunkCallback }
  ) {
    this.onStatus = callbacks?.onStatus ?? null;
    this.onChunk = callbacks?.onChunk ?? null;
  }

  getStatus(): PipelineStatus {
    return this.status;
  }

  private setStatus(s: PipelineStatus) {
    this.status = s;
    this.onStatus?.(s);
  }

  /** Step 1: Start recording and subscribe to real-time transcription events */
  async startRecording(): Promise<void> {
    if (this.status !== "idle") {
      throw new Error(`Cannot start recording in state: ${this.status}`);
    }
    this.chunks = [];
    this.unlisten = await listen<{ text: string; offset_secs: number }>(
      "transcription",
      (event) => {
        const chunk: TranscriptChunk = {
          text: event.payload.text,
          offset_secs: event.payload.offset_secs,
        };
        this.chunks.push(chunk);
        this.onChunk?.(chunk);
      }
    );
    this.recordStart = Date.now();
    await safeInvoke<string>("start_recording", {
      language: this.config.language,
      modelName: this.config.whisper_model,
    });
    this.setStatus("recording");
  }

  /** Step 2+3+4: Stop recording, transcribe the file, then summarize */
  async stopAndProcess(): Promise<MeetingResult> {
    if (this.status !== "recording") {
      throw new Error(`Cannot stop in state: ${this.status}`);
    }

    // Stop recording → get audio file path
    const audioPath = await safeInvoke<string>("stop_recording");
    this.unlisten?.();
    this.unlisten = null;
    const duration = (Date.now() - this.recordStart) / 1000;

    // Step 2: Full-file transcription
    this.setStatus("transcribing");
    const segments = await safeInvoke<TranscriptSegment[]>("transcribe_file", {
      audioPath,
      language: this.config.language,
      modelName: this.config.whisper_model,
    });
    const finalTranscript = segments.map((s) => s.text).join(" ");

    // Step 3: Summarize (skip if no API key or transcript is empty)
    let summary: MeetingSummary | null = null;
    let isOffline = false;

    if (finalTranscript.trim().length === 0) {
      this.setStatus("complete");
      return {
        audio_path: audioPath,
        duration_seconds: duration,
        chunks: this.chunks,
        segments,
        final_transcript: finalTranscript,
        summary: null,
        is_offline: false,
      };
    }

    // Ollama needs no API key; other providers do. Run summarize if (provider is ollama) OR (api_key is set).
    const providerNeedsKey = this.config.llm_provider !== "ollama";
    if (!providerNeedsKey || this.config.api_key) {
      this.setStatus("summarizing");
      try {
        summary = await safeInvoke<MeetingSummary>("summarize", {
          provider: this.config.llm_provider,
          apiKey: this.config.api_key,
          transcript: finalTranscript,
          language: this.config.language,
          endpoint:
            this.config.llm_endpoint && this.config.llm_endpoint.length > 0
              ? this.config.llm_endpoint
              : null,
          model:
            this.config.llm_model && this.config.llm_model.length > 0
              ? this.config.llm_model
              : null,
        });
      } catch (e) {
        // Network failure → mark as offline pending
        isOffline = true;
        console.warn("[pipeline] Summarization failed (offline):", e);
      }
    } else {
      isOffline = true;
    }

    this.setStatus("complete");
    return {
      audio_path: audioPath,
      duration_seconds: duration,
      chunks: this.chunks,
      segments,
      final_transcript: finalTranscript,
      summary,
      is_offline: isOffline,
    };
  }

  /** Cancel/cleanup if pipeline is abandoned */
  dispose() {
    this.unlisten?.();
    this.unlisten = null;
    this.setStatus("idle");
  }
}
