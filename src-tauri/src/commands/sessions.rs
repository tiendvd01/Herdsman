use super::St;
use crate::agent;
use crate::error::{AppError, AppResult};
use crate::hc::TerminalChildren;
use crate::state::AppState;
use crate::store::{self, Session};
use serde::Deserialize;
use serde_json::{json, Value};
use std::path::Path;
use std::sync::Arc;

const ENGINES: &[&str] = &["claude", "codex", "echo"];
const MODES: &[&str] = &["ask", "accept_edits", "auto", "bypass"];

pub(super) fn check_engine(engine: &str) -> AppResult<()> {
    if !ENGINES.contains(&engine) {
        return Err(AppError::new("bad_engine", engine.to_string()));
    }
    Ok(())
}

#[tauri::command]
pub fn session_history(st: St<'_>, workspace_id: String) -> AppResult<Vec<Session>> {
    let sessions = store::session_list(&st.db.lock(), &workspace_id)?;
    Ok(sessions.into_iter().map(|session| with_completion(&st, session)).collect())
}

fn with_completion(st: &AppState, mut session: Session) -> Session {
    if session.status == "idle" {
        session.completion_seq = agent::completed_turn(&st.session_dir(&session.id).join("events.ndjson"))
            .map(|(seq, _)| seq);
    }
    session
}

#[tauri::command]
pub async fn session_create(
    st: St<'_>,
    workspace_id: String,
    engine: Option<String>,
    permission_mode: Option<String>,
    title: Option<String>,
) -> AppResult<Session> {
    let _lifecycle = crate::workspace_terminal::LIFECYCLE.lock().await;
    let engine = engine.unwrap_or_else(|| "claude".into());
    check_engine(&engine)?;
    let mode = permission_mode.as_deref();
    if let Some(mode) = mode {
        if engine == "codex" && !matches!(mode, "ask" | "auto" | "accept_edits" | "custom")
            || engine != "codex" && mode == "custom"
        {
            return Err(AppError::new("bad_mode", mode));
        }
    }
    let title = title.as_deref().map(str::trim).filter(|title| !title.is_empty());
    if title.is_some_and(|title| title.contains(['\r', '\n'])) {
        return Err(AppError::new("bad_title", "Session title must fit on one line"));
    }
    let (ws, s, preferred_effort) = {
        let db = st.db.lock();
        let ws = store::workspace_get(&db, &workspace_id)?;
        if ws.deleted_at.is_some() {
            return Err(AppError::new("workspace_deleted", "This workspace was deleted"));
        }
        let preferred_effort = store::reasoning_effort_preference(&db, &engine)?;
        let s = store::new_conversation_insert(&db, &workspace_id, &engine, mode, title)?;
        (ws, s, preferred_effort)
    };
    // Start the sidecar in the background so the tab opens at once. Commands to the
    // session wait on `starting` until the launch finishes (see agent::connect).
    let (tx, rx) = tokio::sync::watch::channel(None);
    st.starting.lock().insert(s.id.clone(), rx);
    let state: Arc<AppState> = st.inner().clone();
    let session = s.clone();
    tokio::spawn(async move {
        let _lifecycle = _lifecycle;
        let result = start_new_session(&state, &session, &ws, preferred_effort).await;
        match &result {
            Ok(()) => { state.starting.lock().remove(&session.id); }
            Err(e) => {
                state.emit("session:events", json!({"session_id": session.id, "events": [], "closed": true, "error": e}));
            }
        }
        let _ = tx.send(Some(result.map_err(|e| (e.code, e.message))));
        state.emit("workspace:changed", json!({"project_id": ws.project_id, "workspace_id": ws.id}));
    });
    Ok(s)
}

async fn start_new_session(st: &AppState, s: &Session, ws: &store::Workspace, preferred_effort: Option<String>) -> AppResult<()> {
    agent::spawn_new_sidecar(st, s, ws).await?;
    if let Some(effort) = preferred_effort {
        let command = json!({"cmd": "check_reasoning", "effort": effort});
        if agent::command_while_starting(st, &s.id, command).await.is_ok() {
            let db = st.db.lock();
            let session = store::session_get(&db, &s.id)?;
            store::session_set_reasoning_effort(&db, &s.id, Some(&effort), session.model.as_deref(), None, false)?;
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn session_open(st: St<'_>, id: String) -> AppResult<()> {
    let archived = {
        let db = st.db.lock();
        let session = store::session_get(&db, &id)?;
        store::workspace_get(&db, &session.workspace_id)?.deleted_at.is_some()
    };
    if archived {
        agent::open_saved_history(st.inner().clone(), id);
        return Ok(());
    }
    agent::open_view(st.inner().clone(), id);
    Ok(())
}

#[tauri::command]
pub fn session_close_view(st: St<'_>, id: String) {
    agent::close_view(&st, &id);
}

#[tauri::command]
pub fn session_ack_events(st: St<'_>, id: String, delivery_id: String, applied_seq: u64) {
    agent::ack_events(&st, &id, &delivery_id, applied_seq);
}

#[derive(Deserialize, serde::Serialize)]
pub struct ImageInput {
    media_type: String,
    data_b64: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    name: Option<String>,
}

#[derive(Deserialize, serde::Serialize)]
pub struct FileInput {
    name: String,
    data_b64: String,
}

#[tauri::command]
pub async fn session_prompt(
    st: St<'_>, id: String, text: String, images: Option<Vec<ImageInput>>, submission_id: Option<String>,
) -> AppResult<bool> {
    let images: Vec<Value> = images
        .unwrap_or_default()
        .into_iter()
        .map(|i| json!({"media_type": i.media_type, "data_b64": i.data_b64}))
        .collect();
    let session = store::session_get(&st.db.lock(), &id)?;
    let mut tracked = false;
    if session.engine == "codex" && (text.trim() != "/compact" || !images.is_empty()) {
        if let Some(submission_id) = submission_id {
            let command = json!({
                "cmd": "prompt_with_reasoning", "text": text, "images": images,
                "submission_id": submission_id, "reasoning_effort": session.reasoning_effort,
            });
            match agent::command(&st, &id, command).await {
                Ok(_) => tracked = true,
                Err(e) if e.code == "unknown_command" && session.reasoning_effort.is_none() => {},
                Err(e) if e.code == "unknown_command" => return Err(AppError::new(
                    "unsupported", "This session does not support reasoning levels. Select Default or reopen the agent session.",
                )),
                Err(e) => return Err(e),
            }
        }
    }
    if !tracked {
        let prompt = json!({"cmd": "prompt", "text": text, "images": images});
        if session.engine == "claude" {
            let mut command = prompt.clone();
            command["cmd"] = json!("claude_prompt_with_effort");
            command["reasoning_effort"] = json!(session.reasoning_effort);
            match agent::command(&st, &id, command).await {
                Ok(_) => {},
                Err(e) if e.code == "unknown_command" && session.reasoning_effort.is_none() => {
                    agent::command(&st, &id, prompt).await?;
                }
                Err(e) if e.code == "unknown_command" => return Err(AppError::new(
                    "unsupported", "Select Default or reopen the Claude session to use reasoning levels.",
                )),
                Err(e) => return Err(e),
            }
        } else {
            agent::command(&st, &id, prompt).await?;
        }
    }
    record_prompt_activity(&st, &id)?;
    Ok(tracked)
}

fn record_prompt_activity(st: &AppState, id: &str) -> AppResult<()> {
    let db = st.db.lock();
    let s = store::session_get(&db, id)?;
    store::session_touch(&db, id)?;
    store::session_set_pinned(&db, id, true)?;
    let ws = store::workspace_get(&db, &s.workspace_id)?;
    st.emit("workspace:changed", json!({"project_id": ws.project_id, "workspace_id": ws.id}));
    Ok(())
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum PromptQueueAction {
    Enqueue {
        message_id: String,
        text: String,
        images: Vec<ImageInput>,
        #[serde(default)]
        files: Vec<FileInput>,
    },
    Cancel { message_id: String },
    Retry { message_id: String },
    Edit { message_id: String, text: String, expected_text: String },
    Move { message_id: String, before_id: Option<String> },
    Steer {
        message_id: String,
        expected_turn_id: String,
        text: String,
        images: Vec<ImageInput>,
        #[serde(default)]
        files: Vec<FileInput>,
    },
    Resume,
}

#[tauri::command]
pub async fn session_prompt_queue(st: St<'_>, id: String, action: PromptQueueAction) -> AppResult<()> {
    let record_activity = matches!(&action, PromptQueueAction::Enqueue { .. } | PromptQueueAction::Retry { .. });
    let command = match action {
        PromptQueueAction::Enqueue { message_id, text, images, files } => {
            let session = store::session_get(&st.db.lock(), &id)?;
            let mut command = json!({
                "cmd": "queue_prompt", "id": message_id, "text": text,
                "images": images, "reasoning_effort": session.reasoning_effort,
            });
            if !files.is_empty() {
                command["cmd"] = json!("queue_prompt_with_files");
                command["files"] = json!(files);
            }
            command
        }
        PromptQueueAction::Cancel { message_id } => json!({"cmd": "cancel_queued_prompt", "id": message_id}),
        PromptQueueAction::Retry { message_id } => json!({"cmd": "retry_queued_prompt", "id": message_id}),
        PromptQueueAction::Edit { message_id, text, expected_text } => {
            json!({"cmd": "edit_queued_prompt", "id": message_id, "text": text, "expected_text": expected_text})
        },
        PromptQueueAction::Move { message_id, before_id } => {
            json!({"cmd": "move_queued_prompt", "id": message_id, "before_id": before_id})
        },
        PromptQueueAction::Steer { message_id, expected_turn_id, text, images, files } => {
            json!({"cmd": "steer_prompt", "id": message_id, "expected_turn_id": expected_turn_id,
                "text": text, "images": images, "files": files})
        },
        PromptQueueAction::Resume => json!({"cmd": "resume_prompt_queue"}),
    };
    let has_files = command["cmd"] == "queue_prompt_with_files";
    let needs_current_sidecar = matches!(command["cmd"].as_str(), Some("edit_queued_prompt" | "move_queued_prompt" | "steer_prompt"));
    agent::command(&st, &id, command).await.map_err(|error| {
        if needs_current_sidecar && matches!(error.code.as_str(), "unknown_command" | "invalid_command") {
            AppError::new("unsupported", "Restart the agent session to use these chat controls.")
        } else if has_files && error.code == "unknown_command" {
            AppError::new("unsupported", "Reopen the agent session to send file attachments.")
        } else {
            error
        }
    })?;
    if record_activity {
        record_prompt_activity(&st, &id)?;
    }
    Ok(())
}

#[tauri::command]
pub async fn session_image(st: St<'_>, id: String, attachment_id: String) -> AppResult<String> {
    read_session_image(&st, &id, &attachment_id).await
}

pub async fn read_session_image(st: &AppState, id: &str, attachment_id: &str) -> AppResult<String> {
    if attachment_id.len() != 32 || !attachment_id.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(AppError::new("invalid_attachment", "Invalid image attachment ID"));
    }
    let session = store::session_get(&st.db.lock(), id)?;
    let file = st.session_dir(&session.id).join("images").join(attachment_id);
    tokio::fs::read_to_string(file)
        .await
        .map_err(|_| AppError::new("image_unavailable", "Image unavailable"))
}

#[tauri::command]
pub async fn session_tool_content(
    st: St<'_>, id: String, content_id: String, bytes: u64, offset: u64,
) -> AppResult<tauri::ipc::Response> {
    let session = store::session_get(&st.db.lock(), &id)?;
    read_tool_content(&st.session_dir(&session.id), &content_id, bytes, offset)
        .await
        .map(tauri::ipc::Response::new)
}

async fn read_tool_content(
    session_dir: &Path, content_id: &str, bytes: u64, offset: u64,
) -> AppResult<Vec<u8>> {
    use tokio::io::{AsyncReadExt, AsyncSeekExt};

    const CHUNK_BYTES: u64 = 128 * 1024;
    const MAX_BYTES: u64 = 8 * 1024 * 1024;
    let unavailable = |_| AppError::new("tool_content_unavailable", "Tool result unavailable");

    if content_id.len() != 32 || !content_id.bytes().all(|b| b.is_ascii_hexdigit())
        || bytes > MAX_BYTES || offset >= bytes || offset % CHUNK_BYTES != 0
    {
        return Err(AppError::new("invalid_tool_content", "Invalid tool result reference"));
    }

    let missing = || AppError::new("tool_content_unavailable", "Tool result unavailable");
    let session_name = session_dir.file_name().ok_or_else(missing)?;
    let sessions_dir = session_dir.parent().ok_or_else(missing)?;
    let dir = tokio::fs::canonicalize(sessions_dir)
        .await.map_err(unavailable)?.join(session_name).join("tool-results");
    let path = dir.join(content_id);
    if tokio::fs::canonicalize(&path).await.map_err(unavailable)? != path
        || !tokio::fs::symlink_metadata(&path).await.map_err(unavailable)?.is_file()
    {
        return Err(missing());
    }
    let mut file = tokio::fs::File::open(path).await.map_err(unavailable)?;
    let metadata = file.metadata().await.map_err(unavailable)?;
    if !metadata.is_file() || metadata.len() != bytes {
        return Err(missing());
    }
    file.seek(std::io::SeekFrom::Start(offset)).await.map_err(unavailable)?;
    let mut chunk = vec![0; (bytes - offset).min(CHUNK_BYTES) as usize];
    file.read_exact(&mut chunk).await.map_err(unavailable)?;
    Ok(chunk)
}

#[tauri::command]
pub async fn session_attachment_available(st: St<'_>, id: String, attachment_id: String) -> AppResult<bool> {
    if attachment_id.len() != 32 || !attachment_id.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(AppError::new("invalid_attachment", "Invalid file attachment ID"));
    }
    let session = store::session_get(&st.db.lock(), &id)?;
    let path = st.session_dir(&session.id).join("files").join(attachment_id);
    let Ok(mut entries) = tokio::fs::read_dir(path).await else { return Ok(false) };
    let Ok(Some(entry)) = entries.next_entry().await else { return Ok(false) };
    Ok(entry.file_type().await.is_ok_and(|kind| kind.is_file())
        && tokio::fs::File::open(entry.path()).await.is_ok())
}

#[tauri::command]
pub async fn session_interrupt(st: St<'_>, id: String) -> AppResult<()> {
    agent::command(&st, &id, json!({"cmd": "interrupt"})).await.map(|_| ())
}

#[tauri::command]
pub async fn session_permission(st: St<'_>, id: String, request_id: String, decision: String, updated_input: Option<Value>) -> AppResult<()> {
    let mut cmd = json!({"cmd": "permission_response", "id": request_id, "decision": decision});
    if let Some(u) = updated_input {
        cmd["updated_input"] = u;
    }
    agent::command(&st, &id, cmd).await.map(|_| ())
}

/// đổi chế độ quyền; `bypass` cần xác nhận rõ.
#[tauri::command]
pub async fn session_set_permission_mode(st: St<'_>, id: String, mode: String, confirm_bypass: Option<bool>) -> AppResult<()> {
    if !MODES.contains(&mode.as_str())
        && !(mode == "custom" && store::session_get(&st.db.lock(), &id)?.engine == "codex")
    {
        return Err(AppError::new("bad_mode", mode));
    }
    if mode == "bypass" && !confirm_bypass.unwrap_or(false) {
        return Err(AppError::new("confirm_required", "Bypass all approvals mode requires confirmation"));
    }
    let command = json!({"cmd": "set_permission_mode", "mode": mode});
    if let Err(error) = agent::command(&st, &id, command.clone()).await {
        let outdated = matches!(mode.as_str(), "accept_edits" | "bypass" | "custom")
            && (error.message == "Choose Ask or Workspace write for Codex."
                || mode == "custom" && error.code == "bad_mode" && error.message == "invalid mode");
        if !outdated {
            return Err(error);
        }
        let session = store::session_get(&st.db.lock(), &id)?;
        if session.engine != "codex" {
            return Err(error);
        }
        if session.status != "idle" {
            return Err(AppError::new("agent_busy", "Wait for the Codex turn to finish before updating permissions."));
        }
        let terminal = session.hc_terminal.ok_or(error)?;
        let hc = st.hc()?;
        agent::command(&st, &id, json!({"cmd": "shutdown"})).await?;
        for _ in 0..25 {
            if !hc.get(&terminal).await.is_ok_and(|term| term.state == "live") {
                break;
            }
            tokio::time::sleep(std::time::Duration::from_millis(80)).await;
        }
        let resumed = session_resume(st.clone(), id.clone()).await?;
        if resumed.hc_terminal.as_deref() == Some(terminal.as_str()) {
            return Err(AppError::new("agent_restart", "Codex is still stopping. Try changing permissions again."));
        }
        agent::open_view(st.inner().clone(), id.clone());
        agent::command(&st, &id, command).await?;
    }
    store::session_confirm_permission_mode(&st.db.lock(), &id, &mode)
}

/// danh sách model engine hỗ trợ. Agent chạy từ bản app cũ không biết `list_models`.
#[tauri::command]
pub async fn session_list_models(st: St<'_>, id: String) -> AppResult<Value> {
    let session = store::session_get(&st.db.lock(), &id)?;
    let mut command = json!({"cmd": "list_models"});
    if session.engine == "claude" {
        command["reasoning_effort"] = json!(session.reasoning_effort);
    }
    match agent::command(&st, &id, command).await {
        Ok(v) => Ok(json!({
            "models": v.get("models").cloned().unwrap_or_else(|| json!([])),
            "current": v.get("current").cloned().unwrap_or(Value::Null),
            "default_model": v.get("default_model").cloned().unwrap_or(Value::Null),
            "default_reasoning_effort": v.get("default_reasoning_effort").cloned().unwrap_or(Value::Null),
            "context_window": v.get("context_window").cloned().unwrap_or(Value::Null),
        })),
        Err(e) if e.code == "unknown_command" => Err(AppError::new("unsupported", "Restart this session to switch models")),
        Err(e) => Err(e),
    }
}

#[tauri::command]
pub async fn session_side_question(st: St<'_>, id: String, question: String) -> AppResult<String> {
    let reply = agent::command(&st, &id, json!({"cmd": "side_question", "question": question}))
        .await.map_err(upgrade_session_command_error)?;
    reply["answer"].as_str().map(str::to_owned)
        .ok_or_else(|| AppError::new("empty_answer", "Claude did not return an answer. Try again."))
}

#[tauri::command]
pub async fn session_edit_prompt(st: St<'_>, id: String, before_seq: u64, text: String, edit_id: String) -> AppResult<()> {
    let session = store::session_get(&st.db.lock(), &id)?;
    agent::command(&st, &id, json!({
        "cmd": "edit_prompt", "id": edit_id, "before_seq": before_seq, "text": text,
        "reasoning_effort": session.reasoning_effort,
    })).await.map_err(upgrade_session_command_error)?;
    record_prompt_activity(&st, &id)?;
    Ok(())
}

#[tauri::command]
pub async fn session_fork(st: St<'_>, id: String, request_id: String, through_seq: Option<u64>) -> AppResult<Session> {
    let compact_id = request_id.replace('-', "");
    if request_id.len() != 36 || compact_id.len() != 32 || !compact_id.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Err(AppError::new("bad_request_id", "Invalid fork request ID."));
    }
    // Keep the same ID width as other sessions for the Unix socket path limit.
    let request_bytes = u128::from_str_radix(&compact_id, 16)
        .map_err(|_| AppError::new("bad_request_id", "Invalid fork request ID."))?;
    let fork_id = ulid::Ulid::from(request_bytes).to_string().to_lowercase();
    let _lifecycle = crate::workspace_terminal::LIFECYCLE.lock().await;
    let source = {
        let db = st.db.lock();
        let source = store::session_get(&db, &id)?;
        if source.engine != "claude" {
            return Err(AppError::new("unsupported", "Fork is only available for Claude."));
        }
        match store::session_get(&db, &fork_id) {
            Ok(fork) if fork.workspace_id == source.workspace_id && fork.engine == "claude" && fork.id != source.id => return Ok(fork),
            Ok(_) => return Err(AppError::new("bad_request_id", "That fork request ID is already in use.")),
            Err(error) if error.code == "not_found" => {}
            Err(error) => return Err(error),
        }
        if store::workspace_get(&db, &source.workspace_id)?.deleted_at.is_some() {
            return Err(AppError::new("workspace_deleted", "This workspace was deleted."));
        }
        source
    };
    let command = match through_seq {
        Some(seq) => json!({"cmd": "fork_session_at", "through_seq": seq}),
        None => json!({"cmd": "fork_session"}),
    };
    let reply = agent::command(&st, &id, command)
        .await.map_err(upgrade_session_command_error)?;
    let state = st.inner().clone();
    tokio::task::spawn_blocking(move || {
        let engine_id = reply["engine_session_id"].as_str()
            .ok_or_else(|| AppError::new("fork_failed", "Claude did not return a forked session. Try again."))?;
        super::history::save_claude_fork(
            &state, &source, &fork_id, engine_id, reply["model"].as_str().or(source.model.as_deref()),
            reply["permission_mode"].as_str().unwrap_or(&source.permission_mode),
        )
    }).await.map_err(|error| AppError::new("fork_failed", error.to_string()))?
}

fn upgrade_session_command_error(error: AppError) -> AppError {
    if error.code == "unknown_command" {
        AppError::new("unsupported", "Restart this session to use this command.")
    } else {
        error
    }
}

/// Slash command engine hỗ trợ (built-in + skill + custom command). Agent bản cũ không biết `list_commands`.
#[tauri::command]
pub async fn session_list_commands(st: St<'_>, id: String) -> AppResult<Value> {
    match agent::command(&st, &id, json!({"cmd": "list_commands"})).await {
        Ok(v) => Ok(json!({ "commands": v.get("commands").cloned().unwrap_or_else(|| json!([])) })),
        Err(e) if e.code == "unknown_command" => Err(AppError::new("unsupported", "Restart this session to load its commands")),
        Err(e) => Err(e),
    }
}

#[tauri::command]
pub async fn account_usage(st: St<'_>, provider: String) -> AppResult<Value> {
    if !matches!(provider.as_str(), "claude" | "codex") {
        return Err(AppError::new("bad_engine", provider));
    }
    agent::account_usage(&st, &provider).await
}

/// đổi model; chỉ ghi DB sau khi agent ack.
#[tauri::command]
pub async fn session_set_model(st: St<'_>, id: String, model: String) -> AppResult<()> {
    let model = model.trim().to_string();
    if model.is_empty() {
        return Err(AppError::new("bad_model", "Model must not be empty"));
    }
    agent::command(&st, &id, json!({"cmd": "set_model", "model": model})).await?;
    store::session_confirm_model(&st.db.lock(), &id, &model)
}

#[tauri::command]
pub async fn session_set_reasoning_effort(
    st: St<'_>, id: String, effort: Option<String>, model: Option<String>, previous: Option<String>, automatic: Option<bool>,
) -> AppResult<()> {
    let session = store::session_get(&st.db.lock(), &id)?;
    if !matches!(session.engine.as_str(), "codex" | "claude") || matches!(session.status.as_str(), "working" | "blocked") {
        return Err(AppError::new("reasoning_unavailable", "Reasoning levels can be changed between turns."));
    }
    if session.model.is_some() && session.model != model {
        return Err(AppError::new("reasoning_changed", "The model changed. Try again."));
    }
    if let Some(effort) = &effort {
        if effort.trim().is_empty() || (session.engine == "codex" && model.is_none()) {
            return Err(AppError::new("invalid_reasoning_effort", "Choose a reasoning level supported by the current model."));
        }
        agent::command(&st, &id, json!({"cmd": "check_reasoning", "model": model, "effort": effort})).await?;
    }
    store::session_set_reasoning_effort(&st.db.lock(), &id, effort.as_deref(), session.model.as_deref(), previous.as_deref(), !automatic.unwrap_or(false))
}

/// Resume: terminal đã kết thúc/mất → chạy lại sidecar, engine nạp lại transcript gốc; seq nối tiếp.
#[tauri::command]
pub async fn session_resume(st: St<'_>, id: String) -> AppResult<Session> {
    resume_session(&st, &id).await
}

pub async fn resume_session(st: &AppState, id: &str) -> AppResult<Session> {
    let _lifecycle = crate::workspace_terminal::LIFECYCLE.lock().await;
    let (s, ws) = {
        let db = st.db.lock();
        let s = store::session_get(&db, id)?;
        let ws = store::workspace_get(&db, &s.workspace_id)?;
        (s, ws)
    };
    let _session_lock = agent::lock_session_lifecycle(st, &s)?;
    if ws.deleted_at.is_some() {
        return Err(AppError::new("workspace_deleted", "This workspace was deleted"));
    }
    if !Path::new(&ws.work_dir).is_dir() {
        return Err(AppError::new("work_dir_missing", "The workspace working directory no longer exists"));
    }
    let terms = agent::session_terminals(st, &s).await?;
    if let Some(term) = live_session_terminal(&terms)? {
        if term.status.as_ref().and_then(|status| status.kind.as_deref()) == Some("metadata_write") {
            return Err(AppError::new("metadata_write", "Could not save session metadata. Check free space and storage permissions. Stop the agent, then try Resume again."));
        }
        if s.hc_terminal.as_deref() != Some(term.address.as_str()) {
            store::session_set_terminal(&st.db.lock(), id, Some(&term.address))?;
        }
        agent::wait_for_sidecar(st, id).await?;
        let current = st.hc()?.get(&term.address).await?;
        let db = st.db.lock();
        store::session_set_status(&db, id, agent::derive_status(&current))?;
        return store::session_get(&db, id);
    }
    if let Some(term) = terms.iter().find(|term| Some(term.address.as_str()) == s.hc_terminal.as_deref()) {
        let _ = st.hc()?.rm(&term.address).await;
    }
    agent::spawn_sidecar(st, &s, &ws).await?;
    agent::wait_for_sidecar(st, id).await?;
    {
        let db = st.db.lock();
        store::session_set_status(&db, id, "idle")?;
        store::session_set_pinned(&db, id, true)?;
    }
    st.emit("status:changed", json!({"session_id": id, "workspace_id": ws.id, "state": "idle"}));
    store::session_get(&st.db.lock(), id)
}

fn live_session_terminal(terms: &[crate::hc::Terminal]) -> AppResult<Option<&crate::hc::Terminal>> {
    let mut live = terms.iter().filter(|term| term.state == "live");
    let owner = live.next();
    if live.next().is_some() {
        return Err(AppError::new("session_conflict", "More than one agent terminal is running for this session."));
    }
    Ok(owner)
}

#[tauri::command]
pub async fn session_close(st: St<'_>, id: String) -> AppResult<()> {
    close_session(&st, &id).await
}

#[tauri::command]
pub async fn session_close_tab(st: St<'_>, id: String) -> AppResult<()> {
    close_session_tab(&st, &id).await
}

pub async fn close_session(st: &AppState, id: &str) -> AppResult<()> {
    close_session_inner(st, id, false).await
}

pub async fn close_session_tab(st: &AppState, id: &str) -> AppResult<()> {
    close_session_inner(st, id, true).await
}

async fn close_session_inner(st: &AppState, id: &str, stop_children: bool) -> AppResult<()> {
    let _lifecycle = crate::workspace_terminal::LIFECYCLE.lock().await;
    let id = id.to_string();
    let s = store::session_get(&st.db.lock(), &id)?;
    let ws = store::workspace_get(&st.db.lock(), &s.workspace_id)?;
    if ws.deleted_at.is_some() {
        agent::close_view(st, &id);
        return Ok(());
    }
    let _session_lock = agent::lock_session_lifecycle(st, &s)?;
    let discard = s.title.is_none();
    let terminal = stop_runtime(st, &s, None, stop_children).await?;
    agent::close_view(st, &id);
    if discard {
        if let (Some(address), Some(hc)) = (terminal.as_ref().or(s.hc_terminal.as_ref()), &st.hc) {
            let _ = hc.rm(address).await;
        }
        let _ = std::fs::remove_dir_all(st.session_dir(&id));
        st.db.lock().execute("DELETE FROM sessions WHERE id = ?1", [&id])?;
        st.emit("workspace:changed", json!({"project_id": ws.project_id, "workspace_id": ws.id}));
    }
    Ok(())
}

#[tauri::command]
pub async fn session_kill(st: St<'_>, id: String) -> AppResult<()> {
    let _lifecycle = crate::workspace_terminal::LIFECYCLE.lock().await;
    let s = store::session_get(&st.db.lock(), &id)?;
    let _session_lock = agent::lock_session_lifecycle(&st, &s)?;
    stop_session_runtime(&st, &s, None).await?;
    Ok(())
}

pub(crate) async fn stop_session_runtime(
    st: &AppState,
    session: &Session,
    expected: Option<(&str, Option<u64>)>,
) -> AppResult<Option<String>> {
    stop_runtime(st, session, expected, false).await
}

pub(crate) async fn stop_runtime(
    st: &AppState,
    session: &Session,
    expected: Option<(&str, Option<u64>)>,
    stop_children: bool,
) -> AppResult<Option<String>> {
    if st.hc.is_none() && session.hc_terminal.is_none() {
        return Ok(None);
    }
    let terms = agent::session_terminals(st, session).await?;
    let Some(owner) = live_session_terminal(&terms)? else { return Ok(None) };
    let hc = st.hc()?;
    let address = &owner.address;
    if expected.is_some_and(|identity| identity != (address.as_str(), owner.created_ms)) {
        return Err(AppError::new("process_changed", "This session has restarted. Refresh and try again."));
    }
    let children = stop_children.then(|| TerminalChildren::capture(owner));
    let dispatch = crate::orchestration::active_dispatch(&st.db.lock(), &session.id)?;
    let shutdown = agent::command(st, &session.id, json!({"cmd": "shutdown", "drain": true})).await;
    let graceful = shutdown.is_ok() || shutdown.as_ref().is_err_and(|error| error.code == "shutdown_unconfirmed");
    for forced in [false, true] {
        if forced || graceful {
            for _ in 0..if forced { 20 } else { 30 } {
                if !hc.get(address).await.is_ok_and(|term| term.state == "live") {
                    break;
                }
                tokio::time::sleep(std::time::Duration::from_millis(100)).await;
            }
        }
        let current_terms = agent::session_terminals(st, session).await?;
        let Some(current) = live_session_terminal(&current_terms)? else {
            store::session_set_status(&st.db.lock(), &session.id, "done")?;
            st.emit("status:changed", json!({"session_id": session.id, "workspace_id": session.workspace_id, "state": "done"}));
            crate::orchestration::ended_by_user(st, dispatch)?;
            if let Some(children) = children {
                children.stop_remaining().await?;
            }
            if let Err(error) = shutdown {
                return Err(AppError::new("shutdown_unconfirmed", format!(
                    "The agent terminal exited, but task cleanup could not be confirmed. {}", error.message
                )));
            }
            return Ok(Some(address.clone()));
        };
        if current.address != *address || current.created_ms != owner.created_ms {
            return Err(AppError::new("process_changed", "This session restarted while it was stopping."));
        }
        if !forced {
            if let Err(error) = hc.kill(address).await {
                if live_session_terminal(&agent::session_terminals(st, session).await?)?.is_some() {
                    return Err(error);
                }
            }
        }
    }
    Err(AppError::new("agent_stopping", "Could not confirm that the agent stopped. Try again shortly."))
}

#[tauri::command]
pub fn session_set_pinned(st: St<'_>, id: String, pinned: bool) -> AppResult<()> {
    store::session_set_pinned(&st.db.lock(), &id, pinned)
}

#[tauri::command]
pub fn session_get(st: St<'_>, id: String) -> AppResult<Session> {
    let session = store::session_get(&st.db.lock(), &id)?;
    Ok(with_completion(&st, session))
}

#[cfg(test)]
mod tool_content_tests {
    use super::read_tool_content;

    #[tokio::test]
    async fn tool_content_reads_bounded_chunks_from_its_own_session() {
        let root = tempfile::tempdir().unwrap();
        let first = root.path().join("first");
        let second = root.path().join("second");
        let id = "00112233445566778899aabbccddeeff";
        let file = first.join("tool-results").join(id);
        let data = vec![b'a'; 128 * 1024 + 3];
        let bytes = data.len() as u64;
        std::fs::create_dir_all(file.parent().unwrap()).unwrap();
        std::fs::create_dir_all(second.join("tool-results")).unwrap();
        std::fs::write(&file, data).unwrap();

        assert_eq!(read_tool_content(&first, id, bytes, 0).await.unwrap().len(), 128 * 1024);
        assert_eq!(read_tool_content(&first, id, bytes, 128 * 1024).await.unwrap(), b"aaa");
        assert!(read_tool_content(&first, id, bytes, 1).await.is_err());
        assert!(read_tool_content(&first, id, bytes + 1, 0).await.is_err());
        assert!(read_tool_content(&first, "../events.ndjson", bytes, 0).await.is_err());
        assert!(read_tool_content(&second, id, bytes, 0).await.is_err());

        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(&file, second.join("tool-results").join(id)).unwrap();
            assert!(read_tool_content(&second, id, bytes, 0).await.is_err());
            let linked = root.path().join("linked-session");
            std::os::unix::fs::symlink(&first, &linked).unwrap();
            assert!(read_tool_content(&linked, id, bytes, 0).await.is_err());
        }
        std::fs::remove_file(&file).unwrap();
        assert!(read_tool_content(&first, id, bytes, 128 * 1024).await.is_err());
    }
}
