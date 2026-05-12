pub mod capture;
pub mod pipeline;
pub mod traits;

#[cfg(target_os = "macos")]
pub mod coreaudio_backend;

#[cfg(target_os = "windows")]
pub mod wasapi_backend;

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
compile_error!("Unsupported platform: only macOS and Windows are supported");

pub use traits::{AudioCapture, AudioDevice, CaptureConfig};

/// Platform-specific AudioCapture concrete type alias.
/// Allows direct construction without boxing when the concrete type is needed.
#[cfg(target_os = "macos")]
pub type PlatformAudioCapture = coreaudio_backend::CoreAudioCapture;

#[cfg(target_os = "windows")]
pub type PlatformAudioCapture = wasapi_backend::WasapiCapture;

/// Create the platform-appropriate AudioCapture implementation as a trait object.
pub fn create_audio_backend() -> Box<dyn AudioCapture> {
    Box::new(PlatformAudioCapture::new())
}
