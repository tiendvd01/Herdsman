use super::{workspaces::CreatedWorkspace, St};
use crate::agent;
use crate::error::{AppError, AppResult};
use crate::state::AppState;
use crate::store::{self, SearchHit, Session, Workspace};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::path::Path;

#[derive(serde::Serialize)]
pub struct ClaudeHitView {
    #[serde(flatten)]
    hit: crate::claude_history::ClaudeHit,
    session_id: Option<String>,
    /// Workspace của Herdsman có work_dir trùng cwd của conversation (None → chưa thêm vào app).
    workspace_id: Option<String>,
    workspace_name: Option<String>,
    project_id: Option<String>,
    project_name: Option<String>,
}

/// Tìm trong transcript Claude Code (~/.claude/projects), không phải session hc của app.
#[tauri::command]
pub async fn claude_search(
    st: St<'_>, query: String, project_id: Option<String>, workspace_id: Option<String>, palette: Option<bool>,
) -> AppResult<Vec<ClaudeHitView>> {
    Ok(search_claude(st, query, project_id, workspace_id, palette.unwrap_or(false), false).await?.hits)
}

#[derive(serde::Serialize)]
pub struct ClaudeHistory {
    hits: Vec<ClaudeHitView>,
    partial: bool,
}

#[tauri::command]
pub async fn history_claude(
    st: St<'_>, query: String, workspace_id: Option<String>, project_id: Option<String>,
) -> AppResult<ClaudeHistory> {
    search_claude(st, query, project_id, workspace_id, true, true).await
}

#[tauri::command]
pub async fn history_claude_running() -> Vec<String> {
    let mut command = tokio::process::Command::new("claude");
    command
        .args(["agents", "--json"])
        .stdin(std::process::Stdio::null())
        .kill_on_drop(true);
    let Ok(Ok(output)) = tokio::time::timeout(std::time::Duration::from_secs(3), command.output()).await else {
        return Vec::new();
    };
    if !output.status.success() {
        return Vec::new();
    }
    claude_running_ids(&output.stdout)
}

fn claude_running_ids(stdout: &[u8]) -> Vec<String> {
    let Ok(sessions) = serde_json::from_slice::<Vec<Value>>(stdout) else {
        return Vec::new();
    };
    let mut ids: Vec<_> = sessions
        .iter()
        .filter(|session| match session["status"].as_str() {
            Some("busy") => true,
            Some("waiting") => false,
            _ => session["state"].as_str() == Some("working"),
        })
        .filter_map(|session| session["sessionId"].as_str().map(str::to_owned))
        .collect();
    ids.sort_unstable();
    ids.dedup();
    ids
}

async fn search_claude(
    st: St<'_>, query: String, project_id: Option<String>, workspace_id: Option<String>,
    include_archived: bool, history: bool,
) -> AppResult<ClaudeHistory> {
    let (workspaces, projects, sessions) = {
        let db = st.db.lock();
        (store::workspace_list_with_closed_projects(&db, None, include_archived, true)?, store::project_list_by_status(&db, None)?, store::session_all(&db)?)
    };
    let hits = tokio::task::spawn_blocking(move || {
        let workspaces_by_id: HashMap<_, _> = workspaces.iter().map(|w| (w.id.as_str(), w)).collect();
        let mut workspaces_by_dir: HashMap<&str, Vec<&Workspace>> = HashMap::new();
        for ws in workspaces.iter().filter(|ws| ws.deleted_at.is_none()) {
            workspaces_by_dir.entry(&ws.work_dir).or_default().push(ws);
        }
        let mut sessions_by_engine_id: HashMap<&str, Vec<&Session>> = HashMap::new();
        for session in sessions.iter().filter(|s| s.engine == "claude") {
            if let Some(id) = session.engine_session_id.as_deref() {
                sessions_by_engine_id.entry(id).or_default().push(session);
            }
        }
        let locate = |hit: &crate::claude_history::ClaudeHit| {
            if let Some(sessions) = sessions_by_engine_id.get(hit.claude_session_id.as_str()) {
                // A known conversation belongs to its managed locations, even if its old cwd matches another workspace.
                let candidates = sessions.iter().filter_map(|&session| {
                    let &ws = workspaces_by_id.get(session.workspace_id.as_str())?;
                    (project_id.as_ref().is_none_or(|id| id == &ws.project_id)
                        && workspace_id.as_ref().is_none_or(|id| id == &ws.id))
                        .then_some((session, ws))
                });
                if history {
                    return candidates.max_by_key(|(session, ws)| (ws.deleted_at.is_none(), session.updated_at, &session.id))
                        .map_or((None, None, None), |(session, ws)| (Some(session), Some(ws), Some(ws.project_id.as_str())));
                }
                let mut candidates = candidates;
                let Some((session, ws)) = candidates.next() else { return (None, None, None) };
                if let Some((_, other)) = candidates.next() {
                    let same_project = other.project_id == ws.project_id
                        && candidates.all(|(_, candidate)| candidate.project_id == ws.project_id);
                    return (None, None, same_project.then_some(ws.project_id.as_str()));
                }
                return (Some(session), Some(ws), Some(ws.project_id.as_str()));
            }
            let matches = hit.cwd.as_deref().and_then(|cwd| workspaces_by_dir.get(cwd));
            let ws = matches.and_then(|matches| {
                if history {
                    return match matches.as_slice() {
                        [ws] if workspace_id.as_ref().is_none_or(|id| id == &ws.id) => Some(*ws),
                        _ => None,
                    };
                }
                matches.iter().copied().find(|ws| {
                    Some(ws.id.as_str()) == workspace_id.as_deref()
                        && project_id.as_deref().is_none_or(|id| id == ws.project_id)
                })
            });
            let project = ws.map(|w| w.project_id.as_str()).or_else(|| {
                if let Some(matches) = matches {
                    let first = matches.first()?;
                    return matches.iter().all(|w| w.project_id == first.project_id).then_some(first.project_id.as_str());
                }
                projects.iter().find(|p| Some(p.path.as_str()) == hit.cwd.as_deref()).map(|p| p.id.as_str())
            });
            (None, ws, project)
        };
        let include = |hit: &crate::claude_history::ClaudeHit| {
            let (_, ws, project) = locate(hit);
            project_id.as_deref().is_none_or(|id| project == Some(id))
                && workspace_id.as_deref().is_none_or(|id| ws.is_some_and(|w| w.id == id))
        };
        let (hits, partial) = if history && query.trim().is_empty() {
            let mut cwd_by_directory = HashMap::new();
            for cwd in workspaces.iter().map(|ws| ws.work_dir.as_str()).chain(projects.iter().map(|p| p.path.as_str())) {
                // Claude's directory encoding loses separators, so match known paths and discard collisions.
                let directory: String = cwd.chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '-' }).collect();
                cwd_by_directory.entry(directory).and_modify(|path| {
                    if *path != Some(cwd) { *path = None; }
                }).or_insert(Some(cwd));
            }
            crate::claude_history::claude_dir().map_or((vec![], false), |dir| {
                crate::claude_history::browse(&dir.join("projects"), |name| {
                    cwd_by_directory.get(name).copied().flatten().map(str::to_owned)
                }, include)
            })
        } else {
            crate::claude_history::search(&query, if history { usize::MAX } else { 50 }, include)
        };
        let hits = hits.into_iter().map(|hit| {
            let (session, ws, project) = locate(&hit);
            ClaudeHitView {
                session_id: session.map(|s| s.id.clone()),
                workspace_id: ws.map(|w| w.id.clone()),
                workspace_name: ws.and_then(|w| w.name.clone()),
                project_id: project.map(str::to_owned),
                project_name: projects.iter().find(|p| Some(p.id.as_str()) == project).map(|p| p.name.clone()),
                hit,
            }
        }).collect();
        ClaudeHistory { hits, partial }
    }).await.map_err(|e| AppError::new("search_failed", e.to_string()))?;
    Ok(hits)
}

#[derive(serde::Serialize)]
pub struct StoredHistoryEntry {
    session: Session,
    workspace: Workspace,
    project_name: String,
    snippet: Option<String>,
    completed_at: Option<i64>,
}

#[tauri::command]
pub async fn history_stored(
    st: St<'_>, query: String, workspace_id: Option<String>, project_id: Option<String>,
) -> AppResult<Vec<StoredHistoryEntry>> {
    let state = st.inner().clone();
    tokio::task::spawn_blocking(move || {
        let mut entries = stored_history(&state.db.lock(), &query, workspace_id.as_deref(), project_id.as_deref())?;
        for entry in &mut entries {
            let log = state.session_dir(&entry.session.id).join("events.ndjson");
            entry.completed_at = agent::last_turn_completed_at(&log);
        }
        Ok(entries)
    })
        .await.map_err(|error| AppError::new("search_failed", error.to_string()))?
}

fn stored_history(
    db: &rusqlite::Connection, query: &str, workspace_id: Option<&str>, project_id: Option<&str>,
) -> AppResult<Vec<StoredHistoryEntry>> {
    let projects = store::project_list_by_status(db, None)?.into_iter().map(|project| (project.id, project.name)).collect::<HashMap<_, _>>();
    let workspaces = store::workspace_list_with_closed_projects(db, project_id, true, true)?.into_iter()
        .filter(|ws| workspace_id.is_none_or(|id| ws.id == id))
        .map(|ws| (ws.id.clone(), ws)).collect::<HashMap<_, _>>();
    let matches = if query.trim().is_empty() {
        None
    } else {
        Some(store::search_sessions(db, query, project_id, workspace_id, i64::MAX)?
            .into_iter().map(|hit| (hit.session_id, hit.snippet)).collect::<HashMap<_, _>>())
    };
    let sessions = match workspace_id {
        Some(id) => store::session_list(db, id)?,
        None => store::session_all(db)?,
    };
    Ok(sessions.into_iter().filter_map(|session| {
        let workspace = workspaces.get(&session.workspace_id)?;
        let snippet = match &matches {
            Some(matches) => Some(matches.get(&session.id)?.clone()),
            None => None,
        };
        Some(StoredHistoryEntry {
            session,
            workspace: workspace.clone(),
            project_name: projects.get(&workspace.project_id)?.clone(),
            snippet,
            completed_at: None,
        })
    }).collect())
}

/// Open a retained session in a fresh workspace when its original folder still exists.
#[tauri::command]
pub async fn session_rehome(st: St<'_>, id: String) -> AppResult<CreatedWorkspace> {
    let _lifecycle = crate::workspace_terminal::LIFECYCLE.lock().await;
    let mut db = st.db.lock();
    let tx = db.transaction()?;
    let session = store::session_get(&tx, &id)?;
    let old = store::workspace_get(&tx, &session.workspace_id)?;
    let workspace = rehome_session(&tx, &session, old)?;
    let session = store::session_get(&tx, &id)?;
    tx.commit()?;
    Ok(CreatedWorkspace { workspace, session })
}

fn rehome_session(db: &rusqlite::Connection, session: &Session, old: Workspace) -> AppResult<Workspace> {
    rehome_session_in(db, session, old, crate::claude_history::claude_dir().map(|dir| dir.join("projects")).as_deref())
}

fn claude_project_dir(projects: &Path, cwd: &str) -> std::path::PathBuf {
    projects.join(cwd.chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '-' }).collect::<String>())
}

fn rehome_session_in(
    db: &rusqlite::Connection, session: &Session, old: Workspace, projects: Option<&Path>,
) -> AppResult<Workspace> {
    if old.deleted_at.is_none() {
        return Ok(old);
    }
    let work_dir = if Path::new(&old.work_dir).is_dir() {
        old.work_dir.clone()
    } else {
        // The worktree is gone: reopen in the project folder instead.
        let project = store::project_get(db, &old.project_id)?;
        let repo = old.worktree_repo.as_deref().unwrap_or(&project.path);
        if !Path::new(repo).is_dir() {
            return Ok(old);
        }
        // Claude resumes only transcripts under the cwd's project folder, so copy it across.
        if let (Some(projects), Some(id), "claude") = (projects, session.engine_session_id.as_deref(), session.engine.as_str()) {
            if let Some(source) = crate::claude_history::session_path(projects, id) {
                let dir = claude_project_dir(projects, repo);
                let target = dir.join(format!("{id}.jsonl"));
                if !target.exists() {
                    std::fs::create_dir_all(&dir)?;
                    std::fs::copy(&source, &target)?;
                }
            }
        }
        repo.to_owned()
    };
    let title = session.title.as_deref().unwrap_or("Untitled session");
    let workspace = store::workspace_insert(
        db, &store::new_id(), &old.project_id, Some(title), "project", &work_dir, None, None,
    )?;
    db.execute(
        "UPDATE sessions SET workspace_id = ?2, title = COALESCE(title, ?3), status = 'done',
         hc_terminal = NULL, pinned_tab = 1 WHERE id = ?1",
        rusqlite::params![session.id, workspace.id, title],
    )?;
    db.execute("UPDATE message_fts SET workspace_id = ?2 WHERE session_id = ?1",
        rusqlite::params![session.id, workspace.id])?;
    Ok(workspace)
}

#[tauri::command]
pub async fn claude_open(st: St<'_>, claude_session_id: String, workspace_id: Option<String>) -> AppResult<CreatedWorkspace> {
    let _lifecycle = crate::workspace_terminal::LIFECYCLE.lock().await;
    let state = st.inner().clone();
    tokio::task::spawn_blocking(move || {
        let projects = crate::claude_history::claude_dir().map(|dir| dir.join("projects"));
        import_claude(&state, &claude_session_id, workspace_id.as_deref(), projects.as_deref())
    }).await.map_err(|e| AppError::new("claude_import_failed", e.to_string()))?
}

fn import_claude(
    st: &AppState, id: &str, workspace_id: Option<&str>, projects: Option<&Path>,
) -> AppResult<CreatedWorkspace> {
    let existing = {
        let db = st.db.lock();
        let linked = store::session_all(&db)?.into_iter()
            .filter(|s| s.engine == "claude" && s.engine_session_id.as_deref() == Some(id));
        let mut matches = linked.map(|s| store::workspace_get(&db, &s.workspace_id).map(|w| (s, w)))
            .collect::<AppResult<Vec<_>>>()?;
        matches.sort_by_key(|(_, ws)| (Some(ws.id.as_str()) != workspace_id, ws.deleted_at.is_some()));
        matches.into_iter().next()
    };
    if let Some((session, old)) = existing {
        let mut db = st.db.lock();
        let tx = db.transaction()?;
        let workspace = rehome_session(&tx, &session, old)?;
        let session = store::session_get(&tx, &session.id)?;
        tx.commit()?;
        return Ok(CreatedWorkspace { workspace, session });
    }
    let path = projects.and_then(|dir| crate::claude_history::session_path(dir, id))
        .ok_or_else(|| AppError::new("claude_transcript_missing", "Claude Code transcript not found"))?;
    let hit = crate::claude_history::details(&path)
        .ok_or_else(|| AppError::new("claude_transcript_empty", "The Claude Code transcript has no conversation"))?;
    let unknown_folder = st.data_dir.join("missing-claude-working-folder");
    let cwd = hit.cwd.as_deref().filter(|cwd| Path::new(cwd).is_absolute());
    let unknown_folder = unknown_folder.to_string_lossy();
    let work_dir = cwd.unwrap_or(&unknown_folder);
    let title = hit.title.as_deref().unwrap_or("Claude conversation");

    let mut db = st.db.lock();
    let tx = db.transaction()?;
    let fallback = if cwd.is_some() { None } else { Some("Claude Code (unknown folder)") };
    let workspace = workspace_for_dir(&tx, workspace_id, work_dir, title, fallback)?;
    let session = store::session_insert(&tx, &workspace.id, "claude", store::DEFAULT_MODE, Some(title))?;
    let dir = st.session_dir(&session.id);
    let saved = (|| -> AppResult<Session> {
        store::session_set_field(&tx, &session.id, "engine_session_id", Some(id))?;
        store::session_set_status(&tx, &session.id, "done")?;
        if hit.updated_at > 0 {
            tx.execute("UPDATE sessions SET updated_at = ?2 WHERE id = ?1", rusqlite::params![session.id, hit.updated_at])?;
        }
        let session = store::session_get(&tx, &session.id)?;
        write_claude_history(&path, &dir, &json!({"engine_session_id": id}))?;
        tx.commit()?;
        Ok(session)
    })();
    drop(db);
    match saved {
        Ok(session) => {
            agent::backfill_session_index(st, &session);
            Ok(CreatedWorkspace { workspace, session })
        }
        Err(error) => {
            let _ = std::fs::remove_dir_all(dir);
            Err(error)
        }
    }
}

/// Workspace mới cho một conversation CLI ở `work_dir`, dùng lại project có sẵn nếu khớp.
fn workspace_for_dir(
    tx: &rusqlite::Connection, workspace_id: Option<&str>, work_dir: &str, title: &str, project_name: Option<&str>,
) -> AppResult<Workspace> {
    let locations = store::workspace_list_with_closed_projects(tx, None, true, true)?;
    if let Some(ws) = locations.iter()
        .find(|ws| Some(ws.id.as_str()) == workspace_id && ws.deleted_at.is_none() && ws.work_dir == work_dir) {
        return Ok(ws.clone());
    }
    let matching_project = locations.iter().find(|ws| ws.work_dir == work_dir).map(|ws| &ws.project_id);
    let project = match store::project_list_by_status(tx, None)?.into_iter()
        .find(|p| p.path == work_dir || Some(&p.id) == matching_project) {
        Some(project) => project,
        None => {
            let name = project_name
                .unwrap_or_else(|| Path::new(work_dir).file_name().and_then(|n| n.to_str()).unwrap_or(work_dir));
            store::project_add(tx, name, work_dir)?
        }
    };
    store::workspace_insert(tx, &store::new_id(), &project.id, Some(title), "project", work_dir, None, None)
}

/// Mở lại một thread Codex CLI: dùng session đã liên kết, hoặc tạo workspace theo cwd rồi gắn thread vào.
#[tauri::command]
pub async fn codex_history_open(
    st: St<'_>, thread_id: String, cwd: String, title: String, workspace_id: Option<String>,
) -> AppResult<CreatedWorkspace> {
    let workspace = {
        let _lifecycle = crate::workspace_terminal::LIFECYCLE.lock().await;
        let mut db = st.db.lock();
        let tx = db.transaction()?;
        let linked = store::session_all(&tx)?.into_iter()
            .find(|s| s.engine == "codex" && s.engine_session_id.as_deref() == Some(thread_id.as_str()));
        if let Some(session) = linked {
            let old = store::workspace_get(&tx, &session.workspace_id)?;
            let workspace = rehome_session(&tx, &session, old)?;
            let session = store::session_get(&tx, &session.id)?;
            tx.commit()?;
            return Ok(CreatedWorkspace { workspace, session });
        }
        if !Path::new(&cwd).is_absolute() || !Path::new(&cwd).is_dir() {
            return Err(AppError::new("codex_cwd_missing", "The Codex conversation's working folder no longer exists"));
        }
        let title: String = title.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(80).collect();
        let title = if title.is_empty() { "Codex conversation" } else { title.as_str() };
        let workspace = workspace_for_dir(&tx, workspace_id.as_deref(), &cwd, title, None)?;
        tx.commit()?;
        workspace
    };
    let session = codex_open(st, workspace.id.clone(), thread_id).await?;
    Ok(CreatedWorkspace { workspace, session })
}

fn write_claude_history(path: &Path, dir: &Path, metadata: &Value) -> AppResult<()> {
    std::fs::create_dir_all(dir)?;
    let mut events = std::io::BufWriter::new(std::fs::File::create(dir.join("events.ndjson"))?);
    crate::claude_history::import_messages(path, &mut events)?;
    std::io::Write::flush(&mut events)?;
    crate::session_metadata::write(dir, metadata)
}

pub(crate) fn save_claude_fork(
    st: &AppState, source: &Session, id: &str, engine_id: &str, model: Option<&str>, mode: &str,
) -> AppResult<Session> {
    let path = crate::claude_history::claude_dir()
        .and_then(|dir| crate::claude_history::session_path(&dir.join("projects"), engine_id))
        .ok_or_else(|| AppError::new("claude_transcript_missing", "The fork transcript could not be read. Try again."))?;
    save_claude_fork_from_path(st, source, id, engine_id, model, mode, &path)
}

fn save_claude_fork_from_path(
    st: &AppState, source: &Session, id: &str, engine_id: &str, model: Option<&str>, mode: &str, path: &Path,
) -> AppResult<Session> {
    let title = format!("{} (fork)", source.title.as_deref().unwrap_or("Claude conversation"));
    let dir = st.session_dir(id);
    let mut db = st.db.lock();
    let tx = db.transaction()?;
    let result = (|| -> AppResult<Session> {
        store::insert_session_with_id(&tx, id, &source.workspace_id, "claude", mode, Some(&title), model)?;
        store::session_set_field(&tx, id, "engine_session_id", Some(engine_id))?;
        store::session_set_status(&tx, id, "done")?;
        store::session_set_pinned(&tx, id, true)?;
        write_claude_history(path, &dir, &json!({
            "engine_session_id": engine_id, "model": model, "permission_mode": mode,
        }))?;
        let session = store::session_get(&tx, id)?;
        tx.commit()?;
        Ok(session)
    })();
    drop(db);
    if let Ok(session) = &result {
        agent::backfill_session_index(st, session);
    } else {
        let _ = std::fs::remove_dir_all(dir);
    }
    result
}

#[tauri::command]
pub async fn history_codex(
    st: St<'_>, workspace_id: Option<String>, project_id: Option<String>,
) -> AppResult<Vec<CodexHistoryEntry>> {
    let probe = agent::codex_probe(&st, &st.data_dir.to_string_lossy(), &["history"]).await?;
    let mut rows: Vec<CodexHistoryEntry> = serde_json::from_value(probe)?;
    let (workspaces, project_path, sessions) = {
        let db = st.db.lock();
        let (workspaces, project_path) = match (workspace_id.as_deref(), project_id.as_deref()) {
            (Some(id), project_id) => {
                let workspace = store::workspace_get(&db, id)?;
                if project_id.is_some_and(|id| id != workspace.project_id) {
                    return Ok(vec![]);
                }
                (vec![workspace], None)
            }
            (None, Some(id)) => (
                store::workspace_list_with_closed_projects(&db, Some(id), true, true)?,
                Some(store::project_get(&db, id)?.path),
            ),
            (None, None) => return Ok(rows),
        };
        (workspaces, project_path, store::session_all(&db)?)
    };
    scope_codex_history(&mut rows, &workspaces, project_path.as_deref(), &sessions);
    Ok(rows)
}

#[derive(serde::Deserialize, serde::Serialize)]
pub struct CodexHistoryEntry {
    id: String,
    cwd: String,
    name: String,
    preview: String,
    updated_at: i64,
}

fn scope_codex_history(
    rows: &mut Vec<CodexHistoryEntry>, workspaces: &[Workspace], project_path: Option<&str>, sessions: &[Session],
) {
    let workspace_ids: HashSet<_> = workspaces.iter().map(|ws| ws.id.as_str()).collect();
    let mut linked_here = HashSet::new();
    let mut linked_elsewhere = HashSet::new();
    for session in sessions.iter().filter(|s| s.engine == "codex") {
        if let Some(id) = session.engine_session_id.as_deref() {
            if workspace_ids.contains(session.workspace_id.as_str()) {
                linked_here.insert(id);
            } else {
                linked_elsewhere.insert(id);
            }
        }
    }
    let work_dirs: HashSet<_> = workspaces.iter().map(|ws| ws.work_dir.as_str()).chain(project_path).collect();
    let canonical_dirs: HashSet<_> = work_dirs.iter().filter_map(|dir| Path::new(dir).canonicalize().ok()).collect();
    rows.retain(|row| {
        if linked_here.contains(row.id.as_str()) { return true; }
        if linked_elsewhere.contains(row.id.as_str()) { return false; }
        work_dirs.contains(row.cwd.as_str()) || (!canonical_dirs.is_empty()
            && Path::new(&row.cwd).canonicalize().is_ok_and(|cwd| canonical_dirs.contains(&cwd)))
    });
}

#[tauri::command]
pub async fn codex_threads(st: St<'_>, workspace_id: String) -> AppResult<Value> {
    let ws = store::workspace_get(&st.db.lock(), &workspace_id)?;
    agent::codex_probe(&st, &ws.work_dir, &["list"]).await
}

#[tauri::command]
pub async fn codex_open(st: St<'_>, workspace_id: String, thread_id: String) -> AppResult<Session> {
    let _lifecycle = crate::workspace_terminal::LIFECYCLE.lock().await;
    let ws = store::workspace_get(&st.db.lock(), &workspace_id)?;
    if ws.deleted_at.is_some() {
        return Err(AppError::new("workspace_deleted", "This workspace was deleted"));
    }
    // Reuse the link before consulting Codex so its running session can be reopened.
    let linked = |db: &rusqlite::Connection| -> AppResult<Option<Session>> {
        let existing = store::session_all(db)?.into_iter().find(|session| {
            session.engine == "codex" && session.engine_session_id.as_deref() == Some(thread_id.as_str())
        });
        match existing {
            Some(session) if session.workspace_id != ws.id => {
                Err(AppError::new("codex_already_linked", "This Codex conversation is linked to another workspace. Open it there."))
            }
            session => Ok(session),
        }
    };
    if let Some(session) = linked(&st.db.lock())? {
        return Ok(session);
    }
    let thread = agent::codex_probe(&st, &ws.work_dir, &["read", &thread_id]).await?;
    let session = {
        let mut db = st.db.lock();
        if let Some(session) = linked(&db)? {
            return Ok(session);
        }
        let tx = db.transaction()?;
        let session = store::session_insert(&tx, &ws.id, "codex", "ask", thread["name"].as_str())?;
        let dir = st.session_dir(&session.id);
        let save = (|| -> AppResult<Session> {
            store::session_set_field(&tx, &session.id, "engine_session_id", Some(&thread_id))?;
            crate::session_metadata::write(&dir, &json!({ "engine_session_id": thread_id }))?;
            let session = store::session_get(&tx, &session.id)?;
            tx.commit()?;
            Ok(session)
        })();
        if save.is_err() {
            let _ = std::fs::remove_dir_all(dir);
        }
        save?
    };
    if let Err(error) = agent::spawn_sidecar(&st, &session, &ws).await {
        store::session_set_status(&st.db.lock(), &session.id, "error")?;
        return Err(error);
    }
    store::session_get(&st.db.lock(), &session.id)
}

#[tauri::command]
pub fn search(
    st: St<'_>, query: String, workspace_id: Option<String>, project_id: Option<String>,
) -> AppResult<Vec<SearchHit>> {
    store::search_sessions(&st.db.lock(), &query, project_id.as_deref(), workspace_id.as_deref(), 50)
}

#[cfg(test)]
mod retained_session_tests {
    #[test]
    fn rehomes_a_session_whose_worktree_is_gone_into_the_project_folder() {
        use crate::store;
        let root = tempfile::tempdir().unwrap();
        let project_path = root.path().join("repo");
        std::fs::create_dir_all(&project_path).unwrap();
        let worktree = root.path().join("gone-worktree");
        let projects = root.path().join("claude/projects");
        let id = "01234567-89ab-cdef-0123-456789abcdef";
        let source_dir = super::claude_project_dir(&projects, worktree.to_str().unwrap());
        std::fs::create_dir_all(&source_dir).unwrap();
        std::fs::write(source_dir.join(format!("{id}.jsonl")), "{}").unwrap();

        let db = store::open_memory().unwrap();
        let project = store::project_add(&db, "repo", project_path.to_str().unwrap()).unwrap();
        let ws = store::workspace_insert(&db, &store::new_id(), &project.id, None, "worktree", worktree.to_str().unwrap(), Some("b"), None).unwrap();
        let session = store::session_insert(&db, &ws.id, "claude", "ask", Some("Old")).unwrap();
        store::session_set_field(&db, &session.id, "engine_session_id", Some(id)).unwrap();
        store::workspace_keep_history(&db, &ws.id, true).unwrap();
        let session = store::session_get(&db, &session.id).unwrap();
        let old = store::workspace_get(&db, &ws.id).unwrap();

        let rehomed = super::rehome_session_in(&db, &session, old, Some(&projects)).unwrap();
        assert!(rehomed.deleted_at.is_none());
        assert_eq!(rehomed.work_dir, project.path);
        assert_eq!(store::session_get(&db, &session.id).unwrap().workspace_id, rehomed.id);
        let copied = super::claude_project_dir(&projects, &project.path).join(format!("{id}.jsonl"));
        assert_eq!(std::fs::read_to_string(copied).unwrap(), "{}");
    }

    #[test]
    fn finds_working_claude_sessions_by_transcript_id() {
        let sessions = br#"[
            {"sessionId":"interactive","status":"busy"},
            {"sessionId":"background","state":"working"},
            {"sessionId":"waiting","state":"working","status":"waiting"},
            {"sessionId":"idle","status":"idle"},
            {"id":"job-only","state":"working"}
        ]"#;
        assert_eq!(super::claude_running_ids(sessions), ["background", "interactive"]);
    }

    use super::*;

    #[test]
    fn imports_a_standalone_claude_session_once_with_history() {
        let root = tempfile::tempdir().unwrap();
        let projects = root.path().join("claude/projects");
        let project_dir = projects.join("source");
        std::fs::create_dir_all(&project_dir).unwrap();
        let id = "01234567-89ab-cdef-0123-456789abcdef";
        let prompt = json!({"type": "user", "cwd": root.path(), "message": {"content": "Keep this prompt"}});
        let source = project_dir.join(format!("{id}.jsonl"));
        std::fs::write(&source, prompt.to_string()).unwrap();
        let db_path = root.path().join("db.sqlite");
        let open_app = || AppState::new(
            Box::new(|_, _| {}), store::open(&db_path).unwrap(), root.path().join("app"), None, None, "sidecar".into(),
        );
        let state = open_app();
        let sessions_dir = state.data_dir.join("sessions");
        std::fs::create_dir_all(&state.data_dir).unwrap();
        std::fs::write(&sessions_dir, "storage unavailable").unwrap();
        assert!(import_claude(&state, id, None, Some(&projects)).is_err());
        assert!(store::session_all(&state.db.lock()).unwrap().is_empty());
        std::fs::remove_file(&sessions_dir).unwrap();
        let opened = import_claude(&state, id, None, Some(&projects)).unwrap();
        assert_eq!(opened.workspace.name.as_deref(), Some("Keep this prompt"));
        assert_eq!(opened.session.status, "done");
        assert_eq!(opened.session.updated_at, crate::claude_history::details(&source).unwrap().updated_at);
        assert_eq!(opened.session.engine_session_id.as_deref(), Some(id));
        let metadata: Value = serde_json::from_slice(
            &std::fs::read(state.session_dir(&opened.session.id).join("meta.json")).unwrap(),
        ).unwrap();
        assert_eq!(metadata, json!({"engine_session_id": id}));
        let events = std::fs::read_to_string(state.session_dir(&opened.session.id).join("events.ndjson")).unwrap();
        assert!(events.contains("Keep this prompt"));
        drop(state);
        let reopened = import_claude(&open_app(), id, None, Some(&projects)).unwrap();
        assert_eq!(std::fs::read_to_string(source).unwrap(), prompt.to_string());
        assert_eq!(reopened.session.hc_terminal, None);
        assert_eq!(reopened.session.id, opened.session.id);
        assert_eq!(reopened.workspace.id, opened.workspace.id);
    }

    #[test]
    fn persists_a_fork_in_the_source_workspace_and_rolls_back_on_import_failure() {
        let root = tempfile::tempdir().unwrap();
        let db_path = root.path().join("db.sqlite");
        let open_app = || AppState::new(
            Box::new(|_, _| {}), store::open(&db_path).unwrap(), root.path().join("app"), None, None, "sidecar".into(),
        );
        let app = open_app();
        let cwd = root.path().to_str().unwrap();
        let source = {
            let db = app.db.lock();
            let project = store::project_add(&db, "Example", cwd).unwrap();
            let ws = store::workspace_insert(&db, "workspace", &project.id, None, "project", cwd, None, None).unwrap();
            store::session_insert(&db, &ws.id, "claude", "accept_edits", Some("Source")).unwrap()
        };
        let transcript = root.path().join("fork.jsonl");
        assert!(save_claude_fork_from_path(&app, &source, "fork", "claude-fork", Some("sonnet"), "accept_edits", &transcript).is_err());
        assert!(store::session_get(&app.db.lock(), "fork").is_err());
        assert!(!app.session_dir("fork").exists());

        std::fs::write(&transcript, br#"{"type":"user","message":{"content":"Previous context"}}"#).unwrap();
        save_claude_fork_from_path(&app, &source, "fork", "claude-fork", Some("sonnet"), "accept_edits", &transcript).unwrap();
        drop(app);

        let app = open_app();
        let fork = store::session_get(&app.db.lock(), "fork").unwrap();
        assert_eq!(fork.workspace_id, source.workspace_id);
        assert_eq!(fork.engine_session_id.as_deref(), Some("claude-fork"));
        assert_eq!(fork.model.as_deref(), Some("sonnet"));
        assert_eq!(fork.permission_mode, "accept_edits");
        assert!(std::fs::read_to_string(app.session_dir("fork").join("events.ndjson")).unwrap().contains("Previous context"));
        assert!(!app.session_dir(&source.id).exists());
    }

    #[test]
    fn opens_cli_history_without_a_working_folder() {
        let root = tempfile::tempdir().unwrap();
        let project = root.path().join("projects/source");
        std::fs::create_dir_all(&project).unwrap();
        let id = "fedcba98-7654-3210-fedc-ba9876543210";
        let transcript = br#"{"type":"assistant","message":{"id":"reply","content":"Saved reply"}}"#;
        std::fs::write(project.join(format!("{id}.jsonl")), transcript).unwrap();
        let state = AppState::new(
            Box::new(|_, _| {}), store::open_memory().unwrap(), root.path().join("app"), None, None, "sidecar".into(),
        );
        let replay = import_claude(&state, id, None, Some(&root.path().join("projects"))).unwrap();
        assert_eq!(replay.session.status, "done");
        assert!(replay.session.hc_terminal.is_none());
        assert!(!Path::new(&replay.workspace.work_dir).exists());
        let events = std::fs::read_to_string(state.session_dir(&replay.session.id).join("events.ndjson")).unwrap();
        assert!(events.contains("Saved reply"));
    }

    #[test]
    fn codex_scope_uses_linked_workspaces_before_working_directory() {
        let dir = tempfile::tempdir().unwrap();
        let cwd = dir.path().to_str().unwrap();
        let db = store::open_memory().unwrap();
        let project = store::project_add(&db, "Project", "/project-root").unwrap();
        let workspace = store::workspace_insert(&db, "current", &project.id, None, "project", cwd, None, None).unwrap();
        let worktree = store::workspace_insert(&db, "worktree", &project.id, None, "worktree", "/worktree", None, None).unwrap();
        let other = store::project_add(&db, "Other", "/other").unwrap();
        let foreign = store::workspace_insert(&db, "foreign", &other.id, None, "project", "/other", None, None).unwrap();
        for (ws, thread) in [(&workspace, "here"), (&worktree, "elsewhere"), (&foreign, "foreign")] {
            let session = store::session_insert(&db, &ws.id, "codex", "ask", Some(thread)).unwrap();
            store::session_set_field(&db, &session.id, "engine_session_id", Some(thread)).unwrap();
        }
        let claude = store::session_insert(&db, &worktree.id, "claude", "ask", None).unwrap();
        store::session_set_field(&db, &claude.id, "engine_session_id", Some("independent")).unwrap();

        let alias = dir.path().join(".");
        let rows = || [
            ("here", "/moved"), ("elsewhere", cwd), ("independent", alias.to_str().unwrap()),
            ("foreign", cwd), ("outside", "/outside"), ("worktree-cli", "/worktree"), ("root-cli", "/project-root"),
        ].into_iter().map(|(id, cwd)| CodexHistoryEntry {
            id: id.into(), cwd: cwd.into(), name: String::new(), preview: String::new(), updated_at: 1,
        }).collect::<Vec<_>>();
        let mut workspace_rows = rows();
        let sessions = store::session_all(&db).unwrap();
        scope_codex_history(&mut workspace_rows, std::slice::from_ref(&workspace), None, &sessions);
        assert_eq!(workspace_rows.iter().map(|row| row.id.as_str()).collect::<Vec<_>>(), ["here", "independent"]);

        let mut project_rows = rows();
        scope_codex_history(&mut project_rows, &[workspace, worktree], Some(&project.path), &sessions);
        assert_eq!(project_rows.iter().map(|row| row.id.as_str()).collect::<Vec<_>>(),
            ["here", "elsewhere", "independent", "worktree-cli", "root-cli"]);
    }

    #[test]
    fn stored_history_includes_untitled_and_archived_sessions_and_searches_content() {
        let db = store::open_memory().unwrap();
        let project = store::project_add(&db, "Project", "/fixture").unwrap();
        let active = store::workspace_insert(&db, "active", &project.id, None, "project", "/fixture", None, None).unwrap();
        let archived = store::workspace_insert(&db, "archived", &project.id, None, "worktree", "/fixture2", None, None).unwrap();
        store::workspace_set_archived(&db, &archived.id, true, None).unwrap();
        let current = store::session_insert(&db, &active.id, "codex", "ask", None).unwrap();
        let old = store::session_insert(&db, &archived.id, "claude", "ask", Some("Archived conversation")).unwrap();
        store::index_messages(&db, &[store::IndexItem {
            session_id: &old.id, workspace_id: &archived.id, project_id: &project.id,
            seq: 1, role: "user", text: "A searchable historical message",
        }], &old.id, 1).unwrap();

        let scoped = stored_history(&db, "", Some(&active.id), None).unwrap();
        assert_eq!(scoped.len(), 1);
        assert_eq!(scoped[0].session.id, current.id);
        assert_eq!(scoped[0].session.title, None);
        assert_eq!(stored_history(&db, "", None, None).unwrap().len(), 2);
        assert!(stored_history(&db, "historical", Some(&active.id), None).unwrap().is_empty());
        assert!(stored_history(&db, "historical", None, None).unwrap()[0].snippet.as_deref().unwrap().contains("[[historical]]"));
        assert_eq!(stored_history(&db, "archived", None, None).unwrap()[0].session.id, old.id);

        store::project_delete(&db, &project.id).unwrap();
        assert!(store::project_list(&db).unwrap().is_empty());
        assert_eq!(stored_history(&db, "", None, None).unwrap().len(), 2);
        assert_eq!(stored_history(&db, "historical", None, None).unwrap()[0].session.id, old.id);

        let other = store::project_add(&db, "Other", "/other").unwrap();
        let foreign = store::workspace_insert(&db, "foreign", &other.id, None, "project", "/other", None, None).unwrap();
        store::session_insert(&db, &foreign.id, "echo", "ask", Some("Historical conversation")).unwrap();
        assert_eq!(stored_history(&db, "", None, Some(&project.id)).unwrap().len(), 2);
        let matches = stored_history(&db, "historical", None, Some(&project.id)).unwrap();
        assert_eq!(matches.len(), 1);
        assert_eq!(matches[0].session.id, old.id);
    }

    #[test]
    #[ignore = "run explicitly to measure search latency on 1,000 stored and CLI sessions"]
    fn history_search_latency_on_two_sources() {
        let root = tempfile::tempdir().unwrap();
        let db = store::open_memory().unwrap();
        let project = store::project_add(&db, "Project", "/fixture").unwrap();
        let workspace = store::workspace_insert(&db, "workspace", &project.id, None, "project", "/fixture", None, None).unwrap();
        let transcript_dir = root.path().join("projects/fixture");
        std::fs::create_dir_all(&transcript_dir).unwrap();
        for i in 0..500 {
            let text = format!("Review marker{i} {}", "and check this context ".repeat(20));
            let session = store::session_insert(&db, &workspace.id, "codex", "ask", Some("Review")).unwrap();
            store::index_messages(&db, &[store::IndexItem {
                session_id: &session.id, workspace_id: &workspace.id, project_id: &project.id,
                seq: 1, role: "user", text: &text,
            }], &session.id, 1).unwrap();
            let transcript = (0..12).map(|_| json!({"type":"user", "cwd":"/fixture", "message":{"content":text}}).to_string())
                .collect::<Vec<_>>().join("\n");
            std::fs::write(transcript_dir.join(format!("{i:036}.jsonl")), transcript).unwrap();
        }

        let mut elapsed = Vec::new();
        for i in 0..20 {
            let query = format!("marker{}", 480 + i);
            let start = std::time::Instant::now();
            let stored = stored_history(&db, &query, None, None).unwrap();
            let (cli, partial) = crate::claude_history::search_in(&root.path().join("projects"), &query, usize::MAX, |_| true);
            elapsed.push(start.elapsed());
            assert!(!partial);
            assert_eq!(stored.len(), 1);
            assert!(!cli.is_empty());
        }
        elapsed.sort();
        eprintln!("1,000 historical sessions, 20 queries: p95 {:?} before UI debounce and rendering", elapsed[18]);
        assert!(elapsed[18] < std::time::Duration::from_millis(850));
    }

    #[test]
    fn rehomes_the_same_session_and_moves_its_search_index() {
        let dir = tempfile::tempdir().unwrap();
        let cwd = dir.path().to_str().unwrap();
        let db = store::open_memory().unwrap();
        let project = store::project_add(&db, "Project", cwd).unwrap();
        let old = store::workspace_insert(&db, "old", &project.id, None, "project", cwd, None, None).unwrap();
        let session = store::session_insert(&db, &old.id, "echo", "ask", Some("A conversation")).unwrap();
        store::index_messages(&db, &[store::IndexItem {
            session_id: &session.id, workspace_id: &old.id, project_id: &project.id,
            seq: 1, role: "user", text: "Keep this message",
        }], &session.id, 1).unwrap();

        store::workspace_keep_history(&db, &old.id, false).unwrap();
        let old = store::workspace_get(&db, &old.id).unwrap();
        let workspace = rehome_session(&db, &session, old).unwrap();
        assert_ne!(workspace.id, session.workspace_id);
        assert_eq!(workspace.name.as_deref(), session.title.as_deref());
        let saved = store::session_get(&db, &session.id).unwrap();
        assert_eq!(saved.workspace_id, workspace.id);
        assert_eq!(saved.status, "done");
        assert_eq!(store::search(&db, "message", Some(&workspace.id), 10).unwrap()[0].session_id, session.id);
        assert!(store::search_sessions(&db, "", None, None, 10).unwrap().is_empty());
        assert_eq!(rehome_session(&db, &saved, workspace.clone()).unwrap().id, workspace.id);
    }
}
