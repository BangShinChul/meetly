use rusqlite::{Connection, params};
use serde::{Deserialize, Serialize};
use std::path::Path;
use std::sync::Mutex;

use crate::{log_error, log_info};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Meeting {
    pub id: String,
    pub title: String,
    pub created_at: String,
    pub duration_seconds: f64,
    pub audio_path: String,
    pub transcript: String,
    pub segments_json: String,
    pub summary_json: Option<String>,
    pub speaker_assignments_json: Option<String>,
    /// User-written notes captured during / after the meeting. Feeds into
    /// the LLM summarization prompt so the summary reflects both what was
    /// said AND what the user thought was important.
    #[serde(default)]
    pub notes: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MeetingListItem {
    pub id: String,
    pub title: String,
    pub created_at: String,
    pub duration_seconds: f64,
}

pub struct DbState {
    pub conn: Mutex<Connection>,
}

pub fn init_db(db_path: &Path) -> Result<Connection, String> {
    log_info!("[db] init_db path={:?}", db_path);
    if let Some(parent) = db_path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| {
            log_error!("[db] create_dir_all failed: {}", e);
            e.to_string()
        })?;
    }
    let conn = Connection::open(db_path).map_err(|e| {
        log_error!("[db] Connection::open failed: {}", e);
        e.to_string()
    })?;
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS meetings (
            id TEXT PRIMARY KEY,
            title TEXT NOT NULL,
            created_at TEXT NOT NULL,
            duration_seconds REAL NOT NULL DEFAULT 0,
            audio_path TEXT NOT NULL DEFAULT '',
            transcript TEXT NOT NULL DEFAULT '',
            segments_json TEXT NOT NULL DEFAULT '[]',
            summary_json TEXT,
            speaker_assignments_json TEXT,
            notes TEXT NOT NULL DEFAULT ''
        );"
    ).map_err(|e| e.to_string())?;

    // Idempotent migration: add `notes` column to existing DBs that predate it.
    // PRAGMA table_info returns one row per column; we check whether notes exists.
    let has_notes: bool = conn
        .prepare("PRAGMA table_info(meetings);")
        .and_then(|mut stmt| {
            let rows = stmt.query_map([], |row| row.get::<_, String>(1))?;
            let mut present = false;
            for r in rows {
                if r? == "notes" {
                    present = true;
                    break;
                }
            }
            Ok(present)
        })
        .unwrap_or(false);
    if !has_notes {
        conn.execute(
            "ALTER TABLE meetings ADD COLUMN notes TEXT NOT NULL DEFAULT ''",
            [],
        )
        .map_err(|e| format!("notes column migration failed: {e}"))?;
    }

    Ok(conn)
}

pub fn get_meeting(conn: &Connection, id: &str) -> Result<Meeting, String> {
    conn.query_row(
        "SELECT id, title, created_at, duration_seconds, audio_path, transcript, segments_json, summary_json, speaker_assignments_json, notes FROM meetings WHERE id = ?1",
        params![id],
        |row| {
            Ok(Meeting {
                id: row.get(0)?,
                title: row.get(1)?,
                created_at: row.get(2)?,
                duration_seconds: row.get(3)?,
                audio_path: row.get(4)?,
                transcript: row.get(5)?,
                segments_json: row.get(6)?,
                summary_json: row.get(7)?,
                speaker_assignments_json: row.get(8)?,
                notes: row.get(9)?,
            })
        },
    ).map_err(|e| format!("Meeting not found: {e}"))
}

pub fn list_meetings(conn: &Connection) -> Result<Vec<MeetingListItem>, String> {
    let mut stmt = conn.prepare(
        "SELECT id, title, created_at, duration_seconds FROM meetings ORDER BY created_at DESC"
    ).map_err(|e| e.to_string())?;
    let rows = stmt.query_map([], |row| {
        Ok(MeetingListItem {
            id: row.get(0)?,
            title: row.get(1)?,
            created_at: row.get(2)?,
            duration_seconds: row.get(3)?,
        })
    }).map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
}

pub fn save_meeting(conn: &Connection, meeting: &Meeting) -> Result<(), String> {
    conn.execute(
        "INSERT OR REPLACE INTO meetings (id, title, created_at, duration_seconds, audio_path, transcript, segments_json, summary_json, speaker_assignments_json, notes) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
        params![
            meeting.id,
            meeting.title,
            meeting.created_at,
            meeting.duration_seconds,
            meeting.audio_path,
            meeting.transcript,
            meeting.segments_json,
            meeting.summary_json,
            meeting.speaker_assignments_json,
            meeting.notes,
        ],
    ).map_err(|e| e.to_string())?;
    Ok(())
}

/// Lightweight partial update: just the notes text. Avoids rewriting the
/// full row when the user is typing quickly (debounced auto-save).
pub fn update_notes(conn: &Connection, id: &str, notes: &str) -> Result<(), String> {
    conn.execute(
        "UPDATE meetings SET notes = ?1 WHERE id = ?2",
        params![notes, id],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

/// Delete a meeting row by id. No-op if the id doesn't exist.
/// Does not remove the associated WAV file on disk; that is the caller's
/// responsibility (so a deleted meeting can still be inspected if needed).
pub fn delete_meeting(conn: &Connection, id: &str) -> Result<(), String> {
    conn.execute("DELETE FROM meetings WHERE id = ?1", params![id])
        .map_err(|e| e.to_string())?;
    Ok(())
}

/// Update just the summary_json for an existing meeting. Used when the
/// user generates an LLM summary after the meeting has already been saved.
pub fn update_summary(conn: &Connection, id: &str, summary_json: &str) -> Result<(), String> {
    conn.execute(
        "UPDATE meetings SET summary_json = ?1 WHERE id = ?2",
        params![summary_json, id],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

/// Update just the title of an existing meeting.
pub fn update_title(conn: &Connection, id: &str, title: &str) -> Result<(), String> {
    conn.execute(
        "UPDATE meetings SET title = ?1 WHERE id = ?2",
        params![title, id],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}
