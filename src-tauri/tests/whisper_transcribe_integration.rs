//! Integration test: Whisper transcription pipeline.
//!
//! Verifies that the whisper-rs engine can load a model and transcribe a silent
//! WAV fixture without error. Uses the whisper tiny model (75 MB, cached).
//!
//! Maps to: Gen 3 AC 1 - whisper transcribe integration test
//! Also covers: Gen 3 AC 2 - skip if model not available
//!
//! Set WHISPER_TEST_MODEL_PATH to the path of ggml-tiny.bin to run this test.
//! If not set, the test is skipped with a clear message.

mod common;

use common::create_silent_wav;
use std::path::PathBuf;

#[test]
fn whisper_transcribe_silent_fixture() {
    // AC 2: Skip if model path env var is not set
    let model_path = match std::env::var("WHISPER_TEST_MODEL_PATH") {
        Ok(p) if !p.is_empty() => PathBuf::from(p),
        _ => {
            eprintln!(
                "SKIP: WHISPER_TEST_MODEL_PATH not set. \
                 Set it to the path of ggml-tiny.bin to run this test. \
                 Download: https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-tiny.bin"
            );
            return;
        }
    };

    // AC 2: Skip if model file doesn't exist
    if !model_path.exists() {
        eprintln!(
            "SKIP: Model file not found at {:?}. Download it first.",
            model_path
        );
        return;
    }

    // Create a 1-second silent WAV fixture
    let tmp_dir = std::env::temp_dir().join("meetly_test");
    std::fs::create_dir_all(&tmp_dir).unwrap();
    let wav_path = tmp_dir.join("silent_fixture.wav");
    create_silent_wav(&wav_path, 1.0).expect("create fixture WAV");

    // AC 1: Call the whisper engine and assert Ok result
    use meetly_lib::stt::whisper_engine::WhisperEngine;
    use meetly_lib::stt::SttEngine;

    let engine = WhisperEngine::new(&model_path).expect("load whisper model");
    let result = engine.transcribe_file(
        wav_path.to_str().unwrap(),
        "en",
    );

    // Assert Ok - for silent audio, result may be empty segments but should not error
    assert!(
        result.is_ok(),
        "transcribe_file returned error: {:?}",
        result.err()
    );

    // Cleanup
    let _ = std::fs::remove_file(&wav_path);
}
