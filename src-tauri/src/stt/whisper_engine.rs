use super::{SttEngine, TranscriptSegment};
use std::path::{Path, PathBuf};
use whisper_rs::{FullParams, SamplingStrategy, WhisperContext, WhisperContextParameters};

/// Whisper.cpp STT engine using whisper-rs bindings
pub struct WhisperEngine {
    ctx: WhisperContext,
}

impl WhisperEngine {
    /// Create a new WhisperEngine from a model file path.
    pub fn new(model_path: &Path) -> Result<Self, String> {
        if !model_path.exists() {
            return Err(format!("Model not found: {}", model_path.display()));
        }
        let ctx = WhisperContext::new_with_params(
            model_path.to_str().ok_or("Invalid model path")?,
            WhisperContextParameters::default(),
        )
        .map_err(|e| format!("Failed to load whisper model: {e}"))?;

        Ok(Self { ctx })
    }

    /// Resolve the default model path within the app data directory
    pub fn default_model_path(app_data_dir: &Path, model_name: &str) -> PathBuf {
        app_data_dir.join("models").join(format!("ggml-{model_name}.bin"))
    }
}

impl SttEngine for WhisperEngine {
    fn transcribe_file(&self, audio_path: &str, language: &str) -> Result<Vec<TranscriptSegment>, String> {
        let samples = load_wav_as_f32(audio_path)?;
        self.transcribe_pcm_with_prompt(&samples, language, "")
    }

    fn transcribe_pcm(&self, samples: &[f32], language: &str) -> Result<Vec<TranscriptSegment>, String> {
        self.transcribe_pcm_with_prompt(samples, language, "")
    }

    fn transcribe_file_with_prompt(
        &self,
        audio_path: &str,
        language: &str,
        initial_prompt: &str,
    ) -> Result<Vec<TranscriptSegment>, String> {
        let samples = load_wav_as_f32(audio_path)?;
        self.transcribe_pcm_with_prompt(samples.as_slice(), language, initial_prompt)
    }
}

impl WhisperEngine {
    /// Shared core with initial_prompt support. The 2-pass pipeline uses
    /// BeamSearch + `condition_on_previous_text` (safe because we process
    /// the whole file at once, so there's no cross-window contamination
    /// risk that the streaming path worries about).
    fn transcribe_pcm_with_prompt(
        &self,
        samples: &[f32],
        language: &str,
        initial_prompt: &str,
    ) -> Result<Vec<TranscriptSegment>, String> {
        let n_threads = std::thread::available_parallelism()
            .map(|n| (n.get() as i32).min(8).max(2))
            .unwrap_or(4);

        let normalized = normalize_for_whisper_file(samples);

        let mut params = FullParams::new(SamplingStrategy::BeamSearch {
            beam_size: 5,
            patience: 1.0,
        });
        params.set_language(Some(language));
        params.set_print_special(false);
        params.set_print_progress(false);
        params.set_print_realtime(false);
        params.set_print_timestamps(false);
        params.set_suppress_blank(true);
        params.set_single_segment(false);
        params.set_token_timestamps(true);
        params.set_n_threads(n_threads);
        params.set_temperature(0.0);
        params.set_no_speech_thold(0.6);
        if !initial_prompt.is_empty() {
            params.set_initial_prompt(initial_prompt);
        }

        let mut state = self.ctx.create_state().map_err(|e| format!("State error: {e}"))?;
        state
            .full(params, &normalized)
            .map_err(|e| format!("Whisper inference error: {e}"))?;

        let n_segments = state.full_n_segments();
        let mut segments = Vec::with_capacity(n_segments as usize);

        for i in 0..n_segments {
            if let Some(segment) = state.get_segment(i) {
                let start_ms = segment.start_timestamp() * 10;
                let end_ms = segment.end_timestamp() * 10;
                let text = format!("{}", segment);
                let cleaned = crate::stt::whisper::clean_whisper_output(text.trim());
                if !cleaned.is_empty() {
                    segments.push(TranscriptSegment {
                        start_ms,
                        end_ms,
                        text: cleaned,
                    });
                }
            }
        }

        Ok(segments)
    }
}

/// Load a WAV file and convert to f32 samples at 16kHz mono
fn load_wav_as_f32(path: &str) -> Result<Vec<f32>, String> {
    let mut reader = hound::WavReader::open(path).map_err(|e| format!("WAV open error: {e}"))?;
    let spec = reader.spec();

    let samples_i16: Vec<i16> = match spec.sample_format {
        hound::SampleFormat::Int => reader
            .samples::<i16>()
            .map(|s| s.map_err(|e| format!("Sample read error: {e}")))
            .collect::<Result<Vec<_>, _>>()?,
        hound::SampleFormat::Float => reader
            .samples::<f32>()
            .map(|s| s.map(|v| (v * 32767.0) as i16).map_err(|e| format!("Sample read error: {e}")))
            .collect::<Result<Vec<_>, _>>()?,
    };

    // Downmix to mono if stereo
    let mono: Vec<i16> = if spec.channels > 1 {
        samples_i16
            .chunks(spec.channels as usize)
            .map(|frame| (frame.iter().map(|&s| s as i32).sum::<i32>() / frame.len() as i32) as i16)
            .collect()
    } else {
        samples_i16
    };

    // Resample to 16kHz if needed
    let resampled = if spec.sample_rate != 16000 {
        resample_i16(&mono, spec.sample_rate, 16000)
    } else {
        mono
    };

    Ok(resampled.iter().map(|&s| s as f32 / 32768.0).collect())
}

fn resample_i16(samples: &[i16], source_rate: u32, target_rate: u32) -> Vec<i16> {
    let ratio = source_rate as f64 / target_rate as f64;
    let output_len = (samples.len() as f64 / ratio) as usize;
    (0..output_len)
        .map(|i| {
            let src_idx = i as f64 * ratio;
            let idx = src_idx as usize;
            let frac = src_idx - idx as f64;
            let s0 = *samples.get(idx).unwrap_or(&0) as f64;
            let s1 = *samples.get(idx + 1).unwrap_or(&(*samples.last().unwrap_or(&0))) as f64;
            (s0 + (s1 - s0) * frac) as i16
        })
        .collect()
}

/// Whole-file peak normalization so whisper sees properly-leveled audio.
/// Uses the same conservative 3x cap as the streaming path to avoid
/// amplifying room noise to hallucination-inducing levels.
fn normalize_for_whisper_file(samples: &[f32]) -> Vec<f32> {
    let peak = samples.iter().map(|s| s.abs()).fold(0.0f32, f32::max);
    if peak < 0.015 {
        return samples.to_vec();
    }
    let target = 0.3f32;
    let gain = (target / peak).min(3.0);
    if gain <= 1.0 {
        return samples.to_vec();
    }
    samples.iter().map(|s| (s * gain).clamp(-1.0, 1.0)).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalize_boosts_quiet_audio() {
        // Input peak 0.05 → capped at 3x → output peak ≤ 0.15.
        let quiet: Vec<f32> = (0..100)
            .map(|i| ((i as f32) * 0.01).sin() * 0.05)
            .collect();
        let input_peak = quiet.iter().map(|s| s.abs()).fold(0.0f32, f32::max);
        let boosted = normalize_for_whisper_file(&quiet);
        let new_peak = boosted.iter().map(|s| s.abs()).fold(0.0f32, f32::max);
        // Significantly boosted (at least 2x) with the 3x cap.
        assert!(
            new_peak > input_peak * 2.0 && new_peak <= 0.20,
            "expected 2x–3x boost within headroom, got {}x (input {} → output {})",
            new_peak / input_peak,
            input_peak,
            new_peak
        );
    }

    #[test]
    fn normalize_leaves_silence_alone() {
        let silence = vec![0.0f32; 100];
        let result = normalize_for_whisper_file(&silence);
        assert_eq!(result, silence);
    }

    #[test]
    fn normalize_does_not_amplify_noise_floor() {
        // Room noise at 0.003 is below the 0.015 gate — must pass through
        // unchanged so whisper classifies it as no_speech.
        let tiny: Vec<f32> = (0..100).map(|_| 0.003).collect();
        let result = normalize_for_whisper_file(&tiny);
        assert_eq!(result, tiny);
    }
}
