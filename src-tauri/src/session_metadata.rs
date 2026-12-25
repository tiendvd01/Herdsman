use crate::error::{AppError, AppResult};
use crate::store::Session;
use serde_json::{json, Value};
use std::fs;
use std::io::{BufRead, BufReader, Write};
use std::path::Path;

const READ_ERROR: &str =
    "Could not read session metadata. Check storage access and try Resume again.";
const WRITE_ERROR: &str = "Could not save session metadata. Check free space and storage permissions, then try Resume again.";

enum Metadata {
    Missing,
    Corrupt(Vec<u8>),
    Valid(Value),
}

fn parse(bytes: &[u8]) -> Option<Value> {
    let value: Value = serde_json::from_slice(bytes).ok()?;
    let fields = value.as_object()?;
    let string = |key| {
        fields
            .get(key)
            .is_none_or(|v| v.as_str().is_some_and(|s| !s.trim().is_empty()))
    };
    (["engine_session_id", "engine", "provider_id", "cwd", "permission_mode"]
        .into_iter()
        .all(string)
        && (fields.get("model").is_some_and(Value::is_null) || string("model"))
        && fields.get("inherited_model").is_none_or(Value::is_boolean))
    .then_some(value)
}

fn read(dir: &Path) -> AppResult<Metadata> {
    match fs::read(dir.join("meta.json")) {
        Ok(bytes) => Ok(match parse(&bytes) {
            Some(value) => Metadata::Valid(value),
            None => Metadata::Corrupt(bytes),
        }),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(Metadata::Missing),
        Err(_) => Err(AppError::new("metadata_read", READ_ERROR)),
    }
}

pub fn write(dir: &Path, value: &Value) -> AppResult<()> {
    let save = || -> std::io::Result<()> {
        fs::create_dir_all(dir)?;
        let mut staged = tempfile::Builder::new()
            .prefix(".meta-")
            .suffix(".tmp")
            .tempfile_in(dir)?;
        serde_json::to_writer_pretty(staged.as_file_mut(), value)?;
        staged.flush()?;
        staged
            .persist(dir.join("meta.json"))
            .map_err(|error| error.error)?;
        Ok(())
    };
    save().map_err(|_| AppError::new("metadata_write", WRITE_ERROR))
}

fn evidence(dir: &Path, since_seq: i64) -> AppResult<(bool, std::collections::BTreeSet<String>)> {
    let path = dir.join("events.ndjson");
    let file = match fs::File::open(path) {
        Ok(file) => file,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return Ok((false, Default::default()))
        }
        Err(_) => return Err(AppError::new("metadata_read", READ_ERROR)),
    };
    let mut used = false;
    let mut ids = std::collections::BTreeSet::new();
    for line in BufReader::new(file).split(b'\n') {
        let line = line.map_err(|_| AppError::new("metadata_read", READ_ERROR))?;
        if line.is_empty() {
            continue;
        }
        let Ok(event) = serde_json::from_slice::<Value>(&line) else {
            used = true;
            continue;
        };
        if event["seq"].as_i64().is_some_and(|seq| seq <= since_seq) {
            continue;
        }
        match event["type"].as_str() {
            Some("engine_session") => {
                used = true;
                if let Some(id) = event["engine_session_id"]
                    .as_str()
                    .filter(|id| !id.trim().is_empty())
                {
                    ids.insert(id.to_owned());
                }
            }
            Some(
                "user_message"
                | "codex_history_imported"
                | "turn_start"
                | "tool_use"
                | "assistant_message",
            ) => used = true,
            _ => {}
        }
    }
    Ok((used, ids))
}

/// The provider that the metadata names, by its engine when it is from before providers.
pub fn owner(value: &Value) -> Option<&str> {
    value["provider_id"].as_str().or(value["engine"].as_str())
}

/// Writes metadata for the provider of the database when the stored one is of a provider that the session left.
/// Returns whether it did.
pub fn follow_switch(dir: &Path, session: &Session) -> AppResult<bool> {
    let Some(stored) = stored(dir)? else { return Ok(false) };
    let thread = stored["engine_session_id"].as_str();
    let left = session.earlier_threads.iter().find(|left| {
        left.provider_id != session.provider_id
            && match owner(&stored) {
                Some(owner) => owner == left.provider_id,
                // An import or a fork names no agent until it runs.
                None => thread.is_some() && left.engine_session_id.as_deref() == thread,
            }
    });
    let Some(left) = left else { return Ok(false) };
    let mut value = json!({
        "engine": session.engine, "provider_id": session.provider_id, "cwd": session.work_dir,
        "permission_mode": session.permission_mode, "model": session.model,
        "previous": {"engine": left.engine, "provider_id": left.provider_id},
    });
    if let Some(id) = &session.engine_session_id {
        value["engine_session_id"] = json!(id);
    }
    // Without a title the agent would name the session after the record of the conversation.
    if let Some(title) = &session.title {
        value["session_title"] = json!(title);
    }
    write(dir, &value)?;
    Ok(true)
}

/// The stored metadata, unless it is missing or damaged.
pub fn stored(dir: &Path) -> AppResult<Option<Value>> {
    Ok(match read(dir)? {
        Metadata::Valid(value) => Some(value),
        _ => None,
    })
}

/// `since_seq` is the last event of an earlier agent, whose IDs must not be used.
pub fn prepare(dir: &Path, engine: &str, provider: &str, db_id: Option<&str>, since_seq: i64, fresh: bool) -> AppResult<bool> {
    let stored = read(dir)?;
    let missing = matches!(stored, Metadata::Missing);
    if let Metadata::Valid(value) = &stored {
        if owner(value).is_some_and(|saved| saved != provider) {
            return Err(AppError::new("metadata_identity", "Session metadata belongs to another provider. Pick a model of that provider to go on with it, or restore the correct metadata and try Resume again."));
        }
        if value["engine_session_id"].is_string() && value["assigning_engine_id"] != true {
            return Ok(false);
        }
    }
    if fresh && missing {
        return Ok(false);
    }

    let (used, mut ids) = evidence(dir, since_seq)?;
    if let Metadata::Valid(value) = &stored {
        if let Some(id) = value["engine_session_id"].as_str() {
            ids.insert(id.to_owned());
        }
    }
    if let Some(id) = db_id.filter(|id| !id.trim().is_empty()) {
        ids.insert(id.to_owned());
    }
    if matches!(&stored, Metadata::Valid(value) if value["assigning_engine_id"] != true)
        && !used
        && ids.is_empty()
    {
        return Ok(false);
    }
    let Some(id) = ids.first().filter(|_| ids.len() == 1) else {
        let problem = if missing {
            "Session metadata is missing."
        } else {
            "Session metadata is incomplete or damaged."
        };
        return Err(AppError::new("metadata_recovery", format!("{problem} Could not verify the agent session. Restore the metadata and try Resume again.")));
    };
    let mut value = match stored {
        Metadata::Valid(value) => value,
        Metadata::Missing => json!({}),
        Metadata::Corrupt(bytes) => {
            let archive = || -> std::io::Result<()> {
                let mut backup = tempfile::Builder::new()
                    .prefix("meta-damaged-")
                    .tempfile_in(dir)?;
                backup.write_all(&bytes)?;
                backup.keep().map_err(|error| error.error)?;
                Ok(())
            };
            archive().map_err(|_| AppError::new("metadata_write", WRITE_ERROR))?;
            json!({})
        }
    };
    value["engine_session_id"] = json!(id);
    value["engine"] = json!(engine);
    value["provider_id"] = json!(provider);
    value["permission_mode"] = json!("ask");
    value["recovered_identity"] = json!(true);
    value["assigning_engine_id"] = json!(false);
    write(dir, &value)?;
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store;

    #[test]
    fn shared_legacy_fixtures() {
        let fixtures: Value = serde_json::from_str(include_str!(
            "../../sidecar/test/fixtures/session-metadata/cases.json"
        ))
        .unwrap();
        for case in fixtures.as_array().unwrap() {
            assert_eq!(
                parse(case["text"].as_str().unwrap().as_bytes()).is_some(),
                case["valid"] == true
            );
        }
    }

    #[test]
    fn recovers_corrupt_metadata_and_preserves_evidence() {
        let temp = tempfile::tempdir().unwrap();
        let dir = temp.path();
        let broken = b"{\"engine_session_id\":";
        fs::write(dir.join("meta.json"), broken).unwrap();
        fs::write(
            dir.join("events.ndjson"),
            b"{\"type\":\"engine_session\",\"engine_session_id\":\"thread-1\"}\n",
        )
        .unwrap();
        assert!(prepare(dir, "codex", "codex", Some("thread-1"), 0, false).unwrap());
        let Metadata::Valid(value) = read(dir).unwrap() else {
            panic!("missing repaired metadata")
        };
        assert_eq!(value["engine_session_id"], "thread-1");
        assert_eq!(value["permission_mode"], "ask");
        assert_eq!(value["recovered_identity"], true);
        assert!(fs::read_dir(dir).unwrap().flatten().any(|entry| {
            entry
                .file_name()
                .to_string_lossy()
                .starts_with("meta-damaged-")
                && fs::read(entry.path()).unwrap() == broken
        }));
    }

    #[test]
    fn missing_conflicting_and_unreadable_metadata_are_distinct() {
        let temp = tempfile::tempdir().unwrap();
        let dir = temp.path();
        assert!(!prepare(dir, "claude", "claude", None, 0, true).unwrap());
        assert!(prepare(dir, "claude", "claude", None, 0, false)
            .unwrap_err()
            .message
            .contains("missing"));
        fs::write(
            dir.join("events.ndjson"),
            b"{\"type\":\"engine_session\",\"engine_session_id\":\"other\"}\n",
        )
        .unwrap();
        assert_eq!(
            prepare(dir, "claude", "claude", Some("expected"), 0, false)
                .unwrap_err()
                .code,
            "metadata_recovery"
        );
        fs::create_dir(dir.join("meta.json")).unwrap();
        assert_eq!(
            prepare(dir, "claude", "claude", Some("expected"), 0, false)
                .unwrap_err()
                .code,
            "metadata_read"
        );
        assert_eq!(
            write(dir, &json!({"engine": "claude"})).unwrap_err().code,
            "metadata_write"
        );
    }

    #[test]
    fn metadata_follows_the_agent_of_the_database() {
        let temp = tempfile::tempdir().unwrap();
        let dir = temp.path();
        let db = store::open_memory().unwrap();
        let project = store::project_add(&db, "demo", dir.to_str().unwrap()).unwrap();
        let claude = store::session_insert(&db, &store::Folder::project(&project), "claude", "accept_edits", Some("Login")).unwrap();
        let start = |session: &Session| {
            follow_switch(dir, session)?;
            prepare(dir, &session.engine, &session.provider_id, session.engine_session_id.as_deref(), session.engine_since_seq, false)?;
            Ok::<_, AppError>(stored(dir)?.unwrap())
        };
        let left = json!({"engine": "claude", "engine_session_id": "claude-1", "model": "opus", "permission_mode": "accept_edits", "fast_mode": true});
        write(dir, &left).unwrap();
        fs::write(dir.join("events.ndjson"), b"{\"seq\":3,\"type\":\"engine_session\",\"engine_session_id\":\"claude-1\"}\n").unwrap();
        // The app ended before the change in the database, so the session still has its agent.
        assert_eq!(start(&claude).unwrap(), left);

        // The app ended after it.
        let before = Session { engine_session_id: Some("claude-1".into()), ..claude.clone() };
        let codex = store::session_switch_agent(&db, &before, "codex", None, Some("gpt"), 3).unwrap();
        let expected = json!({
            "engine": "codex", "provider_id": "codex", "cwd": codex.work_dir, "model": "gpt", "permission_mode": "auto",
            "session_title": "Login", "previous": {"engine": "claude", "provider_id": "claude"},
        });
        assert_eq!(start(&codex).unwrap(), expected);
        assert_eq!(start(&codex).unwrap(), expected);

        // Damaged metadata is not repaired with the ID of the earlier agent.
        fs::write(dir.join("meta.json"), b"{").unwrap();
        assert_eq!(start(&codex).unwrap_err().code, "metadata_recovery");
        let log = "{\"seq\":3,\"type\":\"engine_session\",\"engine_session_id\":\"claude-1\"}\n{\"seq\":5,\"type\":\"engine_session\",\"engine_session_id\":\"codex-1\"}\n";
        fs::write(dir.join("events.ndjson"), log).unwrap();
        let repaired = start(&codex).unwrap();
        assert_eq!((repaired["engine"].as_str(), repaired["engine_session_id"].as_str()), (Some("codex"), Some("codex-1")));

        let undone = store::session_undo_switch(&db, &before, "codex", 5).unwrap();
        let back = start(&undone).unwrap();
        assert_eq!((back["engine"].as_str(), back["engine_session_id"].as_str()), (Some("claude"), Some("claude-1")));
        write(dir, &json!({"engine": "echo", "engine_session_id": "echo-1"})).unwrap();
        assert_eq!(start(&undone).unwrap_err().code, "metadata_identity");
    }

    #[test]
    fn metadata_follows_a_switch_between_accounts_of_one_kind() {
        let temp = tempfile::tempdir().unwrap();
        let dir = &temp.path().join("session");
        let db = store::open_memory().unwrap();
        let project = store::project_add(&db, "demo", temp.path().to_str().unwrap()).unwrap();
        let personal = crate::providers::add(&db, "claude", "Personal", None, temp.path().join("personal").to_str()).unwrap().id;
        let work = crate::providers::add(&db, "claude", "Work", None, temp.path().join("work").to_str()).unwrap().id;
        let claude = store::session_insert(&db, &store::Folder::project(&project), "claude", "accept_edits", None).unwrap();
        let start = |session: &Session| {
            let changed = follow_switch(dir, session)?;
            prepare(dir, &session.engine, &session.provider_id, session.engine_session_id.as_deref(), session.engine_since_seq, false)?;
            Ok::<_, AppError>((changed, stored(dir)?.unwrap()))
        };
        let left = json!({"engine": "claude", "provider_id": "claude", "engine_session_id": "claude-1", "permission_mode": "accept_edits"});
        write(dir, &left).unwrap();
        fs::write(dir.join("events.ndjson"), b"{\"seq\":3,\"type\":\"engine_session\",\"engine_session_id\":\"claude-1\"}\n").unwrap();
        // A crash before the transaction: the session still has its account.
        assert_eq!(start(&claude).unwrap(), (false, left));

        // A crash after it: the metadata follows the account of the database, also within one kind.
        let before = Session { engine_session_id: Some("claude-1".into()), ..claude.clone() };
        let there = store::session_switch_agent(&db, &before, &personal, None, None, 3).unwrap();
        let (changed, meta) = start(&there).unwrap();
        assert!(changed);
        assert_eq!((meta["provider_id"].as_str(), meta["permission_mode"].as_str()), (Some(personal.as_str()), Some("accept_edits")));
        assert!(meta.get("engine_session_id").is_none(), "the thread of the other account stays behind");
        assert_eq!(meta["previous"], json!({"engine": "claude", "provider_id": "claude"}));
        assert!(!start(&there).unwrap().0, "a second start changes nothing");

        // Another switch after that crash, before the account got a thread.
        let next = store::session_switch_agent(&db, &there, &work, None, None, 3).unwrap();
        let (changed, meta) = start(&next).unwrap();
        assert!(changed);
        assert_eq!(meta["provider_id"], json!(work));
        assert_eq!(meta["previous"], json!({"engine": "claude", "provider_id": personal}));
        write(dir, &json!({"engine": "claude", "provider_id": "elsewhere"})).unwrap();
        assert_eq!(start(&next).unwrap_err().code, "metadata_identity");

        // An import or a fork that never ran names no agent, so its thread tells whose it is.
        write(dir, &json!({"engine_session_id": "claude-1"})).unwrap();
        let (changed, meta) = start(&there).unwrap();
        assert!(changed);
        assert_eq!(meta["previous"], json!({"engine": "claude", "provider_id": "claude"}));
        let unknown = json!({"engine_session_id": "other"});
        write(dir, &unknown).unwrap();
        assert_eq!(start(&there).unwrap(), (false, unknown));
    }

    #[test]
    fn unfinished_identity_assignment_blocks_a_new_thread() {
        let temp = tempfile::tempdir().unwrap();
        write(
            temp.path(),
            &json!({"engine": "codex", "assigning_engine_id": true}),
        )
        .unwrap();
        assert_eq!(
            prepare(temp.path(), "codex", "codex", None, 0, false).unwrap_err().code,
            "metadata_recovery"
        );
    }
}
