use std::fs;
use std::path::Path;

use crate::{log_error, log_info};

/// Load settings JSON from the given directory. Returns "{}" if file doesn't exist.
pub fn load_settings_from_dir(dir: &Path) -> Result<String, String> {
    let path = dir.join("settings.json");
    log_info!("[settings] load from {:?}", path);
    match fs::read_to_string(&path) {
        Ok(contents) => {
            log_info!("[settings] loaded {} bytes", contents.len());
            Ok(contents)
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            log_info!("[settings] no file, returning empty");
            Ok("{}".to_string())
        }
        Err(e) => {
            log_error!("[settings] read failed: {}", e);
            Err(e.to_string())
        }
    }
}

/// Save settings JSON to the given directory. Creates the directory if needed.
pub fn save_settings_to_dir(dir: &Path, json: &str) -> Result<(), String> {
    log_info!("[settings] save to {:?} ({} bytes)", dir, json.len());
    fs::create_dir_all(dir).map_err(|e| {
        log_error!("[settings] create_dir failed: {}", e);
        e.to_string()
    })?;
    let path = dir.join("settings.json");
    fs::write(&path, json).map_err(|e| {
        log_error!("[settings] write failed: {}", e);
        e.to_string()
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn test_save_and_reload_settings() {
        let tmp = std::env::temp_dir().join(format!("meetly_test_{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);

        let settings_json = r#"{"api_key":"sk-test123","llm_provider":"anthropic","whisper_model":"small","language":"ko","two_pass_enabled":true}"#;

        // Save
        save_settings_to_dir(&tmp, settings_json).expect("save should succeed");

        // Reload
        let loaded = load_settings_from_dir(&tmp).expect("load should succeed");
        assert_eq!(loaded, settings_json);

        // Verify file exists on disk
        assert!(tmp.join("settings.json").exists());

        // Cleanup
        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn test_load_returns_empty_object_when_no_file() {
        let tmp = std::env::temp_dir().join(format!("meetly_test_empty_{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(&tmp).unwrap();

        let loaded = load_settings_from_dir(&tmp).expect("load should succeed");
        assert_eq!(loaded, "{}");

        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn test_save_creates_directory_if_missing() {
        let tmp = std::env::temp_dir().join(format!("meetly_test_mkdir_{}", std::process::id()));
        let nested = tmp.join("nested").join("dir");
        let _ = fs::remove_dir_all(&tmp);

        save_settings_to_dir(&nested, r#"{"api_key":""}"#).expect("save should create dirs");
        assert!(nested.join("settings.json").exists());

        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn test_overwrite_existing_settings() {
        let tmp = std::env::temp_dir().join(format!("meetly_test_overwrite_{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);

        save_settings_to_dir(&tmp, r#"{"api_key":"old"}"#).unwrap();
        save_settings_to_dir(&tmp, r#"{"api_key":"new"}"#).unwrap();

        let loaded = load_settings_from_dir(&tmp).unwrap();
        assert_eq!(loaded, r#"{"api_key":"new"}"#);

        let _ = fs::remove_dir_all(&tmp);
    }
}
