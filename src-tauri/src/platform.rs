use std::path::{Path, PathBuf};

/// Detected platform architecture
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Platform {
    MacosArm64,
    MacosX64,
    WindowsX64,
}

impl Platform {
    /// Detect the current platform at runtime
    pub fn detect() -> Result<Self, String> {
        if cfg!(target_os = "macos") {
            if cfg!(target_arch = "aarch64") {
                Ok(Self::MacosArm64)
            } else {
                Ok(Self::MacosX64)
            }
        } else if cfg!(target_os = "windows") {
            Ok(Self::WindowsX64)
        } else {
            Err(format!(
                "Unsupported platform: {} {}",
                std::env::consts::OS,
                std::env::consts::ARCH
            ))
        }
    }

    /// Subdirectory name for platform-specific binaries
    pub fn lib_subdir(&self) -> &'static str {
        match self {
            Self::MacosArm64 => "macos-arm64",
            Self::MacosX64 => "macos-x64",
            Self::WindowsX64 => "windows-x64",
        }
    }

    /// Whisper shared library filename for this platform
    pub fn whisper_lib_filename(&self) -> &'static str {
        match self {
            Self::MacosArm64 | Self::MacosX64 => "libwhisper.dylib",
            Self::WindowsX64 => "whisper.dll",
        }
    }
}

/// Resolve the path to the bundled whisper.cpp library for the current platform.
///
/// In development, looks relative to the Cargo manifest directory.
/// In production (bundled app), looks in the Tauri resource directory.
pub fn resolve_whisper_lib_path(resource_dir: &Path) -> Result<PathBuf, String> {
    let platform = Platform::detect()?;
    let path = resource_dir
        .join("whisper")
        .join(platform.lib_subdir())
        .join(platform.whisper_lib_filename());
    Ok(path)
}

/// Resolve the directory containing platform-specific whisper binaries/libraries.
pub fn resolve_whisper_dir(resource_dir: &Path) -> Result<PathBuf, String> {
    let platform = Platform::detect()?;
    Ok(resource_dir.join("whisper").join(platform.lib_subdir()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detect_returns_valid_platform() {
        let platform = Platform::detect().unwrap();
        // On macOS ARM (M1+), expect MacosArm64
        #[cfg(all(target_os = "macos", target_arch = "aarch64"))]
        assert_eq!(platform, Platform::MacosArm64);
        // On macOS Intel
        #[cfg(all(target_os = "macos", target_arch = "x86_64"))]
        assert_eq!(platform, Platform::MacosX64);
        // On Windows x64
        #[cfg(all(target_os = "windows", target_arch = "x86_64"))]
        assert_eq!(platform, Platform::WindowsX64);
        // Just verify it doesn't error on supported platforms
        let _ = platform;
    }

    #[test]
    fn resolve_paths_are_platform_specific() {
        let resource = PathBuf::from("/app/resources");
        let lib_path = resolve_whisper_lib_path(&resource).unwrap();
        let dir_path = resolve_whisper_dir(&resource).unwrap();

        #[cfg(all(target_os = "macos", target_arch = "aarch64"))]
        {
            assert_eq!(lib_path, PathBuf::from("/app/resources/whisper/macos-arm64/libwhisper.dylib"));
            assert_eq!(dir_path, PathBuf::from("/app/resources/whisper/macos-arm64"));
        }
        #[cfg(all(target_os = "macos", target_arch = "x86_64"))]
        {
            assert_eq!(lib_path, PathBuf::from("/app/resources/whisper/macos-x64/libwhisper.dylib"));
            assert_eq!(dir_path, PathBuf::from("/app/resources/whisper/macos-x64"));
        }
        #[cfg(all(target_os = "windows", target_arch = "x86_64"))]
        {
            assert_eq!(lib_path, PathBuf::from("/app/resources/whisper/windows-x64/whisper.dll"));
            assert_eq!(dir_path, PathBuf::from("/app/resources/whisper/windows-x64"));
        }
    }
}
