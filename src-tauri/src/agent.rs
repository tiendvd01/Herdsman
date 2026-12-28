//! Quản lý session: chạy sidecar qua hc, kết nối socket, đẩy event lên UI, đồng bộ trạng thái.
use crate::claude_history;
use crate::diagnostics::{record, BridgeEvent};
use crate::error::{AppError, AppResult};
use crate::hc::Terminal;
use crate::state::AppState;
use crate::store::{self, IndexItem, Session};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::time::SystemTime;
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::net::UnixStream;

#[path = "runtime_contract.rs"]
pub(crate) mod runtime_contract;
use runtime_contract::{event_disposition, proto, safe_integer, valid_command, valid_reply, Event};
const HISTORY_BATCH_EVENTS: usize = 100;
const HISTORY_BATCH_BYTES: usize = 8 * 1024 * 1024;
const MAX_COMMAND_BYTES: usize = 32 * 1024 * 1024;
const MAX_SOCKET_FRAME_BYTES: usize = 16 * 1024 * 1024;
const GUI_ACK_TIMEOUT: Duration = Duration::from_secs(5);
static NEXT_DELIVERY: AtomicU64 = AtomicU64::new(1);

/// Returns whether the metadata was recovered, and whether the provider changed since the last start.
fn prepare_session_storage(st: &AppState, s: &Session, fresh: bool) -> AppResult<(bool, bool)> {
    let dir = st.session_dir(&s.id);
    // Skills and servers may have been chosen for another provider by a start that failed.
    let chosen = dir.join("skills-provider");
    let claude = s.engine == "claude";
    let changed = crate::session_metadata::follow_switch(&dir, s)?
        || (claude && std::fs::read_to_string(&chosen).is_ok_and(|provider| provider != s.provider_id));
    if claude && (fresh || changed) {
        std::fs::create_dir_all(&dir)?;
        std::fs::write(&chosen, &s.provider_id)?;
    }
    let recovered = crate::session_metadata::prepare(&dir, &s.engine, &s.provider_id, s.engine_session_id.as_deref(), s.engine_since_seq, fresh)?;
    let startup_error = dir.join("metadata-startup-error");
    match std::fs::remove_file(&startup_error) {
        Ok(()) => {}
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(_) => return Err(AppError::new("metadata_write", "Could not clear the previous metadata error. Check storage access and try Resume again.")),
    }
    Ok((recovered, changed))
}

pub async fn spawn_sidecar(st: &AppState, s: &Session) -> AppResult<Terminal> {
    match UnixStream::connect(st.sock_path(&s.id)).await {
        Ok(_) => return Err(AppError::new("session_busy", "A running agent still owns this thread. Try again shortly.")),
        Err(error) if matches!(error.kind(), std::io::ErrorKind::NotFound | std::io::ErrorKind::ConnectionRefused) => {}
        Err(error) => return Err(error.into()),
    }
    let (recovered, changed) = prepare_session_storage(st, s, false)?;
    let mut warnings = Vec::new();
    if s.engine == "claude" {
        // Skills and servers are chosen again with the folder of the new provider.
        warnings = if changed { crate::project_skills::prepare(st, s).await } else { crate::project_skills::prepare_missing(st, s).await };
    }
    spawn_with_skills(st, s, warnings, false, recovered, changed).await
}

pub async fn spawn_new_sidecar(st: &AppState, s: &Session) -> AppResult<Terminal> {
    let (recovered, changed) = prepare_session_storage(st, s, true)?;
    let mut warnings = Vec::new();
    if s.engine == "claude" {
        warnings = crate::project_skills::prepare(st, s).await;
    }
    spawn_with_skills(st, s, warnings, true, recovered, changed).await
}

async fn spawn_with_skills(
    st: &AppState, s: &Session, mut warnings: Vec<String>, fresh: bool, recovered: bool, changed: bool,
) -> AppResult<Terminal> {
    // The settings of an earlier start must not reach this one.
    let _ = std::fs::remove_file(crate::providers::launch_path(&st.session_dir(&s.id)));
    let hc = st.hc()?;
    let node = st
        .node
        .as_ref()
        .ok_or_else(|| AppError::new("node_missing", "Node.js not found; cannot run herdsman-agent"))?;
    let mut argv: Vec<String> = vec![
        node.to_string_lossy().into(),
        st.sidecar.to_string_lossy().into(),
        "--session".into(),
        s.id.clone(),
        "--cwd".into(),
        s.work_dir.clone(),
        "--engine".into(),
        s.engine.clone(),
        "--provider-id".into(),
        s.provider_id.clone(),
        "--permission-mode".into(),
        s.permission_mode.clone(),
        "--data-dir".into(),
        st.data_dir.to_string_lossy().into(),
    ];
    if !fresh {
        argv.push("--resume".into());
    }
    if recovered {
        argv.push("--metadata-recovered".into());
    }
    if s.side_of.is_some() {
        argv.push("--side-chat".into());
    }
    // hc starts the sidecar with the hc server's environment, not ours, so pass the login shell PATH.
    if let Ok(path) = std::env::var("PATH") {
        argv.extend(["--path".into(), path]);
    }
    let launch = crate::providers::launch(st, &s.provider_id).await?;
    if let Some(binary) = &launch.binary {
        argv.extend(["--binary".into(), binary.to_string_lossy().into()]);
    }
    if s.engine == "codex" {
        if let Some(model) = &s.model {
            argv.extend(["--model".into(), model.clone()]);
        }
    }
    if let ("claude", Some(model)) = (s.engine.as_str(), &s.model) {
        argv.extend(["--model".into(), model.clone()]);
        if s.engine_session_id.is_none() {
            argv.push("--inherited-model".into());
        }
    }
    if launch.compact_ahead {
        argv.push("--compact-ahead".into());
    }
    if s.engine == "claude" {
        // A session that switched to Claude has no MCP servers chosen for it yet.
        let choose = fresh || changed || (!s.earlier_threads.is_empty() && s.engine_session_id.is_none());
        warnings.extend(crate::mcp::prepare_launch(st, s, choose));
        let plugin = crate::project_skills::plugin_path(&st.session_dir(&s.id));
        if plugin.is_dir() {
            argv.extend(["--project-skills-plugin".into(), plugin.to_string_lossy().into()]);
        }
        let mcp = crate::mcp::launch_path(&st.session_dir(&s.id));
        if mcp.is_file() {
            argv.extend(["--mcp-servers-file".into(), mcp.to_string_lossy().into()]);
        }
        let denied = crate::mcp::denied_path(&st.session_dir(&s.id));
        if denied.is_file() {
            argv.extend(["--mcp-denied-file".into(), denied.to_string_lossy().into()]);
        }
        if !warnings.is_empty() {
            argv.extend(["--project-skills-warning".into(), warnings.join("\n")]);
        }
    }
    if matches!(s.engine.as_str(), "claude" | "codex") {
        match crate::herdsman_mcp::prepare_session(st, &s.id) {
            Ok(()) => {
                argv.push("--herdsman-mcp".into());
                if !crate::orchestration::is_worker(&st.db.lock(), &s.id, s.branch.as_deref())? {
                    argv.push("--conductor".into());
                }
            }
            Err(error) => eprintln!("Could not attach the Herdsman MCP for session {}: {error}", s.id),
        }
    }
    let labels = [
        ("herdsman.app", "1".to_string()),
        ("herdsman.kind", "session".to_string()),
        ("herdsman.project", s.project_id.clone()),
        ("herdsman.session", s.id.clone()),
        ("herdsman.engine", s.engine.clone()),
    ];
    let name = format!("hs-{}", s.id);
    let started = async {
        if let Some(file) = crate::providers::write_launch(&st.session_dir(&s.id), &launch)? {
            argv.extend(["--provider-file".into(), file.to_string_lossy().into()]);
        }
        hc.run_named(&argv, &s.work_dir, &labels, Some(&name)).await
    }.await;
    let term = match started {
        Ok(term) => term,
        Err(error) => {
            // The sidecar never started, so nobody will delete the files with secrets that it was meant to read.
            let _ = std::fs::remove_file(crate::mcp::launch_path(&st.session_dir(&s.id)));
            let _ = std::fs::remove_file(crate::providers::launch_path(&st.session_dir(&s.id)));
            return Err(error);
        }
    };
    store::session_set_terminal(&st.db.lock(), &s.id, Some(&term.address))?;
    st.terminals.lock().insert(term.address.clone(), term.clone());
    Ok(term)
}

async fn connect(st: &AppState, sid: &str, attempts: u32) -> AppResult<UnixStream> {
    let path = st.sock_path(sid);
    let startup_error = st.session_dir(sid).join("metadata-startup-error");
    let mut last = String::new();
    for _ in 0..attempts {
        match UnixStream::connect(&path).await {
            Ok(s) => return Ok(s),
            Err(e) => last = e.to_string(),
        }
        if let Ok(message) = tokio::fs::read_to_string(&startup_error).await {
            if !message.is_empty() {
                return Err(AppError::new("metadata_startup", message));
            }
        }
        tokio::time::sleep(Duration::from_millis(200)).await;
    }
    let terminal = store::session_get(&st.db.lock(), sid).ok().and_then(|session| session.hc_terminal);
    if let (Some(hc), Some(address)) = (&st.hc, terminal) {
        // The sidecar may be unable to write even the error marker when storage is full.
        if hc.get(&address).await.is_ok_and(|term| term.exit_code == Some(74)) {
            return Err(AppError::new("metadata_startup", "Could not read or save thread metadata. Check storage access and free space, then try Resume again."));
        }
    }
    Err(AppError::new("sidecar_unreachable", format!("Could not connect to the agent: {last}")))
}

/// Gửi một lệnh tới sidecar (kết nối riêng, chờ phản hồi có cùng `req`).
pub async fn command(st: &AppState, sid: &str, cmd: Value) -> AppResult<Value> {
    let session = store::session_get(&st.db.lock(), sid)?;
    // An agent that has ended, or sleeps, has no socket: say so at once instead of trying for five seconds.
    let stream = if session.status == "done" {
        UnixStream::connect(st.sock_path(sid)).await.map_err(|error| {
            if asleep_in_log(&st.session_dir(sid).join("events.ndjson")) {
                AppError::new("agent_asleep", "The agent is asleep. A message wakes it.")
            } else {
                AppError::new("sidecar_unreachable", format!("Could not connect to the agent: {error}"))
            }
        })?
    } else {
        connect(st, sid, 25).await?
    };
    send_command(stream, sid, &session.provider_id, cmd).await
}

pub(crate) async fn wait_for_sidecar(st: &AppState, sid: &str) -> AppResult<()> {
    let answer = async {
        let provider = store::session_get(&st.db.lock(), sid)?.provider_id;
        let (reader, mut writer) = connect(st, sid, 25).await?.into_split();
        exchange_agent_hello(&mut BufReader::new(reader), &mut writer, sid, &provider).await
    }.await;
    if answer.is_err() {
        // A sidecar that cannot be loaded does not delete the secrets that it was meant to read.
        let _ = std::fs::remove_file(crate::providers::launch_path(&st.session_dir(sid)));
    }
    answer.map(|_| ())
}

pub fn lock_session_lifecycle(st: &AppState, session: &Session) -> AppResult<File> {
    std::fs::create_dir_all(st.data_dir.join("session-locks"))?;
    let lock = File::options().read(true).write(true).create(true).truncate(false)
        .open(st.lock_path(&session.id))?;
    match lock.try_lock() {
        Ok(()) => Ok(lock),
        Err(std::fs::TryLockError::WouldBlock) => Err(AppError::new(
            "session_busy", "The thread is already starting or stopping. Try again shortly.",
        )),
        Err(std::fs::TryLockError::Error(error)) => Err(error.into()),
    }
}

pub async fn session_terminals(st: &AppState, session: &Session) -> AppResult<Vec<Terminal>> {
    st.hc()?.list(&[
        ("herdsman.app", "1"),
        ("herdsman.kind", "session"),
        ("herdsman.session", &session.id),
    ], true).await
}

async fn read_socket_frame(
    reader: &mut (impl tokio::io::AsyncBufRead + Unpin),
    frame: &mut Vec<u8>,
) -> AppResult<bool> {
    frame.clear();
    let bytes = reader
        .take((MAX_SOCKET_FRAME_BYTES + 1) as u64)
        .read_until(b'\n', frame)
        .await?;
    if frame.last() == Some(&b'\n') {
        return Ok(true);
    }
    if bytes > MAX_SOCKET_FRAME_BYTES {
        return Err(AppError::new("agent_frame_too_large", "The agent sent a message that exceeds the supported size."));
    }
    // A connection can be dropped partway through a frame. Replay recovers it.
    Ok(false)
}

fn invalid_frame() -> AppError {
    AppError::new("agent_frame_invalid", "The agent sent an invalid message. Reconnect or restart the agent.")
}

fn protocol_mismatch() -> AppError {
    AppError::new("proto_mismatch", "The agent uses an unsupported protocol version. Resume the thread with the current Herdsman version.")
}

fn unsupported_event() -> AppError {
    AppError::new("agent_event_unsupported", "This thread contains an unsupported required update. Update Herdsman to continue.")
}

fn reply_error(reply: &Value) -> AppError {
    let code = reply["code"].as_str().unwrap_or("agent_error");
    if code == "proto_mismatch" {
        return protocol_mismatch();
    }
    AppError::new(code, reply["message"].as_str().unwrap_or(code))
}

/// `provider` is the one of the session in the database. An agent of another account takes no commands.
async fn exchange_agent_hello(
    reader: &mut (impl tokio::io::AsyncBufRead + Unpin),
    writer: &mut (impl tokio::io::AsyncWrite + Unpin),
    sid: &str,
    provider: &str,
) -> AppResult<Value> {
    let mut frame = Vec::new();
    let hello = json!({"cmd": "hello", "proto": proto(), "req": 0});
    let exchange = async {
        writer.write_all(format!("{hello}\n").as_bytes()).await?;
        if !read_socket_frame(reader, &mut frame).await? {
            return Err(AppError::new("sidecar_closed", "The agent closed the connection before confirming its version."));
        }
        let reply: Value = serde_json::from_slice(&frame).map_err(|_| invalid_frame())?;
        if !valid_reply(&reply) || safe_integer(&reply["req"]) != Some(0) {
            return Err(invalid_frame());
        }
        if reply["type"] == "error" {
            return Err(reply_error(&reply));
        }
        if reply["type"] != "hello" {
            return Err(invalid_frame());
        }
        if safe_integer(&reply["proto"]) != Some(proto()) {
            return Err(protocol_mismatch());
        }
        if reply["session_id"] != sid {
            return Err(AppError::new("agent_session_mismatch", "The agent belongs to a different thread. Reconnect to the original thread."));
        }
        // A sidecar from before providers names only its engine.
        if reply["provider_id"].as_str().or(reply["engine"].as_str()).is_some_and(|owner| owner != provider) {
            return Err(AppError::new("provider_other", "The agent of this thread runs with another account. Resume the thread to start it with the right one."));
        }
        Ok(reply)
    };
    tokio::time::timeout(Duration::from_secs(5), exchange)
        .await
        .map_err(|_| AppError::new("timeout", "The agent did not confirm its protocol version."))?
}

async fn send_command(stream: UnixStream, sid: &str, provider: &str, mut cmd: Value) -> AppResult<Value> {
    let timeout_seconds = if cmd["cmd"] == "edit_prompt" { 120 } else { 15 };
    let (r, mut w) = stream.into_split();
    let mut reader = BufReader::new(r);
    let expected_reply = match cmd["cmd"].as_str() {
        Some("list_models") => "models",
        Some("list_commands") => "commands",
        Some("fork_session" | "fork_session_at") => "forked",
        Some("read_subagent_output") => "subagent_output",
        Some("list_background_tasks") => "background_tasks",
        _ => "ack",
    };
    cmd["req"] = json!(1);
    if !valid_command(&cmd) {
        return Err(AppError::new("invalid_command", "The agent command has invalid fields."));
    }
    let mut frame = serde_json::to_vec(&cmd)?;
    if frame.len() > MAX_COMMAND_BYTES {
        return Err(AppError::new("agent_command_too_large", "The message is too large. Reduce its text or attachments and try again."));
    }
    frame.push(b'\n');
    drop(cmd);
    let wait = async {
        exchange_agent_hello(&mut reader, &mut w, sid, provider).await?;
        w.write_all(&frame).await?;
        frame = Vec::new();
        if !read_socket_frame(&mut reader, &mut frame).await? {
            return Err(AppError::new("sidecar_closed", "The agent closed the connection."));
        }
        let reply: Value = serde_json::from_slice(&frame).map_err(|_| invalid_frame())?;
        if safe_integer(&reply["req"]) != Some(1) || !valid_reply(&reply) {
            return Err(invalid_frame());
        }
        if reply["type"] == "error" {
            return Err(reply_error(&reply));
        }
        if reply["type"] != expected_reply {
            return Err(invalid_frame());
        }
        Ok(reply)
    };
    tokio::time::timeout(Duration::from_secs(timeout_seconds), wait)
        .await
        .map_err(|_| AppError::new("timeout", "The agent is not responding"))?
}

/// Mở luồng hiển thị: phát lại toàn bộ event log rồi stream trực tiếp, gom batch ~30 ms.
pub fn open_view(st: Arc<AppState>, sid: String) {
    close_view(&st, &sid);
    let st2 = st.clone();
    let sid2 = sid.clone();
    let mut views = st.views.lock();
    let task = tokio::spawn(async move {
        if let Err(e) = run_view(st2.clone(), &sid2).await {
            let error = if matches!(e.code.as_str(), "metadata_startup" | "hc_missing") {
                emit_saved_history(&st2, &sid2).await.err().unwrap_or(e)
            } else if matches!(e.code.as_str(), "proto_mismatch" | "agent_session_mismatch" | "provider_other") {
                match emit_saved_history(&st2, &sid2).await {
                    Err(error) if error.code == "view_replaced" => error,
                    _ => e,
                }
            } else { e };
            if error.code != "view_replaced" {
                st2.emit("session:events", json!({"session_id": sid2, "events": [], "closed": true, "error": error}));
            }
        }
        let mut views = st2.views.lock();
        if views.get(&sid2).is_some_and(|handle| handle.id() == tokio::task::id()) {
            views.remove(&sid2);
        }
    });
    views.insert(sid, task.abort_handle());
}

pub fn close_view(st: &AppState, sid: &str) {
    if let Some(h) = st.views.lock().remove(sid) {
        h.abort();
    }
    st.deliveries.lock().remove(sid);
}

pub fn open_saved_history(st: Arc<AppState>, sid: String) {
    close_view(&st, &sid);
    let state = st.clone();
    let id = sid.clone();
    let task = tokio::spawn(async move {
        match emit_saved_history(&state, &id).await {
            Ok(()) => state.emit("session:events", json!({"session_id": id, "events": [], "closed": true})),
            Err(error) if error.code != "view_replaced" => {
                state.emit("session:events", json!({"session_id": id, "events": [], "closed": true, "error": error}));
            }
            Err(_) => {}
        }
    });
    st.views.lock().insert(sid, task.abort_handle());
}

pub fn ack_events(st: &AppState, sid: &str, token: &str, applied_seq: u64) {
    let mut deliveries = st.deliveries.lock();
    if deliveries.get(sid).is_some_and(|(pending, _)| pending == token) {
        if let Some((_, ack)) = deliveries.remove(sid) {
            let _ = ack.send(applied_seq);
        }
    }
}

// Also removes the pending acknowledgement when its delivery future is cancelled.
struct PendingDelivery<'a> {
    st: &'a AppState,
    sid: &'a str,
    token: String,
}

impl Drop for PendingDelivery<'_> {
    fn drop(&mut self) {
        let mut deliveries = self.st.deliveries.lock();
        if deliveries.get(self.sid).is_some_and(|(token, _)| token == &self.token) {
            deliveries.remove(self.sid);
        }
    }
}

async fn deliver_events(
    st: &AppState,
    sid: &str,
    events: &[Value],
    stalled: Option<&tokio::sync::Notify>,
) -> AppResult<u64> {
    let token = NEXT_DELIVERY.fetch_add(1, Ordering::Relaxed).to_string();
    let (send, mut ack) = tokio::sync::oneshot::channel();
    let delivery = PendingDelivery { st, sid, token };
    st.deliveries.lock().insert(sid.to_string(), (delivery.token.clone(), send));
    st.emit("session:events", json!({"session_id": sid, "events": events, "delivery_id": delivery.token}));
    if let Some(stalled) = stalled {
        // Disconnect the socket on timeout. Keep this single batch pending until
        // the GUI returns, so retries cannot enqueue more batches into the webview.
        match tokio::time::timeout(GUI_ACK_TIMEOUT, &mut ack).await {
            Ok(result) => return result.map_err(|_| AppError::new("view_replaced", "The thread view was replaced.")),
            Err(_) => stalled.notify_one(),
        }
    }
    ack.await.map_err(|_| AppError::new("view_replaced", "The thread view was replaced."))
}

// A stopped agent has no socket. The transcript is still available on disk.
pub(crate) async fn emit_saved_history(st: &AppState, sid: &str) -> AppResult<()> {
    read_saved_history(&st.session_dir(sid).join("events.ndjson"), |events| async move {
        let last = events.last().and_then(|event| safe_integer(&event["seq"])).unwrap_or(0);
        if deliver_events(st, sid, &events, None).await? < last {
            return Err(history_gap());
        }
        Ok(())
    }).await
}

async fn read_saved_history<F>(
    path: &Path,
    mut emit: impl FnMut(Vec<Value>) -> F,
) -> AppResult<()>
where
    F: std::future::Future<Output = AppResult<()>>,
{
    let read_error = |_| AppError::new("eventlog_read", "Could not read thread history. Check storage access and try again.");
    let file = match tokio::fs::File::open(path).await {
        Ok(file) => file,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(error) => return Err(read_error(error)),
    };
    let mut reader = BufReader::new(file);
    let mut line = Vec::new();
    let mut events = Vec::new();
    let mut batch_bytes = 0;
    let mut offset = 0;
    let mut last_seq = 0;
    let result = loop {
        line.clear();
        let mut bounded = (&mut reader).take((HISTORY_BATCH_BYTES + 1) as u64);
        let bytes = match bounded.read_until(b'\n', &mut line).await {
            Ok(0) => break Ok(()),
            Ok(bytes) => bytes,
            Err(error) => break Err(read_error(error)),
        };
        let start = offset;
        offset += bytes;
        let terminated = line.last() == Some(&b'\n');
        if bytes > HISTORY_BATCH_BYTES && !terminated {
            break Err(AppError::new("eventlog_record_too_large", format!("Thread history record at byte {start} exceeds the supported size.")));
        }
        if line.iter().all(u8::is_ascii_whitespace) {
            continue;
        }
        let corrupt = || AppError::new("eventlog_corrupt", format!("Thread history contains a damaged record at byte {start}. History may be incomplete."));
        let mut event = match serde_json::from_slice::<Value>(&line) {
            Ok(event) => event,
            Err(error) if !terminated && error.is_eof() => break Ok(()),
            Err(_) => break Err(corrupt()),
        };
        let Some(seq) = safe_integer(&event["seq"]).filter(|seq| *seq > last_seq) else {
            break Err(corrupt());
        };
        if seq != last_seq + 1 {
            break Err(history_gap());
        }
        match event_disposition(&event) {
            Event::Invalid => break Err(corrupt()),
            Event::Unsupported => break Err(unsupported_event()),
            Event::Known | Event::Optional => {},
        }
        last_seq = seq;
        if event["type"] == "permission_request" {
            event = json!({"type": "history_checkpoint", "seq": seq, "ts": event["ts"]});
        }
        if events.len() == HISTORY_BATCH_EVENTS || batch_bytes + bytes > HISTORY_BATCH_BYTES {
            if !events.is_empty() {
                emit(std::mem::take(&mut events)).await?;
            }
            batch_bytes = 0;
        }
        events.push(event);
        batch_bytes += bytes;
    };
    if !events.is_empty() {
        emit(events).await?;
    }
    result
}

fn history_gap() -> AppError {
    AppError::new("eventlog_gap", "Some conversation events are missing. Synchronizing from saved history.")
}

async fn run_view(st: Arc<AppState>, sid: &str) -> AppResult<()> {
    let mut cursor = 0;
    let session_dir = st.session_dir(sid);
    loop {
        let stream = match connect(&st, sid, 5).await {
            Ok(stream) => stream,
            Err(error) if error.code == "sidecar_unreachable" => {
                if crate::folder_terminal::LIFECYCLE.try_lock().is_err() {
                    // The session can be changing its agent. Its view goes on with the next one.
                    tokio::time::sleep(Duration::from_millis(250)).await;
                    continue;
                }
                st.hc()?;
                let session = store::session_get(&st.db.lock(), sid)?;
                if let Ok(terminals) = session_terminals(&st, &session).await {
                    if !terminals.iter().any(|term| term.state == "live") {
                        let terminal = terminals.iter()
                            .find(|term| Some(term.address.as_str()) == session.hc_terminal.as_deref());
                        let (state, kind, changed) = {
                            let db = st.db.lock();
                            let current = store::session_get(&db, sid)?;
                            if current.hc_terminal != session.hc_terminal {
                                continue;
                            }
                            let (state, kind) = reconciled_session_status(&st, &current, terminal);
                            let changed = store::session_set_status(&db, sid, state)?;
                            (state, kind, changed)
                        };
                        if changed || kind == Some("stopped_by_restart") {
                            st.emit("status:changed", json!({"session_id": sid, "project_id": session.project_id, "state": state, "kind": kind}));
                        }
                        record(&session_dir, BridgeEvent::ReadingSavedHistory, cursor);
                        emit_saved_history(&st, sid).await?;
                        st.emit("session:events", json!({"session_id": sid, "events": [], "closed": true}));
                        return Ok(());
                    }
                }
                record(&session_dir, BridgeEvent::Reconnecting, cursor);
                st.emit("session:events", json!({"session_id": sid, "events": [], "clear_streaming": true, "sync_error": "Reconnecting to the agent…"}));
                tokio::time::sleep(Duration::from_secs(2)).await;
                continue;
            }
            Err(error) => return Err(error),
        };
        record(&session_dir, BridgeEvent::Connected, cursor);
        let delay = match stream_view(&st, sid, stream, &mut cursor).await {
            Ok(()) => 250,
            Err(error) if matches!(error.code.as_str(), "eventlog_gap" | "eventlog_read" | "eventlog_corrupt") => {
                record(&session_dir, BridgeEvent::RestoringHistory, cursor);
                st.emit("session:events", json!({"session_id": sid, "events": [], "sync_error": error.message}));
                2000
            }
            Err(error) => return Err(error),
        };
        record(&session_dir, BridgeEvent::Reconnecting, cursor);
        st.emit("session:events", json!({"session_id": sid, "events": [], "clear_streaming": true}));
        tokio::time::sleep(Duration::from_millis(delay)).await;
    }
}

async fn stream_view(st: &AppState, sid: &str, stream: UnixStream, cursor: &mut u64) -> AppResult<()> {
    let from_seq = *cursor;
    let provider = store::session_get(&st.db.lock(), sid)?.provider_id;
    let stalled = tokio::sync::Notify::new();
    let (tx, mut rx) = tokio::sync::mpsc::channel::<(Value, usize)>(1);
    let read = async move {
        let (r, mut w) = stream.into_split();
        let mut reader = BufReader::new(r);
        let mut frame = Vec::new();
        let hello = exchange_agent_hello(&mut reader, &mut w, sid, &provider).await?;
        st.emit("session:info", json!({"session_id": sid, "info": hello}));
        w.write_all(format!("{}\n", json!({"cmd": "subscribe", "from_seq": from_seq})).as_bytes()).await?;
        while read_socket_frame(&mut reader, &mut frame).await? {
            let event: Value = serde_json::from_slice(&frame).map_err(|_| invalid_frame())?;
            if event["type"] == "live" {
                if !valid_reply(&event) {
                    return Err(invalid_frame());
                }
            } else if event["type"] == "error" && event.get("seq").is_none() {
                if !valid_reply(&event) {
                    return Err(invalid_frame());
                }
                return Err(reply_error(&event));
            } else {
                match event_disposition(&event) {
                    Event::Known | Event::Optional => {},
                    Event::Unsupported => return Err(unsupported_event()),
                    Event::Invalid => return Err(invalid_frame()),
                }
            }
            if tx.send((event, frame.len())).await.is_err() {
                break;
            }
        }
        Ok(())
    };
    let read_connection = async {
        // Cancelling the reader drops the sender and both stream halves.
        let result = tokio::select! {
            _ = stalled.notified() => Ok(()),
            result = read => result,
        };
        Ok::<_, AppError>(result)
    };

    let batch = async {
        let mut next = rx.recv().await;
        while let Some((first, mut bytes)) = next.take() {
            let mut events = vec![first];
            let deadline = tokio::time::sleep(Duration::from_millis(30));
            tokio::pin!(deadline);
            while events.len() < HISTORY_BATCH_EVENTS && bytes < HISTORY_BATCH_BYTES {
                let item = tokio::select! {
                    _ = &mut deadline => break,
                    item = rx.recv() => item,
                };
                let Some((event, size)) = item else { break };
                if bytes + size > HISTORY_BATCH_BYTES {
                    next = Some((event, size));
                    break;
                }
                bytes += size;
                events.push(event);
            }
            let (last, reached_live, gap) = contiguous_events(&mut events, *cursor);
            if !events.is_empty() {
                let applied = deliver_events(st, sid, &events, Some(&stalled)).await?;
                *cursor = applied.min(last);
                if applied < last {
                    events.retain(|event| safe_integer(&event["seq"]).is_none_or(|seq| seq <= applied));
                    persist_events(st, sid, &events);
                    return Err(history_gap());
                }
                persist_events(st, sid, &events);
            }
            if gap {
                return Err(history_gap());
            }
            if reached_live {
                st.emit("session:events", json!({"session_id": sid, "events": [], "synced": true}));
            }
            if next.is_none() {
                next = rx.recv().await;
            }
        }
        Ok::<(), AppError>(())
    };
    let (read_result, ()) = tokio::try_join!(read_connection, batch)?;
    match read_result {
        Err(error) if matches!(error.code.as_str(), "io" | "sidecar_closed") => Ok(()),
        result => result,
    }
}

// Keep only the prefix safe to apply. The live marker can also reveal a missing tail.
fn contiguous_events(events: &mut Vec<Value>, mut cursor: u64) -> (u64, bool, bool) {
    let mut reached_live = false;
    let mut gap = false;
    events.retain(|event| {
        if gap {
            return false;
        }
        if event["type"] == "live" {
            gap = safe_integer(&event["last_seq"]) != Some(cursor);
            reached_live = !gap;
            return false;
        }
        if event["seq"].is_null() {
            return true;
        }
        match safe_integer(&event["seq"]) {
            Some(seq) if seq <= cursor && seq > 0 => false,
            Some(seq) if seq == cursor + 1 => {
                cursor = seq;
                true
            }
            _ => {
                gap = true;
                false
            }
        }
    });
    (cursor, reached_live, gap)
}

/// Ghi lại những gì cần bền vững từ event: trạng thái, id engine, chỉ mục tìm kiếm, last_seen_seq.
fn persist_events(st: &AppState, sid: &str, events: &[Value]) {
    // Text deltas carry no seq and arrive many times a second: nothing below saves them.
    if events.iter().all(|ev| safe_integer(&ev["seq"]).is_none()) {
        return;
    }
    let db = st.db.lock();
    let Ok(session) = store::session_get(&db, sid) else { return };
    let terminal_stopped_by_restart = session.hc_terminal.as_ref().is_some_and(|address| {
        st.terminals.lock().get(address).is_some_and(stopped_by_restart)
    });
    let mut max_seq = session.last_seen_seq;
    let mut items: Vec<(i64, String, String)> = Vec::new();
    let mut rewinds = Vec::new();
    let mut agent = crate::usage::Agent::of(&session);
    for ev in events {
        let seq = safe_integer(&ev["seq"]).unwrap_or(0) as i64;
        max_seq = max_seq.max(seq);
        // Event đã thấy (phát lại khi mở lại view) không được ghi đè trạng thái hiện tại.
        let fresh = seq > session.last_seen_seq;
        if fresh {
            if let Err(error) = crate::usage::record(&db, &session, &mut agent, seq, ev) {
                eprintln!("Could not record the usage of session {sid}: {error}");
            }
        }
        // What an earlier agent said about itself is not true for the present one.
        let present = seq > session.engine_since_seq;
        match if fresh { ev.get("type").and_then(|t| t.as_str()).unwrap_or("") } else { "" } {
            "engine_session" | "model_fallback" | "model_changed" | "permission_mode_changed" if !present => {}
            // Saved statuses describe the agent before hc stopped its terminal.
            "status" if !terminal_stopped_by_restart => {
                let state = ev.get("state").and_then(|s| s.as_str()).unwrap_or("idle");
                let kind = ev.get("kind").cloned().unwrap_or(Value::Null);
                let completed = kind.as_str() == Some("turn_complete");
                if store::session_set_status(&db, sid, state).unwrap_or(false) || completed {
                    let mut status = json!({"session_id": sid, "project_id": session.project_id, "state": state, "kind": kind});
                    if completed {
                        if let Some((seq, ts)) = completed_turn_before(&st.session_dir(sid).join("events.ndjson"), Some(seq as u64)) {
                            status["completion_seq"] = json!(seq);
                            status["completion_ts"] = json!(ts);
                        }
                    }
                    st.emit("status:changed", status);
                }
            }
            "engine_session" => {
                if let Some(id) = ev.get("engine_session_id").and_then(|s| s.as_str()) {
                    let _ = store::session_set_field(&db, sid, "engine_session_id", Some(id));
                }
                if let Some(m) = ev.get("model").and_then(|s| s.as_str()) {
                    let _ = store::session_set_field(&db, sid, "model", Some(m));
                }
            }
            "model_fallback" => {
                let _ = store::session_set_field(&db, sid, "model", None);
            }
            "model_changed" => {
                if let Some(m) = ev.get("model").and_then(|s| s.as_str()) {
                    let _ = store::session_set_field(&db, sid, "model", Some(m));
                }
            }
            "permission_mode_changed" => {
                if let Some(m) = ev.get("mode").and_then(|s| s.as_str()) {
                    let _ = store::session_set_field(&db, sid, "permission_mode", Some(m));
                }
            }
            _ => {}
        }
        if seq > session.indexed_seq {
            if ev["type"] == "history_rewind" {
                if let Some(before) = safe_integer(&ev["before_seq"]).map(|value| value as i64) {
                    items.retain(|(indexed, _, _)| *indexed < before);
                    rewinds.push((before, seq));
                }
            }
            if let Some((role, text)) = index_text(ev) {
                items.push((seq, role, text));
            }
        }
    }
    if !items.is_empty() || !rewinds.is_empty() {
        let idx: Vec<IndexItem> = items
            .iter()
            .map(|(seq, role, text)| IndexItem { session_id: sid, project_id: &session.project_id, seq: *seq, role, text })
            .collect();
        let _ = store::index_messages_after_rewind(&db, &idx, sid, max_seq, &rewinds);
    }
    let _ = store::session_set_seen(&db, sid, max_seq);
}

/// Nội dung đưa vào chỉ mục tìm kiếm cho một event.
pub fn index_text(ev: &Value) -> Option<(String, String)> {
    match ev.get("type").and_then(|t| t.as_str())? {
        "user_message" => Some(("user".into(), ev.get("text")?.as_str()?.to_string())),
        "assistant_message" => {
            let text = ev
                .get("blocks")?
                .as_array()?
                .iter()
                .filter(|b| b.get("kind").and_then(|k| k.as_str()) == Some("text"))
                .filter_map(|b| b.get("text").and_then(|t| t.as_str()))
                .collect::<Vec<_>>()
                .join("\n");
            (!text.is_empty()).then(|| ("assistant".into(), text))
        }
        "tool_use" => {
            let tool = ev.get("tool")?.as_str()?;
            let input = ev.get("input")?;
            let detail = ["command", "file_path", "pattern", "description", "prompt"]
                .iter()
                .find_map(|k| input.get(*k).and_then(|v| v.as_str()))
                .unwrap_or("");
            Some(("tool".into(), format!("{tool} {detail}")))
        }
        _ => None,
    }
}

fn refresh_session_titles(st: &AppState, untitled: &mut HashMap<PathBuf, SystemTime>) -> AppResult<()> {
    let sessions = store::session_all(&st.db.lock())?;
    let mut checked = HashSet::new();
    let mut changed = false;

    for session in sessions {
        // Claude's title of a side chat is the one of the conversation that it copied.
        if session.side_of.is_some() || (session.title.is_some() && !session.title_from_prompt) {
            continue;
        }
        // Read persisted titles even when the session view is closed.
        let meta = std::fs::read(st.session_dir(&session.id).join("meta.json"))
            .ok()
            .and_then(|bytes| serde_json::from_slice::<Value>(&bytes).ok());
        let title = meta.as_ref().and_then(|meta| meta["session_title"].as_str())
            .map(str::trim)
            .filter(|title| !title.is_empty())
            .map(str::to_owned);
        let title = title.or_else(|| {
            if session.engine != "claude" {
                return None;
            }
            let projects = claude_history::projects_of(&st.db.lock(), &session.provider_id)?;
            let id = session.engine_session_id.as_deref()
                .or_else(|| meta.as_ref()?["engine_session_id"].as_str())?;
            let path = claude_history::session_path(&projects, id)?;
            checked.insert(path.clone());
            let modified = path.metadata().and_then(|file| file.modified()).ok()?;
            if untitled.get(&path) == Some(&modified) {
                return None;
            }
            let title = claude_history::session_title(&path);
            if title.is_none() {
                untitled.insert(path, modified);
            }
            title
        });
        let Some(title) = title else { continue };
        changed |= store::session_set_agent_title(&st.db.lock(), &session.id, &title)?;
    }

    untitled.retain(|path, _| checked.contains(path));
    if changed {
        st.emit("sessions:changed", json!({}));
    }
    Ok(())
}

pub async fn watch_session_titles(st: Arc<AppState>) {
    let mut untitled = HashMap::new();
    loop {
        let st = st.clone();
        let result = tokio::task::spawn_blocking(move || {
            if let Err(error) = refresh_session_titles(&st, &mut untitled) {
                eprintln!("Could not refresh conversation titles: {}", error.message);
            }
            untitled
        }).await;
        let Ok(checked) = result else { return };
        untitled = checked;
        tokio::time::sleep(Duration::from_secs(5)).await;
    }
}

/// Index bù cho những session chưa được index hết (đọc event log trên đĩa).
pub fn backfill_index(st: &AppState) {
    let sessions = match store::session_all(&st.db.lock()) {
        Ok(s) => s,
        Err(_) => return,
    };
    for s in sessions {
        backfill_session_index(st, &s);
    }
}

pub(crate) fn backfill_session_index(st: &AppState, session: &Session) {
    let path = st.session_dir(&session.id).join("events.ndjson");
    let Ok(text) = std::fs::read_to_string(&path) else { return };
    let events: Vec<Value> = text
        .lines()
        .filter(|line| !line.trim().is_empty())
        .scan(0, |cursor, line| {
            let event: Value = serde_json::from_str(line).ok()?;
            let seq = safe_integer(&event["seq"])?;
            if seq != *cursor + 1 || !matches!(event_disposition(&event), Event::Known | Event::Optional) {
                return None;
            }
            *cursor = seq;
            Some((seq, event))
        })
        .filter_map(|(seq, event)| ((seq as i64) > session.indexed_seq).then_some(event))
        .collect();
    if !events.is_empty() {
        persist_events(st, &session.id, &events);
    }
}

// ───────────────────────────── Theo dõi hc ─────────────────────────────

pub(crate) fn derive_status(t: &Terminal) -> &'static str {
    if t.state == "live" {
        match t.status.as_ref().map(|s| s.state.as_str()) {
            Some("working") => "working",
            Some("blocked") => "blocked",
            Some("done") => "done",
            Some("error") => "error",
            _ => "idle",
        }
    } else if t.exit_code == Some(0) || t.reason.as_deref() == Some("killed") {
        "done"
    } else {
        "error"
    }
}

fn reconciled_session_status<'a>(
    st: &AppState,
    session: &Session,
    terminal: Option<&'a Terminal>,
) -> (&'static str, Option<&'a str>) {
    let kind = match terminal {
        Some(t) if stopped_by_restart(t) => "stopped_by_restart",
        Some(t) => {
            let state = derive_status(t);
            let kind = t.status.as_ref().and_then(|status| status.kind.as_deref());
            // hc can lose the kind once the terminal has ended.
            if state == "done" && kind.is_none() && asleep_in_log(&st.session_dir(&session.id).join("events.ndjson")) {
                return (state, Some("asleep"));
            }
            return (state, kind);
        }
        None if session.status == "done" => return ("done", None),
        None if session.hc_terminal.is_none() || session.status == "error" => return ("error", None),
        None => "lost",
    };
    if completed_turn(&st.session_dir(&session.id).join("events.ndjson")).is_some() {
        ("done", None)
    } else {
        ("error", Some(kind))
    }
}

fn stopped_by_restart(t: &Terminal) -> bool {
    t.state != "live" && t.reason.as_deref() == Some("stopped_by_restart")
}

// Some hc versions omit the kind on idle statuses. Read the latest turn from the
// sidecar log, starting at the tail so long conversations usually cost one read.
pub(crate) fn completed_turn(log: &Path) -> Option<(u64, i64)> {
    completed_turn_before(log, None)
}

pub(crate) fn last_seq(log: &Path) -> i64 {
    read_log_tail(log, |events, _| {
        for event in events {
            if let Some(seq) = safe_integer(&event["seq"]) {
                return Some(seq as i64);
            }
        }
        None
    }).unwrap_or(0)
}

pub(crate) fn last_user_message_at(log: &Path) -> Option<i64> {
    read_log_tail(log, |events, _| {
        for event in events {
            if event["type"] == "user_message" {
                return event["ts"].as_i64();
            }
        }
        None
    })
}

pub(crate) fn last_turn_completed_at(log: &Path) -> Option<i64> {
    read_turn_completion(log, None, true).map(|(_, ts)| ts)
}

/// When the present turn started, moved on by the time it waited for the user, so that the conversation and the row count the same.
pub(crate) fn working_since(log: &Path) -> Option<i64> {
    read_log_tail(log, |events, whole| {
        let mut since: Option<i64> = None;
        let mut waited = 0;
        for event in events {
            // The wait for a background command ended when the turn after it started.
            if event["waiting"] == true && since.is_some() {
                return Some(since.map(|ts| ts + waited));
            }
            match (event["type"].as_str(), event["state"].as_str()) {
                (Some("status"), Some(state @ ("working" | "blocked"))) => {
                    let Some(ts) = event["ts"].as_i64() else { continue };
                    if state == "blocked" {
                        waited += since.map_or(0, |later| later - ts);
                    }
                    since = Some(ts);
                }
                (Some("status" | "turn_end"), _) => return Some(since.map(|ts| ts + waited)),
                _ => {}
            }
        }
        whole.then_some(since.map(|ts| ts + waited))
    }).flatten()
}

fn last_status(log: &Path) -> Option<Value> {
    read_log_tail(log, |mut events, _| (&mut events).find(|event| event["type"] == "status"))
}

/// Whether the agent ended because Herdsman put it to sleep: its last status is `done` of kind `asleep`.
pub(crate) fn asleep_in_log(log: &Path) -> bool {
    last_status(log).is_some_and(|status| status["state"] == "done" && status["kind"] == "asleep")
}

/// Whether the turn of a `working` agent is over and only its background commands go on.
pub(crate) fn waiting_in_log(log: &Path) -> bool {
    last_status(log).is_some_and(|status| status["waiting"] == true)
}

/// Whether an agent that goes on working has just asked something. hc leaves out the kind of a working agent.
fn has_asked(log: &Path) -> bool {
    last_status(log).is_some_and(|status| status["state"] == "working" && status["kind"] == "question")
}

fn completed_turn_before(log: &Path, before_seq: Option<u64>) -> Option<(u64, i64)> {
    read_turn_completion(log, before_seq, false)
}

fn read_turn_completion(log: &Path, before_seq: Option<u64>, skip_incomplete: bool) -> Option<(u64, i64)> {
    read_log_tail(log, |events, _| {
        for event in events {
            if before_seq.is_some_and(|before| safe_integer(&event["seq"]).is_some_and(|seq| seq >= before)) {
                continue;
            }
            match event["type"].as_str() {
                Some("turn_end") if event["interrupted"] != true && event["is_error"] != true => {
                    return Some(safe_integer(&event["seq"]).zip(event["ts"].as_i64()));
                }
                Some("turn_end" | "user_message" | "session_started") if !skip_incomplete => return Some(None),
                _ => {}
            }
        }
        None
    }).flatten()
}

/// The permission requests and questions a blocked session still waits on, oldest first.
pub(crate) fn pending_requests(log: &Path) -> Vec<Value> {
    let mut requests = read_log_tail(log, |events, whole| {
        let (mut open, mut resolved) = (Vec::new(), Vec::new());
        for event in events {
            match event["type"].as_str() {
                Some("permission_resolved") => resolved.push(event["id"].clone()),
                Some("permission_request") if !resolved.contains(&event["id"]) => open.push(event),
                // The sidecar leaves `blocked` only when every request is closed.
                Some("status") if event["state"] != "blocked" => return Some(open),
                _ => {}
            }
        }
        whole.then_some(open)
    }).unwrap_or_default();
    requests.reverse();
    requests
}

/// Read a session log from its end, newest event first, in growing tails until `find` returns a value.
/// `find` starts over on each tail and learns whether that tail is the whole log.
fn read_log_tail<T>(log: &Path, mut find: impl FnMut(&mut dyn Iterator<Item = Value>, bool) -> Option<T>) -> Option<T> {
    let mut read_tail = || -> std::io::Result<Option<T>> {
        let mut file = File::open(log)?;
        let end = file.metadata()?.len();
        let mut size = 8192;
        loop {
            let start = end.saturating_sub(size);
            file.seek(SeekFrom::Start(start))?;
            let mut bytes = vec![0; (end - start) as usize];
            file.read_exact(&mut bytes)?;
            let lines = if start == 0 {
                &bytes[..]
            } else {
                bytes.iter().position(|byte| *byte == b'\n').map_or(&[][..], |i| &bytes[i + 1..])
            };
            let mut events = lines.rsplit(|byte| *byte == b'\n').filter_map(|line| serde_json::from_slice(line).ok());
            let found = find(&mut events, start == 0);
            if found.is_some() || start == 0 {
                return Ok(found);
            }
            size = size.saturating_mul(2);
        }
    };
    read_tail().ok().flatten()
}

fn reconcile(st: &AppState, t: &Terminal) {
    match t.label("herdsman.kind") {
        Some("session") => {
            let Some(sid) = t.label("herdsman.session") else { return };
            let db = st.db.lock();
            let Ok(s) = store::session_get(&db, sid) else { return };
            if s.hc_terminal.as_deref() != Some(t.address.as_str()) {
                // terminal cũ của session (trước lần resume): bỏ qua
                if s.hc_terminal.is_some() {
                    return;
                }
                let _ = store::session_set_terminal(&db, sid, Some(&t.address));
            }
            let (state, mut kind) = reconciled_session_status(st, &s, Some(t));
            let _ = store::session_set_status(&db, sid, state);
            let worker_exited = t.state == "finished" && crate::orchestration::worker_exited(&db, sid).unwrap_or_else(|error| {
                eprintln!("Could not record worker exit: {error}");
                false
            });
            drop(db);
            if worker_exited {
                st.emit("orchestration:changed", json!({}));
            }
            // Each app instance has its own frontend, even when they share the database.
            let log = st.session_dir(sid).join("events.ndjson");
            let completion = if state == "idle" || kind == Some("turn_complete") {
                completed_turn(&log)
            } else {
                None
            };
            if state == "working" && kind.is_none() && has_asked(&log) {
                kind = Some("question");
            }
            if completion.is_some() && kind.is_none() {
                kind = Some("turn_complete");
            }
            let mut event = json!({"session_id": sid, "project_id": s.project_id, "state": state, "kind": kind});
            if let Some((seq, ts)) = completion {
                event["completion"] = json!({"seq": seq, "ts": ts, "title": s.title});
            }
            st.emit("status:changed", event);
        }
        _ => {}
    }
    st.emit("agents:changed", json!({"terminal": t.address}));
}

/// Restore the session state when hc no longer has its terminal.
fn mark_lost(st: &AppState, known: &HashMap<String, Terminal>) {
    let db = st.db.lock();
    let Ok(all) = store::session_all(&db) else { return };
    for s in all {
        if s.hc_terminal.as_ref().is_some_and(|t| !known.contains_key(t)) && !matches!(s.status.as_str(), "done" | "error") {
            let (state, kind) = reconciled_session_status(st, &s, None);
            if store::session_set_status(&db, &s.id, state).unwrap_or(false) {
                st.emit("status:changed", json!({"session_id": s.id, "project_id": s.project_id, "state": state, "kind": kind}));
            }
        }
    }
}

/// Vòng theo dõi `hc events`: snapshot ban đầu (khôi phục khi mở app) rồi từng thay đổi. Tự nối lại.
pub async fn watch_hc(st: Arc<AppState>) {
    let Some(hc) = st.hc.clone() else {
        st.emit("hc:connection", json!({"connected": false, "error": "hc_missing"}));
        return;
    };
    if let Ok(v) = hc.version().await {
        *st.hc_version.lock() = Some(v);
    }
    let started = std::time::Instant::now();
    let mut first = true;
    loop {
        let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel::<(String, Option<String>, Value)>();
        let hc2 = hc.clone();
        let follower = tokio::spawn(async move {
            let _ = hc2
                .follow_events(("herdsman.app", "1"), |ty, term, params| {
                    let _ = tx.send((ty.to_string(), term.map(|s| s.to_string()), params.clone()));
                })
                .await;
        });
        while let Some((ty, term, params)) = rx.recv().await {
            if ty == "snapshot" {
                st.hc_connected.store(true, Ordering::SeqCst);
                st.emit("hc:connection", json!({"connected": true, "version": *st.hc_version.lock()}));
                let terms: Vec<Terminal> = serde_json::from_value(params.get("terminals").cloned().unwrap_or(json!([]))).unwrap_or_default();
                let map: HashMap<String, Terminal> = terms.into_iter().map(|t| (t.address.clone(), t)).collect();
                *st.terminals.lock() = map.clone();
                for t in map.values() {
                    reconcile(&st, t);
                }
                mark_lost(&st, &map);
                st.wake.notify_one();
                if first {
                    first = false;
                    eprintln!("[herdsman] restored state from hc in {} ms", started.elapsed().as_millis());
                }
                continue;
            }
            let Some(addr) = term else { continue };
            if ty == "removed" {
                let removed = st.terminals.lock().remove(&addr);
                if let Some(t) = removed.filter(|t| t.label("herdsman.kind") == Some("terminal")) {
                    st.emit("terminals:changed", json!({"folder": t.label("herdsman.folder")}));
                }
                st.emit("agents:changed", json!({"terminal": addr}));
                continue;
            }
            if ty == "output" || ty == "foreground" || ty == "title" {
                continue;
            }
            if let Ok(t) = hc.get(&addr).await {
                let previous = st.terminals.lock().insert(addr.clone(), t.clone());
                if let Some(failure) = crate::project_actions::failed_setup(previous.as_ref(), &t) {
                    st.emit("setup:failed", failure);
                }
                if t.label("herdsman.kind") == Some("terminal") && matches!(ty.as_str(), "created" | "finished" | "lost" | "restarted" | "labels") {
                    st.emit("terminals:changed", json!({"folder": t.label("herdsman.folder")}));
                }
                reconcile(&st, &t);
                st.wake.notify_one();
            }
        }
        let _ = follower.await;
        st.hc_connected.store(false, Ordering::SeqCst);
        st.emit("hc:connection", json!({"connected": false}));
        tokio::time::sleep(Duration::from_secs(2)).await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn socket_frame_limit_counts_bytes_and_allows_a_split_utf8_character() {
        let mut input = vec![b'x'; MAX_SOCKET_FRAME_BYTES - 2];
        input.extend_from_slice("é\n".as_bytes());
        input.resize(input.len() + MAX_SOCKET_FRAME_BYTES + 1, b'x');
        let mut reader = BufReader::with_capacity(8191, input.as_slice());
        let mut frame = Vec::new();
        assert!(read_socket_frame(&mut reader, &mut frame).await.unwrap());
        assert_eq!(frame.len(), MAX_SOCKET_FRAME_BYTES + 1);
        assert!(std::str::from_utf8(&frame).is_ok());
        assert_eq!(
            read_socket_frame(&mut reader, &mut frame).await.unwrap_err().code,
            "agent_frame_too_large"
        );
        assert_eq!(frame.len(), MAX_SOCKET_FRAME_BYTES + 1);
    }

    #[tokio::test]
    async fn oversized_command_is_rejected_before_sending_any_bytes() {
        let (bridge, mut peer) = UnixStream::pair().unwrap();
        let message = json!({"cmd": "prompt", "text": "x".repeat(MAX_COMMAND_BYTES)});
        assert_eq!(
            send_command(bridge, "test", "claude", message).await.unwrap_err().code,
            "agent_command_too_large"
        );
        assert_eq!(peer.read(&mut [0; 1]).await.unwrap(), 0);
    }

    #[tokio::test]
    async fn command_waits_for_version_and_session_identity() {
        let owner = |provider: Option<&str>, engine: Option<&str>| json!({"provider_id": provider, "engine": engine});
        for (version, sid, account, expected) in [
            (proto(), "test", owner(None, None), None),
            (proto() + 1, "test", owner(None, None), Some("proto_mismatch")),
            (proto(), "other", owner(None, None), Some("agent_session_mismatch")),
            (proto(), "test", owner(Some("personal"), Some("claude")), None),
            // An agent of another account, such as one that the version before started with the default account.
            (proto(), "test", owner(Some("claude"), Some("claude")), Some("provider_other")),
            (proto(), "test", owner(None, Some("claude")), Some("provider_other")),
        ] {
            let (bridge, peer) = UnixStream::pair().unwrap();
            let server = async {
                let (read, mut write) = peer.into_split();
                let mut commands = BufReader::new(read).lines();
                let hello: Value = serde_json::from_str(&commands.next_line().await.unwrap().unwrap()).unwrap();
                assert_eq!(hello, json!({"cmd": "hello", "proto": proto(), "req": 0}));
                let mut reply = json!({"type": "hello", "proto": version, "req": 0, "last_seq": 0, "session_id": sid});
                for (key, value) in account.as_object().unwrap().iter().filter(|(_, value)| !value.is_null()) {
                    reply[key] = value.clone();
                }
                write.write_all(format!("{reply}\n").as_bytes()).await.unwrap();
                let next = commands.next_line().await.unwrap();
                if expected.is_none() {
                    let command: Value = serde_json::from_str(&next.unwrap()).unwrap();
                    assert_eq!(command, json!({"cmd": "interrupt", "req": 1}));
                    write.write_all(b"{\"type\":\"ack\",\"req\":1}\n").await.unwrap();
                } else {
                    assert_eq!(next, None);
                }
            };
            let client = send_command(bridge, "test", "personal", json!({"cmd": "interrupt"}));
            let (result, ()) = tokio::time::timeout(Duration::from_secs(3), async { tokio::join!(client, server) }).await.unwrap();
            assert_eq!(result.err().as_ref().map(|error| error.code.as_str()), expected);
        }
    }

    #[tokio::test]
    async fn command_accepts_background_task_list() {
        let (bridge, peer) = UnixStream::pair().unwrap();
        let server = async {
            let (read, mut write) = peer.into_split();
            let mut commands = BufReader::new(read).lines();
            commands.next_line().await.unwrap().unwrap();
            let hello = json!({"type": "hello", "proto": proto(), "req": 0, "last_seq": 0, "session_id": "test"});
            write.write_all(format!("{hello}\n").as_bytes()).await.unwrap();
            let command: Value = serde_json::from_str(&commands.next_line().await.unwrap().unwrap()).unwrap();
            assert_eq!(command["cmd"], "list_background_tasks");
            let reply = json!({"type": "background_tasks", "req": 1, "tasks": [{"id": "process", "label": "Run checks", "item_id": "shell"}]});
            write.write_all(format!("{reply}\n").as_bytes()).await.unwrap();
        };
        let (result, ()) = tokio::join!(send_command(bridge, "test", "codex", json!({"cmd": "list_background_tasks"})), server);
        assert_eq!(result.unwrap()["tasks"][0]["item_id"], "shell");
    }

    #[tokio::test]
    async fn slow_gui_disconnects_and_replay_uses_the_acknowledged_cursor() {
        let dir = tempfile::tempdir().unwrap();
        let (delivery_tx, mut delivery_rx) = tokio::sync::mpsc::unbounded_channel();
        // The view compares the provider of the agent with the one of the session.
        let db = store::open_memory().unwrap();
        let project = store::project_add(&db, "demo", dir.path().to_str().unwrap()).unwrap();
        store::insert_session_with_id(&db, "test", &store::Folder::project(&project), "echo", "ask", None, None).unwrap();
        let st = AppState::new(
            Box::new(move |event, payload| {
                if event == "session:events" {
                    delivery_tx.send(payload).unwrap();
                }
            }),
            db,
            dir.path().into(),
            None,
            None,
            dir.path().join("sidecar"),
        );
        let (bridge, peer) = UnixStream::pair().unwrap();
        let mut cursor = 0;
        let check = async {
            let (read, mut write) = peer.into_split();
            let mut commands = BufReader::new(read).lines();
            let hello: Value = serde_json::from_str(&commands.next_line().await.unwrap().unwrap()).unwrap();
            assert_eq!(hello, json!({"cmd": "hello", "proto": proto(), "req": 0}));
            write.write_all(b"{\"type\":\"hello\",\"proto\":1,\"req\":0,\"last_seq\":0,\"session_id\":\"test\"}\n").await.unwrap();
            assert_eq!(commands.next_line().await.unwrap().unwrap(), r#"{"cmd":"subscribe","from_seq":0}"#);
            write.write_all(b"{\"type\":\"status\",\"state\":\"working\",\"ts\":1,\"seq\":1}\n").await.unwrap();
            let first = delivery_rx.recv().await.unwrap();
            write.write_all(b"{\"type\":\"status\",\"state\":\"working\",\"ts\":1,\"seq\":2}\n").await.unwrap();
            ack_events(&st, "another-session", first["delivery_id"].as_str().unwrap(), 1);
            ack_events(&st, "test", "old-delivery", 99);
            // EOF occurs without a GUI acknowledgement. The GUI has only one batch.
            assert!(commands.next_line().await.unwrap().is_none());
            assert!(delivery_rx.try_recv().is_err());
            ack_events(&st, "test", first["delivery_id"].as_str().unwrap(), 1);
            let second = delivery_rx.recv().await.unwrap();
            assert_eq!(second["events"][0]["seq"], 2);
            ack_events(&st, "test", second["delivery_id"].as_str().unwrap(), 2);
        };
        let (result, ()) = tokio::time::timeout(
            Duration::from_secs(10),
            async { tokio::join!(stream_view(&st, "test", bridge, &mut cursor), check) },
        ).await.unwrap();
        result.unwrap();
        assert_eq!(cursor, 2);

        for (frames, expected_from, delivered_seq, applied_seq, expected_error) in [
            (
                "{\"type\":\"status\",\"state\":\"working\",\"ts\":1,\"seq\":3}\n",
                2, 3, 2, Some("eventlog_gap"),
            ),
            (
                "{\"type\":\"status\",\"state\":\"working\",\"ts\":1,\"seq\":3}\n{\"type\":\"status\",\"state\":\"working\",\"ts\":1,\"seq\":5}\n",
                2, 3, 3, Some("eventlog_gap"),
            ),
            (
                "{\"type\":\"status\",\"state\":\"working\",\"ts\":1,\"seq\":3}\n{\"type\":\"status\",\"state\":\"working\",\"ts\":1,\"seq\":4}\n{\"type\":\"live\",\"last_seq\":5}\n",
                3, 4, 4, Some("eventlog_gap"),
            ),
            (
                "{\"type\":\"status\",\"state\":\"working\",\"ts\":1,\"seq\":5}\n{\"type\":\"live\",\"last_seq\":5}\n",
                4, 5, 5, None,
            ),
            (
                "{\"type\":\"future_activity\",\"ts\":1,\"seq\":6.0}\n{\"type\":\"assistant_message\",\"blocks\":[null],\"ts\":2,\"seq\":7}\n",
                5, 6, 6, Some("agent_frame_invalid"),
            ),
            (
                "{\"type\":\"status\",\"state\":\"idle\",\"ts\":1,\"seq\":7}\n{\"type\":\"future_activity\",\"required\":true,\"ts\":1,\"seq\":8}\n",
                6, 7, 7, Some("agent_event_unsupported"),
            ),
        ] {
            let (bridge, peer) = UnixStream::pair().unwrap();
            let check_reconnect = async {
                let (read, mut write) = peer.into_split();
                let mut commands = BufReader::new(read).lines();
                commands.next_line().await.unwrap().unwrap();
                write.write_all(b"{\"type\":\"hello\",\"proto\":1,\"req\":0,\"last_seq\":5,\"session_id\":\"test\"}\n").await.unwrap();
                let subscribe: Value = serde_json::from_str(&commands.next_line().await.unwrap().unwrap()).unwrap();
                assert_eq!(subscribe["from_seq"], expected_from);
                write.write_all(frames.as_bytes()).await.unwrap();
                let replay = delivery_rx.recv().await.unwrap();
                let delivered = replay["events"].as_array().unwrap();
                assert_eq!(delivered.len(), 1);
                assert_eq!(safe_integer(&delivered[0]["seq"]), Some(delivered_seq));
                ack_events(&st, "test", replay["delivery_id"].as_str().unwrap(), applied_seq);
            };
            let (result, ()) = tokio::time::timeout(
                Duration::from_secs(5),
                async { tokio::join!(stream_view(&st, "test", bridge, &mut cursor), check_reconnect) },
            ).await.unwrap();
            assert_eq!(result.err().as_ref().map(|error| error.code.as_str()), expected_error);
            assert_eq!(cursor, applied_seq);
            if expected_error.is_none() {
                assert_eq!(delivery_rx.try_recv().unwrap()["synced"], true);
            }
        }
    }

    #[tokio::test]
    async fn saved_history_keeps_batched_prefix_and_reports_corruption() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("events.ndjson");
        let prefix: String = (1..=105).map(|seq| {
            format!("{}\n", json!({"seq": seq, "type": "status", "state": "idle", "ts": 1}))
        }).collect();
        let mut lengths = Vec::new();
        for (tail, expected_error) in [
            (&b"{\"seq\":106,\"type\":\"part"[..], None),
            (&b"{\"seq\":106,\"type\":\"\xf0\x9f"[..], None),
            (&b"invalid\n{\"seq\":107,\"type\":\"status\"}\n"[..], Some("eventlog_corrupt")),
            (&b"{\"seq\":107,\"type\":\"status\"}\n"[..], Some("eventlog_gap")),
        ] {
            std::fs::write(&path, [prefix.as_bytes(), tail].concat()).unwrap();
            let result = read_saved_history(&path, |batch| {
                lengths.push(batch.len());
                std::future::ready(Ok(()))
            }).await;
            assert_eq!(result.err().as_ref().map(|e| e.code.as_str()), expected_error);
            assert_eq!(lengths, [100, 5]);
            lengths.clear();
        }
    }

    #[test]
    fn startup_index_stops_at_a_required_unknown_or_invalid_event() {
        let dir = tempfile::tempdir().unwrap();
        let db = store::open(&dir.path().join("herdsman.db")).unwrap();
        let project = store::project_add(&db, "Project", "/project").unwrap();
        let st = AppState::new(Box::new(|_, _| {}), db, dir.path().into(), None, None, Default::default());

        for bad in [
            json!({"type": "future_activity", "required": true, "seq": 3, "ts": 3}),
            json!({"type": "status", "state": 42, "seq": 3, "ts": 3}),
        ] {
            let session = store::session_insert(&st.db.lock(), &store::Folder::project(&project), "claude", "ask", None).unwrap();
            let directory = st.session_dir(&session.id);
            std::fs::create_dir_all(&directory).unwrap();
            let working = json!({"type": "status", "state": "working", "seq": 1, "ts": 1});
            let optional = json!({"type": "future_activity", "seq": 2, "ts": 2});
            let done = json!({"type": "status", "state": "done", "seq": 4, "ts": 4});
            std::fs::write(directory.join("events.ndjson"), format!("{working}\n{optional}\n{bad}\n{done}\n")).unwrap();
            backfill_session_index(&st, &session);
            let saved = store::session_get(&st.db.lock(), &session.id).unwrap();
            assert_eq!(saved.last_seen_seq, 2);
            assert_eq!(saved.status, "working");
        }
    }

    #[test]
    fn live_events_do_not_wait_for_the_database() {
        let dir = tempfile::tempdir().unwrap();
        let db = store::open(&dir.path().join("herdsman.db")).unwrap();
        let project = store::project_add(&db, "Project", "/project").unwrap();
        let st = AppState::new(Box::new(|_, _| {}), db, dir.path().into(), None, None, Default::default());
        let session = store::session_insert(&st.db.lock(), &store::Folder::project(&project), "claude", "ask", None).unwrap();
        let delta = json!({"type": "delta", "seq": null, "ts": 1, "message_id": "m", "text": "a"});

        let (sent, received) = std::sync::mpsc::channel();
        std::thread::scope(|scope| {
            let database = st.db.lock();
            scope.spawn(|| {
                persist_events(&st, &session.id, std::slice::from_ref(&delta));
                sent.send(()).unwrap();
            });
            let returned = received.recv_timeout(std::time::Duration::from_secs(2)).is_ok();
            drop(database);
            assert!(returned);
        });

        let working = json!({"type": "status", "state": "working", "seq": 1, "ts": 1});
        persist_events(&st, &session.id, &[delta, working]);
        let saved = store::session_get(&st.db.lock(), &session.id).unwrap();
        assert_eq!((saved.last_seen_seq, saved.status.as_str()), (1, "working"));
    }

    #[test]
    fn index_text_extracts() {
        let ev = json!({"type": "assistant_message", "blocks": [{"kind": "thinking", "text": "x"}, {"kind": "text", "text": "Xin chào"}]});
        assert_eq!(index_text(&ev).unwrap().1, "Xin chào");
        let ev = json!({"type": "tool_use", "tool": "Bash", "input": {"command": "ls -la"}});
        assert_eq!(index_text(&ev).unwrap().1, "Bash ls -la");
        assert!(index_text(&json!({"type": "delta", "text": "a"})).is_none());
    }

    #[test]
    fn completion_from_legacy_idle_log() {
        let dir = tempfile::tempdir().unwrap();
        let log = dir.path().join("events.ndjson");
        let idle = json!({"type": "status", "state": "idle"});
        for (event, expected) in [
            (json!({"type": "turn_end", "seq": 2, "ts": 100, "is_error": false, "interrupted": false}), Some((2, 100))),
            (json!({"type": "turn_end", "seq": 2, "ts": 100, "is_error": true}), None),
            (json!({"type": "turn_end", "seq": 2, "ts": 100, "interrupted": true}), None),
            (json!({"type": "user_message", "text": "x".repeat(9000)}), None),
            (json!({"type": "session_started"}), None),
        ] {
            let previous_turn = json!({"type": "turn_end", "seq": 1, "ts": 99});
            std::fs::write(&log, format!("{previous_turn}\n{event}\n{idle}\n")).unwrap();
            assert_eq!(completed_turn(&log), expected);
            assert_eq!(last_turn_completed_at(&log), Some(expected.map_or(99, |(_, ts)| ts)));
        }
    }

    #[test]
    fn working_since_leaves_out_the_waits_of_the_present_turn() {
        let dir = tempfile::tempdir().unwrap();
        let log = dir.path().join("events.ndjson");
        let status = |state: &str, ts: i64| json!({"type": "status", "state": state, "ts": ts});
        let waiting = |ts: i64| json!({"type": "status", "state": "working", "waiting": true, "ts": ts});
        let end = |ts: i64| json!({"type": "turn_end", "ts": ts});
        let long = json!({"type": "tool_result", "output": "x".repeat(20_000)});
        for (events, expected) in [
            (vec![status("working", 10), long.clone()], Some(10)),
            (vec![status("working", 10), end(20), status("idle", 21), status("working", 30), long.clone()], Some(30)),
            // It waited from 40 to 90, and from 95 to 100 with a second request.
            (vec![status("idle", 1), status("working", 30), status("blocked", 40), status("working", 90)], Some(80)),
            (vec![status("working", 30), status("blocked", 40), status("working", 90), status("blocked", 95), status("blocked", 97), status("working", 100)], Some(85)),
            // Its shells go on after the turn.
            (vec![status("working", 10), end(20), waiting(21)], Some(21)),
            (vec![status("working", 10), end(20), waiting(21), status("working", 50)], Some(50)),
            (vec![status("working", 10), end(20), waiting(21), status("working", 50), status("blocked", 60), status("working", 90)], Some(80)),
            (vec![status("working", 10), end(20)], None),
            (vec![], None),
        ] {
            std::fs::write(&log, events.iter().map(Value::to_string).collect::<Vec<_>>().join("\n")).unwrap();
            assert_eq!(working_since(&log), expected);
        }
    }

    #[test]
    fn pending_requests_are_the_unresolved_ones_of_the_current_wait() {
        let dir = tempfile::tempdir().unwrap();
        let log = dir.path().join("events.ndjson");
        let working = json!({"type": "status", "state": "working"});
        let blocked = json!({"type": "status", "state": "blocked", "kind": "permission"});
        let ask = |id: &str| json!({"type": "permission_request", "id": id, "tool": "Bash"});
        let resolved = |id: &str| json!({"type": "permission_resolved", "id": id});
        let long = json!({"type": "tool_result", "output": "x".repeat(20_000)});
        for (events, expected) in [
            (vec![working.clone(), ask("a"), blocked.clone()], vec!["a"]),
            (vec![working.clone(), ask("a"), blocked.clone(), ask("b"), blocked.clone()], vec!["a", "b"]),
            (vec![working.clone(), ask("a"), blocked.clone(), ask("b"), blocked.clone(), resolved("a")], vec!["b"]),
            (vec![working.clone(), ask("a"), blocked.clone(), resolved("a"), working.clone()], vec![]),
            (vec![working.clone(), ask("a"), blocked.clone(), long.clone()], vec!["a"]),
            // A request left open by an earlier wait is not pending any more.
            (vec![ask("old"), blocked.clone(), working.clone(), ask("a"), blocked.clone()], vec!["a"]),
            (vec![ask("a"), blocked.clone()], vec!["a"]),
        ] {
            std::fs::write(&log, events.iter().map(Value::to_string).collect::<Vec<_>>().join("\n")).unwrap();
            let ids: Vec<_> = pending_requests(&log).iter().map(|event| event["id"].as_str().unwrap().to_owned()).collect();
            assert_eq!(ids, expected);
        }
        assert!(pending_requests(&dir.path().join("missing")).is_empty());
    }

    #[test]
    fn an_event_keeps_the_field_order_of_the_agent() {
        let input = r#"{"skill":"claude-api","args":"Which models?"}"#;
        assert_eq!(serde_json::from_str::<Value>(input).unwrap().to_string(), input);
    }

    #[test]
    fn completion_for_status_survives_a_queued_prompt_starting() {
        let dir = tempfile::tempdir().unwrap();
        let log = dir.path().join("events.ndjson");
        let events = [
            json!({"type": "turn_end", "seq": 1, "ts": 100}),
            json!({"type": "status", "seq": 2, "state": "working", "kind": "turn_complete"}),
            json!({"type": "user_message", "seq": 3}),
        ];
        std::fs::write(&log, events.map(|event| event.to_string()).join("\n")).unwrap();
        assert_eq!(completed_turn(&log), None);
        assert_eq!(completed_turn_before(&log, Some(2)), Some((1, 100)));
    }

    #[test]
    fn a_sleeping_session_reconciles_as_asleep_and_survives_a_lost_terminal() {
        let dir = tempfile::tempdir().unwrap();
        let db = store::open_memory().unwrap();
        let project = store::project_add(&db, "Project", "/project").unwrap();
        let statuses = Arc::new(parking_lot::Mutex::new(Vec::new()));
        let emitted = statuses.clone();
        let st = AppState::new(Box::new(move |event, payload| {
            if event == "status:changed" {
                emitted.lock().push(payload);
            }
        }), db, dir.path().into(), None, None, Default::default());
        let session = {
            let db = st.db.lock();
            let session = store::session_insert(&db, &store::Folder::project(&project), "echo", "ask", None).unwrap();
            store::session_set_terminal(&db, &session.id, Some("t1")).unwrap();
            store::session_set_status(&db, &session.id, "idle").unwrap();
            session
        };
        let folder = st.session_dir(&session.id);
        std::fs::create_dir_all(&folder).unwrap();
        std::fs::write(folder.join("events.ndjson"), [
            json!({"type": "turn_end", "seq": 1, "ts": 100}),
            json!({"type": "status", "seq": 2, "state": "idle", "kind": "turn_complete"}),
            json!({"type": "status", "seq": 3, "state": "done", "kind": "asleep"}),
        ].map(|event| event.to_string()).join("\n")).unwrap();
        // hc no longer reports a status for the ended terminal.
        let terminal: Terminal = serde_json::from_value(json!({
            "address": "t1", "state": "finished", "reason": "exited", "exit_code": 0,
            "labels": {"herdsman.kind": "session", "herdsman.session": session.id},
        })).unwrap();
        reconcile(&st, &terminal);
        assert_eq!(store::session_get(&st.db.lock(), &session.id).unwrap().status, "done");
        assert_eq!(statuses.lock().last().unwrap()["kind"], "asleep");

        // An hc restart forgets the terminal; the sleeping session stays as it is.
        let before = statuses.lock().len();
        mark_lost(&st, &HashMap::new());
        assert_eq!(statuses.lock().len(), before);
        assert_eq!(store::session_get(&st.db.lock(), &session.id).unwrap().status, "done");
    }

    #[test]
    fn restores_stopped_terminals_using_the_latest_saved_turn() {
        let dir = tempfile::tempdir().unwrap();
        let db = store::open_memory().unwrap();
        let project = store::project_add(&db, "Project", "/project").unwrap();
        let statuses = Arc::new(parking_lot::Mutex::new(Vec::new()));
        let emitted = statuses.clone();
        let st = AppState::new(Box::new(move |event, payload| {
            if event == "status:changed" {
                emitted.lock().push(payload);
            }
        }), db, dir.path().into(), None, None, Default::default());
        let completed = json!({"type": "turn_end", "seq": 1, "ts": 100});
        let idle = json!({"type": "status", "seq": 2, "state": "idle", "kind": "turn_complete"});
        let working = json!({"type": "user_message", "seq": 3, "ts": 102, "text": "Another task"});
        let interrupted = json!({"type": "turn_end", "seq": 4, "ts": 103, "interrupted": true});
        for (reason, tail, saved_state, state, kind) in [
            (Some("stopped_by_restart"), &[][..], "error", "done", None),
            (Some("stopped_by_restart"), &[&working][..], "working", "error", Some("stopped_by_restart")),
            (Some("stopped_by_restart"), &[&working, &interrupted][..], "working", "error", Some("stopped_by_restart")),
            (Some("exited"), &[][..], "idle", "error", None),
            (None, &[][..], "idle", "done", None),
            (None, &[&working][..], "working", "error", Some("lost")),
        ] {
            let session = {
                let db = st.db.lock();
                let session = store::session_insert(&db, &store::Folder::project(&project), "echo", "ask", None).unwrap();
                store::session_set_terminal(&db, &session.id, Some("t1")).unwrap();
                store::session_set_status(&db, &session.id, saved_state).unwrap();
                session
            };
            let folder = st.session_dir(&session.id);
            std::fs::create_dir_all(&folder).unwrap();
            let events = std::iter::once(&completed).chain(std::iter::once(&idle)).chain(tail.iter().copied());
            std::fs::write(folder.join("events.ndjson"), events.map(Value::to_string).collect::<Vec<_>>().join("\n")).unwrap();

            if let Some(reason) = reason {
                let terminal: Terminal = serde_json::from_value(json!({
                    "address": "t1", "state": "finished", "reason": reason,
                    "exit_code": (reason == "exited").then_some(1),
                    "labels": {"herdsman.kind": "session", "herdsman.session": session.id},
                })).unwrap();
                st.terminals.lock().insert(terminal.address.clone(), terminal.clone());
                reconcile(&st, &terminal);
                if reason == "stopped_by_restart" {
                    persist_events(&st, &session.id, std::slice::from_ref(&idle));
                }
            } else {
                mark_lost(&st, &HashMap::new());
            }

            assert_eq!(store::session_get(&st.db.lock(), &session.id).unwrap().status, state);
            let statuses = std::mem::take(&mut *statuses.lock());
            assert_eq!(statuses, [json!({"session_id": session.id, "project_id": project.id, "state": state, "kind": kind})]);
        }
    }

    #[test]
    fn a_working_agent_that_asks_is_reported_with_its_question() {
        let dir = tempfile::tempdir().unwrap();
        let db = store::open_memory().unwrap();
        let project = store::project_add(&db, "Project", "/project").unwrap();
        let session = store::session_insert(&db, &store::Folder::project(&project), "codex", "ask", None).unwrap();
        store::session_set_terminal(&db, &session.id, Some("t1")).unwrap();
        let kinds = Arc::new(parking_lot::Mutex::new(Vec::new()));
        let emitted = kinds.clone();
        let st = AppState::new(Box::new(move |event, payload| {
            if event == "status:changed" {
                emitted.lock().push(payload["kind"].clone());
            }
        }), db, dir.path().into(), None, None, Default::default());
        let folder = st.session_dir(&session.id);
        std::fs::create_dir_all(&folder).unwrap();
        // What hc reports for `state=working:kind=question`.
        let terminal: Terminal = serde_json::from_value(json!({
            "address": "t1", "state": "live", "status": {"state": "working"},
            "labels": {"herdsman.kind": "session", "herdsman.session": session.id},
        })).unwrap();
        let status = |state: &str, kind: Value| json!({"type": "status", "state": state, "kind": kind});
        let step = json!({"type": "tool_use", "tool": "Bash"});
        for (events, kind) in [
            (vec![status("working", Value::Null)], Value::Null),
            (vec![status("working", Value::Null), status("working", json!("question")), step.clone()], json!("question")),
            (vec![status("working", json!("question")), status("idle", json!("turn_complete")), status("working", Value::Null)], Value::Null),
            (vec![status("blocked", json!("question")), status("working", Value::Null)], Value::Null),
        ] {
            std::fs::write(folder.join("events.ndjson"), events.iter().map(Value::to_string).collect::<Vec<_>>().join("\n")).unwrap();
            reconcile(&st, &terminal);
            assert_eq!(std::mem::take(&mut *kinds.lock()), [kind]);
        }
    }

    #[test]
    fn a_late_view_does_not_bring_back_what_an_earlier_agent_said() {
        let dir = tempfile::tempdir().unwrap();
        let st = AppState::new(Box::new(|_, _| {}), store::open_memory().unwrap(), dir.path().into(), None, None, Default::default());
        let session = {
            let db = st.db.lock();
            let project = store::project_add(&db, "demo", dir.path().to_str().unwrap()).unwrap();
            let left = store::session_insert(&db, &store::Folder::project(&project), "claude", "bypass", Some("Login")).unwrap();
            store::session_switch_agent(&db, &left, "codex", None, Some("gpt"), 4).unwrap()
        };
        let events = [
            json!({"type": "engine_session", "seq": 1, "ts": 1, "engine_session_id": "claude-1", "model": "opus"}),
            json!({"type": "user_message", "seq": 2, "ts": 1, "text": "fix the plum", "source": "gui"}),
            json!({"type": "model_changed", "seq": 3, "ts": 1, "model": "haiku"}),
            json!({"type": "permission_mode_changed", "seq": 4, "ts": 1, "mode": "ask"}),
            json!({"type": "agent_switched", "seq": 5, "ts": 1, "from": "claude", "to": "codex", "seen_seq": 0}),
        ];
        std::fs::create_dir_all(st.session_dir(&session.id)).unwrap();
        let log = st.session_dir(&session.id).join("events.ndjson");
        std::fs::write(&log, events.iter().map(|event| format!("{event}\n")).collect::<String>()).unwrap();
        assert_eq!(last_seq(&log), 5);

        persist_events(&st, &session.id, &events);
        let seen = store::session_get(&st.db.lock(), &session.id).unwrap();
        assert_eq!((seen.engine_session_id.as_deref(), seen.model.as_deref(), seen.permission_mode.as_str()), (None, Some("gpt"), "bypass"));
        assert_eq!(seen.last_seen_seq, 5);
        assert_eq!(store::search(&st.db.lock(), "plum", None, 5).unwrap().len(), 1);

        persist_events(&st, &session.id, &[json!({"type": "engine_session", "seq": 6, "ts": 1, "engine_session_id": "codex-1", "model": "gpt-luna"})]);
        let seen = store::session_get(&st.db.lock(), &session.id).unwrap();
        assert_eq!((seen.engine_session_id.as_deref(), seen.model.as_deref()), (Some("codex-1"), Some("gpt-luna")));
    }

    #[test]
    fn new_turn_ends_are_counted_once_for_the_dashboard() {
        let dir = tempfile::tempdir().unwrap();
        let st = AppState::new(Box::new(|_, _| {}), store::open_memory().unwrap(), dir.path().into(), None, None, Default::default());
        let session = {
            let db = st.db.lock();
            let project = store::project_add(&db, "demo", dir.path().to_str().unwrap()).unwrap();
            store::session_insert(&db, &store::Folder::project(&project), "codex", "ask", None).unwrap()
        };
        let events = [
            json!({"type": "session_started", "seq": 1, "ts": 1, "engine": "codex", "model": null, "cwd": "/demo", "permission_mode": "ask", "resumed": false}),
            json!({"type": "turn_end", "seq": 2, "ts": 2, "interrupted": false, "model": "gpt-5", "usage": {"input_tokens": 9, "output_tokens": 1}}),
        ];
        persist_events(&st, &session.id, &events);
        // A view that opens again replays what the app has already seen.
        persist_events(&st, &session.id, &events);
        let tokens: (i64, i64) = st.db.lock()
            .query_row("SELECT COUNT(*), SUM(input_tokens) FROM usage_turns", [], |row| Ok((row.get(0)?, row.get(1)?))).unwrap();
        assert_eq!(tokens, (1, 9));
    }

    #[test]
    fn status_from_terminal() {
        let mut t: Terminal = serde_json::from_value(json!({"address": "t1", "state": "live", "status": {"state": "blocked", "kind": "permission"}})).unwrap();
        assert_eq!(derive_status(&t), "blocked");
        t.state = "finished".into();
        t.exit_code = Some(0);
        assert_eq!(derive_status(&t), "done");
        t.exit_code = Some(1);
        assert_eq!(derive_status(&t), "error");
    }
}

#[cfg(test)]
mod title_backfill_tests {
    use super::*;

    #[test]
    fn a_saved_agent_title_replaces_no_other_name_than_the_first_message() {
        let dir = tempfile::tempdir().unwrap();
        let st = AppState::new(Box::new(|_, _| {}), store::open_memory().unwrap(), dir.path().into(), None, None, Default::default());
        let project = store::project_add(&st.db.lock(), "Project", "/project").unwrap();
        for (title, from_prompt, expected) in [
            (None, false, "Login fix"),
            (Some("Fix the login"), true, "Login fix"),
            (Some("My session"), false, "My session"),
        ] {
            let id = store::session_insert(&st.db.lock(), &store::Folder::project(&project), "codex", "ask", None).unwrap().id;
            if let Some(title) = title {
                store::session_set_title(&st.db.lock(), &id, title, from_prompt).unwrap();
            }
            crate::session_metadata::write(&st.session_dir(&id), &json!({"session_title": "Login fix"})).unwrap();
            refresh_session_titles(&st, &mut HashMap::new()).unwrap();
            let session = store::session_get(&st.db.lock(), &id).unwrap();
            assert_eq!((session.title.as_deref(), session.title_from_prompt), (Some(expected), false));
        }
    }

    #[test]
    fn a_session_keeps_its_first_message_as_title_until_claude_provides_one() {
        let dir = tempfile::tempdir().unwrap();
        let st = AppState::new(Box::new(|_, _| {}), store::open_memory().unwrap(), dir.path().into(), None, None, Default::default());
        let project = store::project_add(&st.db.lock(), "Project", "/project").unwrap();
        // The transcript is in the folder of the provider of the session.
        let home = dir.path().join("personal");
        let personal = crate::providers::add(&st.db.lock(), "claude", "Personal", None, home.to_str()).unwrap().id;
        let id = store::session_insert(&st.db.lock(), &store::Folder::project(&project), &personal, "ask", None).unwrap().id;
        let prompt = "Đổi icon của app này";
        store::session_set_title(&st.db.lock(), &id, prompt, true).unwrap();
        let engine_id = "01234567-89ab-cdef-0123-456789abcdef";
        crate::session_metadata::write(&st.session_dir(&id), &json!({"engine_session_id": engine_id})).unwrap();
        let projects = home.join("projects");
        std::fs::create_dir_all(projects.join("project")).unwrap();
        let transcript = projects.join("project").join(format!("{engine_id}.jsonl"));
        let title = |untitled: &mut _| {
            refresh_session_titles(&st, untitled).unwrap();
            store::session_get(&st.db.lock(), &id).unwrap().title
        };

        let mut untitled = HashMap::new();
        std::fs::write(&transcript, format!("{}\n", json!({"type": "user", "message": {"content": prompt}}))).unwrap();
        assert_eq!(title(&mut untitled).as_deref(), Some(prompt));

        let custom = "Icon ứng dụng";
        std::fs::write(&transcript, format!("{}\n{}\n",
            json!({"type": "custom-title", "customTitle": custom}),
            json!({"type": "ai-title", "aiTitle": "Đổi icon ứng dụng"}),
        )).unwrap();
        // Avoid file modification timestamp granularity affecting this fixture.
        untitled.clear();
        assert_eq!(title(&mut untitled).as_deref(), Some(custom));
    }
}
