use serde::Serialize;
use std::fmt;
use std::path::PathBuf;

/// Errors that can occur during whisper.cpp initialization and operation
#[derive(Debug, Clone, Serialize)]
#[serde(tag = "kind", content = "detail")]
pub enum SttError {
    /// Model file does not exist at the expected path
    ModelNotFound { path: String },
    /// Model file exists but is too small to be valid (likely corrupted download)
    ModelCorrupted { path: String, size_bytes: u64 },
    /// Model file is not a valid GGML format (bad magic bytes)
    ModelInvalidFormat { path: String },
    /// whisper.cpp context creation failed (incompatible binary, architecture mismatch, etc.)
    ContextInitFailed { reason: String },
    /// whisper.cpp state creation failed
    StateInitFailed { reason: String },
    /// Inference/decode error during transcription
    InferenceFailed { reason: String },
    /// Invalid model path (non-UTF8 or inaccessible)
    InvalidPath { path: String, reason: String },
}

impl fmt::Display for SttError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::ModelNotFound { path } => write!(f, "Whisper model not found: {path}"),
            Self::ModelCorrupted { path, size_bytes } => {
                write!(f, "Model file appears corrupted ({size_bytes} bytes): {path}")
            }
            Self::ModelInvalidFormat { path } => {
                write!(f, "Not a valid GGML model file: {path}")
            }
            Self::ContextInitFailed { reason } => {
                write!(f, "Failed to initialize whisper.cpp: {reason}")
            }
            Self::StateInitFailed { reason } => {
                write!(f, "Failed to create whisper state: {reason}")
            }
            Self::InferenceFailed { reason } => {
                write!(f, "Whisper inference failed: {reason}")
            }
            Self::InvalidPath { path, reason } => {
                write!(f, "Invalid model path '{path}': {reason}")
            }
        }
    }
}

impl From<SttError> for String {
    fn from(e: SttError) -> String {
        e.to_string()
    }
}

/// Minimum valid model file size (tiny model is ~75MB, anything under 1MB is corrupted)
pub const MIN_MODEL_SIZE_BYTES: u64 = 1_000_000;

/// GGML magic bytes that valid whisper model files start with
/// The GGML format uses 0x67676d6c ("ggml") or newer GGUF uses 0x47475546 ("GGUF")
pub const GGML_MAGIC: [u8; 4] = [0x67, 0x67, 0x6d, 0x6c]; // "ggml"
pub const GGUF_MAGIC: [u8; 4] = [0x47, 0x47, 0x55, 0x46]; // "GGUF"

/// Validate a model file before attempting to load it
pub fn validate_model_file(path: &PathBuf) -> Result<(), SttError> {
    if !path.exists() {
        return Err(SttError::ModelNotFound {
            path: path.display().to_string(),
        });
    }

    let metadata = std::fs::metadata(path).map_err(|e| SttError::InvalidPath {
        path: path.display().to_string(),
        reason: e.to_string(),
    })?;

    if metadata.len() < MIN_MODEL_SIZE_BYTES {
        return Err(SttError::ModelCorrupted {
            path: path.display().to_string(),
            size_bytes: metadata.len(),
        });
    }

    // Check magic bytes
    let mut file = std::fs::File::open(path).map_err(|e| SttError::InvalidPath {
        path: path.display().to_string(),
        reason: e.to_string(),
    })?;

    let mut magic = [0u8; 4];
    use std::io::Read;
    file.read_exact(&mut magic).map_err(|e| SttError::InvalidPath {
        path: path.display().to_string(),
        reason: e.to_string(),
    })?;

    if magic != GGML_MAGIC && magic != GGUF_MAGIC {
        return Err(SttError::ModelInvalidFormat {
            path: path.display().to_string(),
        });
    }

    Ok(())
}
