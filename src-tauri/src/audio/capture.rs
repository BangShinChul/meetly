use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use hound::{WavSpec, WavWriter};
use std::fs;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use tokio::sync::mpsc;

use super::pipeline::PcmChunk;

const SAMPLE_RATE: u32 = 16_000;
const CHANNELS: u16 = 1;

/// Handle to a running recording session.
/// Captures mic audio, writes WAV to disk, and streams PCM chunks for real-time STT.
pub struct RecordingHandle {
    stop_flag: Arc<AtomicBool>,
    pause_flag: Arc<AtomicBool>,
    join_handle: Option<thread::JoinHandle<Result<(), String>>>,
    output_path: PathBuf,
}

impl RecordingHandle {
    pub fn start(output_path: PathBuf, chunk_tx: mpsc::Sender<PcmChunk>) -> Result<Self, String> {
        if let Some(parent) = output_path.parent() {
            fs::create_dir_all(parent).map_err(|e| format!("Failed to create dir: {e}"))?;
        }

        let stop_flag = Arc::new(AtomicBool::new(false));
        let pause_flag = Arc::new(AtomicBool::new(false));
        let flag_clone = stop_flag.clone();
        let pause_clone = pause_flag.clone();
        let path_clone = output_path.clone();

        let join_handle = thread::spawn(move || -> Result<(), String> {
            let spec = WavSpec {
                channels: CHANNELS,
                sample_rate: SAMPLE_RATE,
                bits_per_sample: 16,
                sample_format: hound::SampleFormat::Int,
            };

            let writer = Arc::new(Mutex::new(
                WavWriter::create(&path_clone, spec)
                    .map_err(|e| format!("Failed to create WAV: {e}"))?,
            ));

            let host = cpal::default_host();
            let device = host
                .default_input_device()
                .ok_or("No input device available")?;

            let supported = device
                .supported_input_configs()
                .map_err(|e| format!("Input config error: {e}"))?
                .find(|c| c.sample_format() == cpal::SampleFormat::F32)
                .ok_or("No F32 input config")?;

            let num_channels = supported.channels() as usize;
            let config: cpal::StreamConfig =
                if supported.min_sample_rate().0 <= SAMPLE_RATE
                    && supported.max_sample_rate().0 >= SAMPLE_RATE
                {
                    supported.with_sample_rate(cpal::SampleRate(SAMPLE_RATE))
                } else {
                    supported.with_max_sample_rate()
                }
                .into();

            let source_rate = config.sample_rate.0;
            let writer_clone = writer.clone();
            let callback_pause = pause_clone.clone();

            let stream = device
                .build_input_stream(
                    &config,
                    move |data: &[f32], _: &cpal::InputCallbackInfo| {
                        // Pause semantics: drop audio on the floor while paused so the
                        // resulting WAV and transcript pipeline look like the paused
                        // segment never happened (no gap of silence).
                        if callback_pause.load(Ordering::Relaxed) {
                            return;
                        }

                        // Downmix to mono
                        let mono: Vec<f32> = data
                            .chunks(num_channels)
                            .map(|frame| frame.iter().sum::<f32>() / num_channels as f32)
                            .collect();

                        // Resample to 16kHz if device rate differs
                        let samples = if source_rate != SAMPLE_RATE {
                            resample(&mono, source_rate, SAMPLE_RATE)
                        } else {
                            mono
                        };

                        // Write to WAV file
                        if let Ok(mut w) = writer_clone.lock() {
                            for &s in &samples {
                                let pcm16 = (s * 32767.0).clamp(-32768.0, 32767.0) as i16;
                                let _ = w.write_sample(pcm16);
                            }
                        }

                        // Stream PCM chunk for real-time STT pipeline
                        let _ = chunk_tx.try_send(PcmChunk {
                            samples: samples.clone(),
                        });
                    },
                    |err| eprintln!("[audio] stream error: {err}"),
                    None,
                )
                .map_err(|e| format!("Build stream error: {e}"))?;

            stream.play().map_err(|e| format!("Play error: {e}"))?;

            while !flag_clone.load(Ordering::Relaxed) {
                thread::sleep(std::time::Duration::from_millis(50));
            }

            drop(stream);
            let w = Arc::try_unwrap(writer)
                .map_err(|_| "Writer still in use".to_string())?
                .into_inner()
                .map_err(|e| e.to_string())?;
            w.finalize().map_err(|e| format!("Finalize error: {e}"))?;
            Ok(())
        });

        Ok(Self {
            stop_flag,
            pause_flag,
            join_handle: Some(join_handle),
            output_path,
        })
    }

    /// Pause audio capture. Safe to call from any thread.
    /// While paused, incoming samples are dropped — the WAV file and STT
    /// stream are not touched, so on resume the recording continues as if
    /// the paused interval never happened.
    pub fn pause(&self) {
        self.pause_flag.store(true, Ordering::Relaxed);
    }

    /// Resume audio capture after a pause. No-op if not paused.
    pub fn resume(&self) {
        self.pause_flag.store(false, Ordering::Relaxed);
    }

    /// Check whether the recording is currently paused.
    pub fn is_paused(&self) -> bool {
        self.pause_flag.load(Ordering::Relaxed)
    }

    pub fn stop(mut self) -> Result<PathBuf, String> {
        // Ensure resume so any pending samples flush naturally (not strictly
        // required since stop_flag takes priority, but clearer invariant).
        self.pause_flag.store(false, Ordering::Relaxed);
        self.stop_flag.store(true, Ordering::Relaxed);
        if let Some(handle) = self.join_handle.take() {
            handle.join().map_err(|_| "Thread panicked".to_string())??;
        }
        Ok(self.output_path)
    }
}

/// Linear resampling from source_rate to target_rate
fn resample(samples: &[f32], source_rate: u32, target_rate: u32) -> Vec<f32> {
    if source_rate == target_rate {
        return samples.to_vec();
    }
    let ratio = source_rate as f64 / target_rate as f64;
    let output_len = (samples.len() as f64 / ratio) as usize;
    (0..output_len)
        .map(|i| {
            let src_idx = i as f64 * ratio;
            let idx = src_idx as usize;
            let frac = (src_idx - idx as f64) as f32;
            let s0 = samples.get(idx).copied().unwrap_or(0.0);
            let s1 = samples.get(idx + 1).copied().unwrap_or(s0);
            s0 + (s1 - s0) * frac
        })
        .collect()
}
