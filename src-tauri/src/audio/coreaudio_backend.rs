//! macOS CoreAudio backend implementing the AudioCapture trait.
//! Uses cpal (which binds to CoreAudio on macOS) for device enumeration and audio streaming.

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use hound::{WavSpec, WavWriter};
use std::fs;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use tokio::sync::mpsc;

use super::pipeline::PcmChunk;
use super::traits::{AudioCapture, AudioDevice, CaptureConfig};

const SAMPLE_RATE: u32 = 16_000;
const CHANNELS: u16 = 1;

/// macOS CoreAudio capture backend.
pub struct CoreAudioCapture {
    recording: Arc<Mutex<Option<ActiveRecording>>>,
}

struct ActiveRecording {
    stop_flag: Arc<AtomicBool>,
    join_handle: Option<thread::JoinHandle<Result<(), String>>>,
    output_path: PathBuf,
}

impl CoreAudioCapture {
    pub fn new() -> Self {
        Self {
            recording: Arc::new(Mutex::new(None)),
        }
    }

    fn get_host() -> cpal::Host {
        cpal::default_host()
    }

    fn find_device(device_id: &Option<String>) -> Result<cpal::Device, String> {
        let host = Self::get_host();
        match device_id {
            Some(id) => host
                .input_devices()
                .map_err(|e| format!("Failed to enumerate devices: {e}"))?
                .find(|d| d.name().map(|n| n == *id).unwrap_or(false))
                .ok_or_else(|| format!("Device not found: {id}")),
            None => host
                .default_input_device()
                .ok_or_else(|| "No default input device".to_string()),
        }
    }
}

impl AudioCapture for CoreAudioCapture {
    fn list_devices(&self) -> Result<Vec<AudioDevice>, String> {
        let host = Self::get_host();
        let default_name = host
            .default_input_device()
            .and_then(|d| d.name().ok())
            .unwrap_or_default();

        let devices = host
            .input_devices()
            .map_err(|e| format!("Failed to enumerate input devices: {e}"))?
            .filter_map(|d| {
                let name = d.name().ok()?;
                Some(AudioDevice {
                    id: name.clone(),
                    name: name.clone(),
                    is_default: name == default_name,
                })
            })
            .collect();

        Ok(devices)
    }

    fn start(&self, config: CaptureConfig, chunk_tx: mpsc::Sender<PcmChunk>) -> Result<(), String> {
        let mut guard = self.recording.lock().map_err(|e| e.to_string())?;
        if guard.is_some() {
            return Err("Already recording".into());
        }

        let output_path = config.output_path.clone();
        if let Some(parent) = output_path.parent() {
            fs::create_dir_all(parent).map_err(|e| format!("Failed to create dir: {e}"))?;
        }

        let stop_flag = Arc::new(AtomicBool::new(false));
        let flag_clone = stop_flag.clone();
        let path_clone = output_path.clone();
        let device_id = config.device_id;

        let join_handle = thread::spawn(move || -> Result<(), String> {
            let device = CoreAudioCapture::find_device(&device_id)?;

            let supported = device
                .supported_input_configs()
                .map_err(|e| format!("Input config error: {e}"))?
                .find(|c| c.sample_format() == cpal::SampleFormat::F32)
                .ok_or("No F32 input config available")?;

            let num_channels = supported.channels() as usize;
            let stream_config: cpal::StreamConfig =
                if supported.min_sample_rate().0 <= SAMPLE_RATE
                    && supported.max_sample_rate().0 >= SAMPLE_RATE
                {
                    supported.with_sample_rate(cpal::SampleRate(SAMPLE_RATE))
                } else {
                    supported.with_max_sample_rate()
                }
                .into();

            let source_rate = stream_config.sample_rate.0;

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
            let writer_clone = writer.clone();

            let stream = device
                .build_input_stream(
                    &stream_config,
                    move |data: &[f32], _: &cpal::InputCallbackInfo| {
                        // Downmix to mono
                        let mono: Vec<f32> = data
                            .chunks(num_channels)
                            .map(|frame| frame.iter().sum::<f32>() / num_channels as f32)
                            .collect();

                        // Resample to 16kHz if needed
                        let samples = if source_rate != SAMPLE_RATE {
                            resample(&mono, source_rate, SAMPLE_RATE)
                        } else {
                            mono
                        };

                        // Write to WAV
                        if let Ok(mut w) = writer_clone.lock() {
                            for &s in &samples {
                                let pcm16 = (s * 32767.0).clamp(-32768.0, 32767.0) as i16;
                                let _ = w.write_sample(pcm16);
                            }
                        }

                        // Stream to STT pipeline
                        let _ = chunk_tx.try_send(PcmChunk {
                            samples: samples.clone(),
                        });
                    },
                    |err| eprintln!("[coreaudio] stream error: {err}"),
                    None,
                )
                .map_err(|e| format!("Build stream error: {e}"))?;

            stream.play().map_err(|e| format!("Play error: {e}"))?;

            // Block until stop is signaled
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

        *guard = Some(ActiveRecording {
            stop_flag,
            join_handle: Some(join_handle),
            output_path,
        });

        Ok(())
    }

    fn stop(&self) -> Result<PathBuf, String> {
        let mut guard = self.recording.lock().map_err(|e| e.to_string())?;
        let mut rec = guard.take().ok_or("Not recording")?;
        rec.stop_flag.store(true, Ordering::Relaxed);
        if let Some(handle) = rec.join_handle.take() {
            handle.join().map_err(|_| "Recording thread panicked".to_string())??;
        }
        Ok(rec.output_path)
    }

    fn is_recording(&self) -> bool {
        self.recording
            .lock()
            .map(|g| g.is_some())
            .unwrap_or(false)
    }
}

/// Linear interpolation resampling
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
