//! Notes: one note per local day with the concepts the user learned; a one-shot `claude -p` run helps.
use crate::{
    error::{AppError, AppResult},
    state::AppState,
    store,
};
use rusqlite::{params, Connection, OptionalExtension, Row};
use serde::Serialize;
use std::{process::Stdio, sync::Arc};
use tokio::io::AsyncWriteExt;

type St<'a> = tauri::State<'a, Arc<AppState>>;

fn error(code: &str, message: impl Into<String>) -> AppError {
    AppError::new(&format!("note_{code}"), message)
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Note {
    id: String,
    /// Local day the note belongs to, `YYYY-MM-DD`; also its title.
    note_date: String,
    body: String,
    created_at: i64,
    updated_at: i64,
}

const COLUMNS: &str = "id, note_date, body, created_at, updated_at";

fn row(r: &Row) -> rusqlite::Result<Note> {
    Ok(Note {
        id: r.get(0)?,
        note_date: r.get(1)?,
        body: r.get(2)?,
        created_at: r.get(3)?,
        updated_at: r.get(4)?,
    })
}

fn list(db: &Connection) -> AppResult<Vec<Note>> {
    let mut stmt = db.prepare(&format!("SELECT {COLUMNS} FROM notes ORDER BY note_date DESC"))?;
    let notes = stmt.query_map([], row)?.collect::<Result<Vec<_>, _>>()?;
    Ok(notes)
}

fn valid_date(date: &str) -> bool {
    let b = date.as_bytes();
    b.len() == 10
        && b[4] == b'-'
        && b[7] == b'-'
        && b.iter().enumerate().all(|(i, c)| i == 4 || i == 7 || c.is_ascii_digit())
}

/// Writes the note for `note_date`, creating it on the first save of that day.
fn save(db: &Connection, note_date: &str, body: &str) -> AppResult<Note> {
    if !valid_date(note_date) {
        return Err(error("invalid", "The note date must look like 2026-12-08."));
    }
    let now = store::now_ms();
    db.execute(
        "INSERT INTO notes (id, note_date, body, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?4)
         ON CONFLICT (note_date) DO UPDATE SET body = excluded.body, updated_at = excluded.updated_at",
        params![store::new_id(), note_date, body, now],
    )?;
    db.query_row(&format!("SELECT {COLUMNS} FROM notes WHERE note_date = ?1"), [note_date], row)
        .optional()?
        .ok_or_else(|| error("not_found", "This note no longer exists."))
}

#[tauri::command]
pub fn notes_list(st: St<'_>) -> AppResult<Vec<Note>> {
    list(&st.db.lock())
}

#[tauri::command]
pub fn note_remove(st: St<'_>, id: String) -> AppResult<()> {
    st.db.lock().execute("DELETE FROM notes WHERE id = ?1", [id])?;
    Ok(())
}

fn valid_model(model: &str) -> bool {
    !model.is_empty() && model.len() <= 80 && model.chars().all(|c| c.is_ascii_alphanumeric() || "-_.[]".contains(c))
}

/// Turns Claude's reply into Markdown bullets: bullet lines stay (nested ones keep their indent), other lines become bullets.
fn bullets(answer: &str) -> String {
    answer
        .lines()
        .filter(|line| !line.trim().is_empty() && !line.trim_start().starts_with("```"))
        .map(|line| {
            let indent = &line[..line.len() - line.trim_start().len()];
            let text = line.trim();
            match text.strip_prefix("- ").or_else(|| text.strip_prefix("* ")).or_else(|| text.strip_prefix("• ")) {
                Some(rest) => format!("{indent}- {}", rest.trim()),
                None => format!("- {text}"),
            }
        })
        .collect::<Vec<_>>()
        .join("\n")
}

fn appended(body: &str, bullets: &str) -> String {
    let body = body.trim_end();
    if body.is_empty() { bullets.to_owned() } else { format!("{body}\n{bullets}") }
}

/// Writes what the user asks for as bullet points and adds them to the end of that day's note.
#[tauri::command]
pub async fn note_append(st: St<'_>, note_date: String, instruction: String, model: String) -> AppResult<Note> {
    append(&st, note_date, &instruction, &model).await
}

async fn append(st: &AppState, note_date: String, instruction: &str, model: &str) -> AppResult<Note> {
    let model = model.trim();
    if !valid_model(model) {
        return Err(error("assist", "Choose a model for Notes in Settings → Notes."));
    }
    if !valid_date(&note_date) {
        return Err(error("invalid", "The note date must look like 2026-12-08."));
    }
    let instruction = instruction.trim();
    if instruction.is_empty() {
        return Err(error("assist", "Tell Claude what to add to the note."));
    }
    let current = {
        let db = st.db.lock();
        db.query_row("SELECT body FROM notes WHERE note_date = ?1", [&note_date], |r| r.get::<_, String>(0))
            .optional()?
            .unwrap_or_default()
    };
    let prompt = "You keep the user's daily study note about concepts they learned. Stdin holds today's note so \
        far and the user's instruction. Write only the new content the instruction asks for, as Markdown bullet \
        points, one idea per bullet (\"- \"), nesting with two spaces when useful. Keep each bullet short. Do not \
        repeat what the note already says, add no headings, introduction or closing remarks. Write in the language \
        of the instruction. Do not use tools.";
    let input = format!("# Note for {note_date}\n{}\n\n# Instruction\n{instruction}\n", current.trim());
    let claude = crate::providers::for_task(&st.db.lock(), "claude", None).map_err(|failed| match failed.code.as_str() {
        "provider_off" => error("assist", "No Claude provider is on. Turn one on in Settings → Providers."),
        _ => failed,
    })?;
    let mut child = crate::providers::command(st, &claude).await?
        .args(["-p", prompt, "--model", model, "--output-format", "text"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true)
        .spawn()
        .map_err(|_| error("assist", "Could not start Claude Code."))?;
    if let Some(mut stdin) = child.stdin.take() {
        stdin.write_all(input.as_bytes()).await.map_err(|_| error("assist", "Could not reach Claude."))?;
    }
    let output = tokio::time::timeout(std::time::Duration::from_secs(180), child.wait_with_output())
        .await
        .map_err(|_| error("assist", "Claude took too long."))?
        .map_err(|_| error("assist", "Could not reach Claude."))?;
    let added = bullets(&String::from_utf8_lossy(&output.stdout));
    if !output.status.success() || added.is_empty() {
        return Err(error("assist", "Claude Code could not write the note. Check the model in Settings → Notes."));
    }
    // Re-read so an edit made while Claude was writing is kept.
    let db = st.db.lock();
    let latest = db
        .query_row("SELECT body FROM notes WHERE note_date = ?1", [&note_date], |r| r.get::<_, String>(0))
        .optional()?
        .unwrap_or_default();
    save(&db, &note_date, &appended(&latest, &added))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_one_note_per_day() {
        let db = store::open_memory().unwrap();
        let first = save(&db, "2026-12-07", "Ownership").unwrap();
        save(&db, "2026-12-08", "Borrowing").unwrap();
        let edited = save(&db, "2026-12-07", "Ownership\n\nLifetimes").unwrap();
        assert_eq!((edited.id.as_str(), edited.body.as_str(), edited.created_at), (first.id.as_str(), "Ownership\n\nLifetimes", first.created_at));
        let dates: Vec<_> = list(&db).unwrap().into_iter().map(|n| n.note_date).collect();
        assert_eq!(dates, ["2026-12-08", "2026-12-07"]);
        assert!(save(&db, "08/12/2026", "").is_err());
    }

    #[tokio::test]
    async fn a_claude_provider_that_is_on_writes_with_its_settings() {
        use std::os::unix::fs::PermissionsExt;

        let dir = tempfile::tempdir().unwrap();
        let dir = dir.path().canonicalize().unwrap();
        let st = AppState::new(Box::new(|_, _| {}), store::open_memory().unwrap(), dir.join("data"), None, None, "sidecar".into());
        let claude = dir.join("claude");
        std::fs::write(&claude, "#!/bin/sh\nenv > \"$0.env\"\ncat > /dev/null\necho '* Ownership moves values'\n").unwrap();
        std::fs::set_permissions(&claude, std::fs::Permissions::from_mode(0o700)).unwrap();
        let change = |change: serde_json::Value| change.as_object().unwrap().clone();
        let off = change(serde_json::json!({"enabled": false}));
        crate::providers::change(&st, "claude", off.clone()).await.unwrap();
        let home = dir.join("personal");
        let personal = crate::providers::add(&st.db.lock(), "claude", "Personal", None, home.to_str()).unwrap().id;
        crate::providers::change(&st, &personal, change(serde_json::json!({"binary": claude}))).await.unwrap();

        let note = append(&st, "2026-12-08".into(), "Explain ownership", "haiku").await.unwrap();
        assert_eq!(note.body, "- Ownership moves values");
        let env = std::fs::read_to_string(dir.join("claude.env")).unwrap();
        assert!(env.lines().any(|line| line == format!("CLAUDE_CONFIG_DIR={}", home.display())), "{env}");

        crate::providers::change(&st, &personal, off).await.unwrap();
        let error = append(&st, "2026-12-08".into(), "Explain borrowing", "haiku").await.unwrap_err();
        assert_eq!(error.message, "No Claude provider is on. Turn one on in Settings → Providers.");
    }

    #[test]
    fn turns_replies_into_bullets_and_appends_them() {
        assert_eq!(
            bullets("Closures:\n\n* capture variables\n  - by reference\n```\n• move"),
            "- Closures:\n- capture variables\n  - by reference\n- move"
        );
        assert_eq!(appended("", "- a"), "- a");
        assert_eq!(appended("- a\n\n", "- b"), "- a\n- b");
        assert!(valid_model("haiku") && valid_model("claude-sonnet-4-5") && valid_model("opus[1m]"));
        assert!(!valid_model("") && !valid_model("haiku --dangerously-skip-permissions"));
    }
}
