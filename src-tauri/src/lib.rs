mod audio;
mod db;
pub mod llm;
pub mod logger;
mod network;
pub mod platform;
mod settings;
pub mod stt;

use audio::capture::RecordingHandle;
use audio::pipeline::{self, AudioWindow, PcmChunk, SttProcessor};
use chrono::Local;
use serde::Serialize;
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::io::AsyncWriteExt;
use tokio::sync::mpsc;

use stt::backend::{WhisperBackend, WhisperStatus};
use stt::whisper::WhisperStt;
use stt::whisper_engine::WhisperEngine;
use stt::{SttEngine, TranscriptSegment};

use db::{DbState, Meeting, MeetingListItem};

struct RecorderState {
    handle: Mutex<Option<RecordingHandle>>,
}

/// Event payload emitted to the frontend on each transcription result
#[derive(Clone, Serialize)]
struct TranscriptionEvent {
    text: String,
    offset_secs: f64,
    is_initial: bool,
}

/// Event payload emitted to surface STT subsystem status (model loaded, fallback,
/// missing model, load error, etc.) so the UI can inform the user instead of
/// silently not transcribing.
#[derive(Clone, Serialize)]
struct SttStatusEvent {
    /// one of: "ready" | "fallback" | "missing_model" | "load_failed"
    kind: String,
    message: String,
}

/// Event payload emitted during model download
#[derive(Clone, Serialize)]
struct DownloadProgress {
    bytes_done: u64,
    bytes_total: u64,
    percentage: f64,
    status: String, // "downloading" | "complete" | "error"
}

fn recordings_dir(app: &AppHandle) -> PathBuf {
    app.path()
        .app_data_dir()
        .unwrap_or_else(|_| PathBuf::from("."))
        .join("recordings")
}

fn models_dir(app: &AppHandle) -> PathBuf {
    app.path()
        .app_data_dir()
        .unwrap_or_else(|_| PathBuf::from("."))
        .join("models")
}

/// On first run, copy any whisper model files bundled as Tauri resources into
/// the user's writable models directory. After this:
///   - Subsequent launches find the model already present and skip the copy.
///   - The UI's "downloaded models" logic uses the same user dir and sees it
///     as "already downloaded" even though the user never ran a download.
///
/// Bundled location (macOS): `Meeting Assistant.app/Contents/Resources/models/`
/// Bundled location (Windows): `<install-dir>/resources/models/`
/// User writable location: `<app_data_dir>/models/`
///
/// Safe to call multiple times; it's a no-op if the destination already exists.
fn ensure_bundled_models_installed(app: &AppHandle) {
    let dest_dir = models_dir(app);
    if let Err(e) = std::fs::create_dir_all(&dest_dir) {
        log_error!("[models] failed to create {dest_dir:?}: {e}");
        return;
    }

    let resource_root = match app.path().resource_dir() {
        Ok(p) => p.join("models"),
        Err(e) => {
            log_info!("[models] no resource dir: {e}");
            return;
        }
    };

    let entries = match std::fs::read_dir(&resource_root) {
        Ok(e) => e,
        Err(_) => {
            // No bundled models shipped — nothing to do. This is normal during
            // dev builds where src-tauri/models/ is empty.
            return;
        }
    };

    for entry in entries.flatten() {
        let src = entry.path();
        let name = match src.file_name().and_then(|n| n.to_str()) {
            Some(n) if n.starts_with("ggml-") && n.ends_with(".bin") => n.to_string(),
            _ => continue,
        };
        let dest = dest_dir.join(&name);
        if dest.exists() {
            continue; // already installed from a previous launch
        }
        match std::fs::copy(&src, &dest) {
            Ok(bytes) => {
                log_info!(
                    "[models] installed bundled model {} ({} MB) → {:?}",
                    name,
                    bytes / 1_048_576,
                    dest
                );
            }
            Err(e) => {
                log_error!("[models] failed to copy {src:?} → {dest:?}: {e}");
            }
        }
    }
}

#[tauri::command]
fn start_recording(
    app: AppHandle,
    state: State<'_, RecorderState>,
    language: Option<String>,
    model_name: Option<String>,
    initial_prompt: Option<String>,
) -> Result<String, String> {
    let mut guard = state.handle.lock().map_err(|e| e.to_string())?;
    if guard.is_some() {
        return Err("Already recording".into());
    }

    // Default to English if caller didn't pass a language. "auto" is intentionally
    // avoided because whisper.cpp re-detects language per chunk, producing
    // transcripts that flip between Korean/English/Japanese/Arabic on quiet audio.
    let lang = language.unwrap_or_else(|| "en".to_string());
    let model = model_name.unwrap_or_else(|| "small".to_string());
    let prompt = initial_prompt.unwrap_or_default();

    let filename = format!("meeting_{}.wav", Local::now().format("%Y%m%d_%H%M%S"));
    let path = recordings_dir(&app).join(&filename);

    // Create channels: capture -> pipeline -> STT
    let (chunk_tx, chunk_rx) = mpsc::channel::<PcmChunk>(64);
    let (window_tx, window_rx) = mpsc::channel::<AudioWindow>(16);

    // Start audio capture
    let handle = RecordingHandle::start(path, chunk_tx)?;

    // Spawn pipeline task
    tauri::async_runtime::spawn(async move {
        pipeline::run_pipeline(chunk_rx, window_tx).await;
    });

    // Spawn STT consumer task that emits events to frontend
    let app_handle = app.clone();
    let stt_lang = lang.clone();
    let stt_model = model.clone();
    let stt_prompt = prompt.clone();
    tauri::async_runtime::spawn(async move {
        run_stt_consumer(app_handle, window_rx, stt_lang, stt_model, stt_prompt).await;
    });

    *guard = Some(handle);
    Ok(filename)
}

/// Consumes audio windows and runs whisper transcription, emitting results as Tauri events.
/// `language` must be a concrete whisper language code ("en", "ko", ...) — do NOT pass "auto".
async fn run_stt_consumer(
    app: AppHandle,
    mut window_rx: mpsc::Receiver<AudioWindow>,
    language: String,
    model_name: String,
    initial_prompt: String,
) {
    let preferred = models_dir(&app).join(format!("ggml-{}.bin", model_name));
    let model_path = if preferred.exists() {
        preferred
    } else {
        // Fallback: pick any other downloaded ggml-*.bin so we don't silently
        // fail when the user has a different size than the settings default.
        let dir = models_dir(&app);
        let fallback = std::fs::read_dir(&dir)
            .ok()
            .and_then(|entries| {
                entries
                    .filter_map(|e| e.ok())
                    .map(|e| e.path())
                    .find(|p| {
                        p.file_name()
                            .and_then(|n| n.to_str())
                            .map(|n| n.starts_with("ggml-") && n.ends_with(".bin"))
                            .unwrap_or(false)
                    })
            });
        match fallback {
            Some(p) => {
                log_info!(
                    "[stt] Requested model '{model_name}' not found at {preferred:?}, falling back to {p:?}"
                );
                let _ = app.emit(
                    "stt_status",
                    SttStatusEvent {
                        kind: "fallback".into(),
                        message: format!(
                            "Model 'ggml-{model_name}.bin' not found; using {}",
                            p.file_name()
                                .and_then(|n| n.to_str())
                                .unwrap_or("available model")
                        ),
                    },
                );
                p
            }
            None => {
                log_info!(
                    "[stt] No whisper model found in {:?}, transcription disabled",
                    dir
                );
                let _ = app.emit(
                    "stt_status",
                    SttStatusEvent {
                        kind: "missing_model".into(),
                        message: format!(
                            "Whisper model 'ggml-{model_name}.bin' not found. Download via Settings or first-run dialog."
                        ),
                    },
                );
                while window_rx.recv().await.is_some() {}
                return;
            }
        }
    };

    let processor: Option<Box<dyn SttProcessor>> = match WhisperStt::new(&model_path, &language, &initial_prompt) {
        Ok(w) => Some(Box::new(w)),
        Err(e) => {
            log_error!("[stt] Failed to load whisper model: {e}");
            let _ = app.emit(
                "stt_status",
                SttStatusEvent {
                    kind: "load_failed".into(),
                    message: format!("Failed to load whisper model: {e}"),
                },
            );
            None
        }
    };

    let Some(processor) = processor else {
        while window_rx.recv().await.is_some() {}
        return;
    };

    // Signal to UI that STT is ready and processing will begin.
    let _ = app.emit(
        "stt_status",
        SttStatusEvent {
            kind: "ready".into(),
            message: format!(
                "whisper ready: {} / lang={}",
                model_path
                    .file_name()
                    .and_then(|n| n.to_str())
                    .unwrap_or("?"),
                language
            ),
        },
    );

    while let Some(window) = window_rx.recv().await {
        let offset = window.offset_secs;
        let is_initial = window.is_initial;

        match processor.process_window(&window) {
            Ok(text) if !text.is_empty() => {
                let _ = app.emit(
                    "transcription",
                    TranscriptionEvent {
                        text,
                        offset_secs: offset,
                        is_initial,
                    },
                );
            }
            Err(e) => log_error!("[stt] Transcription error: {e}"),
            _ => {}
        }
    }
}

#[tauri::command]
fn stop_recording(state: State<'_, RecorderState>) -> Result<String, String> {
    let mut guard = state.handle.lock().map_err(|e| e.to_string())?;
    let handle = guard.take().ok_or("Not recording")?;
    let path = handle.stop()?;
    Ok(path.to_string_lossy().to_string())
}

/// Pause the current recording. Audio samples are dropped while paused so the
/// resulting WAV and transcript have no gap.
#[tauri::command]
fn pause_recording(state: State<'_, RecorderState>) -> Result<(), String> {
    let guard = state.handle.lock().map_err(|e| e.to_string())?;
    let handle = guard.as_ref().ok_or("Not recording")?;
    handle.pause();
    Ok(())
}

/// Resume a paused recording. No-op if already running.
#[tauri::command]
fn resume_recording(state: State<'_, RecorderState>) -> Result<(), String> {
    let guard = state.handle.lock().map_err(|e| e.to_string())?;
    let handle = guard.as_ref().ok_or("Not recording")?;
    handle.resume();
    Ok(())
}

/// Check whether the active recording is currently paused.
/// Returns false if no recording is active.
#[tauri::command]
fn is_recording_paused(state: State<'_, RecorderState>) -> bool {
    state
        .handle
        .lock()
        .ok()
        .and_then(|g| g.as_ref().map(|h| h.is_paused()))
        .unwrap_or(false)
}

#[tauri::command]
fn get_recording_status(state: State<'_, RecorderState>) -> bool {
    state.handle.lock().map(|g| g.is_some()).unwrap_or(false)
}

/// Transcribe a complete WAV audio file to timestamped text segments.
/// This is the primary file-level transcription command.
#[tauri::command]
fn transcribe_file(
    app: AppHandle,
    audio_path: String,
    language: String,
    model_name: Option<String>,
    initial_prompt: Option<String>,
) -> Result<Vec<TranscriptSegment>, String> {
    log_info!("[stt] transcribe_file path={:?} model={:?} lang={:?}", audio_path, model_name, language);
    let model = model_name.unwrap_or_else(|| "small".to_string());
    let prompt = initial_prompt.unwrap_or_default();
    let model_path = WhisperEngine::default_model_path(&models_dir(&app), &model);
    let engine = WhisperEngine::new(&model_path)?;
    engine.transcribe_file_with_prompt(&audio_path, &language, &prompt)
}

/// Get the expected model file path (for download status checks)
#[tauri::command]
fn get_model_path(app: AppHandle, model_name: String) -> Result<String, String> {
    log_info!("[models] get_model_path name={}", model_name);
    let data_dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let path = WhisperEngine::default_model_path(&data_dir, &model_name);
    Ok(path.to_string_lossy().to_string())
}

/// Check if a whisper model is already downloaded
#[tauri::command]
fn is_model_downloaded(app: AppHandle, model_name: String) -> Result<bool, String> {
    log_info!("[models] is_model_downloaded name={}", model_name);
    let data_dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let path = WhisperEngine::default_model_path(&data_dir, &model_name);
    Ok(path.exists())
}

/// Summarize a transcript using a cloud LLM provider.
/// Optional `notes` (user-written) and `custom_system_prompt` improve quality.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
fn summarize(
    provider: String,
    api_key: String,
    transcript: String,
    language: String,
    endpoint: Option<String>,
    model: Option<String>,
    notes: Option<String>,
    custom_system_prompt: Option<String>,
) -> Result<llm::MeetingSummary, String> {
    log_info!(
        "[summarize] provider={} model={:?} endpoint={:?} lang={} transcript_chars={} notes_chars={} custom_prompt={}",
        provider,
        model,
        endpoint,
        language,
        transcript.chars().count(),
        notes.as_deref().map(|n| n.chars().count()).unwrap_or(0),
        custom_system_prompt.as_deref().map(|p| p.chars().count()).unwrap_or(0),
    );
    let result = llm::summarize_transcript_with(
        &provider,
        &api_key,
        &transcript,
        &language,
        endpoint,
        model,
        notes,
        custom_system_prompt,
    );
    match &result {
        Ok(_) => log_info!("[summarize] ✓ ok"),
        Err(e) => log_info!("[summarize] ✗ {}: {}", provider, e),
    }
    result.map_err(|e| e.to_string())
}

/// Check if the device currently has network connectivity
#[tauri::command]
fn check_network() -> bool {
    network::check_online()
}

/// Status of the local Ollama LLM server.
#[derive(Clone, Serialize)]
struct OllamaStatus {
    /// true if the Ollama server responded successfully
    running: bool,
    /// list of installed model names (e.g. "llama3.1:8b") if running
    models: Vec<String>,
    /// error string if not running (e.g. "connection refused")
    error: Option<String>,
    /// endpoint that was checked
    endpoint: String,
}

/// Probe a local (or remote) Ollama server for health.
/// Used by the Settings modal to show a live status indicator.
#[tauri::command]
fn check_ollama_status(endpoint: Option<String>) -> OllamaStatus {
    log_info!("[ollama] check_ollama_status endpoint={:?}", endpoint);
    let endpoint = endpoint
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| "http://localhost:11434".to_string());
    let url = format!("{}/api/tags", endpoint.trim_end_matches('/'));

    let client = match reqwest::blocking::Client::builder()
        .timeout(std::time::Duration::from_millis(1500))
        .build()
    {
        Ok(c) => c,
        Err(e) => {
            return OllamaStatus {
                running: false,
                models: vec![],
                error: Some(format!("client build failed: {e}")),
                endpoint,
            };
        }
    };

    match client.get(&url).send() {
        Ok(resp) if resp.status().is_success() => {
            #[derive(serde::Deserialize)]
            struct Tag {
                name: String,
            }
            #[derive(serde::Deserialize)]
            struct Tags {
                models: Vec<Tag>,
            }
            match resp.json::<Tags>() {
                Ok(tags) => OllamaStatus {
                    running: true,
                    models: tags.models.into_iter().map(|m| m.name).collect(),
                    error: None,
                    endpoint,
                },
                Err(e) => OllamaStatus {
                    running: true,
                    models: vec![],
                    error: Some(format!("parse error: {e}")),
                    endpoint,
                },
            }
        }
        Ok(resp) => OllamaStatus {
            running: false,
            models: vec![],
            error: Some(format!("HTTP {}", resp.status())),
            endpoint,
        },
        Err(e) => OllamaStatus {
            running: false,
            models: vec![],
            error: Some(e.to_string()),
            endpoint,
        },
    }
}

/// Open an external URL in the user's default browser. Used by the Ollama
/// install helper to link to https://ollama.com/download.
///
/// Security: only http: and https: schemes are allowed to prevent
/// attackers (e.g. via a compromised settings.json) from passing
/// `javascript:` / `file://` / custom-scheme URLs that would be opened
/// by the host OS shell handler.
#[tauri::command]
fn open_external_url(app: AppHandle, url: String) -> Result<(), String> {
    log_info!("[shell] open_external_url url={}", url);
    let trimmed = url.trim();
    // Extract scheme (scheme:// or scheme:path form). RFC 3986: scheme is
    // [a-zA-Z][a-zA-Z0-9+.-]* followed by ':'.
    let scheme = trimmed
        .split_once(':')
        .map(|(s, _)| s.to_ascii_lowercase())
        .unwrap_or_default();
    if scheme != "http" && scheme != "https" {
        log_warn!(
            "[shell] refused to open non-http(s) URL (scheme={}) — potentially malicious input",
            scheme
        );
        return Err(format!(
            "open_external_url only accepts http(s) URLs (got scheme={scheme})"
        ));
    }
    use tauri_plugin_shell::ShellExt;
    app.shell()
        .open(trimmed, None)
        .map_err(|e| format!("open error: {e}"))
}

/// Play back a recording. Only files located inside the app's recordings
/// directory are allowed — this prevents a tampered settings.json or
/// malicious front-end code from asking the host OS shell handler to open
/// arbitrary files (e.g. binaries, scripts, or sensitive documents).
#[tauri::command]
fn play_recording(app: AppHandle, audio_path: String) -> Result<(), String> {
    log_info!("[shell] play_recording path={}", audio_path);
    use std::path::PathBuf;
    let requested = PathBuf::from(&audio_path);
    let canonical_req = requested
        .canonicalize()
        .map_err(|e| format!("canonicalize failed for {audio_path:?}: {e}"))?;
    let recordings = recordings_dir(&app)
        .canonicalize()
        .map_err(|e| format!("canonicalize recordings_dir failed: {e}"))?;
    if !canonical_req.starts_with(&recordings) {
        log_warn!(
            "[shell] refused play_recording outside recordings dir: {:?} (recordings={:?})",
            canonical_req,
            recordings
        );
        return Err("file outside the recordings directory is not permitted".into());
    }
    let url = format!(
        "file://{}",
        canonical_req.to_str().ok_or("invalid path utf8")?
    );
    use tauri_plugin_shell::ShellExt;
    app.shell()
        .open(&url, None)
        .map_err(|e| format!("open error: {e}"))
}

/// Check whisper.cpp initialization status for a given model
#[tauri::command]
fn check_whisper_status(app: AppHandle, model_name: Option<String>) -> WhisperStatus {
    log_info!("[stt] check_whisper_status model={:?}", model_name);
    let model = model_name.unwrap_or_else(|| "small".to_string());
    let path = WhisperBackend::default_model_path(&models_dir(&app), &model);
    WhisperBackend::check_status(&path)
}

/// Initialize whisper backend and return detailed error on failure
#[tauri::command]
fn init_whisper(app: AppHandle, model_name: Option<String>) -> Result<String, stt::error::SttError> {
    log_info!("[stt] init_whisper model={:?}", model_name);
    let model = model_name.unwrap_or_else(|| "small".to_string());
    let path = WhisperBackend::default_model_path(&models_dir(&app), &model);
    let backend = WhisperBackend::init(&path)?;
    Ok(backend.model_path().display().to_string())
}

/// Get a single meeting by ID with full transcript and summary
#[tauri::command]
fn get_meeting(state: State<'_, DbState>, id: String) -> Result<Meeting, String> {
    log_info!("[db] get_meeting id={}", id);
    let conn = state.conn.lock().map_err(|e| e.to_string())?;
    db::get_meeting(&conn, &id)
}

/// List all meetings (id, title, created_at, duration)
#[tauri::command]
fn list_meetings(state: State<'_, DbState>) -> Result<Vec<MeetingListItem>, String> {
    log_info!("[db] list_meetings");
    let conn = state.conn.lock().map_err(|e| e.to_string())?;
    db::list_meetings(&conn)
}

/// Save a meeting (insert or update)
#[tauri::command]
fn save_meeting(state: State<'_, DbState>, meeting: Meeting) -> Result<(), String> {
    log_info!("[db] save_meeting id={}", meeting.id);
    let conn = state.conn.lock().map_err(|e| e.to_string())?;
    db::save_meeting(&conn, &meeting)
}

/// Delete a meeting by id. Also removes the on-disk WAV file if present so
/// storage doesn't silently grow with every deletion.
#[tauri::command]
fn delete_meeting(state: State<'_, DbState>, id: String) -> Result<(), String> {
    log_info!("[db] delete_meeting id={}", id);
    let conn = state.conn.lock().map_err(|e| e.to_string())?;
    // Grab the audio path before deleting the row so we can clean it up.
    let audio_path = db::get_meeting(&conn, &id).ok().map(|m| m.audio_path);
    db::delete_meeting(&conn, &id)?;
    if let Some(p) = audio_path {
        if !p.is_empty() {
            let _ = std::fs::remove_file(&p);
        }
    }
    Ok(())
}

/// Patch the summary_json for an existing meeting (used after LLM summarize).
#[tauri::command]
fn update_meeting_summary(
    state: State<'_, DbState>,
    id: String,
    summary_json: String,
) -> Result<(), String> {
    log_info!("[db] update_meeting_summary id={}", id);
    let conn = state.conn.lock().map_err(|e| e.to_string())?;
    db::update_summary(&conn, &id, &summary_json)
}

/// Rename a meeting. Title is the only user-editable metadata field.
#[tauri::command]
fn update_meeting_title(
    state: State<'_, DbState>,
    id: String,
    title: String,
) -> Result<(), String> {
    log_info!("[db] update_meeting_title id={} title={}", id, title);
    let conn = state.conn.lock().map_err(|e| e.to_string())?;
    db::update_title(&conn, &id, &title)
}

/// Save just the user-written notes for a meeting. Called on every keystroke
/// after debouncing on the frontend side.
#[tauri::command]
fn update_meeting_notes(
    state: State<'_, DbState>,
    id: String,
    notes: String,
) -> Result<(), String> {
    log_info!("[db] update_meeting_notes id={} notes_len={}", id, notes.chars().count());
    let conn = state.conn.lock().map_err(|e| e.to_string())?;
    db::update_notes(&conn, &id, &notes)
}

/// Export meeting summary as markdown to a file path
#[tauri::command]
fn export_meeting_md(content: String, file_path: String) -> Result<(), String> {
    log_info!("[export] export_meeting_md path={} len={}", file_path, content.len());
    let path = std::path::Path::new(&file_path);
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    std::fs::write(path, content).map_err(|e| e.to_string())
}

/// Download a whisper model from HuggingFace, streaming progress events
#[tauri::command]
async fn download_model(app: AppHandle, model_name: String) -> Result<String, String> {
    let dir = models_dir(&app);
    std::fs::create_dir_all(&dir).map_err(|e| format!("Failed to create models dir: {e}"))?;

    let dest = dir.join(format!("ggml-{model_name}.bin"));
    let url = format!(
        "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-{model_name}.bin"
    );

    let client = reqwest::Client::new();
    let resp = client
        .get(&url)
        .send()
        .await
        .map_err(|e| format!("Download request failed: {e}"))?;

    if !resp.status().is_success() {
        return Err(format!("Download failed with status: {}", resp.status()));
    }

    let bytes_total = resp.content_length().unwrap_or(0);
    let mut bytes_done: u64 = 0;

    let tmp_path = dest.with_extension("bin.part");
    let mut file = tokio::fs::File::create(&tmp_path)
        .await
        .map_err(|e| format!("Failed to create file: {e}"))?;

    let mut stream = resp.bytes_stream();
    use futures_lite::StreamExt;

    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|e| format!("Download stream error: {e}"))?;
        file.write_all(&chunk)
            .await
            .map_err(|e| format!("File write error: {e}"))?;
        bytes_done += chunk.len() as u64;

        let percentage = if bytes_total > 0 {
            (bytes_done as f64 / bytes_total as f64) * 100.0
        } else {
            0.0
        };

        let _ = app.emit(
            "download_progress",
            DownloadProgress {
                bytes_done,
                bytes_total,
                percentage,
                status: "downloading".into(),
            },
        );
    }

    file.flush().await.map_err(|e| format!("Flush error: {e}"))?;
    drop(file);

    tokio::fs::rename(&tmp_path, &dest)
        .await
        .map_err(|e| format!("Failed to move downloaded file: {e}"))?;

    let _ = app.emit(
        "download_progress",
        DownloadProgress {
            bytes_done,
            bytes_total,
            percentage: 100.0,
            status: "complete".into(),
        },
    );

    Ok(dest.to_string_lossy().to_string())
}

/// Load settings from app_data_dir/settings.json
#[tauri::command]
fn load_settings(app: AppHandle) -> Result<String, String> {
    log_info!("[settings] load_settings");
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    settings::load_settings_from_dir(&dir)
}

/// Save settings to app_data_dir/settings.json
#[tauri::command]
fn save_settings(app: AppHandle, json: String) -> Result<(), String> {
    log_info!("[settings] save_settings len={}", json.len());
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    settings::save_settings_to_dir(&dir, &json)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    logger::init();
    log_info!("Meetly starting up");
    tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let db_path = app.path()
                .app_data_dir()
                .unwrap_or_else(|_| PathBuf::from("."))
                .join("meetings.db");
            let conn = db::init_db(&db_path)
                .expect("Failed to initialize database");
            app.manage(DbState { conn: Mutex::new(conn) });

            // First-run: copy any whisper models bundled as Tauri resources
            // into the writable user models dir. No-op if already installed.
            ensure_bundled_models_installed(&app.handle().clone());
            Ok(())
        })
        .manage(RecorderState {
            handle: Mutex::new(None),
        })
        .invoke_handler(tauri::generate_handler![
            start_recording,
            stop_recording,
            pause_recording,
            resume_recording,
            is_recording_paused,
            get_recording_status,
            transcribe_file,
            get_model_path,
            is_model_downloaded,
            download_model,
            summarize,
            check_network,
            check_ollama_status,
            open_external_url,
            play_recording,
            check_whisper_status,
            init_whisper,
            get_meeting,
            list_meetings,
            save_meeting,
            delete_meeting,
            update_meeting_summary,
            update_meeting_title,
            update_meeting_notes,
            load_settings,
            save_settings,
            export_meeting_md,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
