//! Lightweight in-house logger.
//!
//! We deliberately avoid pulling in `log` + `env_logger` / `tracing` for this
//! app's simple needs. Instead four macros — `log_trace!`, `log_info!`,
//! `log_warn!`, `log_error!` — wrap `eprintln!` with a consistent prefix:
//!
//!     2026-05-12T14:32:15.123Z  INFO  src/llm/bedrock.rs:132  [bedrock] POST https://...
//!
//! Output goes to stderr, which in `npm run tauri dev` ends up in
//! `/tmp/tauri-dev.log`. In a production bundle it lands in the OS-standard
//! stderr (Console.app on macOS, Event Viewer on Windows).
//!
//! Usage:
//!     use crate::{log_info, log_warn, log_error};
//!     log_info!("starting recording: model={}", model_name);
//!     log_error!("db error: {}", e);
//!
//! Level filter can be tuned via the `MA_LOG_LEVEL` env var at startup
//! (trace | debug | info | warn | error). Default is `info`.

use std::sync::atomic::{AtomicU8, Ordering};

const LEVEL_TRACE: u8 = 0;
const LEVEL_DEBUG: u8 = 1;
const LEVEL_INFO: u8 = 2;
const LEVEL_WARN: u8 = 3;
const LEVEL_ERROR: u8 = 4;

static MIN_LEVEL: AtomicU8 = AtomicU8::new(LEVEL_INFO);

pub fn init() {
    let level = std::env::var("MA_LOG_LEVEL")
        .unwrap_or_else(|_| "info".to_string())
        .to_lowercase();
    let lv = match level.as_str() {
        "trace" => LEVEL_TRACE,
        "debug" => LEVEL_DEBUG,
        "info" => LEVEL_INFO,
        "warn" | "warning" => LEVEL_WARN,
        "error" => LEVEL_ERROR,
        _ => LEVEL_INFO,
    };
    MIN_LEVEL.store(lv, Ordering::Relaxed);
}

pub fn is_enabled(level: u8) -> bool {
    level >= MIN_LEVEL.load(Ordering::Relaxed)
}

pub fn __log(level: &'static str, location: &'static str, msg: &str) {
    let ts = now_iso();
    eprintln!("{ts}  {level:>5}  {location}  {msg}");
}

fn now_iso() -> String {
    use chrono::Utc;
    Utc::now().format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string()
}

#[macro_export]
macro_rules! log_trace {
    ($($arg:tt)*) => {
        if $crate::logger::is_enabled(0) {
            $crate::logger::__log("TRACE", concat!(file!(), ":", line!()), &format!($($arg)*));
        }
    };
}

#[macro_export]
macro_rules! log_debug {
    ($($arg:tt)*) => {
        if $crate::logger::is_enabled(1) {
            $crate::logger::__log("DEBUG", concat!(file!(), ":", line!()), &format!($($arg)*));
        }
    };
}

#[macro_export]
macro_rules! log_info {
    ($($arg:tt)*) => {
        if $crate::logger::is_enabled(2) {
            $crate::logger::__log("INFO", concat!(file!(), ":", line!()), &format!($($arg)*));
        }
    };
}

#[macro_export]
macro_rules! log_warn {
    ($($arg:tt)*) => {
        if $crate::logger::is_enabled(3) {
            $crate::logger::__log("WARN", concat!(file!(), ":", line!()), &format!($($arg)*));
        }
    };
}

#[macro_export]
macro_rules! log_error {
    ($($arg:tt)*) => {
        if $crate::logger::is_enabled(4) {
            $crate::logger::__log("ERROR", concat!(file!(), ":", line!()), &format!($($arg)*));
        }
    };
}
