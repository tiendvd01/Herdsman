use super::{sessions::{discard_session, with_completion}, St};
use crate::agent;
use crate::claude_history::{self, ClaudeHit};
use crate::error::{AppError, AppResult};
use crate::git;
use crate::state::AppState;
use crate::store::{self, Folder, Project, SearchHit, Session};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::{Path, PathBuf};

/// Finds the session and the project of a conversation, also of one that was held outside Herdsman.
struct Conversations {
    projects: Vec<Project>,
    /// By engine and by the ID that the engine gave the conversation.
    sessions: HashMap<(String, String), Session>,
    folders: HashMap<PathBuf, Folder>,
    /// Where Herdsman makes the worktrees of a project, which finds those that were deleted.
    worktree_roots: Vec<(PathBuf, String)>,
}

impl Conversations {
    /// Knows the linked worktrees of one project, or of all of them.
    async fn load(st: &AppState, project_id: Option<&str>) -> AppResult<Self> {
        let (projects, all_sessions) = {
            let db = st.db.lock();
            (store::project_list_by_status(&db, None)?, store::session_all(&db)?)
        };
        let worktrees: Vec<_> = projects.iter()
            .filter(|project| project_id.is_none_or(|id| id == project.id))
            .map(|project| {
                let path = project.path.clone();
                let worktrees = tokio::spawn(async move { git::linked_worktrees(Path::new(&path)).await });
                (project.id.clone(), worktrees)
            }).collect();
        let fallback_root = st.data_dir.join("worktrees");
        let worktree_roots = projects.iter().flat_map(|project| {
            git::worktree_roots(Path::new(&project.path), &fallback_root).map(|root| (root, project.id.clone()))
        }).collect();

        let mut folders = HashMap::new();
        for project in &projects {
            folders.insert(PathBuf::from(&project.path), Folder::project(project));
        }
        let mut sessions = HashMap::new();
        for session in all_sessions {
            folders.entry(PathBuf::from(&session.work_dir)).or_insert_with(|| session.folder());
            let current = (session.engine.clone(), session.engine_session_id.clone());
            let earlier = session.earlier_threads.iter().map(|thread| (thread.engine.clone(), thread.engine_session_id.clone()));
            for (engine, id) in earlier.chain([current]).collect::<Vec<_>>() {
                if let Some(id) = id {
                    sessions.insert((engine, id), session.clone());
                }
            }
        }
        for (project_id, worktrees) in worktrees {
            // A project whose folder is gone, for example, has none.
            for worktree in worktrees.await.ok().and_then(Result::ok).unwrap_or_default() {
                folders.entry(PathBuf::from(&worktree.path)).or_insert_with(|| Folder {
                    project_id: project_id.clone(), work_dir: worktree.path, worktree: true, branch: worktree.branch,
                });
            }
        }
        Ok(Self { projects, sessions, folders, worktree_roots })
    }

    fn session(&self, engine: &str, id: &str) -> Option<&Session> {
        self.sessions.get(&(engine.to_owned(), id.to_owned()))
    }

    /// The folder of a project in which a conversation was held. It can be gone by now.
    fn folder(&self, dir: &str) -> Option<Folder> {
        let find = |dir: &Path| self.folders.get(dir).cloned().or_else(|| {
            let (_, project_id) = self.worktree_roots.iter().find(|(root, _)| dir.starts_with(root))?;
            Some(Folder { project_id: project_id.clone(), work_dir: dir.to_str()?.to_owned(), worktree: true, branch: None })
        });
        find(Path::new(dir)).or_else(|| find(&Path::new(dir).canonicalize().ok()?))
    }

    fn project(&self, id: &str) -> Option<&Project> {
        self.projects.iter().find(|project| project.id == id)
    }

    /// The project of a session, or else the one that has the folder.
    fn project_of(&self, engine: &str, id: &str, dir: Option<&str>) -> Option<&Project> {
        match self.session(engine, id) {
            Some(session) => self.project(&session.project_id),
            None => self.project(&self.folder(dir?)?.project_id),
        }
    }
}

fn add_project(db: &rusqlite::Connection, dir: &str) -> AppResult<Project> {
    let dir = std::fs::canonicalize(dir).unwrap_or_else(|_| dir.into());
    let name = dir.file_name().unwrap_or(dir.as_os_str()).to_string_lossy();
    store::project_add(db, &name, &dir.to_string_lossy())
}

#[derive(serde::Serialize)]
pub struct ClaudeHitView {
    #[serde(flatten)]
    hit: ClaudeHit,
    session_id: Option<String>,
    /// None when the folder of the conversation belongs to no project.
    project_id: Option<String>,
    project_name: Option<String>,
}

/// Searches the transcripts of Claude Code (~/.claude/projects) for the palette.
#[tauri::command]
pub async fn claude_search(st: St<'_>, query: String, project_id: Option<String>) -> AppResult<Vec<ClaudeHitView>> {
    Ok(search_claude(&st, query, project_id, false).await?.hits)
}

#[derive(serde::Serialize)]
pub struct ClaudeHistory {
    hits: Vec<ClaudeHitView>,
    partial: bool,
}

#[tauri::command]
pub async fn history_claude(st: St<'_>, query: String, project_id: Option<String>) -> AppResult<ClaudeHistory> {
    search_claude(&st, query, project_id, true).await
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

async fn search_claude(st: &AppState, query: String, project_id: Option<String>, history: bool) -> AppResult<ClaudeHistory> {
    let conversations = Conversations::load(st, project_id.as_deref()).await?;
    tokio::task::spawn_blocking(move || {
        let project_of = |hit: &ClaudeHit| conversations.project_of("claude", &hit.claude_session_id, hit.cwd.as_deref());
        let include = |hit: &ClaudeHit| project_id.as_deref()
            .is_none_or(|id| project_of(hit).is_some_and(|project| project.id == id));
        let (hits, partial) = if history && query.trim().is_empty() {
            claude_history::claude_dir().map_or((vec![], false), |dir| claude_history::browse(&dir.join("projects"), include))
        } else {
            claude_history::search(&query, if history { usize::MAX } else { 50 }, include)
        };
        let hits = hits.into_iter().map(|hit| {
            let project = project_of(&hit);
            ClaudeHitView {
                session_id: conversations.session("claude", &hit.claude_session_id).map(|session| session.id.clone()),
                project_id: project.map(|project| project.id.clone()),
                project_name: project.map(|project| project.name.clone()),
                hit,
            }
        }).collect();
        ClaudeHistory { hits, partial }
    }).await.map_err(|error| AppError::new("search_failed", error.to_string()))
}

#[derive(serde::Serialize)]
pub struct StoredHistoryEntry {
    session: Session,
    project_name: String,
    snippet: Option<String>,
}

#[tauri::command]
pub async fn history_stored(st: St<'_>, query: String, project_id: Option<String>) -> AppResult<Vec<StoredHistoryEntry>> {
    let state = st.inner().clone();
    tokio::task::spawn_blocking(move || {
        let entries = stored_history(&state.db.lock(), &query, project_id.as_deref())?;
        Ok(entries.into_iter()
            .map(|entry| StoredHistoryEntry { session: with_completion(&state, entry.session), ..entry })
            .collect())
    }).await.map_err(|error| AppError::new("search_failed", error.to_string()))?
}

fn stored_history(db: &rusqlite::Connection, query: &str, project_id: Option<&str>) -> AppResult<Vec<StoredHistoryEntry>> {
    let projects: HashMap<_, _> = store::project_list_by_status(db, None)?.into_iter()
        .map(|project| (project.id, project.name)).collect();
    let matches: Option<HashMap<_, _>> = if query.trim().is_empty() {
        None
    } else {
        Some(store::search(db, query, project_id, i64::MAX)?.into_iter().map(|hit| (hit.session_id, hit.snippet)).collect())
    };
    let sessions = store::session_all(db)?.into_iter().filter(|session| project_id.is_none_or(|id| id == session.project_id));
    Ok(sessions.filter_map(|session| {
        let snippet = match &matches {
            Some(matches) => Some(matches.get(&session.id)?.clone()),
            None => None,
        };
        Some(StoredHistoryEntry { project_name: projects.get(&session.project_id)?.clone(), session, snippet })
    }).collect())
}

/// Stores a conversation of Claude Code as a session, which can be read before its agent runs again.
#[tauri::command]
pub async fn claude_open(st: St<'_>, claude_session_id: String) -> AppResult<Session> {
    let _lifecycle = crate::folder_terminal::LIFECYCLE.lock().await;
    let conversations = Conversations::load(&st, None).await?;
    let state = st.inner().clone();
    tokio::task::spawn_blocking(move || {
        let transcripts = claude_history::claude_dir().map(|dir| dir.join("projects"));
        import_claude(&state, &conversations, &claude_session_id, transcripts.as_deref())
    }).await.map_err(|error| AppError::new("claude_import_failed", error.to_string()))?
}

fn import_claude(
    st: &AppState, conversations: &Conversations, id: &str, transcripts: Option<&Path>,
) -> AppResult<Session> {
    if let Some(session) = conversations.session("claude", id) {
        return Ok(session.clone());
    }
    let path = transcripts.and_then(|dir| claude_history::session_path(dir, id))
        .ok_or_else(|| AppError::new("claude_transcript_missing", "Claude Code transcript not found"))?;
    let hit = claude_history::details(&path)
        .ok_or_else(|| AppError::new("claude_transcript_empty", "The Claude Code transcript has no conversation"))?;
    let title = hit.title.as_deref().unwrap_or("Claude conversation");
    let unknown_folder = st.data_dir.join("missing-claude-working-folder");
    let dir = hit.cwd.filter(|cwd| Path::new(cwd).is_absolute());
    let folder = conversations.folder(dir.as_deref().or(unknown_folder.to_str()).unwrap_or_default());

    let mut db = st.db.lock();
    let tx = db.transaction()?;
    let folder = match (folder, dir) {
        (Some(folder), _) => folder,
        (None, Some(dir)) => Folder::project(&add_project(&tx, &dir)?),
        (None, None) => Folder::project(&store::project_add(&tx, "Claude Code (unknown folder)", &unknown_folder.to_string_lossy())?),
    };
    let session = store::session_insert(&tx, &folder, "claude", store::DEFAULT_MODE, Some(title))?;
    let dir = st.session_dir(&session.id);
    let saved = (|| -> AppResult<Session> {
        store::session_set_field(&tx, &session.id, "engine_session_id", Some(id))?;
        store::session_set_status(&tx, &session.id, "done")?;
        store::session_set_listed(&tx, &session.id, false)?;
        if hit.updated_at > 0 {
            tx.execute("UPDATE sessions SET updated_at = ?2 WHERE id = ?1", rusqlite::params![session.id, hit.updated_at])?;
        }
        let session = store::session_get(&tx, &session.id)?;
        write_claude_history(&path, &dir, &json!({"engine_session_id": id}))?;
        tx.commit()?;
        Ok(session)
    })();
    drop(db);
    match &saved {
        Ok(session) => agent::backfill_session_index(st, session),
        Err(_) => { let _ = std::fs::remove_dir_all(dir); }
    }
    saved
}

/// Opens a conversation of the Codex CLI as a session. Its agent has to run to load the conversation.
#[tauri::command]
pub async fn codex_history_open(st: St<'_>, thread_id: String, cwd: String, title: String) -> AppResult<Session> {
    let _lifecycle = crate::folder_terminal::LIFECYCLE.lock().await;
    let conversations = Conversations::load(&st, None).await?;
    if let Some(session) = conversations.session("codex", &thread_id) {
        return Ok(session.clone());
    }
    let known = conversations.folder(&cwd).map(|folder| match conversations.project(&folder.project_id) {
        Some(project) if !Path::new(&folder.work_dir).is_dir() => Folder::project(project),
        _ => folder,
    });
    let work_dir = known.as_ref().map_or(cwd, |folder| folder.work_dir.clone());
    if !Path::new(&work_dir).is_absolute() || !Path::new(&work_dir).is_dir() {
        return Err(AppError::new("codex_cwd_missing", "The folder of this Codex conversation no longer exists."));
    }
    // Codex refuses here when the thread runs or belongs to another folder.
    agent::codex_probe(&st, &work_dir, &["read", &thread_id]).await?;
    let title: String = title.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(80).collect();
    let title = if title.is_empty() { "Codex conversation" } else { &title };
    let session = {
        let mut db = st.db.lock();
        let tx = db.transaction()?;
        let folder = match known {
            Some(folder) => folder,
            None => Folder::project(&add_project(&tx, &work_dir)?),
        };
        let session = store::session_insert(&tx, &folder, "codex", "ask", Some(title))?;
        store::session_set_field(&tx, &session.id, "engine_session_id", Some(&thread_id))?;
        let session = store::session_get(&tx, &session.id)?;
        tx.commit()?;
        session
    };
    let started = async {
        crate::session_metadata::write(&st.session_dir(&session.id), &json!({ "engine_session_id": thread_id }))?;
        agent::spawn_sidecar(&st, &session).await?;
        agent::wait_for_sidecar(&st, &session.id).await
    }.await;
    if let Err(error) = started {
        discard_session(&st, &session).await;
        return Err(error);
    }
    st.emit("sessions:changed", json!({"project_id": session.project_id}));
    store::session_get(&st.db.lock(), &session.id)
}

fn write_claude_history(path: &Path, dir: &Path, metadata: &Value) -> AppResult<()> {
    std::fs::create_dir_all(dir)?;
    let mut events = std::io::BufWriter::new(std::fs::File::create(dir.join("events.ndjson"))?);
    claude_history::import_messages(path, &mut events)?;
    std::io::Write::flush(&mut events)?;
    crate::session_metadata::write(dir, metadata)
}

pub(crate) fn save_claude_fork(
    st: &AppState, source: &Session, id: &str, engine_id: &str, model: Option<&str>, mode: &str,
) -> AppResult<Session> {
    let path = claude_history::claude_dir()
        .and_then(|dir| claude_history::session_path(&dir.join("projects"), engine_id))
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
        store::insert_session_with_id(&tx, id, &source.folder(), "claude", mode, Some(&title), model)?;
        store::session_set_field(&tx, id, "engine_session_id", Some(engine_id))?;
        store::session_set_status(&tx, id, "done")?;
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

#[derive(serde::Deserialize, serde::Serialize)]
pub struct CodexHistoryEntry {
    id: String,
    cwd: String,
    name: String,
    preview: String,
    updated_at: i64,
    /// None when the folder of the conversation belongs to no project.
    #[serde(default)]
    project_name: Option<String>,
}

#[tauri::command]
pub async fn history_codex(st: St<'_>, project_id: Option<String>) -> AppResult<Vec<CodexHistoryEntry>> {
    let probe = agent::codex_probe(&st, &st.data_dir.to_string_lossy(), &["history"]).await?;
    let mut rows: Vec<CodexHistoryEntry> = serde_json::from_value(probe)?;
    let conversations = Conversations::load(&st, project_id.as_deref()).await?;
    rows.retain_mut(|row| {
        let project = conversations.project_of("codex", &row.id, Some(&row.cwd));
        row.project_name = project.map(|project| project.name.clone());
        project_id.as_deref().is_none_or(|id| project.is_some_and(|project| project.id == id))
    });
    Ok(rows)
}

#[tauri::command]
pub fn search(st: St<'_>, query: String, project_id: Option<String>) -> AppResult<Vec<SearchHit>> {
    store::search(&st.db.lock(), &query, project_id.as_deref(), 50)
}

#[cfg(test)]
mod retained_session_tests {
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
    use std::collections::HashSet;

    #[tokio::test]
    async fn a_conversation_belongs_to_the_project_of_its_session_or_of_its_folder() {
        let root = tempfile::tempdir().unwrap();
        let root = root.path().canonicalize().unwrap();
        let (repo, other, linked) = (root.join("repo"), root.join("other"), root.join("linked"));
        for dir in [&repo, &other] {
            std::fs::create_dir(dir).unwrap();
        }
        for args in [
            &["init", "-b", "main"][..],
            &["-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "--allow-empty", "-m", "Initial"],
            &["worktree", "add", "-b", "feature/login", linked.to_str().unwrap()],
        ] {
            git::git(&repo, args).await.unwrap();
        }
        let alias = root.join("alias");
        std::os::unix::fs::symlink(&repo, &alias).unwrap();
        let st = AppState::new(Box::new(|_, _| {}), store::open_memory().unwrap(), root.join("app"), None, None, "sidecar".into());
        let [project, foreign] = [&repo, &other].map(|dir| add_project(&st.db.lock(), dir.to_str().unwrap()).unwrap());
        store::project_delete(&st.db.lock(), &project.id).unwrap();
        // A session of the other project had this conversation, and another one worked in a worktree with a folder of its own.
        let own_folder = Folder {
            project_id: foreign.id.clone(), work_dir: root.join("gone").to_str().unwrap().into(), worktree: true, branch: Some("topic".into()),
        };
        for (folder, id) in [(Folder::project(&foreign), "known"), (own_folder.clone(), "topic")] {
            let session = store::session_insert(&st.db.lock(), &folder, "claude", "ask", None).unwrap();
            store::session_set_field(&st.db.lock(), &session.id, "engine_session_id", Some(id)).unwrap();
        }
        // This one changed its agent, so it has a conversation of both.
        let switched = {
            let db = st.db.lock();
            let session = store::session_insert(&db, &Folder::project(&foreign), "claude", "ask", None).unwrap();
            store::session_set_field(&db, &session.id, "engine_session_id", Some("before")).unwrap();
            let session = store::session_get(&db, &session.id).unwrap();
            store::session_switch_agent(&db, &session, "codex", Some("now"), None, 3).unwrap().id
        };

        let conversations = Conversations::load(&st, None).await.unwrap();
        let owner = |engine: &str, id: &str, dir: &Path| {
            conversations.project_of(engine, id, dir.to_str()).map(|project| project.name.as_str())
        };
        let deleted = root.join(".herdsman-worktrees/repo/feature-old");
        let deleted_in_app = root.join("app/worktrees/repo/feature-old");
        for dir in [&repo, &alias, &linked, &deleted, &deleted_in_app] {
            assert_eq!(owner("claude", "cli", dir), Some("repo"), "{}", dir.display());
        }
        assert_eq!(owner("claude", "cli", Path::new(&own_folder.work_dir)), Some("other"));
        for dir in [root.join("elsewhere"), root.join(".herdsman-worktrees/repository/feature-old"), repo.join("src")] {
            assert_eq!(owner("claude", "cli", &dir), None, "{}", dir.display());
        }
        assert_eq!(conversations.project_of("claude", "cli", None).map(|project| &project.id), None);
        assert_eq!(owner("claude", "known", &repo), Some("other"));
        assert_eq!(owner("codex", "known", &repo), Some("repo"));
        for (engine, id) in [("claude", "before"), ("codex", "now")] {
            assert_eq!(conversations.session(engine, id).map(|session| &session.id), Some(&switched));
            assert_eq!(owner(engine, id, &repo), Some("other"));
        }
        assert!(conversations.session("claude", "now").is_none());
        assert_eq!(import_claude(&st, &conversations, "before", None).unwrap().id, switched);

        let folder = |dir: &Path| conversations.folder(dir.to_str().unwrap()).unwrap();
        assert_eq!(folder(&alias), Folder::project(&project));
        assert_eq!(folder(&linked).branch.as_deref(), Some("feature/login"));
        assert!(folder(&linked).worktree && folder(&deleted).worktree);
        assert_eq!(folder(Path::new(&own_folder.work_dir)), own_folder);

        let scoped = Conversations::load(&st, Some(&foreign.id)).await.unwrap();
        assert!(scoped.project_of("claude", "cli", linked.to_str()).is_none(), "Git is only asked about the project on view");
    }

    fn conversations(st: &AppState) -> Conversations {
        tokio::runtime::Runtime::new().unwrap().block_on(Conversations::load(st, None)).unwrap()
    }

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
        assert!(import_claude(&state, &conversations(&state), id, Some(&projects)).is_err());
        assert!(store::session_all(&state.db.lock()).unwrap().is_empty());
        assert!(store::project_list_by_status(&state.db.lock(), None).unwrap().is_empty());
        std::fs::remove_file(&sessions_dir).unwrap();
        let opened = import_claude(&state, &conversations(&state), id, Some(&projects)).unwrap();
        // Its folder belonged to no project, so it is one now.
        let project = store::project_get(&state.db.lock(), &opened.project_id).unwrap();
        assert_eq!(Path::new(&project.path), root.path().canonicalize().unwrap());
        assert_eq!(opened.folder(), Folder::project(&project));
        assert_eq!(opened.title.as_deref(), Some("Keep this prompt"));
        assert_eq!(opened.status, "done");
        assert!(!opened.listed);
        assert_eq!(opened.updated_at, claude_history::details(&source).unwrap().updated_at);
        assert_eq!(opened.engine_session_id.as_deref(), Some(id));
        let metadata: Value = serde_json::from_slice(
            &std::fs::read(state.session_dir(&opened.id).join("meta.json")).unwrap(),
        ).unwrap();
        assert_eq!(metadata, json!({"engine_session_id": id}));
        let events = std::fs::read_to_string(state.session_dir(&opened.id).join("events.ndjson")).unwrap();
        assert!(events.contains("Keep this prompt"));
        drop(state);
        let state = open_app();
        let reopened = import_claude(&state, &conversations(&state), id, Some(&projects)).unwrap();
        assert_eq!(std::fs::read_to_string(source).unwrap(), prompt.to_string());
        assert_eq!(reopened.hc_terminal, None);
        assert_eq!(reopened.id, opened.id);
        assert_eq!(store::session_all(&state.db.lock()).unwrap().len(), 1);
    }

    #[test]
    fn a_claude_conversation_of_a_deleted_worktree_opens_in_its_project() {
        let root = tempfile::tempdir().unwrap();
        let root = root.path().canonicalize().unwrap();
        let state = AppState::new(
            Box::new(|_, _| {}), store::open_memory().unwrap(), root.join("app"), None, None, "sidecar".into(),
        );
        let repo = root.join("repo");
        std::fs::create_dir(&repo).unwrap();
        let project = add_project(&state.db.lock(), repo.to_str().unwrap()).unwrap();
        let gone = root.join(".herdsman-worktrees/repo/feature-login");
        let id = "01234567-89ab-cdef-0123-456789abcdef";
        let transcripts = root.join("projects");
        std::fs::create_dir_all(transcripts.join("source")).unwrap();
        let prompt = json!({"type": "user", "cwd": gone, "message": {"content": "Fix the login"}});
        std::fs::write(transcripts.join(format!("source/{id}.jsonl")), prompt.to_string()).unwrap();

        let session = import_claude(&state, &conversations(&state), id, Some(&transcripts)).unwrap();
        assert_eq!((&session.project_id, session.work_dir.as_str()), (&project.id, gone.to_str().unwrap()));
        // The user is told, and resuming the session moves it to the project folder.
        assert!(session.worktree && session.folder_missing);
    }

    #[test]
    fn persists_a_fork_in_the_folder_of_its_source_and_rolls_back_on_import_failure() {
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
            store::session_insert(&db, &store::Folder::project(&project), "claude", "accept_edits", Some("Source")).unwrap()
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
        assert_eq!(fork.folder(), source.folder());
        assert!(fork.listed);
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
        let replay = import_claude(&state, &conversations(&state), id, Some(&root.path().join("projects"))).unwrap();
        assert_eq!(replay.status, "done");
        assert!(replay.hc_terminal.is_none());
        assert!(replay.folder_missing);
        let events = std::fs::read_to_string(state.session_dir(&replay.id).join("events.ndjson")).unwrap();
        assert!(events.contains("Saved reply"));
    }

    #[test]
    fn stored_history_includes_closed_sessions_and_searches_content() {
        let db = store::open_memory().unwrap();
        let project = store::project_add(&db, "Project", "/fixture").unwrap();
        let folder = Folder::project(&project);
        let current = store::session_insert(&db, &folder, "codex", "ask", None).unwrap();
        let old = store::session_insert(&db, &folder, "claude", "ask", Some("Closed conversation")).unwrap();
        store::session_set_listed(&db, &old.id, false).unwrap();
        store::index_messages(&db, &[store::IndexItem {
            session_id: &old.id, project_id: &project.id, seq: 1, role: "user", text: "A searchable historical message",
        }], &old.id, 1).unwrap();
        let other = store::project_add(&db, "Other", "/other").unwrap();
        let foreign = store::session_insert(&db, &Folder::project(&other), "echo", "ask", Some("Historical conversation")).unwrap();
        let ids = |sessions: &[&Session]| sessions.iter().map(|session| session.id.clone()).collect::<HashSet<_>>();
        let found = |query: &str, project_id: Option<&str>| {
            stored_history(&db, query, project_id).unwrap().into_iter().map(|entry| entry.session.id).collect::<HashSet<_>>()
        };

        assert_eq!(found("", None), ids(&[&current, &old, &foreign]));
        assert_eq!(found("", Some(&project.id)), ids(&[&current, &old]));
        assert_eq!(found("closed", None), ids(&[&old]));
        assert_eq!(found("historical", None), ids(&[&old, &foreign]));
        assert_eq!(found("historical", Some(&other.id)), ids(&[&foreign]));

        store::project_delete(&db, &project.id).unwrap();
        let entries = stored_history(&db, "historical", Some(&project.id)).unwrap();
        assert_eq!((entries.len(), entries[0].project_name.as_str()), (1, "Project"));
        assert!(entries[0].snippet.as_deref().unwrap().contains("[[historical]]"));
    }

    #[test]
    #[ignore = "run explicitly to measure search latency on 1,000 stored and CLI sessions"]
    fn history_search_latency_on_two_sources() {
        let root = tempfile::tempdir().unwrap();
        let db = store::open_memory().unwrap();
        let project = store::project_add(&db, "Project", "/fixture").unwrap();
        let transcript_dir = root.path().join("projects/fixture");
        std::fs::create_dir_all(&transcript_dir).unwrap();
        for i in 0..500 {
            let text = format!("Review marker{i} {}", "and check this context ".repeat(20));
            let session = store::session_insert(&db, &Folder::project(&project), "codex", "ask", Some("Review")).unwrap();
            store::index_messages(&db, &[store::IndexItem {
                session_id: &session.id, project_id: &project.id, seq: 1, role: "user", text: &text,
            }], &session.id, 1).unwrap();
            let transcript = (0..12).map(|_| json!({"type":"user", "cwd":"/fixture", "message":{"content":text}}).to_string())
                .collect::<Vec<_>>().join("\n");
            std::fs::write(transcript_dir.join(format!("{i:036}.jsonl")), transcript).unwrap();
        }

        let mut elapsed = Vec::new();
        for i in 0..20 {
            let query = format!("marker{}", 480 + i);
            let start = std::time::Instant::now();
            let stored = stored_history(&db, &query, None).unwrap();
            let (cli, partial) = claude_history::search_in(&root.path().join("projects"), &query, usize::MAX, |_| true);
            elapsed.push(start.elapsed());
            assert!(!partial);
            assert_eq!(stored.len(), 1);
            assert!(!cli.is_empty());
        }
        elapsed.sort();
        eprintln!("1,000 historical sessions, 20 queries: p95 {:?} before UI debounce and rendering", elapsed[18]);
        assert!(elapsed[18] < std::time::Duration::from_millis(850));
    }
}
