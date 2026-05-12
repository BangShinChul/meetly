use std::path::{Path, PathBuf};
use std::sync::Arc;

use whisper_rs::{WhisperContext, WhisperContextParameters};

use super::error::{validate_model_file, SttError};

/// Initialization status for the whisper backend
#[derive(Debug, Clone, serde::Serialize)]
#[serde(tag = "status")]
pub enum WhisperStatus {
    /// Not yet initialized
    NotInitialized,
    /// Model file is missing, needs download
    ModelMissing { expected_path: String },
    /// Model file is invalid/corrupted
    ModelInvalid { error: String },
    /// Initialization failed (binary incompatibility, etc.)
    InitFailed { error: String },
    /// Ready for transcription
    Ready { model_path: String },
}

/// Manages whisper.cpp lifecycle: validation, loading, and context access.
/// This is the single entry point for all whisper operations.
pub struct WhisperBackend {
    ctx: Arc<WhisperContext>,
    model_path: PathBuf,
}

impl WhisperBackend {
    /// Initialize the whisper backend with full validation.
    ///
    /// Performs in order:
    /// 1. Path validation (exists, readable)
    /// 2. Model file validation (size, magic bytes)
    /// 3. WhisperContext creation (loads the model into memory)
    ///
    /// Returns a detailed `SttError` on any failure so the frontend
    /// can show appropriate UI (download prompt, retry, etc.)
    pub fn init(model_path: &Path) -> Result<Self, SttError> {
        let path_buf = model_path.to_path_buf();

        // Validate the model file before attempting to load
        validate_model_file(&path_buf)?;

        // Convert path to str for whisper-rs
        let path_str = model_path.to_str().ok_or_else(|| SttError::InvalidPath {
            path: model_path.display().to_string(),
            reason: "Path contains non-UTF8 characters".into(),
        })?;

        // Attempt to create the whisper context (loads model into memory)
        let params = WhisperContextParameters::default();
        let ctx = WhisperContext::new_with_params(path_str, params).map_err(|e| {
            SttError::ContextInitFailed {
                reason: format!("{e}"),
            }
        })?;

        Ok(Self {
            ctx: Arc::new(ctx),
            model_path: path_buf,
        })
    }

    /// Check initialization status without loading the model.
    /// Useful for UI status display without the memory cost.
    pub fn check_status(model_path: &Path) -> WhisperStatus {
        let path_buf = model_path.to_path_buf();
        match validate_model_file(&path_buf) {
            Ok(()) => WhisperStatus::Ready {
                model_path: model_path.display().to_string(),
            },
            Err(SttError::ModelNotFound { .. }) => WhisperStatus::ModelMissing {
                expected_path: model_path.display().to_string(),
            },
            Err(e) => WhisperStatus::ModelInvalid {
                error: e.to_string(),
            },
        }
    }

    /// Get a shared reference to the loaded WhisperContext
    pub fn context(&self) -> &Arc<WhisperContext> {
        &self.ctx
    }

    /// Get the path of the loaded model
    pub fn model_path(&self) -> &Path {
        &self.model_path
    }

    /// Resolve the default model path for a given model name
    pub fn default_model_path(app_data_dir: &Path, model_name: &str) -> PathBuf {
        app_data_dir
            .join("models")
            .join(format!("ggml-{model_name}.bin"))
    }
}
