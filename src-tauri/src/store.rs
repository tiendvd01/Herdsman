//! SQLite: projects, sessions, settings, chỉ mục tìm kiếm (data-model.md).
use crate::error::{AppError, AppResult};
use crate::providers::engine_of;
use rusqlite::{params, Connection, OptionalExtension, Row};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};

pub const DEFAULT_MODE: &str = "auto";

const MIGRATIONS: &[&str] = &[
    include_str!("../migrations/0001_init.sql"),
    include_str!("../migrations/0002_auto_mode.sql"),
    include_str!("../migrations/0003_drop_issue_ref.sql"),
    include_str!("../migrations/0004_codex_custom_mode.sql"),
    include_str!("../migrations/0005_workspace_history.sql"),
    include_str!("../migrations/0006_project_skills.sql"),
    include_str!("../migrations/0007_removed_projects.sql"),
    include_str!("../migrations/0008_mcp_servers.sql"),
    include_str!("../migrations/0009_mcp_native_disabled.sql"),
    include_str!("../migrations/0010_worktree_postscript.sql"),
    include_str!("../migrations/0011_codex_reasoning_effort.sql"),
    include_str!("../migrations/0012_slack_threads.sql"),
    include_str!("../migrations/0013_notes.sql"),
    include_str!("../migrations/0014_workspace_name_from_prompt.sql"),
    include_str!("../migrations/0015_worker_dispatches.sql"),
    include_str!("../migrations/0016_worktree_repository.sql"),
    include_str!("../migrations/0017_worker_stopped.sql"),
    include_str!("../migrations/0018_worker_wake.sql"),
    include_str!("../migrations/0019_sessions_without_workspaces.sql"),
    include_str!("../migrations/0020_project_actions.sql"),
    include_str!("../migrations/0021_session_agents.sql"),
    include_str!("../migrations/0022_providers.sql"),
    include_str!("../migrations/0023_usage.sql"),
    include_str!("../migrations/0024_drop_pull_request_events.sql"),
    include_str!("../migrations/0025_side_chats.sql"),
    include_str!("../migrations/0026_project_icons.sql"),
    include_str!("../migrations/0027_review_notes.sql"),
    include_str!("../migrations/0028_worker_follow_up.sql"),
];

pub fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

pub fn new_id() -> String {
    ulid::Ulid::new().to_string().to_lowercase()
}

pub fn open(path: &Path) -> AppResult<Connection> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        match std::fs::OpenOptions::new().write(true).create_new(true).mode(0o600).open(path) {
            Ok(_) => {}
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {}
            Err(error) => return Err(error.into()),
        }
    }
    let conn = Connection::open(path)?;
    conn.pragma_update(None, "journal_mode", "WAL")?;
    conn.pragma_update(None, "foreign_keys", "ON")?;
    migrate(&conn)?;
    Ok(conn)
}

#[cfg(all(test, unix))]
#[test]
fn new_database_and_wal_are_owner_only() {
    use std::os::unix::fs::PermissionsExt;

    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("herdsman.db");
    let _db = open(&path).unwrap();
    assert_eq!(path.metadata().unwrap().permissions().mode() & 0o777, 0o600);
    let wal_path = dir.path().join("herdsman.db-wal");
    assert_eq!(wal_path.metadata().unwrap().permissions().mode() & 0o777, 0o600);
}

pub fn open_memory() -> AppResult<Connection> {
    let conn = Connection::open_in_memory()?;
    conn.pragma_update(None, "foreign_keys", "ON")?;
    migrate(&conn)?;
    Ok(conn)
}

fn migrate(conn: &Connection) -> AppResult<()> {
    let version: usize = conn.pragma_query_value(None, "user_version", |r| r.get(0))?;
    for (i, sql) in MIGRATIONS.iter().enumerate().skip(version) {
        conn.execute_batch(sql)?;
        conn.pragma_update(None, "user_version", i + 1)?;
    }
    Ok(())
}

// ───────────────────────────── Project ─────────────────────────────

#[derive(Debug, Clone, Serialize)]
pub struct Project {
    pub id: String,
    pub name: String,
    pub path: String,
    pub sort: i64,
    pub created_at: i64,
    pub missing: bool,
    pub closed: bool,
    /// One of the project colors, for its letter instead of a picture.
    pub color: Option<u8>,
}

fn project_row(r: &Row) -> rusqlite::Result<Project> {
    let path: String = r.get(2)?;
    Ok(Project {
        id: r.get(0)?,
        name: r.get(1)?,
        missing: !Path::new(&path).is_dir(),
        path,
        sort: r.get(3)?,
        created_at: r.get(4)?,
        closed: r.get(5)?,
        color: r.get(6)?,
    })
}

pub fn project_list(c: &Connection) -> AppResult<Vec<Project>> {
    project_list_by_status(c, Some(false))
}

pub fn project_list_by_status(c: &Connection, removed: Option<bool>) -> AppResult<Vec<Project>> {
    let mut st = c.prepare("SELECT id, name, path, sort, created_at, removed_at IS NOT NULL, color FROM projects WHERE ?1 IS NULL OR (removed_at IS NOT NULL) = ?1 ORDER BY sort, created_at")?;
    let rows = st.query_map([removed], project_row)?.collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

pub fn project_get(c: &Connection, id: &str) -> AppResult<Project> {
    Ok(c.query_row("SELECT id, name, path, sort, created_at, removed_at IS NOT NULL, color FROM projects WHERE id = ?1", [id], project_row)?)
}

pub fn project_add(c: &Connection, name: &str, path: &str) -> AppResult<Project> {
    let existing: Option<(String, bool)> = c.query_row(
        "SELECT id, removed_at IS NOT NULL FROM projects WHERE path = ?1",
        [path],
        |r| Ok((r.get(0)?, r.get(1)?)),
    ).optional()?;
    if let Some((id, removed)) = existing {
        if removed {
            return project_restore(c, &id);
        }
        return Err(AppError::new("already_exists", "This folder is already a project"));
    }
    let id = new_id();
    let sort: i64 = c.query_row("SELECT COALESCE(MAX(sort), 0) + 1 FROM projects", [], |r| r.get(0))?;
    c.execute(
        "INSERT INTO projects (id, name, path, sort, created_at) VALUES (?1, ?2, ?3, ?4, ?5)",
        params![id, name, path, sort, now_ms()],
    )?;
    project_get(c, &id)
}

pub fn project_rename(c: &Connection, id: &str, name: &str) -> AppResult<Project> {
    c.execute("UPDATE projects SET name = ?2 WHERE id = ?1", params![id, name])?;
    project_get(c, id)
}

pub fn project_set_color(c: &Connection, id: &str, color: Option<u8>) -> AppResult<Project> {
    c.execute("UPDATE projects SET color = ?2 WHERE id = ?1", params![id, color])?;
    project_get(c, id)
}

/// The picture shows instead of a color that was chosen before.
pub fn project_set_picture(c: &Connection, id: &str, picture: Option<&[u8]>) -> AppResult<Project> {
    c.execute("UPDATE projects SET color = NULL, picture = ?2 WHERE id = ?1", params![id, picture])?;
    project_get(c, id)
}

pub fn project_picture(c: &Connection, id: &str) -> AppResult<Option<Vec<u8>>> {
    Ok(c.query_row("SELECT picture FROM projects WHERE id = ?1", [id], |r| r.get(0))?)
}

pub fn project_delete(c: &Connection, id: &str) -> AppResult<()> {
    c.execute("UPDATE projects SET removed_at = ?2 WHERE id = ?1", params![id, now_ms()])?;
    Ok(())
}

pub fn project_restore(c: &Connection, id: &str) -> AppResult<Project> {
    c.execute("UPDATE projects SET removed_at = NULL WHERE id = ?1", [id])?;
    project_get(c, id)
}

pub fn project_require_removed(c: &Connection, id: &str) -> AppResult<()> {
    let removed: bool = c.query_row(
        "SELECT removed_at IS NOT NULL FROM projects WHERE id = ?1",
        [id],
        |row| row.get(0),
    )?;
    if !removed {
        return Err(AppError::new("project_not_removed", "Only removed projects can be permanently deleted"));
    }
    Ok(())
}

pub fn project_purge(c: &mut Connection, id: &str) -> AppResult<()> {
    let tx = c.transaction()?;
    project_require_removed(&tx, id)?;
    tx.execute("DELETE FROM projects WHERE id = ?1", [id])?;
    tx.execute("DELETE FROM message_fts WHERE project_id = ?1", [id])?;
    // What the user set for it, and the choices that it keeps.
    tx.execute("DELETE FROM settings WHERE key GLOB '*:' || ?1", [id])?;
    tx.commit()?;
    Ok(())
}

// ───────────────────────────── Session ─────────────────────────────

/// Where a session works: the folder of a project or one of its linked worktrees.
#[derive(Debug, Clone, PartialEq)]
pub struct Folder {
    pub project_id: String,
    pub work_dir: String,
    pub worktree: bool,
    /// The branch at the start, shown only when the folder is gone.
    pub branch: Option<String>,
}

impl Folder {
    pub fn project(project: &Project) -> Self {
        Self { project_id: project.id.clone(), work_dir: project.path.clone(), worktree: false, branch: None }
    }
}

impl Session {
    pub fn folder(&self) -> Folder {
        Folder {
            project_id: self.project_id.clone(),
            work_dir: self.work_dir.clone(),
            worktree: self.worktree,
            branch: self.branch.clone(),
        }
    }

    /// Whether this agent works in the session or did so earlier.
    pub fn had_agent(&self, engine: &str) -> bool {
        self.engine == engine || self.earlier_threads.iter().any(|thread| thread.engine == engine)
    }
}

/// The conversation of an agent that a session left.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct EarlierThread {
    pub engine: String,
    pub provider_id: String,
    pub engine_session_id: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Session {
    pub id: String,
    pub project_id: String,
    /// Canonical, so that equal text means the same folder.
    pub work_dir: String,
    pub worktree: bool,
    pub branch: Option<String>,
    pub engine: String,
    /// The account of the engine with which the session runs.
    pub provider_id: String,
    pub hc_terminal: Option<String>,
    pub title: Option<String>,
    /// The title is the first message, so the agent can still replace it.
    #[serde(skip)]
    pub title_from_prompt: bool,
    pub status: String,
    pub permission_mode: String,
    pub model: Option<String>,
    pub reasoning_effort: Option<String>,
    pub engine_session_id: Option<String>,
    pub earlier_threads: Vec<EarlierThread>,
    /// The last event of the earlier agent.
    #[serde(skip)]
    pub engine_since_seq: i64,
    pub last_seen_seq: i64,
    pub indexed_seq: i64,
    /// False once the user has closed the session.
    pub listed: bool,
    pub created_at: i64,
    pub updated_at: i64,
    pub ended_at: Option<i64>,
    /// The session that started this one as a worker.
    pub coordinator_id: Option<String>,
    /// The session beside which this one is a side chat.
    pub side_of: Option<String>,
    pub folder_missing: bool,
    /// The end of the last finished turn, from the log of the session.
    pub completed_at: Option<i64>,
    /// While its agent works: the start of the turn, without the waits for the user. From the log of the session.
    pub working_since: Option<i64>,
    /// Its status is `working`, but only for its background commands: the turn is over. From the log of the session.
    pub waiting: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub completion_seq: Option<u64>,
    /// Herdsman ended its idle agent, and a message starts it again. From the log of the session.
    pub asleep: bool,
}

const SELECT_SESSION: &str = "SELECT id, project_id, work_dir, worktree, branch, engine, hc_terminal, title, title_from_prompt, status, permission_mode, model, reasoning_effort, engine_session_id, last_seen_seq, indexed_seq, listed, created_at, updated_at, ended_at, (SELECT coordinator_session_id FROM worker_dispatches WHERE worker_session_id = sessions.id), engine_since_seq, (SELECT json_group_array(json_object('engine', engine, 'provider_id', COALESCE(provider_id, engine), 'engine_session_id', engine_session_id) ORDER BY rowid) FROM session_agents WHERE session_id = sessions.id), COALESCE(provider_id, engine), side_of FROM sessions";

fn s_row(r: &Row) -> rusqlite::Result<Session> {
    let work_dir: String = r.get(2)?;
    let earlier_threads: String = r.get(22)?;
    Ok(Session {
        id: r.get(0)?,
        project_id: r.get(1)?,
        folder_missing: !Path::new(&work_dir).is_dir(),
        work_dir,
        worktree: r.get(3)?,
        branch: r.get(4)?,
        engine: r.get(5)?,
        provider_id: r.get(23)?,
        hc_terminal: r.get(6)?,
        title: r.get(7)?,
        title_from_prompt: r.get(8)?,
        status: r.get(9)?,
        permission_mode: r.get(10)?,
        model: r.get(11)?,
        reasoning_effort: r.get(12)?,
        engine_session_id: r.get(13)?,
        earlier_threads: serde_json::from_str(&earlier_threads).unwrap_or_default(),
        engine_since_seq: r.get(21)?,
        last_seen_seq: r.get(14)?,
        indexed_seq: r.get(15)?,
        listed: r.get(16)?,
        created_at: r.get(17)?,
        updated_at: r.get(18)?,
        ended_at: r.get(19)?,
        coordinator_id: r.get(20)?,
        side_of: r.get(24)?,
        completed_at: None,
        working_since: None,
        waiting: false,
        completion_seq: None,
        asleep: false,
    })
}

fn canonical(work_dir: &str) -> String {
    std::fs::canonicalize(work_dir)
        .ok()
        .and_then(|path| path.to_str().map(str::to_owned))
        .unwrap_or_else(|| work_dir.to_owned())
}

/// Notes the branch from which the worktree can be made again.
pub fn work_dir_set_branch(c: &Connection, work_dir: &str, branch: &str) -> AppResult<()> {
    c.execute("UPDATE sessions SET branch = ?2 WHERE work_dir = ?1", [work_dir, branch])?;
    Ok(())
}

/// The project of each folder in which one of its sessions worked, and of its own folder.
pub fn folder_projects(c: &Connection) -> AppResult<HashMap<PathBuf, String>> {
    let mut st = c.prepare("SELECT work_dir, project_id, 0 AS own FROM sessions UNION SELECT path, id, 1 FROM projects ORDER BY own")?;
    let rows = st.query_map([], |r| Ok((r.get::<_, String>(0)?.into(), r.get(1)?)))?.collect::<Result<_, _>>()?;
    Ok(rows)
}

/// Whether a session worked in this folder, which can be gone by now.
pub fn work_dir_known(c: &Connection, work_dir: &str) -> AppResult<bool> {
    Ok(c.query_row("SELECT EXISTS (SELECT 1 FROM sessions WHERE work_dir = ?1)", [work_dir], |row| row.get(0))?)
}

pub fn session_insert(c: &Connection, folder: &Folder, provider: &str, mode: &str, title: Option<&str>) -> AppResult<Session> {
    insert_session_with_id(c, &new_id(), folder, provider, mode, title, None)
}

pub fn new_conversation_insert(c: &Connection, folder: &Folder, provider: &str, mode: Option<&str>, title: Option<&str>) -> AppResult<Session> {
    let preferred_mode = setting_get(c, &format!("{provider}_permission_mode_preference"))?;
    let model = preference(c, &folder.project_id, provider, "model")?;
    let mode = mode.or(preferred_mode.as_deref()).unwrap_or(DEFAULT_MODE);
    insert_session_with_id(c, &new_id(), folder, provider, mode, title, model.as_deref())
}

pub(crate) fn insert_session_with_id(c: &Connection, id: &str, folder: &Folder, provider: &str, mode: &str, title: Option<&str>, model: Option<&str>) -> AppResult<Session> {
    let engine = engine_of(c, provider)?;
    c.execute(
        "INSERT INTO sessions (id, project_id, work_dir, worktree, branch, engine, permission_mode, title, model, created_at, updated_at, provider_id)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?10, ?11)",
        params![id, folder.project_id, canonical(&folder.work_dir), folder.worktree, folder.branch, engine, mode, title, model, now_ms(), provider],
    )?;
    session_get(c, id)
}

pub fn session_get(c: &Connection, id: &str) -> AppResult<Session> {
    Ok(c.query_row(&format!("{SELECT_SESSION} WHERE id = ?1"), [id], s_row)?)
}

/// A side chat works where its session works, with the same settings. `thread` is its copy of the conversation.
pub fn side_chat_insert(c: &Connection, session: &Session, thread: &str, mode: &str, model: Option<&str>) -> AppResult<Session> {
    let id = new_id();
    c.execute(
        "INSERT INTO sessions (id, project_id, work_dir, worktree, branch, engine, provider_id, permission_mode, model, reasoning_effort,
           engine_session_id, status, side_of, created_at, updated_at)
         SELECT ?1, project_id, work_dir, worktree, branch, engine, provider_id, ?3, ?4, reasoning_effort, ?5, 'done', id, ?6, ?6
         FROM sessions WHERE id = ?2",
        params![id, session.id, mode, model, thread, now_ms()],
    )?;
    session_get(c, &id)
}

/// Every session that the user has not closed, also of closed projects.
pub fn session_list(c: &Connection) -> AppResult<Vec<Session>> {
    listed(c, "side_of IS NULL")
}

/// Every side chat that the user has not closed.
pub fn side_chats(c: &Connection) -> AppResult<Vec<Session>> {
    listed(c, "side_of IS NOT NULL")
}

fn listed(c: &Connection, which: &str) -> AppResult<Vec<Session>> {
    let mut st = c.prepare(&format!("{SELECT_SESSION} WHERE listed AND {which}"))?;
    let rows = st.query_map([], s_row)?.collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

pub fn session_all(c: &Connection) -> AppResult<Vec<Session>> {
    let mut st = c.prepare(SELECT_SESSION)?;
    let rows = st.query_map([], s_row)?.collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

/// Takes the title of the agent, unless the session was named in another way than by its first message.
pub fn session_set_agent_title(c: &Connection, id: &str, title: &str) -> AppResult<bool> {
    let changed = c.execute(
        "UPDATE sessions SET title = ?2, title_from_prompt = 0 WHERE id = ?1 AND (title IS NULL OR title_from_prompt)",
        params![id, title],
    )?;
    Ok(changed > 0)
}

pub fn session_set_title(c: &Connection, id: &str, title: &str, from_prompt: bool) -> AppResult<()> {
    c.execute("UPDATE sessions SET title = ?2, title_from_prompt = ?3 WHERE id = ?1", params![id, title, from_prompt])?;
    Ok(())
}

pub fn session_set_terminal(c: &Connection, id: &str, terminal: Option<&str>) -> AppResult<()> {
    c.execute("UPDATE sessions SET hc_terminal = ?2, updated_at = ?3 WHERE id = ?1", params![id, terminal, now_ms()])?;
    Ok(())
}

/// Cập nhật trạng thái; trả về true nếu có thay đổi.
pub fn session_set_status(c: &Connection, id: &str, status: &str) -> AppResult<bool> {
    let ended = if status == "done" { Some(now_ms()) } else { None };
    let n = c.execute(
        "UPDATE sessions SET status = ?2, updated_at = ?3, ended_at = COALESCE(?4, CASE WHEN ?2 = 'done' THEN ended_at ELSE NULL END)
         WHERE id = ?1 AND status != ?2",
        params![id, status, now_ms(), ended],
    )?;
    Ok(n > 0)
}

pub fn session_set_field(c: &Connection, id: &str, field: &str, value: Option<&str>) -> AppResult<()> {
    let col = match field {
        "permission_mode" | "model" | "engine_session_id" => field,
        _ => return Err(AppError::new("bad_field", field.to_string())),
    };
    c.execute(&format!("UPDATE sessions SET {col} = ?2 WHERE id = ?1"), params![id, value])?;
    Ok(())
}

pub fn session_confirm_model(c: &Connection, id: &str, model: &str) -> AppResult<()> {
    confirm_session_preference(c, id, "model", model)
}

pub fn session_set_reasoning_effort(
    c: &Connection,
    id: &str,
    effort: Option<&str>,
    model: Option<&str>,
    previous: Option<&str>,
    remember: bool,
) -> AppResult<()> {
    let tx = c.unchecked_transaction()?;
    let updated = tx.execute(
        "UPDATE sessions SET reasoning_effort = ?2
         WHERE id = ?1 AND engine IN ('codex', 'claude') AND model IS ?3 AND reasoning_effort IS ?4
         AND status NOT IN ('working', 'blocked')",
        params![id, effort, model, previous],
    )?;
    if updated == 0 {
        return Err(AppError::new("reasoning_changed", "The thread changed. Check the model and try again."));
    }
    if remember {
        let session = session_get(&tx, id)?;
        let key = format!("{}_reasoning_effort_preference", session.provider_id);
        if let Some(effort) = effort {
            setting_set(&tx, &key, effort)?;
        } else {
            tx.execute("DELETE FROM settings WHERE key = ?1", [&key])?;
        }
        project_preference_set(&tx, &session.project_id, &session.provider_id, "reasoning_effort", effort)?;
    }
    tx.commit()?;
    Ok(())
}

/// The model or the effort for a new session of this provider: the one that the project keeps, else what the user last chose anywhere.
pub fn preference(c: &Connection, project: &str, provider: &str, choice: &str) -> AppResult<Option<String>> {
    let key = format!("{provider}_{choice}_preference");
    let kept = setting_get(c, &format!("{key}:{project}"))?;
    let saved = if kept.is_some() { kept } else { setting_get(c, &key)? };
    Ok(saved.filter(|value| !value.is_empty()))
}

/// Without a value the project keeps the default of the agent, whatever the user chooses in others.
pub fn project_preference_set(c: &Connection, project: &str, provider: &str, choice: &str, value: Option<&str>) -> AppResult<()> {
    setting_set(c, &format!("{provider}_{choice}_preference:{project}"), value.unwrap_or_default())
}

/// The project goes on with what its new sessions take now.
pub fn project_keep_preferences(c: &Connection, project: &str, provider: &str) -> AppResult<()> {
    for choice in ["model", "reasoning_effort"] {
        project_preference_set(c, project, provider, choice, preference(c, project, provider, choice)?.as_deref())?;
    }
    Ok(())
}

pub fn session_confirm_permission_mode(c: &Connection, id: &str, mode: &str) -> AppResult<()> {
    confirm_session_preference(c, id, "permission_mode", mode)
}

fn confirm_session_preference(c: &Connection, id: &str, field: &str, value: &str) -> AppResult<()> {
    let tx = c.unchecked_transaction()?;
    let session = session_get(&tx, id)?;
    session_set_field(&tx, id, field, Some(value))?;
    if matches!(session.engine.as_str(), "claude" | "codex") {
        setting_set(&tx, &format!("{}_{field}_preference", session.provider_id), value)?;
        // The permission mode is the same in every project.
        if field == "model" {
            project_preference_set(&tx, &session.project_id, &session.provider_id, field, Some(value))?;
        }
    }
    tx.commit()?;
    Ok(())
}

/// The mode of the other agent that does the same. The stored names differ: `auto` is "Auto" in Claude and "Ask" in Codex.
pub fn mode_for_other_agent(mode: &str) -> &str {
    match mode {
        "accept_edits" => "auto",
        "auto" => "accept_edits",
        "bypass" => "bypass",
        _ => "ask",
    }
}

/// Hands a session to another provider. `thread` is its earlier conversation when it can go on there, and `since_seq` the last event of the agent that leaves.
pub fn session_switch_agent(
    c: &Connection, left: &Session, provider: &str, thread: Option<&str>, model: Option<&str>, since_seq: i64,
) -> AppResult<Session> {
    let engine = engine_of(c, provider)?;
    // Within one kind the mode and the effort go along. The levels of another kind differ.
    let (mode, effort) = if engine == left.engine {
        (left.permission_mode.as_str(), left.reasoning_effort.as_deref())
    } else {
        (mode_for_other_agent(&left.permission_mode), None)
    };
    let tx = c.unchecked_transaction()?;
    let updated = tx.execute(
        "UPDATE sessions SET engine = ?2, provider_id = ?3, engine_session_id = ?4, model = ?5, reasoning_effort = ?9, permission_mode = ?6, engine_since_seq = ?7
         WHERE id = ?1 AND COALESCE(provider_id, engine) = ?8",
        params![left.id, engine, provider, thread, model, mode, since_seq, left.provider_id, effort],
    )?;
    if updated == 0 {
        return Err(AppError::new("session_changed", "The thread changed. Try again."));
    }
    // The provider that leaves can have a row too, from the version before.
    tx.execute(
        "DELETE FROM session_agents WHERE session_id = ?1 AND COALESCE(provider_id, engine) IN (?2, ?3)",
        [&left.id, provider, &left.provider_id],
    )?;
    let thread = EarlierThread {
        engine: left.engine.clone(), provider_id: left.provider_id.clone(), engine_session_id: left.engine_session_id.clone(),
    };
    insert_earlier_thread(&tx, &left.id, &thread)?;
    tx.commit()?;
    session_get(c, &left.id)
}

fn insert_earlier_thread(c: &Connection, session: &str, thread: &EarlierThread) -> AppResult<()> {
    // The version before takes the first row of an engine, which must be the one of the account from the start.
    c.execute(
        "INSERT INTO session_agents (rowid, session_id, engine, provider_id, engine_session_id)
         VALUES (CASE WHEN ?3 = ?2 THEN (SELECT coalesce(min(rowid), 1) - 1 FROM session_agents) END, ?1, ?2, ?3, ?4)",
        params![session, thread.engine, thread.provider_id, thread.engine_session_id],
    )?;
    Ok(())
}

/// Gives a session back to the provider that it had before a switch to `failed`.
pub fn session_undo_switch(c: &Connection, before: &Session, failed: &str, since_seq: i64) -> AppResult<Session> {
    let tx = c.unchecked_transaction()?;
    tx.execute(
        "UPDATE sessions SET engine = ?2, provider_id = ?3, engine_session_id = ?4, model = ?5, reasoning_effort = ?6, permission_mode = ?7, engine_since_seq = ?8 WHERE id = ?1",
        params![before.id, before.engine, before.provider_id, before.engine_session_id, before.model, before.reasoning_effort, before.permission_mode, since_seq],
    )?;
    tx.execute("DELETE FROM session_agents WHERE session_id = ?1", [&before.id])?;
    // The agent that failed stays known, because its metadata can still be in the folder of the session.
    let unused = EarlierThread { engine: engine_of(&tx, failed)?.to_owned(), provider_id: failed.to_owned(), engine_session_id: None };
    let known = before.earlier_threads.iter().any(|thread| thread.provider_id == failed);
    let (built_in, added): (Vec<_>, Vec<_>) = before.earlier_threads.iter().chain((!known).then_some(&unused))
        .partition(|thread| thread.provider_id == thread.engine);
    // Each row of a built-in provider goes in front, so they are written in reverse to keep their order.
    for thread in built_in.into_iter().rev().chain(added) {
        insert_earlier_thread(&tx, &before.id, thread)?;
    }
    tx.commit()?;
    session_get(c, &before.id)
}

pub fn session_set_listed(c: &Connection, id: &str, listed: bool) -> AppResult<()> {
    c.execute("UPDATE sessions SET listed = ?2 WHERE id = ?1", params![id, listed])?;
    Ok(())
}

/// Deletes a session with its messages in the search index. Its side chats go with it.
pub fn session_delete(c: &Connection, id: &str) -> AppResult<()> {
    let tx = c.unchecked_transaction()?;
    tx.execute("DELETE FROM message_fts WHERE session_id = ?1", [id])?;
    tx.execute("DELETE FROM sessions WHERE id = ?1", [id])?;
    tx.commit()?;
    Ok(())
}

pub fn session_set_folder(c: &Connection, id: &str, folder: &Folder) -> AppResult<()> {
    c.execute(
        "UPDATE sessions SET project_id = ?2, work_dir = ?3, worktree = ?4, branch = ?5 WHERE id = ?1",
        params![id, folder.project_id, canonical(&folder.work_dir), folder.worktree, folder.branch],
    )?;
    Ok(())
}

pub fn session_set_seen(c: &Connection, id: &str, seq: i64) -> AppResult<()> {
    c.execute("UPDATE sessions SET last_seen_seq = MAX(last_seen_seq, ?2) WHERE id = ?1", params![id, seq])?;
    Ok(())
}

pub fn session_touch(c: &Connection, id: &str) -> AppResult<()> {
    c.execute("UPDATE sessions SET updated_at = ?2 WHERE id = ?1", params![id, now_ms()])?;
    Ok(())
}

// ───────────────────────────── Tìm kiếm (FTS5) ─────────────────────────────

pub struct IndexItem<'a> {
    pub session_id: &'a str,
    pub project_id: &'a str,
    pub seq: i64,
    pub role: &'a str,
    pub text: &'a str,
}

/// FTS5 `remove_diacritics` không coi `đ` là `d` có dấu: chuẩn hoá tay cho tiếng Việt.
pub fn fold_vi(s: &str) -> String {
    s.replace(['đ', 'Đ'], "d")
}

pub fn index_messages(c: &Connection, items: &[IndexItem], session_id: &str, upto_seq: i64) -> AppResult<()> {
    index_messages_after_rewind(c, items, session_id, upto_seq, &[])
}

pub fn index_messages_after_rewind(
    c: &Connection, items: &[IndexItem], session_id: &str, upto_seq: i64, rewinds: &[(i64, i64)],
) -> AppResult<()> {
    let tx = c.unchecked_transaction()?;
    for (before, marker) in rewinds {
        tx.execute("DELETE FROM message_fts WHERE session_id = ?1 AND seq >= ?2 AND seq < ?3",
            params![session_id, before, marker])?;
    }
    {
        let mut st = tx.prepare("INSERT INTO message_fts (session_id, project_id, seq, role, text) VALUES (?1, ?2, ?3, ?4, ?5)")?;
        for it in items {
            st.execute(params![it.session_id, it.project_id, it.seq, it.role, fold_vi(it.text)])?;
        }
    }
    tx.execute("UPDATE sessions SET indexed_seq = MAX(indexed_seq, ?2) WHERE id = ?1", params![session_id, upto_seq])?;
    tx.commit()?;
    Ok(())
}

#[derive(Debug, Clone, Serialize)]
pub struct SearchHit {
    pub session_id: String,
    pub seq: i64,
    pub snippet: String,
    pub project_id: String,
    pub project_name: String,
    pub session_title: Option<String>,
    pub side_chat: bool,
}

/// Biến chuỗi người dùng gõ thành truy vấn FTS5 an toàn: mỗi từ thành một cụm trong ngoặc kép.
pub fn fts_query(input: &str) -> Option<String> {
    let input = fold_vi(input);
    let terms: Vec<String> = input
        .split_whitespace()
        .map(|t| t.replace('"', ""))
        .filter(|t| !t.is_empty())
        .map(|t| format!("\"{t}\""))
        .collect();
    if terms.is_empty() {
        None
    } else {
        Some(terms.join(" "))
    }
}

/// Finds the sessions with every word of the query in their messages or in their title, best match first.
pub fn search(c: &Connection, query: &str, project_id: Option<&str>, limit: i64) -> AppResult<Vec<SearchHit>> {
    let Some(q) = fts_query(query) else { return Ok(vec![]) };
    let mut st = c.prepare(
        "WITH matches AS MATERIALIZED (
             SELECT session_id, seq, snippet(message_fts, 4, '[[', ']]', '…', 12) AS excerpt, rank
             FROM message_fts WHERE message_fts MATCH ?1 AND (?2 IS NULL OR project_id = ?2)
         ), best AS (
             SELECT session_id, seq, excerpt, MIN(rank) AS score FROM matches GROUP BY session_id
         )
         SELECT s.id, best.seq, best.excerpt, p.id, p.name, s.title, s.side_of IS NOT NULL
         FROM sessions s
         JOIN projects p ON p.id = s.project_id
         LEFT JOIN best ON best.session_id = s.id
         WHERE ?2 IS NULL OR p.id = ?2
         ORDER BY best.score IS NULL, best.score, s.updated_at DESC, s.id",
    )?;
    let terms: Vec<_> = query.split_whitespace().map(str::to_lowercase).collect();
    let mut rows = st.query(params![q, project_id])?;
    let mut hits = Vec::new();
    while (hits.len() as i64) < limit {
        let Some(r) = rows.next()? else { break };
        let title: Option<String> = r.get(5)?;
        let snippet: Option<String> = r.get(2)?;
        if snippet.is_none() && !title.as_deref().is_some_and(|title| {
            let title = title.to_lowercase();
            terms.iter().all(|term| title.contains(term))
        }) {
            continue;
        }
        hits.push(SearchHit {
            session_id: r.get(0)?,
            seq: r.get::<_, String>(1).map(|s| s.parse().unwrap_or(0))
                .or_else(|_| r.get::<_, Option<i64>>(1).map(|seq| seq.unwrap_or(0)))?,
            snippet: snippet.unwrap_or_default(),
            project_id: r.get(3)?,
            project_name: r.get(4)?,
            session_title: title,
            side_chat: r.get(6)?,
        });
    }
    Ok(hits)
}

// ───────────────────────────── Settings ─────────────────────────────

pub fn project_settings_key(project_id: &str) -> String {
    format!("project:{project_id}")
}

pub fn setting_get(c: &Connection, key: &str) -> AppResult<Option<String>> {
    Ok(c.query_row("SELECT value FROM settings WHERE key = ?1", [key], |r| r.get(0)).optional()?)
}

pub fn setting_set(c: &Connection, key: &str, value: &str) -> AppResult<()> {
    c.execute(
        "INSERT INTO settings (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        params![key, value],
    )?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn seed(c: &Connection) -> (Project, Session) {
        let dir = std::env::temp_dir();
        let p = project_add(c, "demo", dir.to_str().unwrap()).unwrap();
        let s = session_insert(c, &Folder::project(&p), "echo", "ask", None).unwrap();
        (p, s)
    }

    #[test]
    fn leaving_workspaces_keeps_everything_but_the_sessions() {
        let c = Connection::open_in_memory().unwrap();
        c.pragma_update(None, "foreign_keys", "ON").unwrap();
        for sql in &MIGRATIONS[..18] {
            c.execute_batch(sql).unwrap();
        }
        c.execute_batch(
            "PRAGMA user_version = 18;
             INSERT INTO projects (id, name, path, created_at) VALUES ('project', 'demo', '/demo', 1);
             INSERT INTO settings (key, value) VALUES ('theme', 'dark');
             INSERT INTO notes (id, note_date, body, created_at, updated_at) VALUES ('note', '2026-01-02', 'Indexes', 1, 1);
             INSERT INTO workspaces (id, project_id, dir_kind, work_dir, branch, created_at)
               VALUES ('workspace', 'project', 'worktree', '/worktree', 'feature/login', 1);
             INSERT INTO sessions (id, workspace_id, engine, created_at, updated_at)
               VALUES ('coordinator', 'workspace', 'codex', 1, 1), ('worker', 'workspace', 'claude', 1, 1);
             INSERT INTO worker_dispatches (id, coordinator_session_id, request_id, worker_session_id, workspace_id, title, spec, engine, branch, state, created_at)
               VALUES ('dispatch', 'coordinator', 'request', 'worker', 'workspace', 'Check', 'Check', 'claude', 'feature/login', 'running', 1);
             INSERT INTO workspace_postscripts (workspace_id, status) VALUES ('workspace', 'running');
             INSERT INTO message_fts (session_id, workspace_id, project_id, seq, role, text)
               VALUES ('worker', 'workspace', 'project', 1, 'user', 'example');",
        ).unwrap();

        migrate(&c).unwrap();
        assert_eq!(project_get(&c, "project").unwrap().path, "/demo");
        assert_eq!(setting_get(&c, "theme").unwrap().as_deref(), Some("dark"));
        assert_eq!(c.query_row("SELECT answer FROM notes", [], |row| row.get::<_, String>(0)).unwrap(), "Indexes");
        assert!(session_all(&c).unwrap().is_empty());
        let mut retired = c.prepare("SELECT id FROM retired ORDER BY id").unwrap();
        let retired = retired.query_map([], |row| row.get(0)).unwrap().collect::<Result<Vec<String>, _>>().unwrap();
        assert_eq!(retired, ["coordinator", "worker", "workspace"]);
        assert!(!c.prepare("PRAGMA foreign_key_check").unwrap().exists([]).unwrap());

        let project = project_get(&c, "project").unwrap();
        let session = session_insert(&c, &Folder::project(&project), "claude", "auto", None).unwrap();
        let item = IndexItem { session_id: &session.id, project_id: &project.id, seq: 1, role: "user", text: "Read the example first" };
        index_messages(&c, &[item], &session.id, 1).unwrap();
        assert_eq!(search(&c, "example", None, 10).unwrap()[0].snippet, "Read the [[example]] first");
    }

    #[test]
    fn the_text_of_a_day_becomes_a_note_to_review() {
        // An app that ran an earlier version of the migration has this table.
        let titled = "DROP TABLE notes;
            CREATE TABLE notes (id TEXT PRIMARY KEY, title TEXT NOT NULL, body TEXT NOT NULL, note_date TEXT NOT NULL,
              created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
            CREATE INDEX notes_by_date ON notes (note_date DESC, updated_at DESC);
            INSERT INTO notes VALUES ('note', 'Title', 'Indexes', '2026-01-02', 5, 6);";
        let current = "INSERT INTO notes (id, note_date, body, created_at, updated_at) VALUES ('note', '2026-01-02', 'Indexes', 5, 6);";
        for table in [titled, current] {
            let c = Connection::open_in_memory().unwrap();
            for sql in &MIGRATIONS[..26] {
                c.execute_batch(sql).unwrap();
            }
            c.pragma_update(None, "user_version", 26).unwrap();
            c.execute_batch(table).unwrap();
            migrate(&c).unwrap();
            let note = c.query_row("SELECT question, answer, due_at, reviewed_at FROM notes", [], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, i64>(2)?, r.get::<_, Option<i64>>(3)?))
            }).unwrap();
            assert_eq!(note, ("What did you learn on 2026-01-02?".into(), "Indexes".into(), 5, None));
        }
    }

    #[test]
    fn reasoning_preferences_survive_reopen_and_are_independent_by_engine() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("reasoning.sqlite");
        let c = open(&path).unwrap();
        let (project, _) = seed(&c);
        let one = session_insert(&c, &Folder::project(&project), "codex", "custom", None).unwrap();
        let two = session_insert(&c, &Folder::project(&project), "claude", "ask", None).unwrap();
        assert_eq!(one.reasoning_effort, None);
        session_set_reasoning_effort(&c, &one.id, Some("high"), None, None, true).unwrap();
        session_set_reasoning_effort(&c, &two.id, Some("low"), None, None, true).unwrap();
        assert!(session_set_reasoning_effort(&c, &one.id, None, None, None, true).is_err());
        session_set_status(&c, &one.id, "blocked").unwrap();
        assert!(session_set_reasoning_effort(&c, &one.id, None, None, Some("high"), true).is_err());
        drop(c);

        let c = open(&path).unwrap();
        assert_eq!(session_get(&c, &one.id).unwrap().reasoning_effort.as_deref(), Some("high"));
        assert_eq!(session_get(&c, &two.id).unwrap().reasoning_effort.as_deref(), Some("low"));
        let project = project_add(&c, "second", dir.path().to_str().unwrap()).unwrap();
        let new_conversation = new_conversation_insert(&c, &Folder::project(&project), "codex", None, None).unwrap();
        let saved = |provider: &str| preference(&c, &project.id, provider, "reasoning_effort").unwrap();
        assert_eq!(saved("codex").as_deref(), Some("high"));
        assert_eq!(saved("claude").as_deref(), Some("low"));
        session_set_reasoning_effort(&c, &new_conversation.id, saved("codex").as_deref(), None, None, false).unwrap();
        assert_eq!(session_get(&c, &new_conversation.id).unwrap().reasoning_effort.as_deref(), Some("high"));
        session_set_reasoning_effort(&c, &new_conversation.id, None, None, Some("high"), false).unwrap();
        assert_eq!(saved("codex").as_deref(), Some("high"));
        session_set_reasoning_effort(&c, &new_conversation.id, None, None, None, true).unwrap();
        assert_eq!(saved("codex"), None);
    }

    #[test]
    fn project_path_unique() {
        let c = open_memory().unwrap();
        seed(&c);
        let err = project_add(&c, "again", std::env::temp_dir().to_str().unwrap()).unwrap_err();
        assert_eq!(err.code, "already_exists");
    }

    #[test]
    fn removing_and_readding_project_preserves_its_sessions() {
        let c = open_memory().unwrap();
        let (project, session) = seed(&c);
        session_set_status(&c, &session.id, "working").unwrap();

        project_delete(&c, &project.id).unwrap();
        assert!(project_list(&c).unwrap().is_empty());
        let saved = project_list_by_status(&c, Some(true)).unwrap();
        assert_eq!(saved[0].id, project.id);

        let restored = project_restore(&c, &project.id).unwrap();
        assert_eq!(restored.id, project.id);
        assert!(project_list_by_status(&c, Some(true)).unwrap().is_empty());
        assert_eq!(project_list(&c).unwrap()[0].id, project.id);
        assert_eq!(session_list(&c).unwrap()[0].id, session.id);
        assert_eq!(session_get(&c, &session.id).unwrap().status, "working");
    }

    #[test]
    fn a_project_keeps_the_icon_that_the_user_chose() {
        let c = open_memory().unwrap();
        let (project, _) = seed(&c);
        assert_eq!((project.color, project_picture(&c, &project.id).unwrap()), (None, None));
        assert_eq!(project_set_picture(&c, &project.id, Some(b"logo")).unwrap().color, None);
        // The picture stays below a color, and shows again without it.
        assert_eq!(project_set_color(&c, &project.id, Some(6)).unwrap().color, Some(6));
        assert!(project_set_color(&c, &project.id, Some(7)).is_err());
        project_delete(&c, &project.id).unwrap();
        assert_eq!(project_restore(&c, &project.id).unwrap().color, Some(6));
        assert_eq!(project_picture(&c, &project.id).unwrap().as_deref(), Some(&b"logo"[..]));
        // A new picture shows at once, and none is as at the start.
        assert_eq!(project_set_picture(&c, &project.id, Some(b"other")).unwrap().color, None);
        project_set_picture(&c, &project.id, None).unwrap();
        assert_eq!(project_picture(&c, &project.id).unwrap(), None);
        assert_eq!(project_set_color(&c, "missing", None).unwrap_err().code, "not_found");
    }

    #[test]
    fn purging_project_cascades_and_clears_its_search_index() {
        let mut c = open_memory().unwrap();
        let (project, session) = seed(&c);
        let item = IndexItem { session_id: &session.id, project_id: &project.id, seq: 1, role: "user", text: "example" };
        index_messages(&c, &[item], &session.id, 1).unwrap();

        assert!(project_purge(&mut c, &project.id).is_err());
        project_delete(&c, &project.id).unwrap();
        project_purge(&mut c, &project.id).unwrap();

        assert!(project_list_by_status(&c, Some(true)).unwrap().is_empty());
        assert!(session_get(&c, &session.id).is_err());
        let indexed: i64 = c.query_row("SELECT COUNT(*) FROM message_fts", [], |row| row.get(0)).unwrap();
        assert_eq!(indexed, 0);
    }

    #[test]
    fn session_defaults_and_status() {
        let c = open_memory().unwrap();
        let (_, s) = seed(&c);
        assert_eq!(s.permission_mode, "ask");
        assert_eq!(s.status, "idle");
        assert!(session_set_status(&c, &s.id, "working").unwrap());
        assert!(!session_set_status(&c, &s.id, "working").unwrap());
        assert!(session_set_status(&c, &s.id, "done").unwrap());
        assert!(session_get(&c, &s.id).unwrap().ended_at.is_some());
    }

    #[test]
    fn a_session_changes_its_agent_and_returns() {
        let c = open_memory().unwrap();
        let (project, _) = seed(&c);
        let folder = Folder::project(&project);
        let thread = |engine: &str, id: Option<&str>| EarlierThread {
            engine: engine.into(), provider_id: engine.into(), engine_session_id: id.map(Into::into),
        };
        for (engine, other, mode, mapped, back) in [
            ("claude", "codex", "ask", "ask", "ask"),
            ("claude", "codex", "accept_edits", "auto", "accept_edits"),
            ("claude", "codex", "auto", "accept_edits", "auto"),
            ("claude", "codex", "bypass", "bypass", "bypass"),
            ("codex", "claude", "custom", "ask", "ask"),
        ] {
            let s = session_insert(&c, &folder, engine, mode, None).unwrap();
            session_set_field(&c, &s.id, "engine_session_id", Some("first")).unwrap();
            session_set_reasoning_effort(&c, &s.id, Some("high"), None, None, false).unwrap();
            let s = session_get(&c, &s.id).unwrap();
            let there = session_switch_agent(&c, &s, other, None, Some("model"), 7).unwrap();
            assert_eq!((there.engine.as_str(), there.permission_mode.as_str(), there.engine_since_seq), (other, mapped, 7));
            assert_eq!((there.engine_session_id.as_deref(), there.model.as_deref(), there.reasoning_effort.as_deref()), (None, Some("model"), None));
            assert_eq!(there.earlier_threads, [thread(engine, Some("first"))]);
            assert_eq!(session_switch_agent(&c, &s, other, None, None, 7).unwrap_err().code, "session_changed");

            session_set_field(&c, &s.id, "engine_session_id", Some("second")).unwrap();
            let there = session_get(&c, &s.id).unwrap();
            let here = session_switch_agent(&c, &there, engine, Some("first"), None, 9).unwrap();
            assert_eq!((here.engine_session_id.as_deref(), here.permission_mode.as_str()), (Some("first"), back));
            assert_eq!(here.earlier_threads, [thread(other, Some("second"))]);

            session_switch_agent(&c, &here, other, Some("second"), None, 11).unwrap();
            let undone = session_undo_switch(&c, &here, other, 12).unwrap();
            assert_eq!((undone.engine.as_str(), undone.permission_mode.as_str(), undone.engine_since_seq), (engine, back, 12));
            assert_eq!(undone.earlier_threads, here.earlier_threads);
        }

        let s = session_insert(&c, &folder, "claude", "ask", None).unwrap();
        session_switch_agent(&c, &s, "codex", None, None, 0).unwrap();
        assert_eq!(session_undo_switch(&c, &s, "codex", 0).unwrap().earlier_threads, [thread("codex", None)]);
        c.execute("DELETE FROM sessions", []).unwrap();
        assert_eq!(c.query_row("SELECT count(*) FROM session_agents", [], |row| row.get::<_, i64>(0)).unwrap(), 0);
    }

    /// What version 21 writes when a session goes to another agent.
    fn switch_as_version_21(c: &Connection, id: &str, from: (&str, &str), to: (&str, Option<&str>)) {
        assert_eq!(c.execute(
            "UPDATE sessions SET engine = ?2, engine_session_id = ?3, model = NULL, reasoning_effort = NULL, permission_mode = 'ask', engine_since_seq = 1
             WHERE id = ?1 AND engine = ?4",
            params![id, to.0, to.1, from.0],
        ).unwrap(), 1);
        c.execute("DELETE FROM session_agents WHERE session_id = ?1 AND engine = ?2", [id, to.0]).unwrap();
        c.execute("INSERT INTO session_agents (session_id, engine, engine_session_id) VALUES (?1, ?2, ?3)", [id, from.0, from.1]).unwrap();
    }

    /// The provider of a session with its thread, and those that it left, oldest first.
    fn accounts(c: &Connection, id: &str) -> Vec<(String, Option<String>)> {
        let session = session_get(c, id).unwrap();
        let left = session.earlier_threads.into_iter().map(|thread| (thread.provider_id, thread.engine_session_id));
        [(session.provider_id, session.engine_session_id)].into_iter().chain(left).collect()
    }

    fn thread(provider: &str, id: &str) -> (String, Option<String>) {
        (provider.into(), Some(id.into()))
    }

    #[test]
    fn sessions_from_before_the_providers_belong_to_the_two_from_the_start() {
        let c = Connection::open_in_memory().unwrap();
        c.pragma_update(None, "foreign_keys", "ON").unwrap();
        for sql in &MIGRATIONS[..21] {
            c.execute_batch(sql).unwrap();
        }
        c.execute_batch(
            "PRAGMA user_version = 21;
             INSERT INTO projects (id, name, path, created_at) VALUES ('project', 'demo', '/demo', 1);
             INSERT INTO sessions (id, project_id, work_dir, worktree, engine, permission_mode, engine_session_id, created_at, updated_at)
               VALUES ('first', 'project', '/demo', 0, 'claude', 'auto', 'claude-1', 1, 1), ('second', 'project', '/demo', 0, 'codex', 'custom', 'codex-2', 1, 1),
                      ('echo', 'project', '/demo', 0, 'echo', 'ask', 'echo-1', 1, 1);
             INSERT INTO session_agents (session_id, engine, engine_session_id) VALUES ('first', 'codex', 'codex-1'), ('first', 'echo', NULL), ('second', 'claude', 'claude-2');",
        ).unwrap();

        migrate(&c).unwrap();
        assert_eq!(accounts(&c, "first"), [thread("claude", "claude-1"), thread("codex", "codex-1"), ("echo".into(), None)]);
        assert_eq!(accounts(&c, "second"), [thread("codex", "codex-2"), thread("claude", "claude-2")]);
        assert_eq!(accounts(&c, "echo"), [thread("echo", "echo-1")]);
        assert_eq!(session_get(&c, "second").unwrap().permission_mode, "custom");
        let providers: Vec<_> = crate::providers::list(&c).unwrap().into_iter()
            .map(|provider| (provider.id.clone(), provider.name().to_owned(), provider.settings.enabled)).collect();
        assert_eq!(providers, [("claude".into(), "Claude".into(), true), ("codex".into(), "Codex".into(), true)]);
        assert!(!c.prepare("PRAGMA foreign_key_check").unwrap().exists([]).unwrap());
        c.execute("DELETE FROM sessions WHERE id = 'first'", []).unwrap();
        assert_eq!(c.query_row("SELECT group_concat(session_id) FROM session_agents", [], |row| row.get::<_, String>(0)).unwrap(), "second");
    }

    #[test]
    fn usage_rows_outlive_their_session_and_its_cursor_does_not() {
        let c = Connection::open_in_memory().unwrap();
        c.pragma_update(None, "foreign_keys", "ON").unwrap();
        for sql in &MIGRATIONS[..22] {
            c.execute_batch(sql).unwrap();
        }
        c.execute_batch(
            "INSERT INTO projects (id, name, path, created_at) VALUES ('project', 'demo', '/demo', 1);
             INSERT INTO sessions (id, project_id, work_dir, worktree, engine, permission_mode, created_at, updated_at)
               VALUES ('session', 'project', '/demo', 0, 'claude', 'ask', 1, 1);",
        ).unwrap();
        migrate(&c).unwrap();
        assert_eq!(c.pragma_query_value(None, "user_version", |r| r.get::<_, usize>(0)).unwrap(), MIGRATIONS.len());
        for _ in 0..2 {
            c.execute(
                "INSERT OR IGNORE INTO usage_turns (session_id, seq, model, project_id, provider_id, engine, ended_at,
                   input_tokens, cache_read_tokens, cache_write_tokens, output_tokens)
                 VALUES ('session', 4, 'claude-opus', 'project', 'claude', 'claude', 100, 1, 2, 3, 4)",
                [],
            ).unwrap();
        }
        c.execute("INSERT INTO usage_cursors (session_id, provider_id, totals) VALUES ('session', 'claude', '{}')", []).unwrap();
        let count = |table: &str| c.query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |row| row.get::<_, i64>(0)).unwrap();
        assert_eq!(count("usage_turns"), 1);
        c.execute("DELETE FROM sessions WHERE id = 'session'", []).unwrap();
        assert_eq!((count("usage_turns"), count("usage_cursors")), (1, 0));
    }

    #[test]
    fn a_session_goes_between_accounts_also_with_the_version_before() {
        let c = open_memory().unwrap();
        // Rows whose order nobody asked for come the other way round.
        c.pragma_update(None, "reverse_unordered_selects", "ON").unwrap();
        let (project, _) = seed(&c);
        let folder = Folder::project(&project);
        let home = tempfile::tempdir().unwrap();
        let personal = crate::providers::add(&c, "claude", "Personal", None, home.path().join("personal").to_str()).unwrap().id;
        let start = |provider: &str, mode: &str| {
            let session = session_insert(&c, &folder, provider, mode, None).unwrap();
            session_set_field(&c, &session.id, "engine_session_id", Some("first")).unwrap();
            session.id
        };
        let go = |id: &str, provider: &str, thread: Option<&str>| {
            session_switch_agent(&c, &session_get(&c, id).unwrap(), provider, thread, None, 3).unwrap()
        };

        // To a second account, to the other agent and back.
        let id = start("claude", "accept_edits");
        c.execute("UPDATE sessions SET reasoning_effort = 'high' WHERE id = ?1", [&id]).unwrap();
        let there = go(&id, &personal, None);
        assert_eq!((there.engine.as_str(), there.provider_id.as_str(), there.permission_mode.as_str()), ("claude", personal.as_str(), "accept_edits"));
        assert_eq!(there.reasoning_effort.as_deref(), Some("high"), "the effort stays within one kind");
        assert_eq!(session_switch_agent(&c, &Session { provider_id: "claude".into(), ..there }, "codex", None, None, 3).unwrap_err().code, "session_changed");
        session_set_field(&c, &id, "engine_session_id", Some("second")).unwrap();
        let codex = go(&id, "codex", None);
        assert_eq!((codex.engine.as_str(), codex.permission_mode.as_str(), codex.reasoning_effort), ("codex", "auto", None));
        assert_eq!(accounts(&c, &id), [("codex".into(), None), thread("claude", "first"), thread(&personal, "second")]);
        let back = go(&id, "claude", Some("first"));
        assert_eq!(back.permission_mode, "accept_edits");
        assert_eq!(accounts(&c, &id), [thread("claude", "first"), ("codex".into(), None), thread(&personal, "second")]);

        // The second account does not start, so it has to stay known.
        let id = start("claude", "ask");
        let before = session_get(&c, &id).unwrap();
        go(&id, &personal, None);
        let undone = session_undo_switch(&c, &before, &personal, 4).unwrap();
        assert_eq!((undone.provider_id.as_str(), undone.engine_since_seq), ("claude", 4));
        assert_eq!(accounts(&c, &id), [thread("claude", "first"), (personal.clone(), None)]);

        // The version before runs the account from the start, whatever this version stored.
        let id = start(&personal, "ask");
        switch_as_version_21(&c, &id, ("claude", "first"), ("codex", None));
        assert_eq!(accounts(&c, &id)[0], ("codex".into(), None));
        switch_as_version_21(&c, &id, ("codex", "other"), ("claude", Some("default")));
        assert_eq!(accounts(&c, &id), [thread("claude", "default"), thread("codex", "other")]);

        // It writes a second row for Claude, which this version replaces when the session comes back to it.
        let id = start("claude", "ask");
        go(&id, &personal, None);
        switch_as_version_21(&c, &id, ("claude", "default"), ("codex", None));
        assert_eq!(accounts(&c, &id), [("codex".into(), None), thread("claude", "first"), thread("claude", "default")]);
        go(&id, "claude", Some("first"));
        assert_eq!(accounts(&c, &id), [thread("claude", "first"), ("codex".into(), None)]);

        // The version before goes on in the first row of Claude that it reads, also after the second account was left last.
        let id = start("claude", "ask");
        go(&id, &personal, None);
        session_set_field(&c, &id, "engine_session_id", Some("second")).unwrap();
        go(&id, "claude", Some("first"));
        go(&id, "codex", None);
        assert_eq!(accounts(&c, &id), [("codex".into(), None), thread("claude", "first"), thread(&personal, "second")]);
        c.pragma_update(None, "reverse_unordered_selects", "OFF").unwrap();
        let read: String = c.query_row(
            "SELECT json_group_array(json_object('engine', engine, 'engine_session_id', engine_session_id)) FROM session_agents WHERE session_id = ?1",
            [&id], |row| row.get(0),
        ).unwrap();
        let rows: Vec<serde_json::Value> = serde_json::from_str(&read).unwrap();
        assert_eq!(rows.iter().find(|row| row["engine"] == "claude").unwrap()["engine_session_id"], "first");

        // A switch that fails keeps the order of the rows.
        session_set_field(&c, &id, "engine_session_id", Some("third")).unwrap();
        let before = go(&id, "echo", None);
        let kept = accounts(&c, &id);
        assert_eq!(kept[1..], [thread("codex", "third"), thread("claude", "first"), thread(&personal, "second")]);
        go(&id, "claude", Some("first"));
        session_undo_switch(&c, &before, "claude", 4).unwrap();
        assert_eq!(accounts(&c, &id), kept);
    }

    #[test]
    fn choices_are_saved_for_each_provider() {
        let c = open_memory().unwrap();
        let (project, _) = seed(&c);
        let folder = Folder::project(&project);
        let home = tempfile::tempdir().unwrap();
        let personal = crate::providers::add(&c, "claude", "Personal", None, home.path().join("personal").to_str()).unwrap().id;
        let [first, second] = ["claude", &personal].map(|provider| new_conversation_insert(&c, &folder, provider, None, None).unwrap());
        session_confirm_model(&c, &second.id, "haiku").unwrap();
        session_confirm_permission_mode(&c, &second.id, "bypass").unwrap();
        session_set_reasoning_effort(&c, &second.id, Some("high"), Some("haiku"), None, true).unwrap();
        session_confirm_model(&c, &first.id, "opus").unwrap();
        for (provider, model, mode, effort) in [("claude", "opus", DEFAULT_MODE, None), (&personal, "haiku", "bypass", Some("high"))] {
            let next = new_conversation_insert(&c, &folder, provider, None, None).unwrap();
            assert_eq!((next.model.as_deref(), next.permission_mode.as_str()), (Some(model), mode));
            assert_eq!(preference(&c, &project.id, provider, "reasoning_effort").unwrap().as_deref(), effort);
        }
        assert_eq!(session_insert(&c, &folder, "unknown", "ask", None).unwrap_err().code, "provider_unknown");
    }

    #[test]
    fn a_project_keeps_the_model_and_the_effort_that_it_used_last() {
        let mut c = open_memory().unwrap();
        let [one, two, three] = ["/one", "/two", "/three"].map(|path| project_add(&c, path, path).unwrap().id);
        let start = |c: &Connection, project: &str| {
            let folder = Folder { project_id: project.into(), work_dir: "/".into(), worktree: false, branch: None };
            new_conversation_insert(c, &folder, "claude", None, None).unwrap()
        };
        let choose = |c: &Connection, project: &str, model: &str, effort: Option<&str>| {
            let id = start(c, project).id;
            session_confirm_model(c, &id, model).unwrap();
            session_set_reasoning_effort(c, &id, effort, Some(model), None, true).unwrap();
        };
        let taken = |c: &Connection, project: &str| (start(c, project).model, preference(c, project, "claude", "reasoning_effort").unwrap());
        let both = |model: &str, effort: &str| (Some(model.to_owned()), Some(effort.to_owned()));

        // Nothing was ever chosen, and the project stays with the default of the agent once it has started a session.
        project_keep_preferences(&c, &three, "claude").unwrap();
        choose(&c, &one, "opus", Some("max"));
        assert_eq!(taken(&c, &three), (None, None));

        // Until then a project takes the last choice of all.
        assert_eq!(taken(&c, &two), both("opus", "max"));
        choose(&c, &one, "haiku", Some("low"));
        assert_eq!(taken(&c, &two), both("haiku", "low"));
        project_keep_preferences(&c, &two, "claude").unwrap();
        choose(&c, &one, "opus", Some("max"));
        assert_eq!((taken(&c, &one), taken(&c, &two)), (both("opus", "max"), both("haiku", "low")));

        // The default effort is a choice too, and the permission mode belongs to no project.
        choose(&c, &two, "sonnet", None);
        session_confirm_permission_mode(&c, &start(&c, &two).id, "bypass").unwrap();
        choose(&c, &one, "opus", Some("high"));
        assert_eq!(taken(&c, &two), (Some("sonnet".into()), None));
        assert_eq!(start(&c, &one).permission_mode, "bypass");

        project_delete(&c, &two).unwrap();
        assert_eq!(taken(&c, &two).0.as_deref(), Some("sonnet"), "a closed project keeps them");
        project_purge(&mut c, &two).unwrap();
        assert_eq!(preference(&c, &two, "claude", "model").unwrap().as_deref(), Some("opus"));
        assert_eq!(taken(&c, &one), both("opus", "high"));
    }

    #[test]
    fn engine_preferences_survive_reopen_and_only_seed_new_conversations() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("preferences.sqlite");
        let c = open(&path).unwrap();
        let (project, echo) = seed(&c);
        let folder = Folder::project(&project);
        let claude = new_conversation_insert(&c, &folder, "claude", None, None).unwrap();
        let codex = new_conversation_insert(&c, &folder, "codex", None, None).unwrap();
        assert_eq!(claude.permission_mode, "auto");
        assert!(claude.model.is_none());

        session_confirm_model(&c, &claude.id, "sonnet").unwrap();
        session_confirm_permission_mode(&c, &claude.id, "bypass").unwrap();
        let first = new_conversation_insert(&c, &folder, "claude", None, Some("First")).unwrap();
        assert_eq!(first.model.as_deref(), Some("sonnet"));
        assert_eq!(first.permission_mode, "bypass");
        session_confirm_model(&c, &claude.id, "opus").unwrap();
        session_confirm_model(&c, &codex.id, "gpt-codex").unwrap();
        session_confirm_permission_mode(&c, &codex.id, "custom").unwrap();
        session_confirm_model(&c, &echo.id, "echo-large").unwrap();
        // Engine-reported values are session-local.
        session_set_field(&c, &first.id, "model", Some("claude-sonnet")).unwrap();
        session_set_field(&c, &first.id, "permission_mode", Some("auto")).unwrap();
        drop(c);

        let c = open(&path).unwrap();
        let project_dir = dir.path().join("second-project");
        std::fs::create_dir(&project_dir).unwrap();
        let p = project_add(&c, "second", project_dir.to_str().unwrap()).unwrap();
        let second = Folder::project(&p);
        let later = new_conversation_insert(&c, &second, "claude", None, None).unwrap();
        assert_eq!(later.model.as_deref(), Some("opus"));
        assert_eq!(later.permission_mode, "bypass");
        assert_eq!(session_get(&c, &first.id).unwrap().model.as_deref(), Some("claude-sonnet"));

        let later_codex = new_conversation_insert(&c, &second, "codex", None, None).unwrap();
        assert_eq!(later_codex.model.as_deref(), Some("gpt-codex"));
        assert_eq!(later_codex.permission_mode, "custom");
        let explicit = new_conversation_insert(&c, &folder, "codex", Some("ask"), None).unwrap();
        assert_eq!(explicit.permission_mode, "ask");
        let other = new_conversation_insert(&c, &folder, "echo", None, None).unwrap();
        assert_eq!(other.permission_mode, "auto");
        assert!(other.model.is_none());
        let imported = session_insert(&c, &folder, "claude", "ask", None).unwrap();
        assert_eq!(imported.permission_mode, "ask");
        assert!(imported.model.is_none());
    }

    #[test]
    fn named_session_persists_after_reopening_database() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("sessions.sqlite");
        let c = open(&path).unwrap();
        let (project, original) = seed(&c);
        let folder = Folder::project(&project);
        let title = "Sửa bộ lọc";
        let named = session_insert(&c, &folder, "echo", "ask", Some(title)).unwrap();
        let duplicate = session_insert(&c, &folder, "echo", "ask", Some(title)).unwrap();
        drop(c);

        let reopened = open(&path).unwrap();
        assert_eq!(session_get(&reopened, &named.id).unwrap().title.as_deref(), Some(title));
        assert_eq!(session_get(&reopened, &duplicate.id).unwrap().title.as_deref(), Some(title));
        assert!(session_get(&reopened, &original.id).unwrap().title.is_none());
    }

    #[cfg(unix)]
    #[test]
    fn sessions_of_one_folder_share_its_path_after_reopening() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("sessions.sqlite");
        let c = open(&path).unwrap();
        let project = project_add(&c, "demo", dir.path().to_str().unwrap()).unwrap();
        let worktree = dir.path().join("worktree");
        let link = dir.path().join("link");
        std::fs::create_dir(&worktree).unwrap();
        std::os::unix::fs::symlink(&worktree, &link).unwrap();
        let [first, second] = [&worktree, &link].map(|dir| {
            let folder = Folder {
                project_id: project.id.clone(), work_dir: dir.to_str().unwrap().into(), worktree: true,
                branch: Some("feature/login".into()),
            };
            session_insert(&c, &folder, "echo", "ask", None).unwrap()
        });
        let main = session_insert(&c, &Folder::project(&project), "echo", "ask", None).unwrap();
        assert_eq!(first.work_dir, worktree.canonicalize().unwrap().to_str().unwrap());
        assert_eq!(first.work_dir, second.work_dir);
        assert_ne!(first.work_dir, main.work_dir);
        assert!(first.worktree && first.listed && !main.worktree);
        assert_eq!((first.project_id.as_str(), first.branch.as_deref()), (project.id.as_str(), Some("feature/login")));
        drop(c);

        let c = open(&path).unwrap();
        for session in [first, second, main] {
            let saved = session_get(&c, &session.id).unwrap();
            assert_eq!(serde_json::to_value(saved).unwrap(), serde_json::to_value(session).unwrap());
        }
    }

    #[test]
    fn rewind_removes_superseded_messages_from_search() {
        let c = open_memory().unwrap();
        let (p, s) = seed(&c);
        let item = |seq, text| IndexItem {
            session_id: &s.id, project_id: &p.id, seq, role: "user", text,
        };
        index_messages(&c, &[item(1, "retained"), item(3, "obsolete")], &s.id, 3).unwrap();
        index_messages_after_rewind(&c, &[item(6, "replacement")], &s.id, 6, &[(3, 5)]).unwrap();
        assert_eq!(search(&c, "retained", None, 10).unwrap().len(), 1);
        assert!(search(&c, "obsolete", None, 10).unwrap().is_empty());
        assert_eq!(search(&c, "replacement", None, 10).unwrap().len(), 1);
    }

    #[test]
    fn search_finds_closed_sessions_and_words_without_their_marks() {
        let c = open_memory().unwrap();
        let (p, s) = seed(&c);
        let item = IndexItem { session_id: &s.id, project_id: &p.id, seq: 3, role: "user", text: "Vẽ sơ đồ đăng nhập OAuth" };
        index_messages(&c, &[item], &s.id, 3).unwrap();
        session_set_listed(&c, &s.id, false).unwrap();
        assert_eq!(search(&c, "đăng nhập", Some(&p.id), 10).unwrap()[0].seq, 3);
        assert_eq!(search(&c, "dang nhap", None, 10).unwrap()[0].session_id, s.id);
        assert!(search(&c, "đăng nhập", Some("other"), 10).unwrap().is_empty());
        assert!(search(&c, " ", None, 10).unwrap().is_empty());
    }

    #[test]
    fn session_search_scopes_before_limiting_and_deduplicates_matches() {
        let c = open_memory().unwrap();
        let (p, s) = seed(&c);
        let title_only = session_insert(&c, &Folder::project(&p), "echo", "ask", Some("OAUTH title only")).unwrap();
        let path = tempfile::tempdir().unwrap();
        let other = project_add(&c, "other", path.path().to_str().unwrap()).unwrap();
        let foreign = session_insert(&c, &Folder::project(&other), "echo", "ask", None).unwrap();
        for session in [&s, &foreign] {
            let matches = [1, 2].map(|seq| IndexItem {
                session_id: &session.id, project_id: &session.project_id, seq, role: "user", text: "OAuth in a message",
            });
            index_messages(&c, &matches, &session.id, 2).unwrap();
        }

        let all = search(&c, "oauth", None, 10).unwrap();
        assert_eq!(all.len(), 3);
        assert!(all.iter().any(|hit| hit.session_id == title_only.id && hit.snippet.is_empty()));
        let project = search(&c, "oauth", Some(&p.id), 10).unwrap();
        assert_eq!(project.len(), 2);
        assert!(project.iter().all(|hit| hit.project_id == p.id));
        let limited = search(&c, "oauth", Some(&other.id), 1).unwrap();
        assert_eq!(limited.len(), 1);
        assert_eq!(limited[0].session_id, foreign.id);
    }

    #[test]
    #[ignore = "run explicitly to measure search on a seeded dataset"]
    fn session_search_latency_on_1000_sessions() {
        let c = open_memory().unwrap();
        let root = tempfile::tempdir().unwrap();
        let mut projects = Vec::new();
        for index in 0..3 {
            let path = root.path().join(index.to_string());
            std::fs::create_dir(&path).unwrap();
            projects.push(project_add(&c, "Fixture", path.to_str().unwrap()).unwrap());
        }
        for index in 0..1_000 {
            let project = &projects[index % projects.len()];
            let title = format!("Title case{index:04}");
            let text = format!("Indexed message case{index:04}");
            let session = session_insert(&c, &Folder::project(project), "echo", "ask", Some(&title)).unwrap();
            index_messages(&c, &[IndexItem {
                session_id: &session.id, project_id: &project.id, seq: 1, role: "user", text: &text,
            }], &session.id, 1).unwrap();
        }

        let mut durations = Vec::new();
        for index in 0..20 {
            let project_id = (index % 2 == 1).then(|| projects[index % projects.len()].id.as_str());
            let (term, expected_hits) = match index % 4 {
                0 => (format!("Title case{index:04}"), 1),
                1 => (format!("message case{index:04}"), 1),
                2 => ("no-such-phrase".to_string(), 0),
                _ => ("indexed".to_string(), 50),
            };
            let start = std::time::Instant::now();
            let results = search(&c, &term, project_id, 50).unwrap();
            durations.push(start.elapsed());
            assert_eq!(results.len(), expected_hits);
        }
        durations.sort_unstable();
        eprintln!("Managed search, 1,000 sessions: p95 {:?}, max {:?}", durations[18], durations[19]);
        assert!(durations[18] <= std::time::Duration::from_secs(1));
    }

    #[test]
    fn fts_query_escapes() {
        assert_eq!(fts_query("  a \"b\" ").unwrap(), "\"a\" \"b\"");
        assert!(fts_query("   ").is_none());
    }
}
