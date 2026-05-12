//! Shared test helpers for integration tests.
//!
//! Provides:
//! - `create_silent_wav`: generates a fixture WAV file with silent PCM data
//! - `MockLlmServer`: spins up a local HTTP server that responds to OpenAI-style
//!   chat completion requests with a canned MeetingSummary JSON response
//!
//! Maps to: Gen 3 AC 8 - test harness with shared helpers

use std::io::Write;
use std::net::TcpListener;
use std::path::PathBuf;
use std::thread;

/// Create a silent WAV file (16kHz, mono, 16-bit PCM) of the given duration.
/// Returns the path to the created file.
pub fn create_silent_wav(path: &PathBuf, duration_secs: f32) -> std::io::Result<()> {
    let sample_rate: u32 = 16000;
    let channels: u16 = 1;
    let bits_per_sample: u16 = 16;
    let num_samples = (sample_rate as f32 * duration_secs) as u32;
    let data_size = num_samples * (bits_per_sample / 8) as u32 * channels as u32;

    let mut file = std::fs::File::create(path)?;

    // RIFF header
    file.write_all(b"RIFF")?;
    file.write_all(&(36 + data_size).to_le_bytes())?;
    file.write_all(b"WAVE")?;

    // fmt chunk
    file.write_all(b"fmt ")?;
    file.write_all(&16u32.to_le_bytes())?; // chunk size
    file.write_all(&1u16.to_le_bytes())?; // PCM format
    file.write_all(&channels.to_le_bytes())?;
    file.write_all(&sample_rate.to_le_bytes())?;
    let byte_rate = sample_rate * channels as u32 * (bits_per_sample / 8) as u32;
    file.write_all(&byte_rate.to_le_bytes())?;
    let block_align = channels * (bits_per_sample / 8);
    file.write_all(&block_align.to_le_bytes())?;
    file.write_all(&bits_per_sample.to_le_bytes())?;

    // data chunk
    file.write_all(b"data")?;
    file.write_all(&data_size.to_le_bytes())?;
    // Write silence (zeros)
    let zeros = vec![0u8; data_size as usize];
    file.write_all(&zeros)?;

    Ok(())
}

/// A mock HTTP server that responds to POST /v1/chat/completions with a canned summary.
pub struct MockLlmServer {
    pub port: u16,
    pub url: String,
    _handle: thread::JoinHandle<()>,
}

/// The canned JSON response the mock server returns.
pub const CANNED_SUMMARY_JSON: &str = r#"{
    "one_liner": "Team discussed Q3 roadmap priorities",
    "key_topics": ["roadmap", "hiring", "budget"],
    "decisions": ["Proceed with Plan B"],
    "action_items": ["Alice to draft proposal by Friday"],
    "next_steps": ["Follow-up meeting next Tuesday"]
}"#;

impl MockLlmServer {
    /// Start a mock server on a random available port.
    pub fn start() -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind mock server");
        let port = listener.local_addr().unwrap().port();
        let url = format!("http://127.0.0.1:{}", port);

        let handle = thread::spawn(move || {
            // Accept connections in a loop (handle up to 10 requests then exit)
            for stream in listener.incoming().take(10) {
                if let Ok(mut stream) = stream {
                    let mut buf = [0u8; 4096];
                    let _ = std::io::Read::read(&mut stream, &mut buf);

                    let body = format!(
                        r#"{{"choices":[{{"message":{{"content":"{}"}}}}]}}"#,
                        CANNED_SUMMARY_JSON.replace('\n', "\\n").replace('"', "\\\"")
                    );

                    let response = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{}",
                        body.len(),
                        body
                    );
                    let _ = std::io::Write::write_all(&mut stream, response.as_bytes());
                }
            }
        });

        MockLlmServer {
            port,
            url,
            _handle: handle,
        }
    }
}
