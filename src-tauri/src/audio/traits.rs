use std::path::PathBuf;
use tokio::sync::mpsc;

use super::pipeline::PcmChunk;

/// Describes an available audio input device.
#[derive(Debug, Clone, serde::Serialize)]
pub struct AudioDevice {
    pub id: String,
    pub name: String,
    pub is_default: bool,
}

/// Configuration for starting an audio capture session.
#[derive(Debug, Clone)]
pub struct CaptureConfig {
    pub device_id: Option<String>,
    pub output_path: PathBuf,
}

/// Platform-agnostic trait for audio capture backends.
///
/// Implementations handle device enumeration, recording to WAV,
/// and streaming 16kHz mono f32 PCM chunks for real-time STT.
pub trait AudioCapture: Send + Sync {
    /// List available audio input devices.
    fn list_devices(&self) -> Result<Vec<AudioDevice>, String>;

    /// Start capturing audio. Writes WAV to `config.output_path` and
    /// streams PCM chunks through `chunk_tx` for the STT pipeline.
    fn start(&self, config: CaptureConfig, chunk_tx: mpsc::Sender<PcmChunk>) -> Result<(), String>;

    /// Stop the current capture session. Returns the path to the recorded WAV file.
    fn stop(&self) -> Result<PathBuf, String>;

    /// Whether a capture session is currently active.
    fn is_recording(&self) -> bool;
}
