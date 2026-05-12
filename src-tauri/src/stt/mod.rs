pub mod backend;
pub mod error;
pub mod whisper;
pub mod whisper_engine;

use serde::{Deserialize, Serialize};

/// A timestamped segment of transcribed text
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TranscriptSegment {
    pub start_ms: i64,
    pub end_ms: i64,
    pub text: String,
}

/// Adapter trait for file-level STT backends (extensible for future providers)
pub trait SttEngine: Send + Sync {
    /// Transcribe a complete audio file, returning timestamped segments
    fn transcribe_file(&self, audio_path: &str, language: &str) -> Result<Vec<TranscriptSegment>, String>;

    /// Transcribe a raw PCM f32 buffer (16kHz mono), returning timestamped segments
    fn transcribe_pcm(&self, samples: &[f32], language: &str) -> Result<Vec<TranscriptSegment>, String>;

    /// Transcribe with optional `initial_prompt` to bias the decoder toward
    /// domain-specific terminology. Default implementation falls back to
    /// `transcribe_file` (ignoring the prompt) for backends that don't
    /// support it. whisper_engine overrides this for real effect.
    fn transcribe_file_with_prompt(
        &self,
        audio_path: &str,
        language: &str,
        _initial_prompt: &str,
    ) -> Result<Vec<TranscriptSegment>, String> {
        self.transcribe_file(audio_path, language)
    }
}
