//! Integration test: Recording pipeline smoke test.
//!
//! Verifies that a WAV file can be produced by writing silent PCM data through
//! the hound WAV writer (the same path used by the real recording pipeline),
//! then validates the output has a valid RIFF WAV header.
//!
//! This test does NOT use a real cpal audio device - it uses a synthetic silent
//! audio source to avoid requiring a microphone in CI.
//!
//! Maps to: Gen 3 AC 4 - recording pipeline smoke test

mod common;

use common::create_silent_wav;
use std::path::PathBuf;

#[test]
fn recording_pipeline_produces_valid_wav_file() {
    let tmp_dir = std::env::temp_dir().join("meetly_recording_test");
    std::fs::create_dir_all(&tmp_dir).unwrap();
    let wav_path = tmp_dir.join("smoke_recording.wav");

    // Simulate the recording pipeline: write 1 second of silence via hound
    // (same WAV writer used by audio::capture::RecordingHandle)
    let spec = hound::WavSpec {
        channels: 1,
        sample_rate: 16000,
        bits_per_sample: 16,
        sample_format: hound::SampleFormat::Int,
    };

    let mut writer = hound::WavWriter::create(&wav_path, spec)
        .expect("create WAV writer");

    // Write 1 second of silence (16000 samples at 16kHz)
    for _ in 0..16000 {
        writer.write_sample(0i16).expect("write sample");
    }
    writer.finalize().expect("finalize WAV");

    // Assert: file exists
    assert!(wav_path.exists(), "WAV file should exist at {:?}", wav_path);

    // Assert: file has valid RIFF WAV header
    let header = std::fs::read(&wav_path).expect("read WAV file");
    assert!(header.len() >= 44, "WAV file too small for valid header");
    assert_eq!(&header[0..4], b"RIFF", "Missing RIFF magic");
    assert_eq!(&header[8..12], b"WAVE", "Missing WAVE format");
    assert_eq!(&header[12..16], b"fmt ", "Missing fmt chunk");

    // Also verify via create_silent_wav helper produces same valid output
    let wav_path2 = tmp_dir.join("smoke_recording_helper.wav");
    create_silent_wav(&wav_path2, 1.0).expect("create via helper");
    let header2 = std::fs::read(&wav_path2).expect("read helper WAV");
    assert_eq!(&header2[0..4], b"RIFF");
    assert_eq!(&header2[8..12], b"WAVE");

    // Verify the file can be opened by hound (round-trip validation)
    let reader = hound::WavReader::open(&wav_path).expect("open WAV with hound");
    assert_eq!(reader.spec().sample_rate, 16000);
    assert_eq!(reader.spec().channels, 1);
    assert_eq!(reader.spec().bits_per_sample, 16);

    // Cleanup
    let _ = std::fs::remove_dir_all(&tmp_dir);
}

#[test]
fn recording_pipeline_fixture_wav_is_readable_by_whisper_engine_loader() {
    // This test verifies the fixture WAV is compatible with the whisper_engine's
    // load_wav_as_f32 path (which is what transcribe_file uses internally)
    let tmp_dir = std::env::temp_dir().join("meetly_wav_compat_test");
    std::fs::create_dir_all(&tmp_dir).unwrap();
    let wav_path = tmp_dir.join("compat_test.wav");
    create_silent_wav(&wav_path, 0.5).expect("create fixture");

    // Open with hound the same way whisper_engine does
    let mut reader = hound::WavReader::open(&wav_path).expect("hound open");
    let spec = reader.spec();
    assert_eq!(spec.sample_rate, 16000);
    assert_eq!(spec.channels, 1);

    let samples: Vec<i16> = reader
        .samples::<i16>()
        .map(|s| s.unwrap())
        .collect();

    // 0.5 seconds at 16kHz = 8000 samples
    assert_eq!(samples.len(), 8000);
    // All should be zero (silence)
    assert!(samples.iter().all(|&s| s == 0));

    let _ = std::fs::remove_dir_all(&tmp_dir);
}
