//! Supervised local workers. The coordinator session owns the run and its durable reports.
use crate::commands::{
    sessions::stop_runtime,
    workspaces::{create_workspace, DirChoice},
    St,
};
use crate::error::{AppError, AppResult};
use crate::state::AppState;
use crate::store::{self, Session, Workspace};
use crate::{agent, git, worktree_postscript};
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
    workspace_id: Option<String>,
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

const COLUMNS: &str = "id, worker_session_id, workspace_id, title, spec, engine, branch,
    CASE WHEN stopped_at IS NULL THEN state ELSE 'stopped' END, note,
    result, created_at, started_at, finished_at";

const EXITED: &str = "Worker exited before reporting a result.";

fn worker_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<Worker> {
    Ok(Worker {
        id: row.get(0)?,
        worker_session_id: row.get(1)?,
        workspace_id: row.get(2)?,
        title: row.get(3)?,
        spec: row.get(4)?,
        engine: row.get(5)?,
        branch: row.get(6)?,
        state: row.get(7)?,
        note: row.get(8)?,
        result: row.get(9)?,
        created_at: row.get(10)?,
        started_at: row.get(11)?,
        finished_at: row.get(12)?,
    })
}

fn get(db: &Connection, id: &str) -> AppResult<Worker> {
    Ok(db.query_row(
        &format!("SELECT {COLUMNS} FROM worker_dispatches WHERE id = ?1"),
        [id],
        worker_row,
    )?)
}

fn list(st: &AppState, coordinator: &str) -> AppResult<Vec<Worker>> {
    let db = st.db.lock();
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
            .map(|id| store::session_get(&db, id))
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
    model: Option<String>,
    pending: Vec<Value>,
}

fn views(st: &AppState, coordinator: &str) -> AppResult<Vec<WorkerView>> {
    list(st, coordinator)?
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

#[derive(Serialize)]
pub(crate) struct WorkerWorkspaceLink {
    workspace_id: String,
    parent_workspace_id: String,
}

#[tauri::command]
pub(crate) fn orchestration_workspace_links(
    st: St<'_>,
    project_id: String,
) -> AppResult<Vec<WorkerWorkspaceLink>> {
    let db = st.db.lock();
    let mut query = db.prepare(
        "SELECT dispatch.workspace_id, coordinator.workspace_id
         FROM worker_dispatches dispatch
         JOIN sessions coordinator ON coordinator.id = dispatch.coordinator_session_id
         JOIN workspaces parent ON parent.id = coordinator.workspace_id
         JOIN workspaces child ON child.id = dispatch.workspace_id
         WHERE parent.project_id = ?1 AND child.project_id = ?1 AND child.id <> parent.id",
    )?;
    let links = query
        .query_map([project_id], |row| {
            Ok(WorkerWorkspaceLink {
                workspace_id: row.get(0)?,
                parent_workspace_id: row.get(1)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(links)
}

#[tauri::command]
pub(crate) fn orchestration_open_worker(
    st: St<'_>,
    session_id: String,
    dispatch_id: String,
) -> AppResult<Value> {
    let db = st.db.lock();
    let worker_id: Option<String> = db.query_row(
        "SELECT worker_session_id FROM worker_dispatches WHERE coordinator_session_id = ?1 AND id = ?2",
        params![session_id, dispatch_id],
        |row| row.get(0),
    )?;
    let session = store::session_get(
        &db,
        &worker_id.ok_or_else(|| {
            AppError::new("worker_unavailable", "This worker has no session to open.")
        })?,
    )?;
    let workspace = store::workspace_get(&db, &session.workspace_id)?;
    Ok(json!({ "session": session, "workspace": workspace }))
}

#[tauri::command]
pub(crate) fn orchestration_coordinator(
    st: St<'_>,
    session_id: String,
) -> AppResult<Option<Value>> {
    coordinator(&st.db.lock(), &session_id)
}

fn coordinator(db: &Connection, worker_session: &str) -> AppResult<Option<Value>> {
    let id: Option<String> = db
        .query_row(
            "SELECT coordinator_session_id FROM worker_dispatches WHERE worker_session_id = ?1",
            [worker_session],
            |row| row.get(0),
        )
        .optional()?;
    let Some(id) = id else { return Ok(None) };
    let session = store::session_get(db, &id)?;
    let workspace = store::workspace_get(db, &session.workspace_id)?;
    Ok(Some(json!({ "session": session, "workspace": workspace })))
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
    let _lifecycle = crate::workspace_terminal::LIFECYCLE.lock().await;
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
/// report sets `started_at`, unlike a delivery that failed because the agent was ending.
fn record_stop(db: &Connection, id: &str) -> AppResult<()> {
    db.execute(
        "UPDATE worker_dispatches SET state = 'failed', result = 'Stopped by the user.', stopped_at = ?2, finished_at = ?2
         WHERE id = ?1 AND (state IN ('delivering', 'running')
           OR (state = 'failed' AND (result = ?3 OR started_at IS NULL)))",
        params![id, store::now_ms(), EXITED],
    )?;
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
                WHERE coordinator_session_id = ?2 AND state IN ('starting', 'delivering', 'running')) < 2
         ON CONFLICT(coordinator_session_id, request_id) DO NOTHING",
        params![id, coordinator, input.request_id, input.title, input.spec, input.engine, branch, store::now_ms()],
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
        None => Err(AppError::new("worker_limit", "A coordinator can have two active workers. Worker sessions cannot start nested workers.")),
    }
}

async fn launch(
    st: &Arc<AppState>,
    parent: &Workspace,
    mode: String,
    worker: &Worker,
) -> AppResult<()> {
    let base_branch = git::current_branch(Path::new(&parent.work_dir))
        .await
        .ok_or_else(|| {
            AppError::new(
                "base_not_found",
                "Check out a local branch in the coordinator workspace before delegating.",
            )
        })?;
    let created = create_workspace(
        st,
        parent.project_id.clone(),
        Some(worker.title.clone()),
        DirChoice::Worktree {
            branch: Some(worker.branch.clone()),
            base_branch: Some(base_branch),
        },
        Some(worker.engine.clone()),
        Some(mode),
        Some(parent.worktree_repo.as_deref().unwrap_or(&parent.work_dir)),
    )
    .await?;
    let session = created.session;
    let workspace = created.workspace;
    st.db.lock().execute(
        "UPDATE worker_dispatches SET worker_session_id = ?2, workspace_id = ?3 WHERE id = ?1",
        params![worker.id, session.id, workspace.id],
    )?;
    st.emit(
        "workspace:changed",
        json!({ "project_id": workspace.project_id, "workspace_id": workspace.id }),
    );
    changed(st);
    worktree_postscript::wait_ready(st, &workspace).await?;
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
        "You are a Herdsman worker. Work in this workspace and stay within the task below. Use worker_progress to report milestones. \
         When finished, call the Herdsman workspace MCP tool worker_done with dispatch_id {:?}, outcome succeeded or failed, \
         and a summary with your changes, checks and blockers. Do not start other workers.\n\nTask: {}\n{}",
        worker.id, worker.title, worker.spec,
    );
    let command = json!({ "cmd": "queue_prompt", "id": prompt_id(&worker.id)?, "text": prompt });
    // The sidecar persists the queue ID before acknowledging, so retrying a lost reply is safe.
    if let Err(error) = agent::command(st, session_id, command.clone()).await {
        if !uncertain_delivery(&error) {
            return Err(error);
        }
        if let Err(error) = agent::command(st, session_id, command).await {
            if !uncertain_delivery(&error) {
                return Err(error);
            }
            st.db.lock().execute(
                "UPDATE worker_dispatches SET note = 'Prompt delivery is unconfirmed. Open the worker to check its chat.'
                 WHERE id = ?1 AND state = 'delivering' AND note IS NULL",
                [&worker.id],
            )?;
            changed(st);
            return Ok(());
        }
    }
    st.db.lock().execute(
        "UPDATE worker_dispatches SET state = 'running', started_at = coalesce(started_at, ?2)
         WHERE id = ?1 AND state = 'delivering'",
        params![worker.id, store::now_ms()],
    )?;
    changed(st);
    Ok(())
}

fn uncertain_delivery(error: &AppError) -> bool {
    matches!(error.code.as_str(), "timeout" | "io" | "sidecar_closed")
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
                    AppError::new("worker_unavailable", "The worker session is unavailable."),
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
            "The dispatch does not accept a report from this session.",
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

pub(crate) async fn call(
    st: &Arc<AppState>,
    session: Session,
    workspace: Workspace,
    method: &str,
    args: Value,
) -> AppResult<Value> {
    match method {
        "worker_start" => {
            if session.engine == "codex" && session.permission_mode == "ask" {
                return Err(AppError::new(
                    "read_only",
                    "Choose a writable permission mode in Herdsman to delegate work.",
                ));
            }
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
            let (worker, is_new) = reserve(&st.db.lock(), &session.id, &input)?;
            let receipt = serde_json::to_value(&worker)?;
            if is_new {
                changed(st);
                let st = st.clone();
                let mode = match session.permission_mode.as_str() {
                    "auto" | "accept_edits" => session.permission_mode,
                    _ => "ask".into(),
                };
                tokio::spawn(async move {
                    if let Err(error) = launch(&st, &workspace, mode, &worker).await {
                        fail(&st, &worker.id, error);
                    }
                });
            }
            Ok(receipt)
        }
        "worker_list" => {
            let args: ListInput = serde_json::from_value(args)?;
            let deadline = tokio::time::Instant::now() + Duration::from_secs(20);
            loop {
                let workers = list(st, &session.id)?;
                if !workers.iter().any(|worker| {
                    Some(&worker.id) == args.wait_for.as_ref()
                        && !matches!(
                            worker.state.as_str(),
                            "failed" | "succeeded" | "stopped" | "disconnected"
                        )
                }) || tokio::time::Instant::now() >= deadline
                {
                    return Ok(json!({ "workers": workers }));
                }
                tokio::time::sleep(Duration::from_millis(500)).await;
            }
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
                    "The dispatch does not accept progress from this session.",
                ));
            }
            changed(st);
            Ok(json!({ "dispatch_id": input.dispatch_id }))
        }
        "worker_done" => {
            let input: Report = serde_json::from_value(args)?;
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
        let workspace = store::workspace_insert(
            &db,
            "workspace",
            &project.id,
            None,
            "project",
            "/tmp",
            None,
            None,
        )
        .unwrap();
        let coordinator = store::session_insert(&db, &workspace.id, "codex", "auto", None).unwrap();
        let worker = store::session_insert(&db, &workspace.id, "claude", "ask", None).unwrap();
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
        assert_eq!(
            reserve(&db, &coordinator.id, &input("third", "codex"))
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
        assert_eq!(report(&db, &worker.id, &result).unwrap().state, "succeeded");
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
        let mut db = store::open(&db_path).unwrap();
        let project = store::project_add(&db, "Demo", repo.to_str().unwrap()).unwrap();
        let parent = store::workspace_insert(
            &db,
            "parent",
            &project.id,
            None,
            "project",
            &project.path,
            None,
            None,
        )
        .unwrap();
        let destination = root.path().join("destination");
        std::fs::create_dir(&destination).unwrap();
        let destination = store::project_add(&db, "Destination", destination.to_str().unwrap()).unwrap();
        let parent = store::workspace_move(&mut db, &parent.id, &project.id, &destination.id).unwrap();
        let coordinator = store::session_insert(&db, &parent.id, "codex", "auto", None).unwrap();
        let (mut first, _) = reserve(&db, &coordinator.id, &input("first", "claude")).unwrap();
        let (mut second, _) = reserve(&db, &coordinator.id, &input("second", "codex")).unwrap();
        // Run the real worktree, sidecar and prompt queue without making model requests.
        first.engine = "echo".into();
        second.engine = "echo".into();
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

        let (first_launch, second_launch) = tokio::join!(
            launch(&st, &parent, "ask".into(), &first),
            launch(&st, &parent, "ask".into(), &second),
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
            assert_ne!(first.workspace_id, second.workspace_id);
            let one = store::workspace_get(&db, first.workspace_id.as_deref().unwrap())?;
            let two = store::workspace_get(&db, second.workspace_id.as_deref().unwrap())?;
            assert_eq!(one.base_branch.as_deref(), Some("main"));
            assert_eq!(two.base_branch.as_deref(), Some("main"));
            assert_ne!(one.work_dir, two.work_dir);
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
            let terminal = worker
                .worker_session_id
                .as_ref()
                .and_then(|id| store::session_get(&st.db.lock(), id).ok()?.hc_terminal);
            if let Some(terminal) = terminal {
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
        let workspace = store::workspace_insert(
            &db,
            "workspace",
            &project.id,
            None,
            "project",
            "/tmp",
            None,
            None,
        )
        .unwrap();
        let coordinator = store::session_insert(&db, &workspace.id, "codex", "auto", None).unwrap();
        let worker = store::session_insert(&db, &workspace.id, "claude", "ask", None).unwrap();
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
        assert_eq!(list(&st, &coordinator.id).unwrap()[0].state, "disconnected");
        assert_eq!(get(&st.db.lock(), &dispatch.id).unwrap().state, "running");

        let terminal = serde_json::from_value(json!({
            "address": "worker-terminal", "state": "live", "status": {"state": "blocked"}
        }))
        .unwrap();
        st.terminals
            .lock()
            .insert("worker-terminal".into(), terminal);
        st.hc_connected.store(true, Ordering::SeqCst);
        assert_eq!(list(&st, &coordinator.id).unwrap()[0].state, "blocked");
        assert!(worker_exited(&st.db.lock(), &worker.id).unwrap());
        let workers = list(&st, &coordinator.id).unwrap();
        assert_eq!(workers[0].state, "failed");
        assert!(workers[0].finished_at.is_some());
    }

    /// A coordinator with one running worker, in an app without a terminal host.
    fn running_worker(dir: &Path) -> (AppState, Session, Session, Worker) {
        let db = store::open_memory().unwrap();
        let project = store::project_add(&db, "Demo", "/tmp").unwrap();
        for id in ["parent", "child"] {
            store::workspace_insert(&db, id, &project.id, None, "project", "/tmp", None, None)
                .unwrap();
        }
        let coordinator = store::session_insert(&db, "parent", "codex", "auto", None).unwrap();
        let session = store::session_insert(&db, "child", "claude", "ask", None).unwrap();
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
        let workspace = store::workspace_get(&st.db.lock(), "parent").unwrap();
        let listed = call(&st, coordinator, workspace, "worker_list", json!({}))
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
        assert_eq!(found["session"]["id"], parent.id);
        assert_eq!(found["workspace"]["id"], "parent");
        assert!(coordinator(&db, &parent.id).unwrap().is_none());
        db.execute("DELETE FROM sessions WHERE id = ?1", [&parent.id])
            .unwrap();
        assert!(coordinator(&db, &session.id).unwrap().is_none());
    }
}
