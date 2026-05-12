use tokio::sync::mpsc;

/// A chunk of PCM audio data (f32 samples at 16kHz mono)
#[derive(Clone)]
pub struct PcmChunk {
    pub samples: Vec<f32>,
}

/// 5-second sliding window at 16kHz = 80,000 samples
const WINDOW_SAMPLES: usize = 16_000 * 5;
/// Stride: emit a new window every ~2.5s of new audio (40,000 samples).
/// With a 5s window this yields 2.5s overlap between consecutive windows,
/// enough for whisper to see word context at boundaries but small enough
/// that per-window duplicate transcription is manageable downstream.
///
/// (We previously used 1.5s stride — that produced 3.5s overlap = 70%
/// of each window, which caused severe cross-window text duplication.)
const STRIDE_SAMPLES: usize = 16_000 * 5 / 2;
/// Initial window: emit after ~2s for sub-3s first-result latency
const INITIAL_WINDOW_SAMPLES: usize = 16_000 * 2;

/// A windowed audio segment ready for whisper.cpp decoding
#[derive(Clone)]
pub struct AudioWindow {
    pub samples: Vec<f32>,
    pub offset_secs: f64,
    /// True for the first window (shorter buffer, may need different params)
    pub is_initial: bool,
}

/// Adapter trait for STT backends (real-time window processing)
pub trait SttProcessor: Send + Sync {
    fn process_window(&self, window: &AudioWindow) -> Result<String, String>;
}

/// Receives PCM chunks, assembles 5s sliding windows, and forwards them for STT.
pub async fn run_pipeline(
    mut chunk_rx: mpsc::Receiver<PcmChunk>,
    window_tx: mpsc::Sender<AudioWindow>,
) {
    let mut ring: Vec<f32> = Vec::with_capacity(WINDOW_SAMPLES * 2);
    let mut total_samples: usize = 0;
    let mut samples_since_emit: usize = 0;
    let mut first_emit = true;

    while let Some(chunk) = chunk_rx.recv().await {
        ring.extend_from_slice(&chunk.samples);
        total_samples += chunk.samples.len();
        samples_since_emit += chunk.samples.len();

        // Bound memory
        if ring.len() > WINDOW_SAMPLES * 2 {
            let excess = ring.len() - WINDOW_SAMPLES * 2;
            ring.drain(..excess);
        }

        // Emit initial short window after ~2s for fast first result
        if first_emit && ring.len() >= INITIAL_WINDOW_SAMPLES {
            let window = AudioWindow {
                samples: ring.clone(),
                offset_secs: 0.0,
                is_initial: true,
            };
            let _ = window_tx.try_send(window);
            samples_since_emit = 0;
            first_emit = false;
            continue;
        }

        // Emit window every STRIDE_SAMPLES once we have enough data
        if samples_since_emit >= STRIDE_SAMPLES && ring.len() >= WINDOW_SAMPLES {
            let start = ring.len() - WINDOW_SAMPLES;
            let window = AudioWindow {
                samples: ring[start..].to_vec(),
                offset_secs: (total_samples - WINDOW_SAMPLES) as f64 / 16_000.0,
                is_initial: first_emit,
            };
            let _ = window_tx.try_send(window);
            samples_since_emit = 0;
            first_emit = false;
        }
    }

    // Flush remaining audio
    if !ring.is_empty() {
        let offset = total_samples.saturating_sub(ring.len()) as f64 / 16_000.0;
        let _ = window_tx.try_send(AudioWindow {
            samples: ring,
            offset_secs: offset,
            is_initial: first_emit,
        });
    }
}
