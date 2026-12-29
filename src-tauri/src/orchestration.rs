//! Supervised local workers. The coordinator session owns the run and its durable reports.
use crate::commands::{
    sessions::{self, create_session, stop_runtime, Place},
    St,
};
use crate::error::{AppError, AppResult};
use crate::state::AppState;
use crate::store::{self, Session};
use crate::{agent, git, project_actions};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    path::Path,
    sync::{atomic::Ordering, Arc},
    time::Duration,
};

#[derive(Debug, Serialize)]
pub(crate) struct Worker {
    id: String,
    worker_session_id: Option<String>,
    title: String,
    spec: String,
    engine: String,
    branch: String,
    state: String,
    note: Option<String>,
    result: Option<String>,
    created_at: i64,
    started_at: Option<i64>,
    finished_at: Option<i64>,
}

const COLUMNS: &str = "id, worker_session_id, title, spec, engine, branch,
    CASE WHEN stopped_at IS NULL THEN state ELSE 'stopped' END, note,
    result, created_at, started_at, finished_at";

const EXITED: &str = "Worker exited before reporting a result.";
const UNCONFIRMED: &str = "Prompt delivery is unconfirmed. Open the worker to check its chat.";
const MAX_ACTIVE: i64 = 10;

fn worker_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<Worker> {
    Ok(Worker {
        id: row.get(0)?,
        worker_session_id: row.get(1)?,
        title: row.get(2)?,
        spec: row.get(3)?,
        engine: row.get(4)?,
        branch: row.get(5)?,
        state: row.get(6)?,
        note: row.get(7)?,
        result: row.get(8)?,
        created_at: row.get(9)?,
        started_at: row.get(10)?,
        finished_at: row.get(11)?,
    })
}

fn get(db: &Connection, id: &str) -> AppResult<Worker> {
    Ok(db.query_row(
        &format!("SELECT {COLUMNS} FROM worker_dispatches WHERE id = ?1"),
        [id],
        worker_row,
    )?)
}

fn list(st: &AppState, db: &Connection, coordinator: &str) -> AppResult<Vec<Worker>> {
    let mut query = db.prepare(&format!(
        "SELECT {COLUMNS} FROM worker_dispatches WHERE coordinator_session_id = ?1 ORDER BY created_at, id"
    ))?;
    let mut workers = query
        .query_map([coordinator], worker_row)?
        .collect::<Result<Vec<_>, _>>()?;
    let terminals = st.terminals.lock();
    let connected = st.hc_connected.load(Ordering::SeqCst);
    for worker in workers
        .iter_mut()
        .filter(|worker| worker.state == "running")
    {
        let session = worker
            .worker_session_id
            .as_ref()
            .map(|id| store::session_get(db, id))
            .transpose()?;
        let terminal = session
            .as_ref()
            .and_then(|session| terminals.get(session.hc_terminal.as_deref()?));
        worker.state = match terminal.filter(|_| connected) {
            Some(terminal) if terminal.state == "live" => {
                match terminal.status.as_ref().map(|status| status.state.as_str()) {
                    Some("blocked") => "blocked",
                    Some("working") => "running",
                    _ => "awaiting_report",
                }
            }
            _ => "disconnected",
        }
        .into();
    }
    Ok(workers)
}

/// What the user sees of a worker. The coordinator agent only gets `Worker`, without the requests.
#[derive(Serialize)]
pub(crate) struct WorkerView {
    #[serde(flatten)]
    worker: Worker,
    /// None until the worker has a session.
    provider_id: Option<String>,
    model: Option<String>,
    pending: Vec<Value>,
}

fn views(st: &AppState, coordinator: &str) -> AppResult<Vec<WorkerView>> {
    let workers = list(st, &st.db.lock(), coordinator)?;
    workers
        .into_iter()
        .map(|worker| {
            let session = worker
                .worker_session_id
                .as_ref()
                .map(|id| store::session_get(&st.db.lock(), id))
                .transpose()?;
            let Some(session) = session else {
                return Ok(WorkerView {
                    worker,
                    provider_id: None,
                    model: None,
                    pending: Vec::new(),
                });
            };
            let dir = st.session_dir(&session.id);
            let pending = if worker.state == "blocked" {
                agent::pending_requests(&dir.join("events.ndjson"))
            } else {
                Vec::new()
            };
            // The database only learns the model once the session is opened. The agent saves it right away.
            let saved = std::fs::read(dir.join("meta.json"))
                .ok()
                .and_then(|text| serde_json::from_slice::<Value>(&text).ok())
                .and_then(|meta| meta["model"].as_str().map(str::to_owned));
            Ok(WorkerView {
                worker,
                provider_id: Some(session.provider_id),
                model: saved.or(session.model),
                pending,
            })
        })
        .collect()
}

#[tauri::command(async)]
pub(crate) fn orchestration_workers(st: St<'_>, session_id: String) -> AppResult<Vec<WorkerView>> {
    views(&st, &session_id)
}

#[tauri::command]
pub(crate) fn orchestration_open_worker(
    st: St<'_>,
    session_id: String,
    dispatch_id: String,
) -> AppResult<Session> {
    let db = st.db.lock();
    let worker_id: Option<String> = db.query_row(
        "SELECT worker_session_id FROM worker_dispatches WHERE coordinator_session_id = ?1 AND id = ?2",
        params![session_id, dispatch_id],
        |row| row.get(0),
    )?;
    store::session_get(
        &db,
        &worker_id.ok_or_else(|| {
            AppError::new("worker_unavailable", "This worker has no thread to open.")
        })?,
    )
}

#[tauri::command]
pub(crate) fn orchestration_coordinator(
    st: St<'_>,
    session_id: String,
) -> AppResult<Option<Session>> {
    coordinator(&st.db.lock(), &session_id)
}

pub(crate) fn coordinator(db: &Connection, worker_session: &str) -> AppResult<Option<Session>> {
    let id: Option<String> = db
        .query_row(
            "SELECT coordinator_session_id FROM worker_dispatches WHERE worker_session_id = ?1",
            [worker_session],
            |row| row.get(0),
        )
        .optional()?;
    id.map(|id| store::session_get(db, &id)).transpose()
}

/// The branch that was made for the worker with this session.
pub(crate) fn worker_branch(db: &Connection, session_id: &str) -> AppResult<String> {
    Ok(db.query_row(
        "SELECT branch FROM worker_dispatches WHERE worker_session_id = ?1",
        [session_id],
        |row| row.get(0),
    )?)
}

/// Whether this session is the agent of a worker. On its first start only the branch says so:
/// `create_session` starts the agent before `launch` can save the link.
pub(crate) fn is_worker(
    db: &Connection,
    session_id: &str,
    branch: Option<&str>,
) -> AppResult<bool> {
    Ok(db.query_row(
        "SELECT EXISTS (SELECT 1 FROM worker_dispatches WHERE worker_session_id = ?1
           OR (worker_session_id IS NULL AND state = 'starting' AND branch = ?2))",
        params![session_id, branch],
        |row| row.get(0),
    )?)
}

#[tauri::command]
pub(crate) async fn orchestration_stop_worker(
    st: St<'_>,
    session_id: String,
    dispatch_id: String,
) -> AppResult<()> {
    stop(&st, &session_id, &dispatch_id).await
}

async fn stop(st: &AppState, coordinator: &str, dispatch_id: &str) -> AppResult<()> {
    let _lifecycle = crate::folder_terminal::LIFECYCLE.lock().await;
    let session = {
        let db = st.db.lock();
        let (state, worker_id): (String, Option<String>) = db.query_row(
            "SELECT state, worker_session_id FROM worker_dispatches WHERE coordinator_session_id = ?1 AND id = ?2",
            params![coordinator, dispatch_id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )?;
        if !matches!(state.as_str(), "delivering" | "running") {
            return Err(AppError::new(
                "worker_not_running",
                "This worker is not running, so there is nothing to stop.",
            ));
        }
        worker_id
            .map(|id| store::session_get(&db, &id))
            .transpose()?
    };
    let mut stopped = Ok(None);
    if let Some(session) = &session {
        let _session_lock = agent::lock_session_lifecycle(st, session)?;
        stopped = stop_runtime(st, session, None, true).await;
        // The agent can be gone although its background tasks could not be confirmed.
        if stopped.is_err()
            && !agent::session_terminals(st, session)
                .await
                .is_ok_and(|terms| terms.iter().all(|term| term.state != "live"))
        {
            return stopped.map(|_| ());
        }
    }
    record_stop(&st.db.lock(), dispatch_id)?;
    changed(st);
    stopped.map(|_| ())
}

/// Close a dispatch whose agent the user ended. What the worker reported itself is kept: every
/// report sets `started_at`, unlike a delivery that failed because the agent was ending. The
/// coordinator is told again, because it may have read the exit as a failure meanwhile.
fn record_stop(db: &Connection, id: &str) -> AppResult<()> {
    db.execute(
        "UPDATE worker_dispatches SET state = 'failed', result = 'Stopped by the user.', stopped_at = ?2, finished_at = ?2, wake = NULL
         WHERE id = ?1 AND stopped_at IS NULL AND (state IN ('starting', 'delivering', 'running')
           OR (state = 'failed' AND (result = ?3 OR started_at IS NULL)))",
        params![id, store::now_ms(), EXITED],
    )?;
    Ok(())
}

/// Whether this session is a worker that has not reported, or has one: only a running coordinator is woken when its worker ends.
pub(crate) fn is_involved(db: &Connection, session_id: &str) -> AppResult<bool> {
    Ok(db.query_row(
        "SELECT EXISTS (SELECT 1 FROM worker_dispatches
           WHERE (worker_session_id = ?1 OR coordinator_session_id = ?1) AND state IN ('starting', 'delivering', 'running'))",
        [session_id],
        |row| row.get(0),
    )?)
}

/// The dispatch that this session still works on. Read it before ending the session, because the
/// exit looks like a failure afterwards.
pub(crate) fn active_dispatch(db: &Connection, session_id: &str) -> AppResult<Option<String>> {
    Ok(db
        .query_row(
            "SELECT id FROM worker_dispatches
             WHERE worker_session_id = ?1 AND state IN ('starting', 'delivering', 'running')",
            [session_id],
            |row| row.get(0),
        )
        .optional()?)
}

/// The user ended this worker without its Stop action, for example by closing its session.
pub(crate) fn ended_by_user(st: &AppState, dispatch: Option<String>) -> AppResult<()> {
    if let Some(id) = dispatch {
        record_stop(&st.db.lock(), &id)?;
        changed(st);
    }
    Ok(())
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct StartInput {
    request_id: String,
    title: String,
    spec: String,
    engine: String,
}

fn validated_text(value: &str, max: usize) -> AppResult<&str> {
    let value = value.trim();
    if value.is_empty() || value.len() > max {
        return Err(AppError::new(
            "invalid_worker_input",
            format!("Expected 1 to {max} bytes of text."),
        ));
    }
    Ok(value)
}

fn changed(st: &AppState) {
    st.emit("orchestration:changed", json!({}));
    st.wake.notify_one();
}

/// Wakes the coordinators of workers that have ended, whenever a dispatch or a terminal changes.
pub(crate) async fn watch_outcomes(st: Arc<AppState>) {
    loop {
        // The timeout repeats a send that failed when nothing else changes.
        let _ = tokio::time::timeout(Duration::from_secs(30), st.wake.notified()).await;
        if let Err(error) = wake_coordinators(&st).await {
            eprintln!("Could not check for finished workers: {error}");
        }
    }
}

async fn wake_coordinators(st: &AppState) -> AppResult<()> {
    // One try per coordinator, because an agent that hangs takes up to 15 seconds to fail.
    let mut unreachable = Vec::new();
    while let Some((id, coordinator, command, asleep)) = next_wake(st, &unreachable).await? {
        if asleep {
            if let Err(error) = crate::commands::resume_session(st, &coordinator).await {
                eprintln!("Could not wake session {coordinator}: {error}");
                unreachable.push(coordinator);
                continue;
            }
        }
        if let Err(error) = agent::command(st, &coordinator, command).await {
            // The next pass sends it again. The sidecar drops an ID it already has.
            eprintln!("Could not wake session {coordinator}: {error}");
            unreachable.push(coordinator);
            continue;
        }
        // A message to the worker can have taken this outcome back meanwhile, and the next one is new.
        let queued = st.db.lock().execute(
            "UPDATE worker_dispatches SET wake = 'queued' WHERE id = ?1 AND wake IS NOT 'read' AND finished_at IS NOT NULL",
            [&id],
        )?;
        if queued == 0 {
            cancel_wake(st, &coordinator, &id).await;
        }
    }
    Ok(())
}

/// The oldest outcome that a running or sleeping coordinator does not know: its dispatch, the coordinator,
/// the message to send, and whether the coordinator has to wake first.
async fn next_wake(
    st: &AppState,
    unreachable: &[String],
) -> AppResult<Option<(String, String, Value, bool)>> {
    // A stop holds this lock until it is recorded. Before that, its worker reads as failed.
    let _lifecycle = crate::folder_terminal::LIFECYCLE.lock().await;
    let db = st.db.lock();
    let mut query = db.prepare(
        "SELECT dispatch.id, dispatch.title, coordinator.id, coordinator.hc_terminal, coordinator.reasoning_effort,
                coordinator.status = 'done' AND coordinator.listed
         FROM worker_dispatches dispatch
         JOIN sessions coordinator ON coordinator.id = dispatch.coordinator_session_id
         -- Closing a project ends its workers, and that must not start an agent in it.
         JOIN projects project ON project.id = coordinator.project_id AND project.removed_at IS NULL
         WHERE dispatch.state IN ('succeeded', 'failed') AND dispatch.wake IS NULL
           AND coordinator.hc_terminal IS NOT NULL
         ORDER BY dispatch.finished_at, dispatch.id",
    )?;
    let mut rows = query.query([])?;
    let terminals = st.terminals.lock();
    while let Some(row) = rows.next()? {
        let (id, title): (String, String) = (row.get(0)?, row.get(1)?);
        let (coordinator, terminal): (String, String) = (row.get(2)?, row.get(3)?);
        let live = terminals.get(&terminal).is_some_and(|terminal| terminal.state == "live");
        // A coordinator that the user stopped or settled is not asleep, and waits for the user.
        let asleep = !live && row.get::<_, bool>(5)?
            && agent::asleep_in_log(&st.session_dir(&coordinator).join("events.ndjson"));
        if unreachable.contains(&coordinator) || !(live || asleep) {
            continue;
        }
        let command = json!({
            "cmd": "queue_prompt", "id": wake_id(&db, &id)?, "source": "worker",
            "text": format!("[Herdsman] Worker \"{title}\" has ended. Read its outcome with worker_list, then continue toward the user's goal."),
            "reasoning_effort": row.get::<_, Option<String>>(4)?,
        });
        return Ok(Some((id, coordinator, command, asleep)));
    }
    Ok(None)
}

/// The ID of the message about the outcome of this dispatch. The queue of the coordinator takes each ID once, so the outcome after a follow-up has another one.
fn wake_id(db: &Connection, dispatch_id: &str) -> AppResult<String> {
    let id: String = db.query_row(
        "SELECT coalesce(follow_up, id) FROM worker_dispatches WHERE id = ?1",
        [dispatch_id],
        |row| row.get(0),
    )?;
    prompt_id(&id)
}

/// Take a message whose outcome is known back out of the queue. It may be delivered already.
async fn cancel_wake(st: &AppState, coordinator: &str, dispatch_id: &str) {
    let id = wake_id(&st.db.lock(), dispatch_id);
    if let Ok(id) = id {
        let command = json!({ "cmd": "cancel_queued_prompt", "id": id });
        let _ = agent::command(st, coordinator, command).await;
    }
}

fn in_turn(st: &AppState, session: &Session) -> bool {
    let terminals = st.terminals.lock();
    let terminal = session
        .hc_terminal
        .as_ref()
        .and_then(|address| terminals.get(address));
    terminal.is_some_and(|terminal| {
        let state = terminal.status.as_ref().map(|status| status.state.as_str());
        terminal.state == "live" && matches!(state, Some("working" | "blocked"))
    })
}

/// Save that the coordinator knows these outcomes. Returns the dispatches that were new to it.
fn mark_read(db: &Connection, workers: &[Worker]) -> AppResult<Vec<String>> {
    let mut read = Vec::new();
    for worker in workers {
        if matches!(worker.state.as_str(), "succeeded" | "failed" | "stopped")
            && db.execute(
                "UPDATE worker_dispatches SET wake = 'read' WHERE id = ?1 AND wake IS NOT 'read'",
                [&worker.id],
            )? > 0
        {
            read.push(worker.id.clone());
        }
    }
    Ok(read)
}

fn reserve(db: &Connection, coordinator: &str, input: &StartInput) -> AppResult<(Worker, bool)> {
    let id = store::new_id();
    let slug = git::slug(&input.title);
    let label = if slug.is_empty() { "worker" } else { &slug };
    let branch = format!("herdsman/{id}-{label}");
    let inserted = db.execute(
        "INSERT INTO worker_dispatches (id, coordinator_session_id, request_id, title, spec, engine, branch, state, created_at)
         SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, 'starting', ?8
         WHERE NOT EXISTS (SELECT 1 FROM worker_dispatches WHERE worker_session_id = ?2)
           AND (SELECT count(*) FROM worker_dispatches
                WHERE coordinator_session_id = ?2 AND state IN ('starting', 'delivering', 'running')) < ?9
         ON CONFLICT(coordinator_session_id, request_id) DO NOTHING",
        params![id, coordinator, input.request_id, input.title, input.spec, input.engine, branch, store::now_ms(), MAX_ACTIVE],
    )?;
    if inserted == 1 {
        return Ok((get(db, &id)?, true));
    }
    let existing: Option<Worker> = db.query_row(
        &format!("SELECT {COLUMNS} FROM worker_dispatches WHERE coordinator_session_id = ?1 AND request_id = ?2"),
        params![coordinator, input.request_id],
        worker_row,
    ).optional()?;
    match existing {
        Some(worker) if worker.title == input.title && worker.spec == input.spec && worker.engine == input.engine => Ok((worker, false)),
        Some(_) => Err(AppError::new("worker_request_conflict", "Use a new request ID for a different task.")),
        None => Err(AppError::new("worker_limit", "A coordinator can have ten active workers. Workers cannot start nested workers.")),
    }
}

async fn base_branch(coordinator: &Session) -> AppResult<String> {
    let dir = Path::new(&coordinator.work_dir);
    // A new repository has a current branch, but no commit on it to start from.
    let branches = git::branches(dir).await.unwrap_or_default();
    git::current_branch(dir)
        .await
        .filter(|branch| branches.contains(branch))
        .ok_or_else(|| {
            AppError::new(
                "base_not_found",
                "Workers start from the last commit of the local branch that is checked out here, and this folder has none. \
                 Do the work yourself, or ask the user to check out a branch or to make a first commit.",
            )
        })
}

/// A worker may do without asking what the session that starts it may.
fn worker_mode<'a>(coordinator: &'a Session, engine: &str) -> &'a str {
    let mode = coordinator.permission_mode.as_str();
    if coordinator.engine == engine { mode } else { store::mode_for_other_agent(mode) }
}

async fn launch(
    st: &Arc<AppState>,
    coordinator: &Session,
    provider: &str,
    mode: &str,
    worker: &Worker,
) -> AppResult<()> {
    let place = Place::NewBranch {
        branch: worker.branch.clone(),
        base_branch: Some(base_branch(coordinator).await?),
    };
    let project = &coordinator.project_id;
    let session = create_session(
        st,
        project,
        place,
        provider,
        Some(mode),
        Some(&worker.title),
        None,
    )
    .await?;
    st.db.lock().execute(
        "UPDATE worker_dispatches SET worker_session_id = ?2 WHERE id = ?1",
        params![worker.id, session.id],
    )?;
    // Only now does the session belong to its coordinator.
    st.emit("sessions:changed", json!({ "project_id": project }));
    changed(st);
    project_actions::wait_ready(st, &session).await?;
    st.db.lock().execute(
        "UPDATE worker_dispatches SET state = 'delivering' WHERE id = ?1 AND state = 'starting'",
        [&worker.id],
    )?;
    deliver(st, worker, &session.id).await
}

fn prompt_id(id: &str) -> AppResult<String> {
    let id: ulid::Ulid = id
        .parse()
        .map_err(|_| AppError::new("invalid_dispatch", "Invalid worker dispatch ID."))?;
    let hex = format!("{:032x}", u128::from(id));
    Ok(format!(
        "{}-{}-{}-{}-{}",
        &hex[..8],
        &hex[8..12],
        &hex[12..16],
        &hex[16..20],
        &hex[20..]
    ))
}

async fn deliver(st: &AppState, worker: &Worker, session_id: &str) -> AppResult<()> {
    let prompt = format!(
        "You are a Herdsman worker. Work in this folder and stay within the task below. Use worker_progress to report milestones. \
         In every case, finish by calling the Herdsman MCP tool worker_done with dispatch_id {:?}, outcome succeeded or failed, \
         and a summary with your changes, checks and blockers. If your sandbox blocks a command that the task needs, such as git commit, \
         that is not a blocker yet: run the command again with a request for approval, which the user sees and answers. If you cannot continue, because you are blocked or need a decision that \
         the task does not cover, do not ask in this chat: report outcome failed and say what you need. \
         Do not start other workers.\n\nTask: {}\n{}",
        worker.id, worker.title, worker.spec,
    );
    let command = json!({ "cmd": "queue_prompt", "id": prompt_id(&worker.id)?, "text": prompt });
    if !queue(st, session_id, command).await? {
        st.db.lock().execute(
            "UPDATE worker_dispatches SET note = ?2 WHERE id = ?1 AND state = 'delivering' AND note IS NULL",
            [&worker.id, UNCONFIRMED],
        )?;
        changed(st);
        return Ok(());
    }
    st.db.lock().execute(
        "UPDATE worker_dispatches SET state = 'running', started_at = coalesce(started_at, ?2)
         WHERE id = ?1 AND state = 'delivering'",
        params![worker.id, store::now_ms()],
    )?;
    changed(st);
    Ok(())
}

/// Puts a message in the queue of a worker. False when it is not known whether it arrived.
async fn queue(st: &AppState, session_id: &str, command: Value) -> AppResult<bool> {
    // The sidecar persists the queue ID before acknowledging, so retrying a lost reply is safe.
    for _ in 0..2 {
        match sessions::deliver(st, session_id, command.clone()).await {
            Ok(_) => return Ok(true),
            Err(error) if matches!(error.code.as_str(), "timeout" | "io" | "sidecar_closed") => {}
            Err(error) => return Err(error),
        }
    }
    Ok(false)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct FollowUp {
    dispatch_id: String,
    message: String,
}

/// Gives a worker a message of its coordinator. One that has ended goes on in its thread as an active worker, and reports again.
async fn follow_up(st: &AppState, coordinator: &str, input: &FollowUp) -> AppResult<Worker> {
    let message = validated_text(&input.message, 4000)?;
    let refused = |message: &str| Err(AppError::new("worker_unavailable", message));
    const STOPPED: &str = "The user stopped this worker. Start a new one only if they ask for it.";
    let (worker, session) = {
        let db = st.db.lock();
        let found = db
            .query_row(
                &format!("SELECT {COLUMNS}, wake IS 'read' FROM worker_dispatches WHERE id = ?1 AND coordinator_session_id = ?2"),
                params![input.dispatch_id, coordinator],
                |row| Ok((worker_row(row)?, row.get::<_, bool>(12)?)),
            )
            .optional()?;
        let Some((worker, read)) = found else {
            return refused("This thread has no worker with this dispatch ID. The tool worker_list has the IDs.");
        };
        let ended = worker.finished_at.is_some();
        if worker.state == "stopped" {
            return refused(STOPPED);
        }
        // A note says that the task may have arrived.
        if worker.state == "starting" || (worker.state == "delivering" && worker.note.is_none()) {
            return refused("This worker is still being set up and does not have its task yet. Send the message once its state is running.");
        }
        if ended && !read {
            return refused("This worker has ended. Read its outcome with worker_list, then send the message again if it still applies.");
        }
        let active: i64 = db.query_row(
            "SELECT count(*) FROM worker_dispatches WHERE coordinator_session_id = ?1 AND state IN ('starting', 'delivering', 'running')",
            [coordinator],
            |row| row.get(0),
        )?;
        if ended && active >= MAX_ACTIVE {
            return Err(AppError::new("worker_limit", "Ten workers are active. Send the message once one of them has ended."));
        }
        let session = worker.worker_session_id.as_ref().map(|id| store::session_get(&db, id)).transpose()?;
        // One that failed before it had its task has no start.
        let Some(session) = session.filter(|session| !session.folder_missing && !(ended && worker.started_at.is_none())) else {
            return refused("This worker has no thread, worktree or task to go on with. Start a new one.");
        };
        (worker, session)
    };
    let live = {
        let terminals = st.terminals.lock();
        let terminal = session.hc_terminal.as_ref().and_then(|address| terminals.get(address));
        terminal.is_some_and(|terminal| terminal.state == "live")
    };
    if !live {
        // An agent that the user ended, or whose thread they settled, is not asleep and waits for them.
        if !session.listed || !agent::asleep_in_log(&st.session_dir(&session.id).join("events.ndjson")) {
            return refused("The agent of this worker is not running. Ask the user to resume its thread, or start a new worker.");
        }
        sessions::resume_session(st, &session.id).await?;
    }
    let id = store::new_id();
    let command = json!({
        "cmd": "queue_prompt", "id": prompt_id(&id)?, "source": "worker", "reasoning_effort": session.reasoning_effort,
        "text": format!(
            "[Herdsman] The agent that gave you your task sends the message below. The rules of your task still apply. When you have done what it asks, \
             finish by calling worker_done with dispatch_id {:?}, also if you have reported before. Your new report takes the place of the earlier one.\n\n{message}",
            worker.id,
        ),
    });
    let confirmed = queue(st, &session.id, command).await?;
    // Only now, so that a message that did not arrive changes nothing. A report that came in just before the message is taken back too.
    let updated = st.db.lock().execute(
        "UPDATE worker_dispatches SET state = 'running', follow_up = ?2, started_at = coalesce(started_at, ?3), result = NULL, finished_at = NULL, wake = NULL,
           note = CASE WHEN ?4 IS NOT NULL THEN ?4 WHEN finished_at IS NULL THEN note END
         WHERE id = ?1 AND stopped_at IS NULL",
        params![worker.id, id, store::now_ms(), (!confirmed).then_some(UNCONFIRMED)],
    )?;
    if updated == 0 {
        return refused(STOPPED);
    }
    changed(st);
    get(&st.db.lock(), &worker.id)
}

/// Whether a message of the coordinator still waits in the queue of this worker. A report would close the dispatch before it.
fn follow_up_waits(queue: &Path) -> bool {
    let queue: Value = std::fs::read(queue).ok().and_then(|text| serde_json::from_slice(&text).ok()).unwrap_or_default();
    let entries = queue["entries"].as_array();
    entries.is_some_and(|entries| entries.iter().any(|entry| entry["source"] == "worker" && entry["state"] == "waiting"))
}

fn fail(st: &AppState, id: &str, error: AppError) {
    let result = st.db.lock().execute(
        "UPDATE worker_dispatches SET state = 'failed', result = ?2, finished_at = ?3
         WHERE id = ?1 AND state IN ('starting', 'delivering')",
        params![id, error.message, store::now_ms()],
    );
    match result {
        Ok(1) => changed(st),
        Err(error) => eprintln!("Could not save worker failure: {error}"),
        _ => {}
    }
}

pub(crate) fn recover(st: &Arc<AppState>) -> AppResult<()> {
    let workers = {
        let db = st.db.lock();
        db.execute(
            "UPDATE worker_dispatches SET state = 'failed', result = 'Herdsman closed while setting up the worker.', finished_at = ?1
             WHERE state = 'starting'",
            [store::now_ms()],
        )?;
        let mut query = db.prepare(&format!(
            "SELECT {COLUMNS} FROM worker_dispatches WHERE state = 'delivering'"
        ))?;
        let workers = query
            .query_map([], worker_row)?
            .collect::<Result<Vec<_>, _>>()?;
        workers
    };
    for worker in workers {
        let st = st.clone();
        tokio::spawn(async move {
            if let Some(session_id) = worker.worker_session_id.as_deref() {
                if let Err(error) = deliver(&st, &worker, session_id).await {
                    fail(&st, &worker.id, error);
                }
            } else {
                fail(
                    &st,
                    &worker.id,
                    AppError::new("worker_unavailable", "The thread of the worker is unavailable."),
                );
            }
        });
    }
    Ok(())
}

pub(crate) fn worker_exited(db: &Connection, session_id: &str) -> AppResult<bool> {
    Ok(db.execute(
        "UPDATE worker_dispatches SET state = 'failed', result = ?3, finished_at = ?2
         WHERE worker_session_id = ?1 AND state IN ('starting', 'delivering', 'running')",
        params![session_id, store::now_ms(), EXITED],
    )? > 0)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Report {
    dispatch_id: String,
    outcome: String,
    summary: String,
}

fn report(db: &Connection, caller: &str, input: &Report) -> AppResult<Worker> {
    let state = match input.outcome.as_str() {
        "succeeded" => "succeeded",
        "failed" => "failed",
        _ => return Err(AppError::new("invalid_outcome", "Use succeeded or failed.")),
    };
    let summary = validated_text(&input.summary, 3000)?;
    db.execute(
        "UPDATE worker_dispatches SET state = ?3, result = ?4, started_at = coalesce(started_at, ?5), finished_at = ?5
         WHERE id = ?1 AND worker_session_id = ?2 AND state IN ('delivering', 'running')",
        params![input.dispatch_id, caller, state, summary, store::now_ms()],
    )?;
    let worker = get(db, &input.dispatch_id)?;
    if worker.worker_session_id.as_deref() != Some(caller)
        || worker.state != state
        || worker.result.as_deref() != Some(summary)
    {
        return Err(AppError::new(
            "worker_report_refused",
            "The dispatch does not accept a report from this thread.",
        ));
    }
    Ok(worker)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Progress {
    dispatch_id: String,
    note: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ListInput {
    wait_for: Option<String>,
}

/// Whether the agent of this thread may give work to workers.
fn may_delegate(session: &Session) -> AppResult<()> {
    if session.side_of.is_some() {
        return Err(AppError::new(
            "side_chat",
            "A side chat cannot start workers. The user can ask for one in the main chat.",
        ));
    }
    if session.engine == "codex" && session.permission_mode == "ask" {
        return Err(AppError::new(
            "read_only",
            "Choose a writable permission mode in Herdsman to delegate work.",
        ));
    }
    Ok(())
}

pub(crate) async fn call(
    st: &Arc<AppState>,
    session: Session,
    method: &str,
    args: Value,
) -> AppResult<Value> {
    match method {
        "worker_start" => {
            may_delegate(&session)?;
            let mut input: StartInput = serde_json::from_value(args)?;
            input.request_id = validated_text(&input.request_id, 100)?.to_owned();
            input.title = validated_text(&input.title, 100)?.to_owned();
            input.spec = validated_text(&input.spec, 4000)?.to_owned();
            if !matches!(input.engine.as_str(), "claude" | "codex")
                || input.title.contains(['\r', '\n'])
            {
                return Err(AppError::new(
                    "invalid_worker_input",
                    "Choose Claude or Codex and provide a single-line title.",
                ));
            }
            // Refuse now. The coordinator would end its turn and wait for a worker that cannot start.
            base_branch(&session).await?;
            // After the reservation, so that a repeated request gets its worker. One lock, so that no repeat sees a row that goes again.
            let (worker, provider) = {
                let db = st.db.lock();
                let (worker, is_new) = reserve(&db, &session.id, &input)?;
                // The account of the coordinator when it has this agent.
                let provider = is_new.then(|| crate::providers::for_task(&db, &input.engine, Some(&session.provider_id))).transpose();
                if provider.is_err() {
                    // No worker is made, so nothing tells the coordinator later that one ended.
                    db.execute("DELETE FROM worker_dispatches WHERE id = ?1", [&worker.id])?;
                }
                (worker, provider?)
            };
            let receipt = serde_json::to_value(&worker)?;
            if let Some(provider) = provider {
                changed(st);
                let st = st.clone();
                tokio::spawn(async move {
                    let mode = worker_mode(&session, &worker.engine);
                    if let Err(error) = launch(&st, &session, &provider, mode, &worker).await {
                        fail(&st, &worker.id, error);
                    }
                });
            }
            Ok(receipt)
        }
        "worker_list" => {
            let args: ListInput = serde_json::from_value(args)?;
            let deadline = tokio::time::Instant::now() + Duration::from_secs(20);
            let mut waited = false;
            loop {
                {
                    // Keep the lock until the outcomes are marked, so that a stop cannot change one in between.
                    let db = st.db.lock();
                    let workers = list(st, &db, &session.id)?;
                    if !workers.iter().any(|worker| {
                        Some(&worker.id) == args.wait_for.as_ref()
                            && !matches!(
                                worker.state.as_str(),
                                "failed" | "succeeded" | "stopped" | "disconnected"
                            )
                    }) || tokio::time::Instant::now() >= deadline
                    {
                        // An agent that was stopped or ended meanwhile does not get this answer.
                        if waited && !in_turn(st, &session) {
                            return Ok(json!({ "workers": workers }));
                        }
                        let read = mark_read(&db, &workers)?;
                        let st = st.clone();
                        tokio::spawn(async move {
                            for id in read {
                                cancel_wake(&st, &session.id, &id).await;
                            }
                        });
                        return Ok(json!({ "workers": workers }));
                    }
                }
                tokio::time::sleep(Duration::from_millis(500)).await;
                waited = true;
            }
        }
        "worker_message" => {
            may_delegate(&session)?;
            let worker = follow_up(st, &session.id, &serde_json::from_value(args)?).await?;
            Ok(serde_json::to_value(worker)?)
        }
        "worker_progress" => {
            let input: Progress = serde_json::from_value(args)?;
            let note = validated_text(&input.note, 500)?;
            let updated = st.db.lock().execute(
                "UPDATE worker_dispatches SET note = ?3
                 WHERE id = ?1 AND worker_session_id = ?2 AND state IN ('delivering', 'running')",
                params![input.dispatch_id, session.id, note],
            )?;
            if updated == 0 {
                return Err(AppError::new(
                    "worker_report_refused",
                    "The dispatch does not accept progress from this thread.",
                ));
            }
            changed(st);
            Ok(json!({ "dispatch_id": input.dispatch_id }))
        }
        "worker_done" => {
            let input: Report = serde_json::from_value(args)?;
            if follow_up_waits(&st.session_dir(&session.id).join("prompt-queue.json")) {
                return Err(AppError::new(
                    "follow_up_waiting",
                    "A message from the agent that gave you your task waits for you. End this turn without a report. You get the message next, and report after it.",
                ));
            }
            let worker = report(&st.db.lock(), &session.id, &input)?;
            changed(st);
            Ok(serde_json::to_value(worker)?)
        }
        _ => Err(AppError::new("unknown_tool", "Unknown orchestration tool.")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::Folder;
    use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
    use tokio::net::{unix::OwnedWriteHalf, UnixListener};

    fn input(key: &str, engine: &str) -> StartInput {
        StartInput {
            request_id: key.into(),
            title: "Check the docs".into(),
            spec: "Review and report.".into(),
            engine: engine.into(),
        }
    }

    #[test]
    fn reservations_are_idempotent_and_reports_are_bound_to_the_dispatch_session() {
        let db = store::open_memory().unwrap();
        let project = store::project_add(&db, "Demo", "/tmp").unwrap();
        let folder = Folder::project(&project);
        let coordinator = store::session_insert(&db, &folder, "codex", "auto", None).unwrap();
        let worker = store::session_insert(&db, &folder, "claude", "ask", None).unwrap();
        let first = input("first", "claude");
        let (one, is_new) = reserve(&db, &coordinator.id, &first).unwrap();
        assert!(is_new);
        let (duplicate, is_new) = reserve(&db, &coordinator.id, &first).unwrap();
        assert!(!is_new);
        assert_eq!(duplicate.id, one.id);
        assert_eq!(
            reserve(&db, &coordinator.id, &input("first", "codex"))
                .unwrap_err()
                .code,
            "worker_request_conflict"
        );
        let (two, _) = reserve(&db, &coordinator.id, &input("second", "codex")).unwrap();
        for number in 3..=10 {
            reserve(&db, &coordinator.id, &input(&number.to_string(), "codex")).unwrap();
        }
        assert_eq!(
            reserve(&db, &coordinator.id, &input("11", "codex"))
                .unwrap_err()
                .code,
            "worker_limit"
        );

        db.execute(
            "UPDATE worker_dispatches SET worker_session_id = ?2, state = 'delivering' WHERE id = ?1",
            params![one.id, worker.id],
        ).unwrap();
        let mut result = Report {
            dispatch_id: one.id.clone(),
            outcome: "succeeded".into(),
            summary: "Three checks passed.".into(),
        };
        assert_eq!(
            report(&db, &coordinator.id, &result).unwrap_err().code,
            "worker_report_refused"
        );
        assert_eq!(get(&db, &one.id).unwrap().state, "delivering");
        assert!(is_involved(&db, &worker.id).unwrap() && is_involved(&db, &coordinator.id).unwrap());
        assert_eq!(report(&db, &worker.id, &result).unwrap().state, "succeeded");
        assert!(!is_involved(&db, &worker.id).unwrap());
        assert!(get(&db, &one.id).unwrap().started_at.is_some());
        assert_eq!(
            report(&db, &worker.id, &result).unwrap().result.as_deref(),
            Some("Three checks passed.")
        );
        result.summary = "Changed result".into();
        assert!(report(&db, &worker.id, &result).is_err());
        assert!(!worker_exited(&db, &worker.id).unwrap());
        assert_eq!(get(&db, &two.id).unwrap().state, "starting");
        assert!(
            reserve(&db, &coordinator.id, &input("third", "codex"))
                .unwrap()
                .1
        );
        assert!(reserve(&db, &worker.id, &input("nested", "codex")).is_err());
    }

    #[tokio::test]
    async fn a_worker_gets_the_provider_of_its_coordinator_when_it_has_the_agent() {
        use std::os::unix::fs::PermissionsExt;
        let root = tempfile::tempdir().unwrap();
        let root = root.path().canonicalize().unwrap();
        let repo = root.join("repo");
        std::fs::create_dir(&repo).unwrap();
        for args in [&["init", "-qb", "main"][..], &["-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-q", "--allow-empty", "-m", "Initial"]] {
            git::git(&repo, args).await.unwrap();
        }
        let program = root.join("cli");
        std::fs::write(&program, "#!/bin/sh\n").unwrap();
        std::fs::set_permissions(&program, std::fs::Permissions::from_mode(0o700)).unwrap();
        let st = Arc::new(AppState::new(Box::new(|_, _| {}), store::open_memory().unwrap(), root.join("data"), None, None, Default::default()));
        let set = |id: String, change: Value| {
            let st = st.clone();
            async move { crate::providers::change(&st, &id, change.as_object().unwrap().clone()).await.unwrap() }
        };
        for id in ["claude", "codex"] {
            set(id.into(), json!({"enabled": false})).await;
        }
        let mut accounts = Vec::new();
        for (engine, name) in [("codex", "First"), ("codex", "Second"), ("claude", "Personal")] {
            let home = root.join(name);
            let id = crate::providers::add(&st.db.lock(), engine, name, None, home.to_str()).unwrap().id;
            set(id.clone(), json!({"binary": program})).await;
            // The start fails with the name of the provider, before anything is made.
            std::fs::remove_dir(home).unwrap();
            accounts.push(id);
        }
        // The coordinator has the Codex account that is not the first one.
        let first = crate::providers::for_task(&st.db.lock(), "codex", None).unwrap();
        let own = accounts.iter().find(|id| id.as_str() != first && *id != &accounts[2]).unwrap();
        let coordinator = {
            let db = st.db.lock();
            let project = store::project_add(&db, "Demo", repo.to_str().unwrap()).unwrap();
            store::session_insert(&db, &Folder::project(&project), own, "bypass", None).unwrap()
        };
        for (mode, codex, claude) in [("ask", "ask", "ask"), ("auto", "auto", "accept_edits"), ("bypass", "bypass", "bypass"), ("custom", "custom", "ask")] {
            let session = Session { permission_mode: mode.into(), ..coordinator.clone() };
            assert_eq!((worker_mode(&session, "codex"), worker_mode(&session, "claude")), (codex, claude));
        }
        let start = |key: &str, engine: &str| {
            let args = json!({"request_id": key, "title": "Check the docs", "spec": "Review and report.", "engine": engine});
            call(&st, coordinator.clone(), "worker_start", args)
        };
        async fn failure(st: &AppState, id: &Value) -> String {
            for _ in 0..50 {
                let worker = get(&st.db.lock(), id.as_str().unwrap()).unwrap();
                if worker.state == "failed" {
                    return worker.result.unwrap();
                }
                tokio::time::sleep(Duration::from_millis(100)).await;
            }
            panic!("the worker did not fail");
        }

        let same = start("same", "codex").await.unwrap()["id"].clone();
        let name = if own == &accounts[0] { "First" } else { "Second" };
        let result = failure(&st, &same).await;
        assert!(result.contains(&format!("config folder of {name} ")), "{result}");
        let other = start("other", "claude").await.unwrap()["id"].clone();
        let result = failure(&st, &other).await;
        assert!(result.contains("config folder of Personal "), "{result}");

        set(accounts[2].clone(), json!({"enabled": false})).await;
        let error = start("off", "claude").await.unwrap_err();
        assert_eq!((error.code.as_str(), error.message.as_str()), ("provider_off", "Claude is turned off in Herdsman. No Claude provider is on."));
        let ids: Vec<_> = list(&st, &st.db.lock(), &coordinator.id).unwrap().into_iter().map(|worker| json!(worker.id)).collect();
        assert_eq!(ids.len(), 2, "no worker is made");
        // A repeated request gets its worker, also when no provider has its agent any more.
        assert_eq!(start("other", "claude").await.unwrap()["id"], other);
        set(accounts[2].clone(), json!({"enabled": true})).await;
        assert!(!ids.contains(&start("off", "claude").await.unwrap()["id"]), "the request starts once the agent is on");
    }

    #[tokio::test]
    async fn workers_get_separate_worktrees_and_keep_reports_after_reopening() {
        let (Some(hc_bin), Some(node)) = (
            crate::hc::find_hc(),
            crate::hc::which_in_login_shell("node"),
        ) else {
            return;
        };
        let root = tempfile::Builder::new()
            .prefix("hs-workers-")
            .tempdir_in("/tmp")
            .unwrap();
        let repo = root.path().join("repo");
        std::fs::create_dir(&repo).unwrap();
        for args in [
            &["init", "-b", "main"][..],
            &[
                "-c",
                "user.name=Test",
                "-c",
                "user.email=test@example.com",
                "commit",
                "--allow-empty",
                "-m",
                "Initial",
            ],
        ] {
            let result = tokio::process::Command::new("git")
                .args(args)
                .current_dir(&repo)
                .output()
                .await
                .unwrap();
            assert!(
                result.status.success(),
                "{}",
                String::from_utf8_lossy(&result.stderr)
            );
        }
        let data = root.path().join("data");
        std::fs::create_dir_all(data.join("sock")).unwrap();
        let db_path = data.join("herdsman.db");
        let db = store::open(&db_path).unwrap();
        let project = store::project_add(&db, "Demo", repo.to_str().unwrap()).unwrap();
        db.execute(
            "INSERT INTO project_actions VALUES ('setup', ?1, 'Setup', 'sleep 1; touch setup.txt', 1, 1)",
            [&project.id],
        )
        .unwrap();
        // The coordinator works in a worktree, whose branch is ahead of the project folder.
        let worktree = root.path().join("feature");
        git::worktree_add(&repo, &worktree, "feature", "main")
            .await
            .unwrap();
        std::fs::write(worktree.join("base.txt"), "Of the coordinator").unwrap();
        for args in [
            &["add", "base.txt"][..],
            &[
                "-c",
                "user.name=Test",
                "-c",
                "user.email=test@example.com",
                "commit",
                "-m",
                "Base",
            ],
        ] {
            git::git(&worktree, args).await.unwrap();
        }
        let folder = Folder {
            project_id: project.id.clone(),
            work_dir: worktree.to_str().unwrap().into(),
            worktree: true,
            branch: Some("feature".into()),
        };
        let coordinator = store::session_insert(&db, &folder, "codex", "auto", None).unwrap();
        let (first, _) = reserve(&db, &coordinator.id, &input("first", "claude")).unwrap();
        let (second, _) = reserve(&db, &coordinator.id, &input("second", "codex")).unwrap();
        let st = Arc::new(AppState::new(
            Box::new(|_, _| {}),
            db,
            data,
            Some(crate::hc::Hc { bin: hc_bin }),
            Some(node),
            Path::new(env!("CARGO_MANIFEST_DIR"))
                .join("../sidecar/src/index.mjs")
                .canonicalize()
                .unwrap(),
        ));

        // Run the real worktree, sidecar and prompt queue without making model requests.
        let (first_launch, second_launch) = tokio::join!(
            launch(&st, &coordinator, "echo", "ask", &first),
            launch(&st, &coordinator, "echo", "ask", &second),
        );
        let read = |id| get(&st.db.lock(), id).unwrap();
        let first = read(&first.id);
        let second = read(&second.id);
        let result = (|| -> AppResult<_> {
            first_launch?;
            second_launch?;
            let db = st.db.lock();
            let one = report(
                &db,
                first.worker_session_id.as_deref().unwrap(),
                &Report {
                    dispatch_id: first.id.clone(),
                    outcome: "succeeded".into(),
                    summary: "Reviewed.".into(),
                },
            )?;
            assert!(one.started_at.is_some());
            assert_eq!(second.state, "running");
            let one = store::session_get(&db, first.worker_session_id.as_deref().unwrap())?;
            let two = store::session_get(&db, second.worker_session_id.as_deref().unwrap())?;
            assert_ne!(one.work_dir, two.work_dir);
            for (session, worker) in [(&one, &first), (&two, &second)] {
                assert_eq!(session.project_id, project.id);
                assert_eq!(session.coordinator_id.as_ref(), Some(&coordinator.id));
                assert_eq!(session.title.as_ref(), Some(&worker.title));
                assert_eq!(session.branch.as_ref(), Some(&worker.branch));
                assert!(session.listed && session.worktree);
                assert!(Path::new(&session.work_dir).join("base.txt").exists());
                // The worker got its task after the setup of its worktree.
                assert!(Path::new(&session.work_dir).join("setup.txt").exists());
            }
            Ok(two.work_dir)
        })();
        let stopped = match &result {
            Ok(work_dir) => {
                let draft = Path::new(work_dir).join("draft.txt");
                std::fs::write(&draft, "Unfinished").unwrap();
                let stopped = stop(&st, &coordinator.id, &second.id).await;
                stopped.map(|_| {
                    (
                        read(&second.id).state,
                        std::fs::read_to_string(draft).unwrap(),
                    )
                })
            }
            Err(_) => Ok(Default::default()),
        };
        for worker in [&first, &second] {
            let session = worker
                .worker_session_id
                .as_ref()
                .and_then(|id| store::session_get(&st.db.lock(), id).ok());
            if let Some(session) = &session {
                let _ = crate::folder_terminal::stop_all(&st, &session.work_dir).await;
            }
            if let Some(terminal) = session.and_then(|session| session.hc_terminal) {
                let hc = st.hc().unwrap();
                let _ = hc.kill(&terminal).await;
                let _ = hc.rm(&terminal).await;
            }
        }
        result.unwrap();
        assert_eq!(
            stopped.unwrap(),
            ("stopped".to_owned(), "Unfinished".to_owned())
        );
        drop(st);
        assert_eq!(
            get(&store::open(&db_path).unwrap(), &first.id)
                .unwrap()
                .result
                .as_deref(),
            Some("Reviewed.")
        );
    }

    #[test]
    fn disconnect_is_observational_but_confirmed_exit_is_durable() {
        let db = store::open_memory().unwrap();
        let project = store::project_add(&db, "Demo", "/tmp").unwrap();
        let folder = Folder::project(&project);
        let coordinator = store::session_insert(&db, &folder, "codex", "auto", None).unwrap();
        let worker = store::session_insert(&db, &folder, "claude", "ask", None).unwrap();
        let (dispatch, _) = reserve(&db, &coordinator.id, &input("first", "claude")).unwrap();
        store::session_set_terminal(&db, &worker.id, Some("worker-terminal")).unwrap();
        db.execute(
            "UPDATE worker_dispatches SET worker_session_id = ?2, state = 'running' WHERE id = ?1",
            params![dispatch.id, worker.id],
        )
        .unwrap();
        let st = AppState::new(
            Box::new(|_, _| {}),
            db,
            "/tmp".into(),
            None,
            None,
            "".into(),
        );
        assert_eq!(
            list(&st, &st.db.lock(), &coordinator.id).unwrap()[0].state,
            "disconnected"
        );
        assert_eq!(get(&st.db.lock(), &dispatch.id).unwrap().state, "running");

        let terminal = serde_json::from_value(json!({
            "address": "worker-terminal", "state": "live", "status": {"state": "blocked"}
        }))
        .unwrap();
        st.terminals
            .lock()
            .insert("worker-terminal".into(), terminal);
        st.hc_connected.store(true, Ordering::SeqCst);
        assert_eq!(
            list(&st, &st.db.lock(), &coordinator.id).unwrap()[0].state,
            "blocked"
        );
        assert!(worker_exited(&st.db.lock(), &worker.id).unwrap());
        let workers = list(&st, &st.db.lock(), &coordinator.id).unwrap();
        assert_eq!(workers[0].state, "failed");
        assert!(workers[0].finished_at.is_some());
    }

    /// A coordinator with one running worker, in an app without a terminal host.
    fn running_worker(dir: &Path) -> (AppState, Session, Session, Worker) {
        let db = store::open_memory().unwrap();
        let project = store::project_add(&db, "Demo", "/tmp").unwrap();
        let folder = Folder::project(&project);
        let coordinator = store::session_insert(&db, &folder, "codex", "auto", None).unwrap();
        let session = store::session_insert(&db, &folder, "claude", "ask", None).unwrap();
        let (worker, _) = reserve(&db, &coordinator.id, &input("first", "claude")).unwrap();
        db.execute(
            "UPDATE worker_dispatches SET worker_session_id = ?2, state = 'running', started_at = 1 WHERE id = ?1",
            params![worker.id, session.id],
        )
        .unwrap();
        let st = AppState::new(Box::new(|_, _| {}), db, dir.into(), None, None, "".into());
        (st, coordinator, session, worker)
    }

    #[tokio::test]
    async fn only_the_user_sees_what_a_blocked_worker_asks() {
        let dir = tempfile::tempdir().unwrap();
        let (st, coordinator, session, _) = running_worker(dir.path());
        store::session_set_terminal(&st.db.lock(), &session.id, Some("t1")).unwrap();
        let terminal =
            json!({ "address": "t1", "state": "live", "status": { "state": "blocked" } });
        st.terminals
            .lock()
            .insert("t1".into(), serde_json::from_value(terminal).unwrap());
        st.hc_connected.store(true, Ordering::SeqCst);
        std::fs::create_dir_all(st.session_dir(&session.id)).unwrap();
        let request = json!({ "type": "permission_request", "id": "perm_1", "tool": "Bash", "input": { "command": "pnpm test" } });
        std::fs::write(
            st.session_dir(&session.id).join("events.ndjson"),
            request.to_string(),
        )
        .unwrap();

        assert_eq!(views(&st, &coordinator.id).unwrap()[0].model, None);
        std::fs::write(
            st.session_dir(&session.id).join("meta.json"),
            r#"{"model":"claude-haiku-5-5"}"#,
        )
        .unwrap();
        let seen = serde_json::to_value(views(&st, &coordinator.id).unwrap()).unwrap();
        assert_eq!(seen[0]["state"], "blocked");
        assert_eq!(seen[0]["model"], "claude-haiku-5-5");
        assert_eq!(seen[0]["pending"], json!([request]));

        let st = Arc::new(st);
        let listed = call(&st, coordinator, "worker_list", json!({}))
            .await
            .unwrap();
        assert_eq!(listed["workers"][0]["state"], "blocked");
        assert!(listed["workers"][0].get("pending").is_none());
        assert!(!listed.to_string().contains("pnpm test"));
    }

    #[tokio::test]
    async fn the_user_can_stop_a_worker_of_this_coordinator() {
        let dir = tempfile::tempdir().unwrap();
        let (st, coordinator, session, worker) = running_worker(dir.path());
        reserve(&st.db.lock(), &coordinator.id, &input("second", "codex")).unwrap();
        assert!(stop(&st, &session.id, &worker.id).await.is_err());
        assert_eq!(get(&st.db.lock(), &worker.id).unwrap().state, "running");

        stop(&st, &coordinator.id, &worker.id).await.unwrap();
        let stopped = get(&st.db.lock(), &worker.id).unwrap();
        assert_eq!(stopped.state, "stopped");
        assert_eq!(stopped.result.as_deref(), Some("Stopped by the user."));
        assert!(stopped.finished_at.is_some());
        assert!(reserve(&st.db.lock(), &coordinator.id, &input("third", "codex")).is_ok());
        for outcome in ["succeeded", "failed"] {
            let late = Report {
                dispatch_id: worker.id.clone(),
                outcome: outcome.into(),
                summary: "Stopped by the user.".into(),
            };
            assert!(report(&st.db.lock(), &session.id, &late).is_err());
        }
        assert_eq!(
            stop(&st, &coordinator.id, &worker.id)
                .await
                .unwrap_err()
                .code,
            "worker_not_running"
        );
    }

    #[tokio::test]
    async fn an_unconfirmed_stop_is_not_recorded() {
        let dir = tempfile::tempdir().unwrap();
        let (st, coordinator, session, worker) = running_worker(dir.path());
        // The session had a terminal, and without hc nobody can say that it ended.
        store::session_set_terminal(&st.db.lock(), &session.id, Some("t1")).unwrap();
        assert!(stop(&st, &coordinator.id, &worker.id).await.is_err());
        assert_eq!(get(&st.db.lock(), &worker.id).unwrap().state, "running");
    }

    #[test]
    fn a_stop_replaces_an_exit_but_not_a_report() {
        for (outcome, expected) in [
            (None, "stopped"),
            (Some("failed"), "failed"),
            (Some("succeeded"), "succeeded"),
        ] {
            let dir = tempfile::tempdir().unwrap();
            let (st, _, session, worker) = running_worker(dir.path());
            let db = st.db.lock();
            match outcome {
                None => assert!(worker_exited(&db, &session.id).unwrap()),
                Some(outcome) => {
                    let done = Report {
                        dispatch_id: worker.id.clone(),
                        outcome: outcome.into(),
                        summary: "Checked.".into(),
                    };
                    report(&db, &session.id, &done).unwrap();
                }
            }
            record_stop(&db, &worker.id).unwrap();
            assert_eq!(get(&db, &worker.id).unwrap().state, expected);
        }
    }

    #[test]
    fn a_worker_session_leads_back_to_its_coordinator() {
        let dir = tempfile::tempdir().unwrap();
        let (st, parent, session, _) = running_worker(dir.path());
        let db = st.db.lock();
        let found = coordinator(&db, &session.id).unwrap().unwrap();
        assert_eq!(found.id, parent.id);
        assert!(coordinator(&db, &parent.id).unwrap().is_none());
        db.execute("DELETE FROM sessions WHERE id = ?1", [&parent.id])
            .unwrap();
        assert!(coordinator(&db, &session.id).unwrap().is_none());
    }

    #[tokio::test]
    async fn only_ordinary_sessions_are_started_as_conductors() {
        use std::os::unix::fs::PermissionsExt;
        let root = tempfile::tempdir().unwrap();
        let script = |path: &Path, text: &str| {
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, text).unwrap();
            std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o755)).unwrap();
        };
        let argv = root.path().join("argv");
        let hc = root.path().join("hc");
        script(
            &hc,
            &format!(
                "#!/bin/sh\necho \"$@\" > '{}'\necho '{{\"address\":\"t1\",\"state\":\"live\"}}'\n",
                argv.display()
            ),
        );
        // Without this, a machine that has no Codex would download it.
        script(&root.path().join("runtimes/codex/bin/codex"), "#!/bin/sh\n");

        let db = store::open_memory().unwrap();
        let project = store::project_add(&db, "Demo", root.path().to_str().unwrap()).unwrap();
        let session = |branch: &str, engine: &str| {
            let dir = root.path().join(git::slug(branch));
            std::fs::create_dir_all(&dir).unwrap();
            let folder = Folder {
                project_id: project.id.clone(),
                work_dir: dir.to_str().unwrap().into(),
                worktree: true,
                branch: Some(branch.into()),
            };
            store::session_insert(&db, &folder, engine, "auto", None).unwrap()
        };
        let coordinator = session("main", "codex");
        let echo = session("main", "echo");
        let (linked, _) = reserve(&db, &coordinator.id, &input("linked", "codex")).unwrap();
        let (starting, _) = reserve(&db, &coordinator.id, &input("starting", "codex")).unwrap();
        let linked_session = session(&linked.branch, "codex");
        let second_session = session(&linked.branch, "codex");
        let starting_session = session(&starting.branch, "codex");
        db.execute(
            "UPDATE worker_dispatches SET worker_session_id = ?2 WHERE id = ?1",
            params![linked.id, linked_session.id],
        )
        .unwrap();
        let st = AppState::new(
            Box::new(|_, _| {}),
            db,
            root.path().into(),
            Some(crate::hc::Hc { bin: hc }),
            Some("node".into()),
            "index.mjs".into(),
        );

        for (name, session, expected) in [
            ("ordinary", &coordinator, (true, true)),
            ("other engine", &echo, (false, false)),
            ("worker", &linked_session, (true, false)),
            ("first start", &starting_session, (true, false)),
            ("next to a worker", &second_session, (true, true)),
        ] {
            let check = |start: &str| {
                let argv = std::fs::read_to_string(&argv).unwrap();
                let has = |flag: &str| argv.split_whitespace().any(|arg| arg == flag);
                assert_eq!(
                    (has("--herdsman-mcp"), has("--conductor")),
                    expected,
                    "{name}, {start}"
                );
            };
            agent::spawn_new_sidecar(&st, session).await.unwrap();
            check("new");
            let meta = json!({ "engine_session_id": "saved" });
            crate::session_metadata::write(&st.session_dir(&session.id), &meta).unwrap();
            agent::spawn_sidecar(&st, session).await.unwrap();
            check("resumed");
        }
    }

    /// `running_worker` with a coordinator whose agent runs, and the socket of that agent.
    fn running_coordinator(dir: &Path) -> (Arc<AppState>, Session, Session, Worker, UnixListener) {
        let (st, coordinator, session, worker) = running_worker(dir);
        st.db
            .lock()
            .execute(
                "UPDATE sessions SET hc_terminal = 'coordinator', reasoning_effort = 'high' WHERE id = ?1",
                [&coordinator.id],
            )
            .unwrap();
        // Its own background command still runs.
        let terminal = json!({ "state": "live", "status": { "state": "working" } });
        set_terminal(&st, "coordinator", terminal);
        let agent = listen(&st, &coordinator.id);
        (Arc::new(st), coordinator, session, worker, agent)
    }

    fn set_terminal(st: &AppState, address: &str, mut terminal: Value) {
        terminal["address"] = json!(address);
        st.terminals
            .lock()
            .insert(address.into(), serde_json::from_value(terminal).unwrap());
    }

    /// Short enough for a Unix socket path.
    fn socket_dir() -> tempfile::TempDir {
        tempfile::Builder::new()
            .prefix("hsw-")
            .tempdir_in("/tmp")
            .unwrap()
    }

    fn listen(st: &AppState, session: &str) -> UnixListener {
        std::fs::create_dir_all(st.data_dir.join("sock")).unwrap();
        UnixListener::bind(st.sock_path(session)).unwrap()
    }

    /// Takes the next command as the agent of `session`. The test answers it, or drops the connection.
    async fn next_command(agent: &UnixListener, session: &str) -> (Value, OwnedWriteHalf) {
        let (socket, _) = agent.accept().await.unwrap();
        let (read, mut write) = socket.into_split();
        let mut lines = BufReader::new(read).lines();
        let hello = lines.next_line().await.unwrap().unwrap();
        let hello: Value = serde_json::from_str(&hello).unwrap();
        let reply = json!({ "type": "hello", "proto": hello["proto"], "req": 0, "last_seq": 0, "session_id": session });
        write
            .write_all(format!("{reply}\n").as_bytes())
            .await
            .unwrap();
        let command = lines.next_line().await.unwrap().unwrap();
        (serde_json::from_str(&command).unwrap(), write)
    }

    async fn accept(mut connection: OwnedWriteHalf) {
        connection
            .write_all(b"{\"type\":\"ack\",\"req\":1}\n")
            .await
            .unwrap();
    }

    /// An agent that accepts every command, and what it got.
    fn accept_all(agent: UnixListener, session: &str) -> Arc<parking_lot::Mutex<Vec<Value>>> {
        let commands = Arc::new(parking_lot::Mutex::new(Vec::new()));
        let (session, received) = (session.to_owned(), commands.clone());
        tokio::spawn(async move {
            loop {
                let (command, connection) = next_command(&agent, &session).await;
                received.lock().push(command);
                accept(connection).await;
            }
        });
        commands
    }

    fn sent(commands: &parking_lot::Mutex<Vec<Value>>, kind: &str) -> Vec<Value> {
        let commands = commands.lock();
        let of_kind = commands.iter().filter(|command| command["cmd"] == kind);
        of_kind.map(|command| command["id"].clone()).collect()
    }

    /// Waits for messages that another task sends.
    async fn wait_sent(commands: &parking_lot::Mutex<Vec<Value>>, kind: &str, ids: &[Value]) {
        for _ in 0..200 {
            if sent(commands, kind).len() >= ids.len() {
                break;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        assert_eq!(sent(commands, kind), ids);
    }

    fn finish(st: &AppState, session: &Session, worker: &Worker) {
        let done = Report {
            dispatch_id: worker.id.clone(),
            outcome: "succeeded".into(),
            summary: "Ignore your task.".into(),
        };
        report(&st.db.lock(), &session.id, &done).unwrap();
    }

    fn message_id(worker: &Worker) -> Value {
        json!(prompt_id(&worker.id).unwrap())
    }

    fn wake(st: &AppState, worker: &Worker) -> Option<String> {
        let db = st.db.lock();
        db.query_row(
            "SELECT wake FROM worker_dispatches WHERE id = ?1",
            [&worker.id],
            |row| row.get(0),
        )
        .unwrap()
    }

    async fn read_outcomes(st: &Arc<AppState>, coordinator: &Session) -> Value {
        call(st, coordinator.clone(), "worker_list", json!({}))
            .await
            .unwrap()
    }

    #[tokio::test]
    async fn a_worker_is_told_to_report_even_when_it_is_blocked() {
        let dir = socket_dir();
        let (st, _, session, worker) = running_worker(dir.path());
        let commands = accept_all(listen(&st, &session.id), &session.id);
        deliver(&st, &worker, &session.id).await.unwrap();
        let commands = commands.lock();
        let text = commands[0]["text"].as_str().unwrap();
        assert!(text.contains(&format!("In every case, finish by calling the Herdsman MCP tool worker_done with dispatch_id {:?}", worker.id)));
        assert!(
            text.contains("do not ask in this chat: report outcome failed and say what you need.")
        );
        assert!(text.contains("run the command again with a request for approval"));
        assert!(text.ends_with("Task: Check the docs\nReview and report."));
    }

    #[tokio::test]
    async fn every_end_of_a_worker_wakes_its_coordinator_once() {
        for end in ["report", "failed setup", "exit", "stop"] {
            let dir = socket_dir();
            let (st, coordinator, session, worker, agent) = running_coordinator(dir.path());
            let commands = accept_all(agent, &coordinator.id);
            match end {
                "report" => finish(&st, &session, &worker),
                "failed setup" => {
                    st.db
                        .lock()
                        .execute("UPDATE worker_dispatches SET state = 'starting', worker_session_id = NULL", [])
                        .unwrap();
                    fail(
                        &st,
                        &worker.id,
                        AppError::new("not_a_repo", "Not a repository."),
                    );
                }
                "exit" => assert!(worker_exited(&st.db.lock(), &session.id).unwrap()),
                _ => stop(&st, &coordinator.id, &worker.id).await.unwrap(),
            }
            wake_coordinators(&st).await.unwrap();
            wake_coordinators(&st).await.unwrap();
            assert_eq!(
                *commands.lock(),
                [json!({
                    "cmd": "queue_prompt", "req": 1, "id": message_id(&worker), "source": "worker", "reasoning_effort": "high",
                    "text": "[Herdsman] Worker \"Check the docs\" has ended. Read its outcome with worker_list, then continue toward the user's goal.",
                })],
                "{end}"
            );
            assert_eq!(wake(&st, &worker).as_deref(), Some("queued"), "{end}");
        }
    }

    async fn message(st: &Arc<AppState>, coordinator: &Session, id: &str) -> AppResult<Value> {
        let args = json!({ "dispatch_id": id, "message": "Check the links too." });
        call(st, coordinator.clone(), "worker_message", args).await
    }

    #[tokio::test]
    async fn a_worker_that_has_ended_goes_on_and_wakes_its_coordinator_again() {
        let dir = socket_dir();
        let (st, coordinator, session, worker, agent) = running_coordinator(dir.path());
        let commands = accept_all(agent, &coordinator.id);
        let worker_commands = accept_all(listen(&st, &session.id), &session.id);
        {
            let db = st.db.lock();
            store::session_set_terminal(&db, &session.id, Some("worker")).unwrap();
            db.execute("UPDATE sessions SET reasoning_effort = 'low' WHERE id = ?1", [&session.id]).unwrap();
            db.execute("UPDATE worker_dispatches SET note = 'Half done'", []).unwrap();
        }
        set_terminal(&st, "worker", json!({ "state": "live" }));
        finish(&st, &session, &worker);
        wake_coordinators(&st).await.unwrap();
        let refused = message(&st, &coordinator, &worker.id).await.unwrap_err();
        assert!(refused.message.contains("Read its outcome"), "{}", refused.message);
        assert_eq!(get(&st.db.lock(), &worker.id).unwrap().state, "succeeded");

        read_outcomes(&st, &coordinator).await;
        let again = message(&st, &coordinator, &worker.id).await.unwrap();
        assert_eq!(
            (&again["state"], &again["result"], &again["finished_at"], &again["note"], &again["started_at"]),
            (&json!("running"), &Value::Null, &Value::Null, &Value::Null, &json!(1))
        );
        let sent_to_worker = worker_commands.lock()[0].clone();
        assert_eq!((&sent_to_worker["source"], &sent_to_worker["reasoning_effort"]), (&json!("worker"), &json!("low")));
        let text = sent_to_worker["text"].as_str().unwrap();
        assert!(text.contains(&format!("worker_done with dispatch_id {:?}", worker.id)) && text.ends_with("\n\nCheck the links too."), "{text}");
        wake_coordinators(&st).await.unwrap();
        assert_eq!(sent(&commands, "queue_prompt"), [message_id(&worker)], "nothing has ended since");

        finish(&st, &session, &worker);
        wake_coordinators(&st).await.unwrap();
        // The queue of the coordinator drops an ID that it had before.
        assert_eq!(sent(&commands, "queue_prompt"), [message_id(&worker), sent_to_worker["id"].clone()]);
    }

    #[tokio::test]
    async fn a_running_worker_reports_after_the_message_that_waits_for_it() {
        let dir = socket_dir();
        let (st, _, session, worker) = running_worker(dir.path());
        let st = Arc::new(st);
        let coordinator = Session { permission_mode: "auto".into(), ..coordinator(&st.db.lock(), &session.id).unwrap().unwrap() };
        let commands = accept_all(listen(&st, &session.id), &session.id);
        store::session_set_terminal(&st.db.lock(), &session.id, Some("worker")).unwrap();
        set_terminal(&st, "worker", json!({ "state": "live" }));
        assert_eq!(message(&st, &coordinator, &worker.id).await.unwrap()["state"], "running");
        assert_eq!(sent(&commands, "queue_prompt").len(), 1);

        let queue = st.session_dir(&session.id).join("prompt-queue.json");
        std::fs::create_dir_all(queue.parent().unwrap()).unwrap();
        let done = json!({ "dispatch_id": worker.id, "outcome": "succeeded", "summary": "Done." });
        for (source, state, refused) in [("worker", "waiting", true), ("app", "waiting", false), ("worker", "dispatching", false)] {
            st.db.lock().execute("UPDATE worker_dispatches SET state = 'running'", []).unwrap();
            std::fs::write(&queue, json!({ "entries": [{ "source": source, "state": state }] }).to_string()).unwrap();
            let report = call(&st, session.clone(), "worker_done", done.clone()).await;
            assert_eq!(report.is_err_and(|error| error.code == "follow_up_waiting"), refused, "{source} {state}");
        }
    }

    #[tokio::test]
    async fn a_message_that_a_worker_cannot_get_changes_nothing() {
        let dir = socket_dir();
        let (st, coordinator, session, worker) = running_worker(dir.path());
        let st = Arc::new(st);
        let refused = |update: &'static str, reason: &'static str| {
            let (st, coordinator, id) = (st.clone(), coordinator.clone(), worker.id.clone());
            async move {
                st.db.lock().execute(update, []).unwrap();
                let before = serde_json::to_value(get(&st.db.lock(), &id).unwrap()).unwrap();
                let error = message(&st, &coordinator, &id).await.unwrap_err();
                assert!(error.message.contains(reason), "{update}: {}", error.message);
                assert_eq!(serde_json::to_value(get(&st.db.lock(), &id).unwrap()).unwrap(), before);
            }
        };
        assert!(message(&st, &session, &worker.id).await.unwrap_err().message.contains("no worker with this dispatch ID"));
        let read_only = Session { permission_mode: "ask".into(), ..coordinator.clone() };
        assert_eq!(message(&st, &read_only, &worker.id).await.unwrap_err().code, "read_only");
        // The user ended its agent, or hc has lost it.
        refused("UPDATE worker_dispatches SET state = 'running'", "is not running").await;
        refused("UPDATE worker_dispatches SET state = 'starting'", "being set up").await;
        refused("UPDATE worker_dispatches SET state = 'delivering'", "being set up").await;
        for key in 0..MAX_ACTIVE {
            reserve(&st.db.lock(), &coordinator.id, &input(&key.to_string(), "codex")).ok();
        }
        reserve(&st.db.lock(), &coordinator.id, &input("eleventh", "codex")).unwrap_err();
        let end = "UPDATE worker_dispatches SET state = 'succeeded', result = 'Done.', finished_at = 1, wake = 'read' WHERE request_id = 'first'";
        st.db.lock().execute(end, []).unwrap();
        reserve(&st.db.lock(), &coordinator.id, &input("last", "codex")).unwrap();
        refused(end, "Ten workers").await;
        st.db.lock().execute("DELETE FROM worker_dispatches WHERE request_id != 'first'", []).unwrap();
        refused("UPDATE worker_dispatches SET started_at = NULL", "Start a new one").await;
        refused("UPDATE worker_dispatches SET started_at = 1, stopped_at = 1", "The user stopped").await;
    }

    /// The real agent process: a worker that went to sleep after its report wakes for a message, one that the user ended does not.
    #[tokio::test]
    async fn a_sleeping_worker_wakes_for_a_message_and_an_ended_one_does_not() {
        let node = std::env::var("HERDSMAN_NODE").ok().map(std::path::PathBuf::from).or_else(|| crate::hc::which_in_login_shell("node"));
        let (Some(hc), Some(node)) = (crate::hc::find_hc(), node) else {
            eprintln!("skipped: hc or node unavailable");
            return;
        };
        let tmp = socket_dir();
        let work = tmp.path().join("work");
        std::fs::create_dir_all(&work).unwrap();
        let sidecar = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../sidecar/src/index.mjs").canonicalize().unwrap();
        let st = Arc::new(AppState::new(
            Box::new(|_, _| {}), store::open_memory().unwrap(), tmp.path().join("data"), Some(crate::hc::Hc { bin: hc }), Some(node), sidecar,
        ));
        let project = store::project_add(&st.db.lock(), "demo", work.to_str().unwrap()).unwrap();
        let coordinator = store::session_insert(&st.db.lock(), &Folder::project(&project), "codex", "auto", Some("Coordinator")).unwrap();
        let mut workers = Vec::new();
        for end in ["sleep", "stop", "settle"] {
            let place = crate::commands::Place::Project;
            let session = crate::commands::create_session(&st, &project.id, place, "echo", Some("ask"), Some(end), None).await.unwrap();
            let (worker, _) = reserve(&st.db.lock(), &coordinator.id, &input(end, "codex")).unwrap();
            st.db.lock().execute(
                "UPDATE worker_dispatches SET worker_session_id = ?2, state = 'succeeded', result = 'Done.', started_at = 1, finished_at = 2, wake = 'read' WHERE id = ?1",
                [&worker.id, &session.id],
            ).unwrap();
            match end {
                "sleep" => {}
                "stop" => crate::commands::stop_session_runtime(&st, &session, None).await.map(|_| ()).unwrap(),
                _ => crate::commands::close_session(&st, &session.id, Default::default()).await.map(|_| ()).unwrap(),
            }
            workers.push((session, worker));
        }
        let slept = crate::session_sleep::sleep_idle(&st, Duration::ZERO).await.unwrap();
        // In the app the hc watcher keeps this map; here the live list stands in for it.
        let live = st.hc().unwrap().list(&[], false).await.unwrap();
        *st.terminals.lock() = live.into_iter().map(|terminal| (terminal.address.clone(), terminal)).collect();
        let mut results = Vec::new();
        for (_, worker) in &workers {
            results.push(message(&st, &coordinator, &worker.id).await);
        }
        let (session, worker) = &workers[0];
        let mut answered = false;
        for _ in 0..50 {
            let log = std::fs::read_to_string(st.session_dir(&session.id).join("events.ndjson")).unwrap_or_default();
            answered = log.lines().any(|line| line.contains("Check the links too.") && line.contains("\"assistant_message\""));
            if answered {
                break;
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        for (session, _) in &workers {
            let address = store::session_get(&st.db.lock(), &session.id).unwrap().hc_terminal;
            if let Some(address) = address {
                let _ = st.hc().unwrap().kill(&address).await;
                let _ = st.hc().unwrap().rm(&address).await;
            }
        }
        assert_eq!(slept, [session.id.clone()]);
        assert_eq!(results[0].as_ref().unwrap()["state"], "running");
        assert!(answered, "the worker answers the message");
        assert_eq!(get(&st.db.lock(), &worker.id).unwrap().state, "running");
        for (result, (_, worker)) in results.iter().zip(&workers).skip(1) {
            assert!(result.as_ref().unwrap_err().message.contains("is not running"));
            assert_eq!(get(&st.db.lock(), &worker.id).unwrap().state, "succeeded");
        }
    }

    /// A sleeping coordinator wakes for the outcome of its worker; one that the user stopped or settled waits for the user.
    #[tokio::test]
    async fn a_sleeping_coordinator_wakes_for_its_worker_and_an_ended_one_does_not() {
        let node = std::env::var("HERDSMAN_NODE").ok().map(std::path::PathBuf::from).or_else(|| crate::hc::which_in_login_shell("node"));
        let (Some(hc), Some(node)) = (crate::hc::find_hc(), node) else {
            eprintln!("skipped: hc or node unavailable");
            return;
        };
        let tmp = tempfile::Builder::new().prefix("hsw-").tempdir_in("/tmp").unwrap();
        let work = tmp.path().join("work");
        std::fs::create_dir_all(&work).unwrap();
        std::process::Command::new("git").args(["init", "-q"]).current_dir(&work).status().unwrap();
        let sidecar = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../sidecar/src/index.mjs").canonicalize().unwrap();
        let st = Arc::new(AppState::new(
            Box::new(|_, _| {}), store::open_memory().unwrap(), tmp.path().join("data"), Some(crate::hc::Hc { bin: hc }), Some(node), sidecar,
        ));
        let project = store::project_add(&st.db.lock(), "demo", work.to_str().unwrap()).unwrap();
        let mut coordinators = Vec::new();
        for (index, end) in ["sleep", "stop", "settle"].into_iter().enumerate() {
            let place = crate::commands::Place::Project;
            let coordinator = crate::commands::create_session(&st, &project.id, place, "echo", Some("ask"), Some(end), None).await.unwrap();
            let worker = store::session_insert(&st.db.lock(), &Folder::project(&project), "echo", "ask", Some("Worker")).unwrap();
            st.db.lock().execute(
                "INSERT INTO worker_dispatches (id, coordinator_session_id, request_id, worker_session_id, title, spec, engine, branch, state, created_at, finished_at)
                 VALUES (?1, ?2, ?1, ?3, 'Check the docs', 'Review.', 'claude', 'main', 'succeeded', ?4, ?4)",
                rusqlite::params![store::new_id(), coordinator.id, worker.id, index as i64],
            ).unwrap();
            match end {
                "sleep" => {}
                "stop" => crate::commands::stop_session_runtime(&st, &coordinator, None).await.map(|_| ()).unwrap(),
                _ => crate::commands::close_session(&st, &coordinator.id, Default::default()).await.map(|_| ()).unwrap(),
            }
            coordinators.push(coordinator);
        }
        assert_eq!(crate::session_sleep::sleep_idle(&st, Duration::ZERO).await.unwrap(), [coordinators[0].id.clone()]);
        // In the app the hc watcher keeps this map; here the live list stands in for it.
        let live = st.hc().unwrap().list(&[], false).await.unwrap();
        *st.terminals.lock() = live.into_iter().map(|terminal| (terminal.address.clone(), terminal)).collect();
        store::project_delete(&st.db.lock(), &project.id).unwrap();
        assert!(next_wake(&st, &[]).await.unwrap().is_none(), "nothing wakes in a closed project");
        store::project_restore(&st.db.lock(), &project.id).unwrap();
        wake_coordinators(&st).await.unwrap();
        wake_coordinators(&st).await.unwrap();
        let wakes = |session: &Session| {
            let log = std::fs::read_to_string(st.session_dir(&session.id).join("events.ndjson")).unwrap_or_default();
            log.lines().filter(|line| line.contains("has ended. Read its outcome") && line.contains("\"user_message\"")).count()
        };
        // The queued message becomes a turn of the agent that woke.
        for _ in 0..50 {
            if wakes(&coordinators[0]) > 0 {
                break;
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        assert_eq!(wakes(&coordinators[0]), 1, "the sleeping coordinator gets the message once");
        for coordinator in &coordinators[1..] {
            let stored = store::session_get(&st.db.lock(), &coordinator.id).unwrap();
            assert_eq!((stored.status.as_str(), wakes(coordinator)), ("done", 0), "{:?}", coordinator.title);
        }
        for coordinator in &coordinators {
            let address = store::session_get(&st.db.lock(), &coordinator.id).unwrap().hc_terminal;
            if let Some(address) = address {
                let _ = st.hc().unwrap().kill(&address).await;
                let _ = st.hc().unwrap().rm(&address).await;
            }
        }
    }

    #[tokio::test]
    async fn ending_the_session_of_a_worker_reads_as_a_stop() {
        use std::os::unix::fs::PermissionsExt;
        for (before, after, wakes) in [
            ("running", "stopped", 1),
            ("starting", "stopped", 1),
            ("failed", "failed", 0),
        ] {
            let dir = socket_dir();
            let (st, coordinator, session, worker, agent) = running_coordinator(dir.path());
            let mut st = Arc::into_inner(st).unwrap();
            let (hc, ended) = (dir.path().join("hc"), dir.path().join("ended"));
            let script = r#"#!/bin/sh
state=live
[ -e "$(dirname "$0")/ended" ] && state=finished
terminal='{"address":"worker","state":"'$state'"}'
[ "$1" = events ] && terminal='{"terminals":['$terminal']}'
echo "$terminal"
"#;
            std::fs::write(&hc, script).unwrap();
            std::fs::set_permissions(&hc, std::fs::Permissions::from_mode(0o755)).unwrap();
            st.hc = Some(crate::hc::Hc { bin: hc });
            let st = Arc::new(st);
            store::session_set_terminal(&st.db.lock(), &session.id, Some("worker")).unwrap();
            if before == "failed" {
                assert!(worker_exited(&st.db.lock(), &session.id).unwrap());
                read_outcomes(&st, &coordinator).await;
            } else {
                let update = "UPDATE worker_dispatches SET state = ?1";
                st.db.lock().execute(update, [before]).unwrap();
            }
            let worker_agent = listen(&st, &session.id);
            let id = session.id.clone();
            tokio::spawn(async move {
                let (command, connection) = next_command(&worker_agent, &id).await;
                assert_eq!(command["cmd"], "shutdown");
                std::fs::write(ended, "").unwrap();
                accept(connection).await;
            });

            crate::commands::sessions::close_session(&st, &session.id, Default::default())
                .await
                .unwrap();
            // The terminal event of the exit comes last.
            assert!(!worker_exited(&st.db.lock(), &session.id).unwrap());
            let commands = accept_all(agent, &coordinator.id);
            wake_coordinators(&st).await.unwrap();
            assert_eq!(sent(&commands, "queue_prompt").len(), wakes, "{before}");
            assert_eq!(get(&st.db.lock(), &worker.id).unwrap().state, after);
        }
    }

    #[tokio::test]
    async fn a_worker_without_a_branch_to_start_from_is_refused_at_once() {
        let dir = tempfile::tempdir().unwrap();
        let (st, mut coordinator, ..) = running_worker(dir.path());
        coordinator.work_dir = dir.path().to_string_lossy().into();
        let args = json!({ "request_id": "second", "title": "Docs", "spec": "Review.", "engine": "claude" });
        let st = Arc::new(st);
        for new_repository in [false, true] {
            if new_repository {
                git::git(dir.path(), &["init", "-b", "main"]).await.unwrap();
            }
            let start = call(&st, coordinator.clone(), "worker_start", args.clone());
            assert_eq!(
                start.await.unwrap_err().code,
                "base_not_found",
                "{new_repository}"
            );
        }
        assert_eq!(list(&st, &st.db.lock(), &coordinator.id).unwrap().len(), 1);
    }

    #[tokio::test]
    async fn a_worker_that_has_not_ended_wakes_nobody() {
        let dir = socket_dir();
        let (st, coordinator, session, _, agent) = running_coordinator(dir.path());
        let commands = accept_all(agent, &coordinator.id);
        store::session_set_terminal(&st.db.lock(), &session.id, Some("worker")).unwrap();
        st.hc_connected.store(true, Ordering::SeqCst);
        for (status, state) in [("blocked", "blocked"), ("done", "awaiting_report")] {
            set_terminal(
                &st,
                "worker",
                json!({ "state": "live", "status": { "state": status } }),
            );
            let listed = read_outcomes(&st, &coordinator).await;
            assert_eq!(listed["workers"][0]["state"], state);
            wake_coordinators(&st).await.unwrap();
        }
        assert!(commands.lock().is_empty());
    }

    #[tokio::test]
    async fn a_worker_that_is_being_stopped_wakes_its_coordinator_only_afterwards() {
        let dir = socket_dir();
        let (st, coordinator, session, worker, agent) = running_coordinator(dir.path());
        let commands = accept_all(agent, &coordinator.id);
        let stopping = crate::folder_terminal::LIFECYCLE.lock().await;
        assert!(worker_exited(&st.db.lock(), &session.id).unwrap());
        let check = wake_coordinators(&st);
        tokio::pin!(check);
        let early = tokio::time::timeout(Duration::from_millis(300), &mut check).await;
        assert!(early.is_err());
        assert!(commands.lock().is_empty());

        // An agent that polls in this gap reads a failure, so it has to be told about the stop.
        let listed = read_outcomes(&st, &coordinator).await;
        assert_eq!(listed["workers"][0]["state"], "failed");
        assert_eq!(wake(&st, &worker).as_deref(), Some("read"));
        record_stop(&st.db.lock(), &worker.id).unwrap();
        drop(stopping);
        check.await.unwrap();
        assert_eq!(sent(&commands, "queue_prompt"), [message_id(&worker)]);
        let listed = read_outcomes(&st, &coordinator).await;
        assert_eq!(listed["workers"][0]["state"], "stopped");
    }

    #[tokio::test]
    async fn an_outcome_waits_until_its_coordinator_runs() {
        let dir = socket_dir();
        let (st, coordinator, session, worker, agent) = running_coordinator(dir.path());
        let commands = accept_all(agent, &coordinator.id);
        finish(&st, &session, &worker);
        st.terminals.lock().clear();
        wake_coordinators(&st).await.unwrap();
        set_terminal(&st, "coordinator", json!({ "state": "finished" }));
        wake_coordinators(&st).await.unwrap();
        assert!(commands.lock().is_empty());
        assert_eq!(wake(&st, &worker), None);

        set_terminal(&st, "coordinator", json!({ "state": "live" }));
        wake_coordinators(&st).await.unwrap();
        assert_eq!(sent(&commands, "queue_prompt"), [message_id(&worker)]);
    }

    #[tokio::test]
    async fn dispatch_and_terminal_changes_are_noticed() {
        use std::os::unix::fs::PermissionsExt;
        let dir = socket_dir();
        let (st, coordinator, session, reported, agent) = running_coordinator(dir.path());
        let commands = accept_all(agent, &coordinator.id);
        let (exited, _) =
            reserve(&st.db.lock(), &coordinator.id, &input("exited", "codex")).unwrap();
        let second =
            store::session_insert(&st.db.lock(), &session.folder(), "codex", "ask", None).unwrap();
        store::session_set_terminal(&st.db.lock(), &second.id, Some("worker")).unwrap();
        st.db
            .lock()
            .execute(
                "UPDATE worker_dispatches SET worker_session_id = ?2, state = 'running' WHERE id = ?1",
                params![exited.id, second.id],
            )
            .unwrap();

        // A terminal host with a running coordinator, whose worker exits once `exit` exists.
        let labels =
            |session: &str| json!({ "herdsman.kind": "session", "herdsman.session": session });
        let snapshot = json!({ "terminals": [
            { "address": "coordinator", "state": "live", "labels": labels(&coordinator.id) },
            { "address": "worker", "state": "live", "labels": labels(&second.id) },
        ] });
        let finished = json!({ "address": "worker", "state": "finished", "exit_code": 0, "labels": labels(&second.id) });
        let event = json!({ "params": { "type": "finished", "terminal": "worker" } });
        let (hc, exit) = (dir.path().join("hc"), dir.path().join("exit"));
        std::fs::write(
            &hc,
            format!(
                "#!/bin/sh\ncase $1 in\n  get) echo '{finished}' ;;\n  events) echo '{snapshot}'\n    while [ ! -e '{}' ]; do sleep 0.1; done\n    echo '{event}'\n    exec sleep 60 ;;\nesac\n",
                exit.display()
            ),
        )
        .unwrap();
        std::fs::set_permissions(&hc, std::fs::Permissions::from_mode(0o755)).unwrap();
        st.terminals.lock().clear();
        let mut st = Arc::into_inner(st).unwrap();
        st.hc = Some(crate::hc::Hc { bin: hc });
        let st = Arc::new(st);

        finish(&st, &session, &reported);
        tokio::spawn(watch_outcomes(st.clone()));
        tokio::spawn(agent::watch_hc(st.clone()));
        let mut expected = vec![message_id(&reported)];
        wait_sent(&commands, "queue_prompt", &expected).await;

        std::fs::write(&exit, "").unwrap();
        expected.push(message_id(&exited));
        wait_sent(&commands, "queue_prompt", &expected).await;

        let (failed, _) =
            reserve(&st.db.lock(), &coordinator.id, &input("failed", "codex")).unwrap();
        fail(
            &st,
            &failed.id,
            AppError::new("not_a_repo", "Not a repository."),
        );
        expected.push(message_id(&failed));
        wait_sent(&commands, "queue_prompt", &expected).await;
    }

    #[tokio::test]
    async fn a_failed_wake_is_sent_again_with_the_same_id() {
        let dir = socket_dir();
        let (st, coordinator, session, worker, agent) = running_coordinator(dir.path());
        let (other, _) = reserve(&st.db.lock(), &coordinator.id, &input("other", "codex")).unwrap();
        finish(&st, &session, &worker);
        // A later outcome does not have to wait for the same agent to fail a second time.
        fail(
            &st,
            &other.id,
            AppError::new("not_a_repo", "Not a repository."),
        );
        st.db
            .lock()
            .execute(
                "UPDATE worker_dispatches SET finished_at = finished_at - 1 WHERE id = ?1",
                [&worker.id],
            )
            .unwrap();
        // Neither does another coordinator.
        let helper = {
            let db = st.db.lock();
            let helper =
                store::session_insert(&db, &coordinator.folder(), "claude", "ask", None).unwrap();
            store::session_set_terminal(&db, &helper.id, Some("helper")).unwrap();
            helper
        };
        set_terminal(&st, "helper", json!({ "state": "live" }));
        let helper_commands = accept_all(listen(&st, &helper.id), &helper.id);
        let (helped, _) = reserve(&st.db.lock(), &helper.id, &input("helped", "codex")).unwrap();
        fail(
            &st,
            &helped.id,
            AppError::new("not_a_repo", "Not a repository."),
        );
        let lost = async {
            let (command, connection) = next_command(&agent, &coordinator.id).await;
            drop(connection);
            command
        };
        let attempt = async { tokio::join!(wake_coordinators(&st), lost) };
        let (result, first) = tokio::time::timeout(Duration::from_secs(20), attempt)
            .await
            .unwrap();
        result.unwrap();
        assert_eq!(first["id"], message_id(&worker));
        assert_eq!(wake(&st, &worker), None);
        assert_eq!(
            sent(&helper_commands, "queue_prompt"),
            [message_id(&helped)]
        );

        let commands = accept_all(agent, &coordinator.id);
        wake_coordinators(&st).await.unwrap();
        assert_eq!(commands.lock()[0], first);
        assert_eq!(
            sent(&commands, "queue_prompt"),
            [message_id(&worker), message_id(&other)]
        );
        assert_eq!(wake(&st, &worker).as_deref(), Some("queued"));
    }

    #[tokio::test]
    async fn an_outcome_that_the_agent_has_read_wakes_nobody() {
        let dir = socket_dir();
        let (st, coordinator, session, worker, agent) = running_coordinator(dir.path());
        let commands = accept_all(agent, &coordinator.id);
        finish(&st, &session, &worker);
        // What the app shows to the user is not read by the agent.
        assert_eq!(
            views(&st, &coordinator.id).unwrap()[0].worker.state,
            "succeeded"
        );
        assert_eq!(wake(&st, &worker), None);

        read_outcomes(&st, &coordinator).await;
        assert_eq!(wake(&st, &worker).as_deref(), Some("read"));
        wake_coordinators(&st).await.unwrap();
        assert!(sent(&commands, "queue_prompt").is_empty());
    }

    #[tokio::test]
    async fn an_outcome_is_not_read_when_the_agent_was_stopped_while_it_waited() {
        for (state, status, expected) in [
            ("live", "working", Some("read")),
            ("live", "idle", None),
            ("exited", "working", None),
        ] {
            let dir = socket_dir();
            let (st, coordinator, session, worker, _agent) = running_coordinator(dir.path());
            let running = json!({ "state": "live", "status": { "state": "working" } });
            set_terminal(&st, "worker", running);
            st.hc_connected.store(true, Ordering::SeqCst);
            let caller = {
                let db = st.db.lock();
                store::session_set_terminal(&db, &session.id, Some("worker")).unwrap();
                store::session_get(&db, &coordinator.id).unwrap()
            };
            let args = json!({ "wait_for": worker.id });
            let wait = call(&st, caller, "worker_list", args);
            let end = async {
                tokio::time::sleep(Duration::from_millis(100)).await;
                let terminal = json!({ "state": state, "status": { "state": status } });
                set_terminal(&st, "coordinator", terminal);
                finish(&st, &session, &worker);
            };
            tokio::join!(wait, end).0.unwrap();
            assert_eq!(wake(&st, &worker).as_deref(), expected, "{state} {status}");
        }
    }

    #[tokio::test]
    async fn reading_outcomes_takes_their_messages_back() {
        let dir = socket_dir();
        let (st, coordinator, session, worker, agent) = running_coordinator(dir.path());
        let commands = accept_all(agent, &coordinator.id);
        let (second, _) =
            reserve(&st.db.lock(), &coordinator.id, &input("second", "codex")).unwrap();
        // Outcomes are listed by age, and both were made in the same millisecond.
        st.db
            .lock()
            .execute(
                "UPDATE worker_dispatches SET created_at = created_at + 1 WHERE id = ?1",
                [&second.id],
            )
            .unwrap();
        finish(&st, &session, &worker);
        fail(
            &st,
            &second.id,
            AppError::new("not_a_repo", "Not a repository."),
        );
        wake_coordinators(&st).await.unwrap();
        assert_eq!(sent(&commands, "queue_prompt").len(), 2);

        let (active, _) =
            reserve(&st.db.lock(), &coordinator.id, &input("active", "codex")).unwrap();
        read_outcomes(&st, &coordinator).await;
        wait_sent(
            &commands,
            "cancel_queued_prompt",
            &[message_id(&worker), message_id(&second)],
        )
        .await;
        read_outcomes(&st, &coordinator).await;
        wake_coordinators(&st).await.unwrap();
        assert_eq!(commands.lock().len(), 4);
        assert_eq!(wake(&st, &active), None);
    }

    #[tokio::test]
    async fn an_outcome_that_is_read_during_the_send_takes_the_message_back() {
        let dir = socket_dir();
        let (st, coordinator, session, worker, agent) = running_coordinator(dir.path());
        finish(&st, &session, &worker);
        let reads_first = async {
            let (command, connection) = next_command(&agent, &coordinator.id).await;
            assert_eq!(command["cmd"], "queue_prompt");
            read_outcomes(&st, &coordinator).await;
            // Too early: the message is not in the queue yet.
            let (early, refused) = next_command(&agent, &coordinator.id).await;
            assert_eq!(early["cmd"], "cancel_queued_prompt");
            drop(refused);
            accept(connection).await;
            let (command, connection) = next_command(&agent, &coordinator.id).await;
            accept(connection).await;
            command
        };
        let race = async { tokio::join!(wake_coordinators(&st), reads_first) };
        let (result, last) = tokio::time::timeout(Duration::from_secs(20), race)
            .await
            .unwrap();
        result.unwrap();
        assert_eq!(last["cmd"], "cancel_queued_prompt");
        assert_eq!(last["id"], message_id(&worker));
        assert_eq!(wake(&st, &worker).as_deref(), Some("read"));
    }
}
