use crate::commands::St;
use crate::error::{AppError, AppResult};
use crate::store;
use serde::{Deserialize, Serialize};
use std::fs::File;
use std::io::{Read, Write};
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri_plugin_dialog::DialogExt;

#[derive(Clone, Copy)]
pub(crate) enum BridgeEvent {
    Reconnecting,
    RestoringHistory,
    ReadingSavedHistory,
    Connected,
}

impl BridgeEvent {
    fn name(self) -> &'static str {
        match self {
            Self::Reconnecting => "bridge_reconnecting",
            Self::RestoringHistory => "bridge_restoring_history",
            Self::ReadingSavedHistory => "bridge_reading_saved_history",
            Self::Connected => "bridge_connected",
        }
    }
}

const SIDECAR_EVENTS: &[&str] = &[
    "runtime_event_write_failed",
    "runtime_metadata_write_failed",
    "runtime_queue_write_failed",
    "runtime_startup_failed",
    "runtime_queue_recovered",
    "runtime_metadata_recovered",
    "runtime_mcp_file_failed",
    "runtime_backlog_disconnect",
    "runtime_replay_failed",
    "runtime_unexpected_error",
    "runtime_history_repaired",
];

#[derive(Deserialize, Serialize)]
struct Sample {
    timestamp_ms: u64,
    value: u64,
}

#[derive(Serialize)]
struct Entry {
    event: &'static str,
    #[serde(flatten)]
    sample: Sample,
}

fn file_name(name: &str) -> String {
    format!("diagnostic-{name}.json")
}

pub(crate) fn record(dir: &Path, event: BridgeEvent, value: u64) {
    let result = (|| -> AppResult<()> {
        let mut staged = tempfile::NamedTempFile::new_in(dir)?;
        serde_json::to_writer(
            &mut staged,
            &Sample {
                timestamp_ms: SystemTime::now()
                    .duration_since(UNIX_EPOCH)
                    .unwrap_or_default()
                    .as_millis() as u64,
                value,
            },
        )?;
        staged
            .persist(dir.join(file_name(event.name())))
            .map_err(|error| error.error)?;
        Ok(())
    })();
    if result.is_err() {
        // Storage failures can also make the diagnostic directory unwritable.
        eprintln!("Session diagnostic: {}", event.name());
    }
}

fn snapshot(dir: &Path) -> Vec<Entry> {
    let bridge = [
        BridgeEvent::Reconnecting,
        BridgeEvent::RestoringHistory,
        BridgeEvent::ReadingSavedHistory,
        BridgeEvent::Connected,
    ];
    let mut entries: Vec<_> = bridge
        .into_iter()
        .map(BridgeEvent::name)
        .chain(SIDECAR_EVENTS.iter().copied())
        .filter_map(|event| {
            let path = dir.join(file_name(event));
            if !path.symlink_metadata().ok()?.is_file() {
                return None;
            }
            let file = File::open(path).ok()?;
            // Only fixed scalar fields are serialized. Even an older or modified record
            // with free-form text cannot copy that text into the export.
            let sample = serde_json::from_reader(file.take(1024)).ok()?;
            Some(Entry { event, sample })
        })
        .collect();
    entries.sort_by_key(|entry| entry.sample.timestamp_ms);
    entries
}

#[tauri::command]
pub async fn session_export_diagnostics(
    window: tauri::WebviewWindow,
    st: St<'_>,
    id: String,
) -> AppResult<bool> {
    let session = store::session_get(&st.db.lock(), &id)?;
    let dir = st.session_dir(&session.id);
    tokio::task::spawn_blocking(move || {
        let Some(destination) = window
            .dialog()
            .file()
            .set_parent(&window)
            .set_title("Export Thread Diagnostics")
            .set_file_name("herdsman-thread-diagnostics.json")
            .blocking_save_file()
        else {
            return Ok(false);
        };
        let destination = destination.into_path().map_err(|_| {
            AppError::new(
                "diagnostic_export",
                "Choose a local file for the diagnostics export.",
            )
        })?;
        let parent = destination.parent().ok_or_else(|| {
            AppError::new(
                "diagnostic_export",
                "Choose a destination for the diagnostics export.",
            )
        })?;
        let mut staged = tempfile::NamedTempFile::new_in(parent)?;
        serde_json::to_writer_pretty(
            &mut staged,
            &serde_json::json!({
                "version": 1,
                "session_id": session.id,
                "events": snapshot(&dir),
            }),
        )?;
        staged.write_all(b"\n")?;
        staged.as_file().sync_all()?;
        staged.persist_noclobber(destination).map_err(|_| {
            AppError::new(
                "diagnostic_export",
                "Could not save the diagnostics. Choose a new file name.",
            )
        })?;
        Ok(true)
    })
    .await
    .map_err(|_| AppError::new("diagnostic_export", "Could not export thread diagnostics."))?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn report_contains_only_session_specific_allowlisted_samples() {
        let dir = tempfile::tempdir().unwrap();
        record(dir.path(), BridgeEvent::Reconnecting, 11);
        fs::write(
            dir.path().join(file_name("runtime_backlog_disconnect")),
            br#"{"timestamp_ms":1,"value":128,"message":"credential MCP-secret prompt"}"#,
        )
        .unwrap();
        fs::write(
            dir.path().join(file_name("runtime_replay_failed")),
            br#"{"timestamp_ms":1,"value":"secret"}"#,
        )
        .unwrap();
        fs::write(dir.path().join("events.ndjson"), "private conversation").unwrap();
        let report = serde_json::to_string(&snapshot(dir.path())).unwrap();
        assert_eq!(snapshot(dir.path()).len(), 2);
        assert!(report.contains("bridge_reconnecting"));
        assert!(report.contains("runtime_backlog_disconnect"));
        assert!(!report.contains("secret"));
        assert!(!report.contains("conversation"));
    }
}
