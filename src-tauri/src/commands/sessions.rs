use super::St;
use crate::agent;
use crate::branch_name;
use crate::error::{AppError, AppResult};
use crate::git;
use crate::hc::TerminalChildren;
use crate::state::AppState;
use crate::store::{self, Folder, Project, Session};
use serde::Deserialize;
use serde_json::{json, Value};
use std::path::Path;
use std::sync::Arc;

const MODES: &[&str] = &["ask", "accept_edits", "auto", "bypass"];

#[tauri::command(async)]
pub fn session_list(st: St<'_>) -> AppResult<Vec<Session>> {
    let sessions = store::session_list(&st.db.lock())?;
    Ok(sessions.into_iter().map(|session| with_completion(&st, session)).collect())
}

/// The side chats that the user has not closed, of all sessions.
#[tauri::command(async)]
pub fn side_chat_list(st: St<'_>) -> AppResult<Vec<Session>> {
    let chats = store::side_chats(&st.db.lock())?;
    Ok(chats.into_iter().map(|chat| with_completion(&st, chat)).collect())
}

/// The sessions whose files a branch switch in this folder changes. They can belong to other projects of the repository.
#[tauri::command]
pub async fn session_checkout_peers(st: St<'_>, project_id: String, session_id: Option<String>) -> AppResult<Vec<String>> {
    let (folder, sessions) = {
        let db = st.db.lock();
        let mut sessions = store::session_list(&db)?;
        sessions.extend(store::side_chats(&db)?);
        (super::files::file_root(&db, &project_id, session_id.as_deref())?, sessions)
    };
    Ok(git::checkout_peers(
        Path::new(&folder.work_dir),
        sessions.into_iter().map(|session| (session.id, session.work_dir)).collect(),
    ).await)
}

pub(super) fn with_completion(st: &AppState, mut session: Session) -> Session {
    let log = st.session_dir(&session.id).join("events.ndjson");
    session.completed_at = agent::last_turn_completed_at(&log);
    session.working_since = (session.status == "working").then(|| agent::working_since(&log)).flatten();
    session.waiting = session.status == "working" && agent::waiting_in_log(&log);
    // A settled session has no agent to wake, whatever its log says.
    session.asleep = session.listed && session.status == "done" && agent::asleep_in_log(&log);
    if session.status == "idle" || session.asleep {
        session.completion_seq = agent::completed_turn(&log).map(|(seq, _)| seq);
    }
    session
}

/// Where a new session works.
#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Place {
    Project,
    /// A new worktree for a new branch, which starts from the default branch of the remote unless a local one is named.
    NewBranch { branch: String, base_branch: Option<String> },
    NewBranchFromRef { branch: String, base_ref: git::BaseRef },
    /// A new worktree for a new branch, which is named after the first message of the session.
    NamedBranch {
        message: String,
        /// Words of the message for the name when Haiku has none.
        words: String,
        base_ref: Option<git::BaseRef>,
    },
    /// A new worktree for a branch that exists.
    Branch { branch: String },
    /// A worktree that exists.
    Worktree { path: String },
}

/// The start of a session for which a chat waits. The user can cancel it until the agent starts.
struct Start<'a> {
    st: &'a AppState,
    id: Option<String>,
    cancelled: tokio::sync::watch::Receiver<bool>,
}

fn cancelled() -> AppError {
    AppError::new("cancelled", "The start was cancelled.")
}

impl<'a> Start<'a> {
    fn new(st: &'a AppState, id: Option<String>) -> Self {
        let (cancel, cancelled) = tokio::sync::watch::channel(false);
        if let Some(id) = &id {
            st.starts.lock().insert(id.clone(), cancel);
        }
        Self { st, id, cancelled }
    }

    /// Tells the chat about a step: "running", "done" with its result, or "warning" with what went wrong.
    /// The user learns of a warning also when an agent starts the session.
    fn tell(&self, step: &str, state: &str, detail: &str) {
        if self.id.is_some() || state == "warning" {
            self.st.emit("session:starting", json!({"id": self.id, "step": step, "state": state, "detail": detail}));
        }
    }

    /// Ends the work when the user cancels.
    async fn unless_cancelled<T>(&self, work: impl std::future::Future<Output = T>) -> AppResult<T> {
        let mut signal = self.cancelled.clone();
        tokio::select! {
            result = work => Ok(result),
            Ok(_) = signal.wait_for(|cancelled| *cancelled) => Err(cancelled()),
        }
    }

    /// From here on the start cannot be cancelled.
    fn finish(&self) -> AppResult<()> {
        if let Some(id) = &self.id {
            self.st.starts.lock().remove(id);
        }
        if *self.cancelled.borrow() { Err(cancelled()) } else { Ok(()) }
    }
}

impl Drop for Start<'_> {
    fn drop(&mut self) {
        let _ = self.finish();
    }
}

/// Cancels a start. False when its agent is starting already.
#[tauri::command]
pub fn session_create_cancel(st: St<'_>, start_id: String) -> bool {
    st.starts.lock().get(&start_id).is_some_and(|cancel| cancel.send(true).is_ok())
}

/// The folder for a new session.
#[derive(Debug, PartialEq)]
struct Prepared {
    folder: Folder,
    /// Made just now, so it goes away again when the session does not start.
    new_worktree: bool,
    new_branch: bool,
}

/// The commit from which a new branch starts: the latest one of the remote when it can be reached.
async fn start_point(repo: &Path, base: &git::BaseRef, start: &Start<'_>) -> AppResult<String> {
    if let git::BaseRef::Remote { name } = base {
        start.tell("fetch", "running", name);
        match start.unless_cancelled(super::git_remote::fetch_branch(repo, name)).await? {
            Ok(()) => start.tell("fetch", "done", name),
            Err(error) => {
                eprintln!("Could not fetch {name}: {error}");
                start.tell("fetch", "warning", &format!("Could not fetch {name}, so the branch starts from its last known commit."));
            }
        }
    }
    super::git_remote::resolve_base(repo, base).await
}

/// A name for the branch, and why Haiku did not make it. `provider` names it when it is a Claude provider that is on.
async fn name_branch(
    st: &AppState, project: &Project, provider: &str, message: &str, words: &str, start: &Start<'_>,
) -> AppResult<(String, Option<String>)> {
    start.tell("name", "running", "");
    let instructions = crate::project_settings::get(&st.db.lock(), &project.id)?.branch_instructions;
    let instructions = instructions.as_deref().unwrap_or(branch_name::DEFAULT_INSTRUCTIONS);
    let suggested = async {
        if message.trim().is_empty() {
            return Err(AppError::new("branch_name", "The message has no text."));
        }
        let claude = crate::providers::for_task(&st.db.lock(), "claude", Some(provider)).map_err(|error| match error.code.as_str() {
            "provider_off" => AppError::new("branch_name", "No Claude provider is on."),
            _ => error,
        })?;
        branch_name::suggest(crate::providers::command(st, &claude).await?, &st.data_dir, instructions, message).await
    };
    let problem = match start.unless_cancelled(suggested).await? {
        Ok(name) => return Ok((name, None)),
        Err(error) => error.message,
    };
    Ok((branch_name::fallback(&st.data_dir, words).await, Some(problem)))
}

async fn prepare_folder(st: &AppState, project: &Project, provider: &str, place: Place, start: &Start<'_>) -> AppResult<Prepared> {
    /// Two starts at the same time must not find the same name free.
    static NAMING: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    let repo = Path::new(&project.path);
    if !matches!(place, Place::Project) && !git::is_repo(repo).await {
        return Err(AppError::new("not_a_repo", "The project is not a Git repository, so it cannot have worktrees."));
    }
    let new_path = |branch: &str| -> AppResult<std::path::PathBuf> {
        let slug = git::slug(branch);
        let fallback = st.data_dir.join("worktrees");
        let path = git::worktree_path(repo, &slug, &fallback);
        // Different branches can have the same slug, or none. A session of a deleted worktree would continue in this one.
        let stored = path.parent().and_then(|root| root.canonicalize().ok()).map(|root| root.join(&slug));
        let known = match stored.as_deref().and_then(Path::to_str) {
            Some(path) => store::work_dir_known(&st.db.lock(), path)?,
            None => false,
        };
        Ok(if slug.is_empty() || path.exists() || known {
            git::worktree_path(repo, &format!("{slug}-{}", store::new_id()), &fallback)
        } else {
            path
        })
    };
    let default_base = || async {
        git::default_base(repo).await?.ok_or_else(|| AppError::new("base_not_found", "No default branch is available"))
    };
    let mut _naming = None;
    let (branch, commit) = match place {
        Place::Project => return Ok(Prepared { folder: Folder::project(project), new_worktree: false, new_branch: false }),
        Place::Worktree { path } => {
            let worktree = git::linked_worktree(repo, &path).await?;
            let folder = Folder { project_id: project.id.clone(), work_dir: worktree.path, worktree: true, branch: worktree.branch };
            return Ok(Prepared { folder, new_worktree: false, new_branch: false });
        }
        Place::Branch { branch } => (branch, None),
        Place::NewBranch { branch, base_branch } => {
            let base = match base_branch {
                Some(name) => git::BaseRef::Local { name },
                None => default_base().await?,
            };
            (branch, Some(start_point(repo, &base, start).await?))
        }
        Place::NewBranchFromRef { branch, base_ref } => (branch, Some(start_point(repo, &base_ref, start).await?)),
        Place::NamedBranch { message, words, base_ref } => {
            let base = match base_ref {
                Some(base) => base,
                None => default_base().await?,
            };
            let ((name, problem), commit) = tokio::try_join!(
                name_branch(st, project, provider, &message, &words, start),
                start_point(repo, &base, start),
            )?;
            _naming = Some(start.unless_cancelled(NAMING.lock()).await?);
            let branch = branch_name::free(repo, &name).await?;
            match problem {
                None => start.tell("name", "done", &branch),
                Some(problem) => start.tell("name", "warning", &format!("Haiku could not name the branch, so it is called {branch}. {problem}")),
            }
            (branch, Some(commit))
        }
    };
    let path = new_path(&branch)?;
    start.tell("worktree", "running", &branch);
    match &commit {
        Some(commit) => git::worktree_add_from_commit(repo, &path, &branch, commit).await?,
        None => git::worktree_add_existing(repo, &path, &branch).await?,
    }
    start.tell("worktree", "done", &branch);
    let work_dir = std::fs::canonicalize(&path)?.to_string_lossy().into_owned();
    Ok(Prepared {
        folder: Folder { project_id: project.id.clone(), work_dir, worktree: true, branch: Some(branch) },
        new_worktree: true,
        new_branch: commit.is_some(),
    })
}

/// Takes back what was made for a session that did not start. The branch has no commits of its own yet.
async fn discard_folder(project: &Project, Prepared { folder, new_worktree, new_branch }: &Prepared) {
    let repo = Path::new(&project.path);
    if !new_worktree {
        return;
    }
    if let Err(error) = git::worktree_remove(repo, Path::new(&folder.work_dir), true).await {
        eprintln!("Could not remove worktree {}: {error}", folder.work_dir);
    } else if let (true, Some(branch)) = (new_branch, &folder.branch) {
        if let Err(error) = git::git(repo, &["branch", "-D", "--", branch]).await {
            eprintln!("Could not delete branch {branch}: {error}");
        }
    }
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn session_create(
    st: St<'_>, project_id: String, place: Place, provider: String, permission_mode: Option<String>, title: Option<String>,
    start_id: Option<String>,
) -> AppResult<Session> {
    // Only here, because an agent that starts a session chooses nothing for the project.
    store::project_keep_preferences(&st.db.lock(), &project_id, &provider)?;
    create_session(st.inner(), &project_id, place, &provider, permission_mode.as_deref(), title.as_deref(), start_id).await
}

/// Starts a session, or leaves nothing behind. `start_id` names the start for the chat that waits for it.
pub async fn create_session(
    st: &Arc<AppState>, project_id: &str, place: Place, provider: &str, permission_mode: Option<&str>, title: Option<&str>,
    start_id: Option<String>,
) -> AppResult<Session> {
    let engine = crate::providers::usable(&st.db.lock(), provider)?;
    if let Some(mode) = permission_mode {
        if !MODES.contains(&mode) && !(mode == "custom" && engine == "codex") {
            return Err(AppError::new("bad_mode", mode));
        }
    }
    let title = title.filter(|title| !title.trim().is_empty()).map(one_line).transpose()?;
    let project = store::project_get(&st.db.lock(), project_id)?;
    if project.missing {
        return Err(AppError::new("project_missing", "The project folder no longer exists"));
    }
    let start = Start::new(st, start_id);
    // It can wait for a download or for the user, so it comes before the lock. No folder is made for one that fails.
    start.unless_cancelled(crate::providers::launch(st, provider)).await??;
    if st.signed_out.lock().contains(provider) {
        // Nobody had signed in at the last check, so it is asked again before a folder is made.
        start.unless_cancelled(crate::providers::require_sign_in(st, provider)).await??;
    }
    let prepared = prepare_folder(st, &project, provider, place, &start).await?;
    let _lifecycle = crate::folder_terminal::LIFECYCLE.lock().await;
    let started = match start.finish() {
        Ok(()) => {
            start.tell("agent", "running", "");
            start_session(st, &prepared.folder, provider, permission_mode, title).await
        }
        Err(cancelled) => Err(cancelled),
    };
    if started.is_err() {
        discard_folder(&project, &prepared).await;
    } else if prepared.new_worktree {
        crate::project_actions::prepare_worktree(st, &project, &prepared.folder).await;
    }
    let session = started?;
    st.emit("sessions:changed", json!({"project_id": project_id}));
    Ok(session)
}

async fn start_session(
    st: &AppState, folder: &Folder, provider: &str, permission_mode: Option<&str>, title: Option<&str>,
) -> AppResult<Session> {
    if !Path::new(&folder.work_dir).is_dir() {
        return Err(AppError::new("work_dir_missing", "The folder for this thread no longer exists"));
    }
    let session = store::new_conversation_insert(&st.db.lock(), folder, provider, permission_mode, title)?;
    let ready = async {
        agent::spawn_new_sidecar(st, &session).await?;
        agent::wait_for_sidecar(st, &session.id).await?;
        let saved = store::preference(&st.db.lock(), &folder.project_id, provider, "reasoning_effort")?;
        apply_effort(st, &session, saved).await?;
        store::session_get(&st.db.lock(), &session.id)
    }.await;
    if ready.is_err() {
        discard_session(st, &session).await;
    }
    ready
}

/// Gives the session this level of effort when its model has it, else none.
async fn apply_effort(st: &AppState, session: &Session, effort: Option<String>) -> AppResult<()> {
    let Some(effort) = effort else { return Ok(()) };
    let fits = agent::command(st, &session.id, json!({"cmd": "check_reasoning", "effort": effort})).await.is_ok();
    let db = st.db.lock();
    let current = store::session_get(&db, &session.id)?;
    let wanted = fits.then_some(effort.as_str());
    if current.reasoning_effort.as_deref() != wanted {
        store::session_set_reasoning_effort(&db, &session.id, wanted, current.model.as_deref(), current.reasoning_effort.as_deref(), false)?;
    }
    Ok(())
}

/// Removes every trace of a session in Herdsman. The transcript of its agent stays, except the copy that a side chat has of another one.
pub(super) async fn discard_session(st: &AppState, session: &Session) {
    for terminal in agent::session_terminals(st, session).await.unwrap_or_default() {
        if let Ok(hc) = st.hc() {
            let _ = crate::folder_terminal::stop(hc, terminal).await;
        }
    }
    if let (Some(_), Some(copy)) = (&session.side_of, &session.engine_session_id) {
        let projects = crate::claude_history::projects_of(&st.db.lock(), &session.provider_id);
        if let Some(path) = projects.and_then(|projects| crate::claude_history::session_path(&projects, copy)) {
            let _ = std::fs::remove_file(path);
        }
    }
    let _ = std::fs::remove_dir_all(st.session_dir(&session.id));
    if let Err(error) = store::session_delete(&st.db.lock(), &session.id) {
        eprintln!("Could not delete session {}: {error}", session.id);
    }
}

#[tauri::command]
pub async fn session_open(st: St<'_>, id: String) -> AppResult<()> {
    open_session(st.inner(), id)
}

fn open_session(st: &Arc<AppState>, id: String) -> AppResult<()> {
    let session = store::session_get(&st.db.lock(), &id)?;
    // Neither a closed session nor a sleeping one has an agent to connect to.
    if session.listed && !(session.status == "done" && agent::asleep_in_log(&st.session_dir(&id).join("events.ndjson"))) {
        agent::open_view(st.clone(), id);
    } else {
        agent::open_saved_history(st.clone(), id);
    }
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
            match deliver(&st, &id, command).await {
                Ok(_) => tracked = true,
                Err(e) if e.code == "unknown_command" && session.reasoning_effort.is_none() => {},
                Err(e) if e.code == "unknown_command" => return Err(AppError::new(
                    "unsupported", "The agent session does not support reasoning levels. Select Default or reopen it.",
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
            match deliver(&st, &id, command).await {
                Ok(_) => {},
                Err(e) if e.code == "unknown_command" && session.reasoning_effort.is_none() => {
                    deliver(&st, &id, prompt).await?;
                }
                Err(e) if e.code == "unknown_command" => return Err(AppError::new(
                    "unsupported", "Select Default or reopen the Claude session to use reasoning levels.",
                )),
                Err(e) => return Err(e),
            }
        } else {
            deliver(&st, &id, prompt).await?;
        }
    }
    record_prompt_activity(&st, &id, &text)?;
    Ok(tracked)
}

/// Sends a message to the agent, and wakes it first when it went to sleep after the app last looked.
pub async fn deliver(st: &AppState, id: &str, command: Value) -> AppResult<Value> {
    match agent::command(st, id, command.clone()).await {
        // A sidecar that is going to sleep refuses the message, and one that has gone takes nothing.
        Err(error) if error.code == "agent_asleep"
            || (error.code == "sidecar_unreachable" && agent::asleep_in_log(&st.session_dir(id).join("events.ndjson"))) =>
        {
            resume_session(st, id).await?;
            agent::command(st, id, command).await
        }
        answer => answer,
    }
}

/// A session took this message. The first one names the session until its agent provides a title.
fn record_prompt_activity(st: &AppState, id: &str, text: &str) -> AppResult<()> {
    let db = st.db.lock();
    let session = store::session_get(&db, id)?;
    if session.title.is_none() {
        let title = crate::claude_history::prompt_title(text);
        let title = match title.as_str() {
            "" if text.starts_with("<citations>") => "Cited passage",
            "" => "Attachment",
            title => title,
        };
        store::session_set_title(&db, id, title, true)?;
    }
    store::session_touch(&db, id)?;
    store::session_set_listed(&db, id, true)?;
    drop(db);
    st.emit("sessions:changed", json!({"project_id": session.project_id}));
    Ok(())
}

#[tauri::command]
pub fn session_rename(st: St<'_>, id: String, title: String) -> AppResult<()> {
    let session = store::session_get(&st.db.lock(), &id)?;
    store::session_set_title(&st.db.lock(), &id, one_line(&title)?, false)?;
    st.emit("sessions:changed", json!({"project_id": session.project_id}));
    Ok(())
}

fn one_line(title: &str) -> AppResult<&str> {
    let title = title.trim();
    if title.is_empty() || title.contains(['\r', '\n']) {
        return Err(AppError::new("bad_title", "Enter a thread title on one line"));
    }
    Ok(title)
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
    let message = match &action {
        PromptQueueAction::Enqueue { text, .. } => Some(text.clone()),
        // It named the session when it entered the queue.
        PromptQueueAction::Retry { .. } => Some(String::new()),
        _ => None,
    };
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
    let sent = if message.is_some() { deliver(&st, &id, command).await } else { agent::command(&st, &id, command).await };
    sent.map_err(|error| {
        if needs_current_sidecar && matches!(error.code.as_str(), "unknown_command" | "invalid_command") {
            AppError::new("unsupported", "Restart the agent session to use these chat controls.")
        } else if has_files && error.code == "unknown_command" {
            AppError::new("unsupported", "Reopen the agent session to send file attachments.")
        } else {
            error
        }
    })?;
    if let Some(text) = message {
        record_prompt_activity(&st, &id, &text)?;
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
    agent::command(&st, &id, json!({"cmd": "set_permission_mode", "mode": mode})).await?;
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
            "fast_mode": v.get("fast_mode").cloned().unwrap_or(Value::Null),
        })),
        Err(e) if e.code == "unknown_command" => Err(AppError::new("unsupported", "Restart the agent session to switch models")),
        Err(e) => Err(e),
    }
}

#[tauri::command]
pub async fn session_edit_prompt(st: St<'_>, id: String, before_seq: u64, text: String, edit_id: String) -> AppResult<()> {
    let session = store::session_get(&st.db.lock(), &id)?;
    agent::command(&st, &id, json!({
        "cmd": "edit_prompt", "id": edit_id, "before_seq": before_seq, "text": text,
        "reasoning_effort": session.reasoning_effort,
    })).await.map_err(upgrade_session_command_error)?;
    record_prompt_activity(&st, &id, &text)?;
    Ok(())
}

fn require_forkable(session: &Session) -> AppResult<()> {
    if session.engine != "claude" {
        return Err(AppError::new("unsupported", "Fork is only available for Claude."));
    }
    if session.earlier_threads.iter().any(|thread| thread.engine_session_id.is_some()) {
        // The fork would only have the part of the conversation that Claude held.
        return Err(AppError::new("unsupported", "A thread that changed its agent cannot be forked."));
    }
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
    let _lifecycle = crate::folder_terminal::LIFECYCLE.lock().await;
    let source = {
        let db = st.db.lock();
        let source = store::session_get(&db, &id)?;
        require_forkable(&source)?;
        match store::session_get(&db, &fork_id) {
            Ok(fork) if fork.folder() == source.folder() && fork.engine == "claude" && fork.id != source.id => return Ok(with_completion(&st, fork)),
            Ok(_) => return Err(AppError::new("bad_request_id", "That fork request ID is already in use.")),
            Err(error) if error.code == "not_found" => {}
            Err(error) => return Err(error),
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
        ).map(|fork| with_completion(&state, fork))
    }).await.map_err(|error| AppError::new("fork_failed", error.to_string()))?
}

#[tauri::command]
pub async fn side_chat_open(st: St<'_>, id: String) -> AppResult<Session> {
    open_side_chat(&st, &id).await
}

/// Opens a side chat: it knows the conversation up to now and goes on by itself, in the same folder and with the same settings.
/// The agent of the session can work meanwhile, because only what it has written so far is copied.
pub async fn open_side_chat(st: &AppState, id: &str) -> AppResult<Session> {
    let session = store::session_get(&st.db.lock(), id)?;
    // The last word of the agent may not have reached the database.
    let metadata = crate::session_metadata::stored(&st.session_dir(id))?
        .filter(|meta| crate::session_metadata::owner(meta).is_none_or(|owner| owner == session.provider_id))
        .unwrap_or_default();
    let thread = side_chat_source(&session, &metadata)?;
    let copy = crate::providers::probe(st, &session.provider_id, &session.work_dir, &["fork", &thread], None).await?;
    let copy = copy.as_str().filter(|copy| !copy.is_empty() && *copy != thread)
        .ok_or_else(|| AppError::new("fork_failed", "Claude did not copy the conversation. Try again."))?;
    save_side_chat(st, &session, copy, &metadata).await
}

/// The conversation that a side chat of this session starts from.
fn side_chat_source(session: &Session, metadata: &Value) -> AppResult<String> {
    if session.engine != "claude" || session.side_of.is_some() {
        return Err(AppError::new("unsupported", "Side chats are only available beside a thread with Claude."));
    }
    if session.folder_missing {
        return Err(AppError::new("work_dir_missing", "The folder of this thread no longer exists. Continue the thread first."));
    }
    metadata["engine_session_id"].as_str().or(session.engine_session_id.as_deref()).map(str::to_owned)
        .ok_or_else(|| AppError::new("no_conversation", "Send a message first. A side chat starts from what was said."))
}

async fn save_side_chat(st: &AppState, session: &Session, copy: &str, metadata: &Value) -> AppResult<Session> {
    let mode = metadata["permission_mode"].as_str().unwrap_or(&session.permission_mode);
    let model = metadata["model"].as_str().or(session.model.as_deref());
    let chat = store::side_chat_insert(&st.db.lock(), session, copy, mode, model)?;
    let dir = st.session_dir(&chat.id);
    let saved = (|| -> AppResult<()> {
        std::fs::create_dir_all(&dir)?;
        crate::mcp::copy_choice(&st.session_dir(&session.id), &dir)?;
        // Its agent starts like one that sleeps: with the first message.
        let asleep = json!({"seq": 1, "ts": store::now_ms(), "type": "status", "state": "done", "kind": "asleep"});
        std::fs::write(dir.join("events.ndjson"), format!("{asleep}\n"))?;
        crate::session_metadata::write(&dir, &json!({
            "engine_session_id": copy, "model": model, "permission_mode": mode, "fast_mode": metadata["fast_mode"] == true,
        }))
    })();
    if let Err(error) = saved {
        discard_session(st, &chat).await;
        return Err(error);
    }
    st.emit("sessions:changed", json!({"project_id": chat.project_id}));
    Ok(with_completion(st, chat))
}

fn upgrade_session_command_error(error: AppError) -> AppError {
    if error.code == "unknown_command" {
        AppError::new("unsupported", "Restart the agent session to use this command.")
    } else {
        error
    }
}

/// Slash command engine hỗ trợ (built-in + skill + custom command). Agent bản cũ không biết `list_commands`.
#[tauri::command]
pub async fn session_list_commands(st: St<'_>, id: String) -> AppResult<Value> {
    match agent::command(&st, &id, json!({"cmd": "list_commands"})).await {
        Ok(v) => Ok(json!({ "commands": v.get("commands").cloned().unwrap_or_else(|| json!([])) })),
        Err(e) if e.code == "unknown_command" => Err(AppError::new("unsupported", "Restart the agent session to load its commands")),
        Err(e) => Err(e),
    }
}

#[tauri::command]
pub async fn account_usage(st: St<'_>, provider: String) -> AppResult<Value> {
    crate::providers::usage(&st, &provider).await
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

/// The agent keeps this setting with its session, so the database does not have it.
#[tauri::command]
pub async fn session_set_fast_mode(st: St<'_>, id: String, enabled: bool) -> AppResult<()> {
    agent::command(&st, &id, json!({"cmd": "set_fast_mode", "enabled": enabled}))
        .await.map_err(upgrade_session_command_error)?;
    Ok(())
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
    let provider = store::session_get(&st.db.lock(), id)?.provider_id;
    // It can wait for a download or for the user, so it comes before the lock.
    let launch = crate::providers::launch(st, &provider).await;
    let _lifecycle = crate::folder_terminal::LIFECYCLE.lock().await;
    let mut s = store::session_get(&st.db.lock(), id)?;
    let _session_lock = agent::lock_session_lifecycle(st, &s)?;
    let mut terms = agent::session_terminals(st, &s).await?;
    let live = live_session_terminal(&terms)?.cloned();
    let mut adopted = None;
    if let Some(term) = live.as_ref().filter(|_| !s.folder_missing) {
        if term.status.as_ref().and_then(|status| status.kind.as_deref()) == Some("metadata_write") {
            return Err(AppError::new("metadata_write", "Could not save thread metadata. Check free space and storage permissions. Stop the agent, then try Resume again."));
        }
        if s.hc_terminal.as_deref() != Some(term.address.as_str()) {
            store::session_set_terminal(&st.db.lock(), id, Some(&term.address))?;
        }
        match agent::wait_for_sidecar(st, id).await {
            // It runs with another account, so it makes way for the right one.
            Err(error) if error.code == "provider_other" => {}
            answer => {
                answer?;
                adopted = Some(agent::derive_status(&st.hc()?.get(&term.address).await?));
            }
        }
    }
    let state = match adopted {
        Some(state) => state,
        None => {
            // An agent has to start. Nothing is stopped for one that cannot.
            launch?;
            if live.is_some() {
                // The agent goes on in another folder, in the same one that is made again, or with another account.
                stop_session_runtime(st, &s, None).await?;
                terms = agent::session_terminals(st, &s).await?;
            }
            // The conversation shows each step, as the chat of a new session does.
            let tell = |step: &str, state: &str, detail: &str| {
                st.emit("session:starting", json!({"id": id, "step": step, "state": state, "detail": detail}));
            };
            let failed = |step: &str, error: AppError| {
                tell(step, "failed", &error.message);
                error
            };
            if s.folder_missing {
                tell("folder", "running", "");
                s = bring_back_folder(st, &s).await.map_err(|error| failed("folder", error))?;
                tell("folder", "done", if s.worktree { "worktree" } else { "project" });
            }
            if let Some(term) = terms.iter().find(|term| Some(term.address.as_str()) == s.hc_terminal.as_deref()) {
                let _ = st.hc()?.rm(&term.address).await;
            }
            tell("terminal", "running", "");
            agent::spawn_sidecar(st, &s).await.map_err(|error| failed("terminal", error))?;
            tell("terminal", "done", "");
            tell("agent", "running", "");
            agent::wait_for_sidecar(st, id).await.map_err(|error| failed("agent", error))?;
            tell("agent", "done", "");
            tell("engine", "running", "");
            engine_ready(st, &s).await.map_err(|error| failed("engine", error))?;
            tell("engine", "done", "");
            st.emit("status:changed", json!({"session_id": id, "project_id": s.project_id, "state": "idle"}));
            "idle"
        }
    };
    let session = {
        let db = st.db.lock();
        store::session_set_status(&db, id, state)?;
        store::session_set_listed(&db, id, true)?;
        store::session_get(&db, id)?
    };
    st.emit("sessions:changed", json!({"project_id": session.project_id}));
    Ok(with_completion(st, session))
}

/// Gives the deleted folder of a session back: its worktree when Git can make it again, else the project folder.
async fn bring_back_folder(st: &AppState, session: &Session) -> AppResult<Session> {
    if let Some(restored) = restore_worktree(st, session).await? {
        return Ok(restored);
    }
    let projects = crate::claude_history::projects_of(&st.db.lock(), &session.provider_id);
    move_to_project_folder(st, session, projects.as_deref())
}

/// Gives a session to another provider, which goes on in its own conversation when it was here before.
#[tauri::command]
pub async fn session_switch_agent(st: St<'_>, id: String, provider: String, model: Option<String>) -> AppResult<Session> {
    let model = model.as_deref().map(str::trim).filter(|model| !model.is_empty());
    switch_agent(&st, &id, &provider, model).await
}

pub async fn switch_agent(st: &AppState, id: &str, provider: &str, model: Option<&str>) -> AppResult<Session> {
    crate::providers::usable(&st.db.lock(), provider)?;
    // They can wait for a download, the user or the network, so they come before the locks. Nothing has stopped when one fails.
    crate::providers::launch(st, provider).await?;
    crate::providers::require_sign_in(st, provider).await?;
    let current = store::session_get(&st.db.lock(), id)?;
    if agent::session_terminals(st, &current).await.is_ok_and(|terms| matches!(live_session_terminal(&terms), Ok(Some(_)))) {
        // A failed switch starts this agent again under the lock, where a dialog of macOS would hold back every session.
        let _ = crate::providers::launch(st, &current.provider_id).await;
    }
    let _lifecycle = crate::folder_terminal::LIFECYCLE.lock().await;
    let mut before = store::session_get(&st.db.lock(), id)?;
    let _session_lock = agent::lock_session_lifecycle(st, &before)?;
    if before.provider_id == provider {
        return Err(AppError::new("same_agent", "The thread already has this agent."));
    }
    if before.side_of.is_some() {
        // Another agent would not know the conversation that the side chat copied.
        return Err(AppError::new("side_chat_agent", "A side chat keeps the agent of its thread."));
    }
    let removed = crate::providers::is_removed(&st.db.lock(), &before.provider_id)?;
    let ended = live_session_terminal(&agent::session_terminals(st, &before).await?)?.is_none();
    // A worker of a removed provider whose agent has ended can only go on with another one.
    if !(removed && ended) && crate::orchestration::is_worker(&st.db.lock(), id, before.branch.as_deref())? {
        return Err(AppError::new("worker_agent", "A worker keeps the agent with which it was started."));
    }
    if !ended {
        match stop_runtime_with(st, &before, None, false, "shutdown_if_idle").await {
            // Its terminal is gone, and it had no background task.
            Ok(_) => {}
            Err(error) if error.code == "shutdown_unconfirmed" => {}
            Err(error) if error.code == "unknown_command" => {
                return Err(AppError::new("unsupported", "Restart the agent session before you change the agent."));
            }
            // It runs with another account and takes no commands, so it ends through hc as on a resume.
            Err(error) if error.code == "provider_other" => {
                stop_session_runtime(st, &before, None).await?;
            }
            Err(error) => return Err(error),
        }
    }
    if before.folder_missing {
        before = bring_back_folder(st, &before).await?;
    }
    let (dir, log) = (st.session_dir(id), st.session_dir(id).join("events.ndjson"));
    // The app may have ended in the middle of an earlier switch.
    crate::session_metadata::follow_switch(&dir, &before)?;
    // Whatever goes wrong from here on, the session gets its agent back.
    let metadata = crate::session_metadata::stored(&dir).unwrap_or_default();
    // The new agent drops reasoning levels of another kind of agent from the queue when it starts.
    let queue = std::fs::read(dir.join("prompt-queue.json")).ok();
    let editing = |meta: &Value| ["pending_claude_rewind", "pending_codex_rewind"].iter().any(|key| !meta[*key].is_null());
    if ended && !removed && metadata.as_ref().is_some_and(editing) {
        return Err(AppError::new("edit_unfinished", "An edited message is not finished yet. Resume the thread once, then change its agent."));
    }
    let own = metadata.as_ref().filter(|meta| crate::session_metadata::owner(meta) == Some(before.provider_id.as_str()));
    if let Some(thread) = own.and_then(|meta| meta["engine_session_id"].as_str()) {
        // The last word of the agent may not have reached the database.
        before.engine_session_id = Some(thread.to_owned());
    }
    let projects = crate::claude_history::projects_of(&st.db.lock(), provider);
    let thread = earlier_thread(st, &before, provider, projects.as_deref()).await;
    let switched: AppResult<Session> = async {
        let after = store::session_switch_agent(&st.db.lock(), &before, provider, thread.as_deref(), model, agent::last_seq(&log))?;
        start_other_agent(st, &after).await?;
        Ok(after)
    }.await;
    let after = match switched {
        Ok(after) => after,
        Err(error) => {
            eprintln!("Could not change the agent of session {id}: {error}");
            let failed = store::session_get(&st.db.lock(), id)?;
            let _ = stop_session_runtime(st, &failed, None).await;
            let restored = store::session_undo_switch(&st.db.lock(), &before, provider, agent::last_seq(&log))?;
            if let Some(metadata) = metadata {
                // Has more than the database, such as the speed.
                let _ = crate::session_metadata::write(&dir, &metadata);
            }
            if let Some(queue) = &queue {
                let _ = std::fs::write(dir.join("prompt-queue.json"), queue);
            }
            // An agent that had ended stays so, and one of a removed provider cannot start again.
            let restart = !ended && !removed;
            let started = if restart { start_other_agent(st, &restored).await } else { Ok(()) };
            set_running(st, &restored, restart && started.is_ok())?;
            return Err(AppError::new("agent_switch_failed", match started {
                _ if removed => format!("The agent did not start. Go on with a model of another provider. {}", error.message),
                Ok(()) => format!("The agent did not start, so the thread keeps the one it had. {}", error.message),
                Err(_) => format!("The agent did not start. Resume the thread to go on with the one it had. {}", error.message),
            }));
        }
    };
    // Within one kind the effort goes along, else the saved one of the provider counts.
    let effort = if after.engine == before.engine {
        after.reasoning_effort.clone()
    } else {
        store::preference(&st.db.lock(), &before.project_id, provider, "reasoning_effort")?
    };
    if let Err(error) = apply_effort(st, &after, effort).await {
        eprintln!("Could not set the effort of session {id}: {error}");
    }
    {
        let db = st.db.lock();
        if let Some(model) = model {
            store::session_confirm_model(&db, id, model)?;
        }
        store::session_set_listed(&db, id, true)?;
    }
    let session = store::session_get(&st.db.lock(), id)?;
    // The project keeps the effort too, which can have come along from the other provider.
    store::project_preference_set(&st.db.lock(), &session.project_id, provider, "reasoning_effort", session.reasoning_effort.as_deref())?;
    set_running(st, &session, true)?;
    let session = store::session_get(&st.db.lock(), id)?;
    Ok(with_completion(st, session))
}

fn set_running(st: &AppState, session: &Session, running: bool) -> AppResult<()> {
    if running {
        store::session_set_status(&st.db.lock(), &session.id, "idle")?;
        st.emit("status:changed", json!({"session_id": session.id, "project_id": session.project_id, "state": "idle"}));
    }
    st.emit("sessions:changed", json!({"project_id": session.project_id}));
    Ok(())
}

/// The conversation that this provider held in the session, when it still exists. `claude_projects` holds its transcripts.
async fn earlier_thread(st: &AppState, session: &Session, provider: &str, claude_projects: Option<&Path>) -> Option<String> {
    let thread = session.earlier_threads.iter().find(|thread| thread.provider_id == provider)?;
    let id = thread.engine_session_id.clone()?;
    let exists = match thread.engine.as_str() {
        // The session can have moved to another folder since then.
        "claude" => claude_projects.is_some_and(|projects| {
            crate::claude_history::copy_to_folder(projects, &id, &session.work_dir).is_ok()
                && crate::claude_history::session_path(projects, &id).is_some()
        }),
        "codex" => crate::providers::probe(st, provider, &session.work_dir, &["thread", &id], None).await.is_ok(),
        _ => true,
    };
    exists.then_some(id)
}

/// Starts the agent of a session after another one, and makes sure that it can work.
async fn start_other_agent(st: &AppState, session: &Session) -> AppResult<()> {
    if let Some(address) = &session.hc_terminal {
        let _ = st.hc()?.rm(address).await;
    }
    agent::spawn_sidecar(st, session).await?;
    agent::wait_for_sidecar(st, &session.id).await?;
    engine_ready(st, session).await
}

/// Waits until the engine answers: Claude Code has read the conversation, or Codex has resumed its thread.
async fn engine_ready(st: &AppState, session: &Session) -> AppResult<()> {
    let first = match session.engine.as_str() {
        "claude" => "list_models",
        "codex" => "list_background_tasks",
        _ => return Ok(()),
    };
    match agent::command(st, &session.id, json!({"cmd": first})).await {
        Err(error) if error.code != "timeout" => Err(error),
        // An agent that is slow to start is not broken.
        _ => Ok(()),
    }
}

/// The project and the branch from which the deleted worktree of a session can be made again.
async fn restorable(st: &AppState, session: &Session) -> Option<(Project, String)> {
    let project = store::project_get(&st.db.lock(), &session.project_id).ok()?;
    let (repo, own) = (Path::new(&project.path), Path::new(&session.work_dir));
    if !session.worktree || !session.folder_missing || project.missing
        || !git::made_by_app(repo, own, &st.data_dir.join("worktrees"))
    {
        return None;
    }
    // After a deletion outside the app, only Git knows the branch to which the agent switched.
    let (deleted, others): (Vec<_>, Vec<_>) = git::registered_worktrees(repo).await.ok()?.into_iter().partition(|(path, _)| path == own);
    let branch = deleted.into_iter().find_map(|(_, branch)| branch).or_else(|| session.branch.clone())?;
    let free = git::branches(repo).await.ok()?.contains(&branch) && !others.iter().any(|(_, other)| other.as_ref() == Some(&branch));
    free.then_some((project, branch))
}

/// The branch from which the session gets its deleted worktree back when it is continued. None when it moves to the project folder.
#[tauri::command]
pub async fn session_restores_worktree(st: St<'_>, id: String) -> AppResult<Option<String>> {
    let session = store::session_get(&st.db.lock(), &id)?;
    Ok(restorable(&st, &session).await.map(|(_, branch)| branch))
}

/// Makes the deleted worktree of a session again and prepares it. At the same path, so that its transcript and its terminals fit.
/// None when it cannot be made again. An error leaves the session as it is, because the user was told that it goes on in the worktree.
async fn restore_worktree(st: &AppState, session: &Session) -> AppResult<Option<Session>> {
    let Some((project, branch)) = restorable(st, session).await else { return Ok(None) };
    let (repo, path) = (Path::new(&project.path), Path::new(&session.work_dir));
    let made = async {
        // What still runs there is in a folder that does not exist any more.
        let others = store::session_all(&st.db.lock())?;
        for other in others.iter().filter(|other| other.id != session.id && other.work_dir == session.work_dir) {
            let _lock = agent::lock_session_lifecycle(st, other)?;
            stop_runtime(st, other, None, true).await?;
        }
        crate::folder_terminal::stop_all(st, &session.work_dir).await?;
        // Git still knows a worktree whose folder was deleted by hand.
        git::worktree_remove(repo, path, false).await?;
        git::worktree_add_existing(repo, path, &branch).await?;
        let db = st.db.lock();
        store::work_dir_set_branch(&db, &session.work_dir, &branch)?;
        store::session_get(&db, &session.id)
    }.await;
    let session = made.map_err(|error: AppError| AppError::new(&error.code, format!("Could not make the worktree of {branch} again. {}", error.message)))?;
    // Now, because nobody does it later when the agent does not start.
    crate::project_actions::prepare_worktree(st, &project, &session.folder()).await;
    Ok(Some(session))
}

/// The folder of this session is gone, so it continues in the project folder.
fn move_to_project_folder(st: &AppState, session: &Session, claude_projects: Option<&Path>) -> AppResult<Session> {
    let project = store::project_get(&st.db.lock(), &session.project_id)?;
    if project.missing {
        return Err(AppError::new("work_dir_missing", "The folder of this thread and the project folder no longer exist."));
    }
    if let ("claude", Some(id), Some(projects)) = (session.engine.as_str(), session.engine_session_id.as_deref(), claude_projects) {
        crate::claude_history::copy_to_folder(projects, id, &project.path)?;
    }
    let db = st.db.lock();
    store::session_set_folder(&db, &session.id, &Folder::project(&project))?;
    store::session_get(&db, &session.id)
}

fn live_session_terminal(terms: &[crate::hc::Terminal]) -> AppResult<Option<&crate::hc::Terminal>> {
    let mut live = terms.iter().filter(|term| term.state == "live");
    let owner = live.next();
    if live.next().is_some() {
        return Err(AppError::new("session_conflict", "More than one agent terminal is running for this thread."));
    }
    Ok(owner)
}

#[derive(Default, Deserialize)]
#[serde(default)]
pub struct CloseOptions {
    /// Leaves the background commands of the agent running.
    pub keep_children: bool,
    pub delete_worktree: bool,
    /// The user knows that uncommitted changes are lost with the worktree.
    pub confirm_dirty: bool,
    /// Deletes the session with its side chats instead of keeping them.
    pub delete_session: bool,
    /// Deletes the branch of a worker too, after its worktree, while this is still its last commit.
    pub delete_branch: Option<String>,
}

#[tauri::command]
pub async fn session_close(st: St<'_>, id: String, options: CloseOptions) -> AppResult<Option<String>> {
    close_session(st.inner(), &id, options).await
}

/// Ends the agent of a session and takes the session out of the list.
/// Returns the reason when the worktree or the branch was to be deleted and Git could not do it.
pub async fn close_session(st: &Arc<AppState>, id: &str, options: CloseOptions) -> AppResult<Option<String>> {
    let _lifecycle = crate::folder_terminal::LIFECYCLE.lock().await;
    let session = store::session_get(&st.db.lock(), id)?;
    let _session_lock = agent::lock_session_lifecycle(st, &session)?;
    let last_in_worktree = session.worktree && session.side_of.is_none() && !store::session_list(&st.db.lock())?.iter()
        .any(|other| other.id != session.id && other.work_dir == session.work_dir);
    // Everything that can refuse comes before anything is stopped.
    if options.delete_worktree {
        if !last_in_worktree {
            return Err(AppError::new("worktree_in_use", "This folder is the project folder, or another thread works in it."));
        }
        if !options.confirm_dirty {
            require_clean(&session).await?;
        }
    }
    let branch = match &options.delete_branch {
        Some(head) => {
            let project = store::project_get(&st.db.lock(), &session.project_id)?;
            let name = crate::orchestration::worker_branch(&st.db.lock(), id)?;
            git::require_branch_head(Path::new(&project.path), &name, head).await?;
            Some((project.path, name, head))
        }
        None => None,
    };
    // They are about this conversation, so they end with it.
    let side_chats = {
        let db = st.db.lock();
        // Those that the user closed earlier are deleted too.
        if options.delete_session { store::session_all(&db)? } else { store::side_chats(&db)? }
    };
    for chat in side_chats.iter().filter(|chat| chat.side_of.as_deref() == Some(id)) {
        let _chat_lock = agent::lock_session_lifecycle(st, chat)?;
        stop_runtime(st, chat, None, !options.keep_children).await?;
        agent::close_view(st, &chat.id);
        unlist(st, chat, options.delete_session).await?;
    }
    stop_runtime(st, &session, None, !options.keep_children).await?;
    agent::close_view(st, id);
    if last_in_worktree {
        crate::folder_terminal::stop_all(st, &session.work_dir).await?;
    }
    let mut kept = if options.delete_worktree {
        delete_worktree(st, &session, options.confirm_dirty).await.err().map(|error| error.message)
    } else {
        None
    };
    if let (None, Some((repo, name, head))) = (&kept, branch) {
        kept = git::branch_delete(Path::new(&repo), &name, head).await.err().map(|error| error.message);
    }
    unlist(st, &session, options.delete_session).await?;
    st.emit("sessions:changed", json!({"project_id": session.project_id}));
    if session.title.is_some() && !options.delete_session {
        // The messages of a session that was never on view are not in the search index yet.
        let st = st.clone();
        tauri::async_runtime::spawn_blocking(move || agent::backfill_session_index(&st, &session));
    }
    Ok(kept)
}

/// A process that another test starts at the same time can keep the lock of an earlier close for a moment.
#[cfg(test)]
async fn close_when_free(st: &Arc<AppState>, id: &str, options: impl Fn() -> CloseOptions) -> AppResult<Option<String>> {
    loop {
        match close_session(st, id, options()).await {
            Err(error) if error.code == "session_busy" => tokio::time::sleep(std::time::Duration::from_millis(20)).await,
            result => return result,
        }
    }
}

/// Takes a session out of the list, or deletes it. One without a message has nothing to come back to.
async fn unlist(st: &Arc<AppState>, session: &Session, delete: bool) -> AppResult<()> {
    if session.title.is_some() && !delete {
        return store::session_set_listed(&st.db.lock(), &session.id, false);
    }
    if delete {
        // The Dashboard keeps the tokens of its turns, also of those that were never on view.
        let (state, ended) = (st.clone(), session.clone());
        let _ = tauri::async_runtime::spawn_blocking(move || agent::backfill_session_index(&state, &ended)).await;
        // A worker without an agent has not told its coordinator that it ended.
        let dispatch = crate::orchestration::active_dispatch(&st.db.lock(), &session.id)?;
        crate::orchestration::ended_by_user(st, dispatch)?;
    }
    discard_session(st, session).await;
    Ok(())
}

async fn require_clean(session: &Session) -> AppResult<()> {
    let files = git::dirty_files(Path::new(&session.work_dir)).await?;
    if files.is_empty() {
        return Ok(());
    }
    Err(AppError::new("dirty_confirm_required", format!("The worktree has uncommitted changes in {} file(s).", files.len())))
}

async fn delete_worktree(st: &AppState, session: &Session, confirm_dirty: bool) -> AppResult<()> {
    if !confirm_dirty {
        // The agent could still change files until it ended.
        require_clean(session).await?;
    }
    if let Some(branch) = git::current_branch(Path::new(&session.work_dir)).await {
        store::work_dir_set_branch(&st.db.lock(), &session.work_dir, &branch)?;
    }
    let project = store::project_get(&st.db.lock(), &session.project_id)?;
    git::worktree_remove(Path::new(&project.path), Path::new(&session.work_dir), true).await
}

/// The files with uncommitted changes that are lost when the worktree of this session is deleted.
#[tauri::command]
pub async fn worktree_dirty_files(st: St<'_>, id: String) -> AppResult<Vec<String>> {
    let session = store::session_get(&st.db.lock(), &id)?;
    git::dirty_files(Path::new(&session.work_dir)).await
}

/// What is lost with the branch of the worker that has this session. None when the branch is gone.
/// `merged` is the last commit of the merged pull request of the branch.
#[tauri::command]
pub async fn worker_branch_end(st: St<'_>, id: String, merged: Option<String>) -> AppResult<Option<git::BranchEnd>> {
    let session = store::session_get(&st.db.lock(), &id)?;
    let project = store::project_get(&st.db.lock(), &session.project_id)?;
    let branch = crate::orchestration::worker_branch(&st.db.lock(), &id)?;
    // The agent that started the worker takes its commits into the branch of its own folder.
    let dir = crate::orchestration::coordinator(&st.db.lock(), &id)?.filter(|session| !session.folder_missing)
        .map_or(project.path, |session| session.work_dir);
    git::branch_end(Path::new(&dir), &branch, merged.as_deref().filter(|id| crate::worktree_cleanup::is_commit(id))).await
}

#[tauri::command]
pub async fn session_kill(st: St<'_>, id: String) -> AppResult<()> {
    let _lifecycle = crate::folder_terminal::LIFECYCLE.lock().await;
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
    stop_runtime_with(st, session, expected, stop_children, "shutdown").await
}

/// `sleep_if_idle` ends an idle agent that a message starts again: the user did not end it.
pub(crate) async fn stop_runtime_with(
    st: &AppState,
    session: &Session,
    expected: Option<(&str, Option<u64>)>,
    stop_children: bool,
    command: &str,
) -> AppResult<Option<String>> {
    if st.hc.is_none() && session.hc_terminal.is_none() {
        return Ok(None);
    }
    let terms = agent::session_terminals(st, session).await?;
    let Some(owner) = live_session_terminal(&terms)? else { return Ok(None) };
    let hc = st.hc()?;
    let address = &owner.address;
    if expected.is_some_and(|identity| identity != (address.as_str(), owner.created_ms)) {
        return Err(AppError::new("process_changed", "The agent session has restarted. Refresh and try again."));
    }
    let children = stop_children.then(|| TerminalChildren::capture(owner));
    let dispatch = crate::orchestration::active_dispatch(&st.db.lock(), &session.id)?;
    let mut shutdown = json!({"cmd": command});
    if command == "shutdown" {
        shutdown["drain"] = json!(true);
    }
    let shutdown = agent::command(st, &session.id, shutdown).await;
    let asleep = command == "sleep_if_idle";
    if (asleep || command == "shutdown_if_idle") && shutdown.as_ref().is_err_and(|error| error.code != "shutdown_unconfirmed") {
        return shutdown.map(|_| None);
    }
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
            st.emit("status:changed", json!({
                "session_id": session.id, "project_id": session.project_id, "state": "done", "kind": asleep.then_some("asleep"),
            }));
            if !asleep {
                crate::orchestration::ended_by_user(st, dispatch)?;
            }
            if let Some(children) = children {
                children.stop_remaining().await?;
            }
            match shutdown {
                // An agent of another account takes no commands, so ending it through hc is all there is.
                Err(error) if error.code != "provider_other" => return Err(AppError::new("shutdown_unconfirmed", format!(
                    "The agent terminal exited, but task cleanup could not be confirmed. {}", error.message
                ))),
                _ => return Ok(Some(address.clone())),
            }
        };
        if current.address != *address || current.created_ms != owner.created_ms {
            return Err(AppError::new("process_changed", "The agent session restarted while it was stopping."));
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
pub fn session_get(st: St<'_>, id: String) -> AppResult<Session> {
    let session = store::session_get(&st.db.lock(), &id)?;
    Ok(with_completion(&st, session))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::git::BaseRef;

    #[test]
    fn a_listed_session_whose_agent_went_to_sleep_is_asleep() {
        let root = tempfile::tempdir().unwrap();
        let st = AppState::new(Box::new(|_, _| {}), store::open_memory().unwrap(), root.path().join("data"), None, None, Default::default());
        let project = store::project_add(&st.db.lock(), "demo", root.path().to_str().unwrap()).unwrap();
        let session = store::session_insert(&st.db.lock(), &Folder::project(&project), "claude", "ask", Some("Login")).unwrap();
        let dir = st.session_dir(&session.id);
        std::fs::create_dir_all(&dir).unwrap();
        let write = |last: Value| std::fs::write(dir.join("events.ndjson"), [
            json!({"type": "turn_end", "seq": 1, "ts": 100}),
            json!({"type": "status", "seq": 2, "state": "idle", "kind": "turn_complete"}),
            last,
        ].map(|event| event.to_string()).join("\n")).unwrap();
        let read = || with_completion(&st, store::session_get(&st.db.lock(), &session.id).unwrap());
        store::session_set_status(&st.db.lock(), &session.id, "done").unwrap();

        write(json!({"type": "status", "seq": 3, "state": "done", "kind": "asleep"}));
        let asleep = read();
        assert!(asleep.asleep);
        // The unread mark of a sleeping session goes by its last turn, like an idle one.
        assert_eq!(asleep.completion_seq, Some(1));

        store::session_set_listed(&st.db.lock(), &session.id, false).unwrap();
        assert!(!read().asleep, "a settled session is not asleep");
        store::session_set_listed(&st.db.lock(), &session.id, true).unwrap();

        write(json!({"type": "status", "seq": 3, "state": "done", "kind": null}));
        assert!(!read().asleep, "a stopped session is not asleep");
    }

    #[test]
    fn a_session_whose_turn_is_over_waits_for_its_background_commands() {
        let root = tempfile::tempdir().unwrap();
        let st = AppState::new(Box::new(|_, _| {}), store::open_memory().unwrap(), root.path().join("data"), None, None, Default::default());
        let project = store::project_add(&st.db.lock(), "demo", root.path().to_str().unwrap()).unwrap();
        let session = store::session_insert(&st.db.lock(), &Folder::project(&project), "claude", "ask", None).unwrap();
        let dir = st.session_dir(&session.id);
        std::fs::create_dir_all(&dir).unwrap();
        let waiting = json!({"type": "status", "seq": 1, "ts": 10, "state": "working", "kind": "turn_complete", "waiting": true});
        let works = json!({"type": "status", "seq": 2, "ts": 20, "state": "working", "kind": null});
        for (status, events, expected) in [
            ("working", vec![&waiting], (true, Some(10))),
            ("working", vec![&waiting, &works], (false, Some(20))),
            ("idle", vec![&waiting], (false, None)),
        ] {
            store::session_set_status(&st.db.lock(), &session.id, status).unwrap();
            std::fs::write(dir.join("events.ndjson"), events.iter().map(|event| event.to_string()).collect::<Vec<_>>().join("\n")).unwrap();
            let read = with_completion(&st, store::session_get(&st.db.lock(), &session.id).unwrap());
            assert_eq!((read.waiting, read.working_since), expected);
        }
    }

    #[tokio::test]
    async fn a_sleeping_session_opens_from_its_log_without_looking_for_its_agent() {
        let root = tempfile::tempdir().unwrap();
        let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
        let emit = Box::new(move |name: &str, payload| { let _ = tx.send((name.to_owned(), payload)); });
        // Without hc, a view that looks for the agent ends with an error.
        let st = Arc::new(AppState::new(emit, store::open_memory().unwrap(), root.path().join("data"), None, None, Default::default()));
        let project = store::project_add(&st.db.lock(), "demo", root.path().to_str().unwrap()).unwrap();
        let session = store::session_insert(&st.db.lock(), &Folder::project(&project), "claude", "ask", Some("Login")).unwrap();
        let dir = st.session_dir(&session.id);
        std::fs::create_dir_all(&dir).unwrap();
        store::session_set_status(&st.db.lock(), &session.id, "done").unwrap();
        for (kind, fails) in [(json!("asleep"), false), (Value::Null, true)] {
            std::fs::write(dir.join("events.ndjson"), json!({"type": "status", "seq": 1, "ts": 1, "state": "done", "kind": kind}).to_string()).unwrap();
            open_session(&st, session.id.clone()).unwrap();
            let mut read = 0;
            let closed = loop {
                let (name, payload) = tokio::time::timeout(std::time::Duration::from_secs(10), rx.recv()).await.unwrap().unwrap();
                if name != "session:events" {
                    continue;
                }
                read += payload["events"].as_array().unwrap().len();
                if let Some(token) = payload["delivery_id"].as_str() {
                    agent::ack_events(&st, &session.id, token, 1);
                }
                if payload["closed"] == true {
                    break payload;
                }
            };
            assert_eq!((read, closed["error"].is_null()), (1, !fails), "{closed}");
        }
    }

    #[test]
    fn a_message_lists_a_closed_session_again() {
        let events: Arc<parking_lot::Mutex<Vec<(String, Value)>>> = Arc::default();
        let sent = events.clone();
        let emitter = Box::new(move |name: &str, payload| sent.lock().push((name.into(), payload)));
        let root = tempfile::tempdir().unwrap();
        let st = AppState::new(emitter, store::open_memory().unwrap(), root.path().join("data"), None, None, Default::default());
        let project = store::project_add(&st.db.lock(), "demo", root.path().to_str().unwrap()).unwrap();
        let session = store::session_insert(&st.db.lock(), &Folder::project(&project), "claude", "ask", Some("Login")).unwrap();
        assert!(session.listed);
        store::session_set_listed(&st.db.lock(), &session.id, false).unwrap();
        assert!(store::session_list(&st.db.lock()).unwrap().is_empty());

        record_prompt_activity(&st, &session.id, "Continue").unwrap();
        assert_eq!(store::session_list(&st.db.lock()).unwrap()[0].id, session.id);
        assert_eq!(*events.lock(), [("sessions:changed".into(), json!({"project_id": project.id}))]);
    }

    #[test]
    fn the_first_message_names_a_session_until_its_agent_or_the_user_does() {
        let root = tempfile::tempdir().unwrap();
        let st = AppState::new(Box::new(|_, _| {}), store::open_memory().unwrap(), root.path().join("data"), None, None, Default::default());
        let project = store::project_add(&st.db.lock(), "demo", root.path().to_str().unwrap()).unwrap();
        let session = |title| store::session_insert(&st.db.lock(), &Folder::project(&project), "claude", "ask", title).unwrap().id;
        let title = |id: &str| store::session_get(&st.db.lock(), id).unwrap().title.unwrap();
        let prompt = |id: &str, text: &str| {
            record_prompt_activity(&st, id, text).unwrap();
            title(id)
        };
        let agent_title = |id: &str| {
            store::session_set_agent_title(&st.db.lock(), id, "Login redirect").unwrap();
            title(id)
        };

        let short = session(None);
        assert_eq!(prompt(&short, " Fix the login\n\nafter sign-out "), "Fix the login after sign-out");
        assert_eq!(prompt(&short, "Now add a test"), "Fix the login after sign-out");
        assert_eq!(agent_title(&short), "Login redirect");
        assert_eq!(prompt(&session(None), &"đăng nhập ".repeat(20)).chars().count(), 80);
        assert_eq!(prompt(&session(None), ""), "Attachment");
        assert_eq!(prompt(&session(None), "<citations>\n[]\n</citations>"), "Cited passage");

        let renamed = session(None);
        prompt(&renamed, "Fix the login");
        store::session_set_title(&st.db.lock(), &renamed, "Fix the login", false).unwrap();
        assert_eq!(agent_title(&renamed), "Fix the login");
        let named = session(Some("Review"));
        assert_eq!(prompt(&named, "Look at the diff"), "Review");
        assert_eq!(agent_title(&named), "Review");
    }

    #[test]
    fn the_claude_thread_that_a_session_left_follows_it_to_another_folder() {
        let root = tempfile::tempdir().unwrap();
        let st = AppState::new(Box::new(|_, _| {}), store::open_memory().unwrap(), root.path().join("data"), None, None, Default::default());
        let project = store::project_add(&st.db.lock(), "demo", root.path().to_str().unwrap()).unwrap();
        let transcripts = root.path().join("projects");
        let id = "01234567-89ab-cdef-0123-456789abcdef";
        let session = {
            let db = st.db.lock();
            let session = store::session_insert(&db, &Folder::project(&project), "claude", "ask", Some("Login")).unwrap();
            assert!(require_forkable(&session).is_ok());
            store::session_set_field(&db, &session.id, "engine_session_id", Some(id)).unwrap();
            let session = store::session_get(&db, &session.id).unwrap();
            store::session_switch_agent(&db, &session, "codex", None, None, 4).unwrap()
        };
        let find = || tauri::async_runtime::block_on(earlier_thread(&st, &session, "claude", Some(&transcripts)));
        assert_eq!(find(), None, "the transcript is gone");

        let old = transcripts.join("-deleted-worktree");
        std::fs::create_dir_all(&old).unwrap();
        std::fs::write(old.join(format!("{id}.jsonl")), "conversation").unwrap();
        assert_eq!(find().as_deref(), Some(id));
        let moved = transcripts.join(crate::claude_history::directory_name(&session.work_dir)).join(format!("{id}.jsonl"));
        assert_eq!(std::fs::read_to_string(moved).unwrap(), "conversation");
        assert_eq!(tauri::async_runtime::block_on(earlier_thread(&st, &session, "echo", None)), None);

        store::session_set_field(&st.db.lock(), &session.id, "engine_session_id", Some("codex-thread")).unwrap();
        let there = store::session_get(&st.db.lock(), &session.id).unwrap();
        let back = store::session_switch_agent(&st.db.lock(), &there, "claude", Some(id), None, 9).unwrap();
        assert!(require_forkable(&back).unwrap_err().message.contains("changed its agent"));
    }

    #[test]
    fn a_session_without_its_folder_moves_to_the_project_folder_with_its_transcript() {
        let root = tempfile::tempdir().unwrap();
        let root = root.path().canonicalize().unwrap();
        let st = AppState::new(Box::new(|_, _| {}), store::open_memory().unwrap(), root.join("data"), None, None, Default::default());
        let repo = root.join("repo.v1");
        std::fs::create_dir(&repo).unwrap();
        let gone = root.join("worktree").to_str().unwrap().to_owned();
        let transcripts = root.join("projects");
        let id = "01234567-89ab-cdef-0123-456789abcdef";
        let old = transcripts.join(crate::claude_history::directory_name(&gone));
        std::fs::create_dir_all(&old).unwrap();
        std::fs::write(old.join(format!("{id}.jsonl")), "conversation").unwrap();

        let project = store::project_add(&st.db.lock(), "demo", repo.to_str().unwrap()).unwrap();
        let folder = Folder { project_id: project.id.clone(), work_dir: gone, worktree: true, branch: Some("feature/login".into()) };
        let session = {
            let db = st.db.lock();
            let session = store::session_insert(&db, &folder, "claude", "ask", Some("Login")).unwrap();
            store::session_set_field(&db, &session.id, "engine_session_id", Some(id)).unwrap();
            store::session_get(&db, &session.id).unwrap()
        };
        assert!(session.folder_missing);

        let moved = move_to_project_folder(&st, &session, Some(&transcripts)).unwrap();
        assert_eq!((moved.id.as_str(), moved.folder()), (session.id.as_str(), Folder::project(&project)));
        assert!(!moved.folder_missing);
        let copy = transcripts.join(crate::claude_history::directory_name(&project.path)).join(format!("{id}.jsonl"));
        assert_eq!(std::fs::read_to_string(&copy).unwrap(), "conversation");
        // The transcript of the project folder can be longer by now.
        std::fs::write(&copy, "continued").unwrap();
        move_to_project_folder(&st, &session, Some(&transcripts)).unwrap();
        assert_eq!(std::fs::read_to_string(&copy).unwrap(), "continued");

        std::fs::remove_dir(&repo).unwrap();
        assert_eq!(move_to_project_folder(&st, &session, Some(&transcripts)).unwrap_err().code, "work_dir_missing");
    }

    #[tokio::test]
    async fn each_place_leads_to_a_folder_of_the_project() {
        let root = tempfile::tempdir().unwrap();
        let root = root.path().canonicalize().unwrap();
        let repo = root.join("repo");
        std::fs::create_dir(&repo).unwrap();
        for args in [&["init", "-b", "main"][..], &["config", "user.name", "Test"], &["config", "user.email", "test@example.com"]] {
            git::git(&repo, args).await.unwrap();
        }
        let commit = |message: &'static str| {
            let repo = repo.clone();
            async move {
                git::git(&repo, &["commit", "--allow-empty", "-m", message]).await.unwrap();
                git::git(&repo, &["rev-parse", "HEAD"]).await.unwrap().trim().to_owned()
            }
        };
        let main = commit("main").await;
        git::git(&repo, &["switch", "-c", "topic"]).await.unwrap();
        let topic = commit("topic").await;
        let release = commit("release").await;
        git::git(&repo, &["update-ref", "refs/remotes/origin/release", &release]).await.unwrap();
        git::git(&repo, &["reset", "--hard", &topic]).await.unwrap();
        git::git(&repo, &["switch", "main"]).await.unwrap();
        let detached = root.join("detached");
        git::git(&repo, &["worktree", "add", "--detach", detached.to_str().unwrap(), &topic]).await.unwrap();

        let st = AppState::new(Box::new(|_, _| {}), store::open_memory().unwrap(), root.join("data"), None, None, Default::default());
        let project = store::project_add(&st.db.lock(), "repo", repo.to_str().unwrap()).unwrap();
        let start = Start::new(&st, None);
        let prepare = |place| prepare_folder(&st, &project, "echo", place, &start);
        let head = |folder: &Folder| {
            let dir = folder.work_dir.clone();
            async move { git::git(Path::new(&dir), &["rev-parse", "HEAD"]).await.unwrap().trim().to_owned() }
        };

        let kept = |folder| Prepared { folder, new_worktree: false, new_branch: false };
        assert_eq!(prepare(Place::Project).await.unwrap(), kept(Folder::project(&project)));
        let new = |branch: &str, base: Option<&str>| Place::NewBranch { branch: branch.into(), base_branch: base.map(str::to_owned) };
        let from = |branch: &str, base_ref| Place::NewBranchFromRef { branch: branch.into(), base_ref };
        for (place, branch, commit) in [
            (new("feature/login", None), "feature/login", &main),
            (new("feature/topic", Some("topic")), "feature/topic", &topic),
            (from("feature/release", BaseRef::Remote { name: "origin/release".into() }), "feature/release", &release),
            (from("feature/commit", BaseRef::Commit { sha: topic.clone() }), "feature/commit", &topic),
            // The slug of the first branch is taken, and this one has none.
            (new("feature-login", None), "feature-login", &main),
            (new("λ", None), "λ", &main),
            (Place::Branch { branch: "topic".into() }, "topic", &topic),
        ] {
            let existing = matches!(place, Place::Branch { .. });
            let Prepared { folder, new_worktree, new_branch } = prepare(place).await.unwrap();
            assert!(new_worktree && folder.worktree, "{branch}");
            assert_eq!(new_branch, !existing, "{branch}");
            assert_eq!(folder.branch.as_deref(), Some(branch));
            assert_eq!(&head(&folder).await, commit, "{branch}");
            assert_eq!(std::fs::canonicalize(&folder.work_dir).unwrap().to_str(), Some(folder.work_dir.as_str()));
            // The worktree exists now, so another session can use it.
            assert_eq!(prepare(Place::Worktree { path: folder.work_dir.clone() }).await.unwrap(), kept(folder));
        }
        let Prepared { folder, .. } = prepare(Place::Worktree { path: detached.to_str().unwrap().into() }).await.unwrap();
        assert_eq!((folder.work_dir.as_str(), folder.branch), (detached.to_str().unwrap(), None));

        let outside = root.join("outside");
        std::fs::create_dir(&outside).unwrap();
        for (place, code) in [
            (new("feature/login", None), "branch_exists"),
            (new("other", Some("missing")), "base_not_found"),
            (Place::Branch { branch: "topic".into() }, "branch_checked_out"),
            (Place::Branch { branch: "missing".into() }, "branch_unavailable"),
            (Place::Worktree { path: outside.to_str().unwrap().into() }, "worktree_unavailable"),
            (Place::Worktree { path: root.join("gone").to_str().unwrap().into() }, "worktree_unavailable"),
            // The project folder has a place of its own.
            (Place::Worktree { path: project.path.clone() }, "worktree_unavailable"),
        ] {
            assert_eq!(prepare(place).await.unwrap_err().code, code);
        }
        // A session of a worktree that is gone keeps its path.
        let gone = root.join(".herdsman-worktrees/repo/fix-old").to_str().unwrap().to_owned();
        let stored = Folder { project_id: project.id.clone(), work_dir: gone.clone(), worktree: true, branch: None };
        store::session_insert(&st.db.lock(), &stored, "echo", "ask", None).unwrap();
        assert_ne!(prepare(new("fix/old", None)).await.unwrap().folder.work_dir, gone);
        let plain = store::project_add(&st.db.lock(), "plain", outside.to_str().unwrap()).unwrap();
        assert_eq!(prepare_folder(&st, &plain, "echo", new("feature", None), &start).await.unwrap_err().code, "not_a_repo");
        assert!(prepare_folder(&st, &plain, "echo", Place::Project, &start).await.is_ok());
    }
}

#[cfg(test)]
mod start_tests {
    use super::*;
    use std::time::Duration;

    struct Repo {
        _root: tempfile::TempDir,
        st: Arc<AppState>,
        project: Project,
        told: Arc<parking_lot::Mutex<Vec<String>>>,
    }

    impl Repo {
        async fn new() -> Self {
            let root = tempfile::tempdir().unwrap();
            let dir = root.path().canonicalize().unwrap();
            std::fs::create_dir(dir.join("repo")).unwrap();
            let told = Arc::<parking_lot::Mutex<Vec<String>>>::default();
            let log = told.clone();
            let st = Arc::new(AppState::new(
                Box::new(move |event, payload| if event == "session:starting" {
                    assert_eq!(payload["id"], "chat");
                    log.lock().push(["step", "state", "detail"].map(|key| payload[key].as_str().unwrap()).join(" "));
                }),
                store::open_memory().unwrap(), dir.join("data"), None, None, Default::default(),
            ));
            std::fs::create_dir(dir.join("data")).unwrap();
            let project = store::project_add(&st.db.lock(), "repo", dir.join("repo").to_str().unwrap()).unwrap();
            let repo = Self { _root: root, st, project, told };
            for args in [
                &["init", "-qb", "main"][..], &["config", "user.name", "Test"], &["config", "user.email", "test@example.com"],
                &["commit", "-q", "--allow-empty", "-m", "Initial"], &["update-ref", "refs/remotes/origin/main", "HEAD"],
            ] {
                repo.git(args).await;
            }
            repo
        }

        async fn git(&self, args: &[&str]) -> String {
            git::git(Path::new(&self.project.path), args).await.unwrap()
        }

        async fn create(&self, words: &str) -> AppResult<Session> {
            // Without text there is nothing to ask Haiku.
            let place = Place::NamedBranch { message: " ".into(), words: words.into(), base_ref: None };
            create_session(&self.st, &self.project.id, place, "echo", None, None, Some("chat".into())).await
        }

        async fn assert_nothing_left(&self) {
            assert_eq!(self.git(&["worktree", "list"]).await.lines().count(), 1);
            assert_eq!(self.git(&["branch", "--format=%(refname:short)"]).await, "main\n");
            assert!(store::session_all(&self.st.db.lock()).unwrap().is_empty());
            assert!(self.st.starts.lock().is_empty());
        }
    }

    #[tokio::test]
    async fn a_worker_is_deleted_with_its_worktree_and_branch_but_its_result_stays() {
        let repo = Repo::new().await;
        let st = &repo.st;
        let path = Path::new(&repo.project.path).with_file_name("worker");
        git::worktree_add(Path::new(&repo.project.path), &path, "worker/one", "main").await.unwrap();
        std::fs::write(path.join("new.txt"), "new").unwrap();
        let folder = Folder { project_id: repo.project.id.clone(), work_dir: path.to_str().unwrap().into(), worktree: true, branch: Some("worker/one".into()) };
        let (lead, worker) = {
            let db = st.db.lock();
            let lead = store::session_insert(&db, &Folder::project(&repo.project), "echo", "ask", Some("Lead")).unwrap();
            let worker = store::session_insert(&db, &folder, "echo", "ask", Some("Work")).unwrap();
            db.execute(
                "INSERT INTO worker_dispatches (id, coordinator_session_id, request_id, worker_session_id, title, spec, engine, branch, state, result, created_at, finished_at)
                 VALUES ('d1', ?1, 'r1', ?2, 'Work', 'Do it.', 'claude', 'worker/one', 'succeeded', 'Done.', 1, 2)",
                [&lead.id, &worker.id],
            ).unwrap();
            (lead, worker)
        };
        let head = repo.git(&["rev-parse", "worker/one"]).await.trim().to_owned();
        let close = |id: String, delete: bool, confirm_dirty: bool, head: String| async move {
            close_when_free(st, &id, || CloseOptions {
                delete_session: delete, delete_worktree: delete, confirm_dirty, delete_branch: Some(head.clone()), ..Default::default()
            }).await
        };
        // Nothing is touched when there is more to lose than the user was told.
        assert_eq!(close(worker.id.clone(), true, false, head.clone()).await.unwrap_err().code, "dirty_confirm_required");
        assert_eq!(close(worker.id.clone(), true, true, "older".into()).await.unwrap_err().code, "branch_changed");
        // Only the branch of a worker can go this way.
        assert_eq!(close(lead.id.clone(), false, false, head.clone()).await.unwrap_err().code, "not_found");
        assert!(path.join("new.txt").exists());

        assert_eq!(close(worker.id.clone(), true, true, head).await.unwrap(), None);
        assert!(!path.exists());
        assert_eq!(repo.git(&["branch", "--format=%(refname:short)"]).await, "main\n");
        assert_eq!(store::session_get(&st.db.lock(), &worker.id).unwrap_err().code, "not_found");
        // The conversation of the thread that started it still tells the result.
        let left: (Option<String>, String) = st.db.lock()
            .query_row("SELECT worker_session_id, result FROM worker_dispatches", [], |row| Ok((row.get(0)?, row.get(1)?))).unwrap();
        assert_eq!(left, (None, "Done.".into()));
    }

    #[tokio::test]
    async fn a_start_tells_its_steps_and_leaves_nothing_behind_when_it_fails() {
        let repo = Repo::new().await;
        repo.git(&["remote", "add", "origin", "/missing"]).await;
        // hc is missing, so the agent cannot start.
        assert_eq!(repo.create("sua loi").await.unwrap_err().code, "hc_missing");
        let mut told = std::mem::take(&mut *repo.told.lock());
        // The name and the fetch run at the same time.
        told[..4].sort();
        assert_eq!(told, [
            "fetch running origin/main",
            "fetch warning Could not fetch origin/main, so the branch starts from its last known commit.",
            "name running ",
            "name warning Haiku could not name the branch, so it is called sua-loi. The message has no text.",
            "worktree running sua-loi", "worktree done sua-loi", "agent running ",
        ]);
        repo.assert_nothing_left().await;
    }

    #[tokio::test]
    async fn a_claude_provider_that_is_on_names_the_branch_with_its_settings() {
        use std::os::unix::fs::PermissionsExt;

        async fn set(st: &AppState, id: &str, change: Value) {
            crate::providers::change(st, id, change.as_object().unwrap().clone()).await.unwrap();
        }
        async fn named(repo: &Repo, provider: &str, told: &str) {
            let place = Place::NamedBranch { message: "Fix the login".into(), words: "sua loi".into(), base_ref: None };
            let error = create_session(&repo.st, &repo.project.id, place, provider, None, None, Some("chat".into())).await.unwrap_err();
            assert_eq!(error.code, "hc_missing");
            let steps = std::mem::take(&mut *repo.told.lock());
            assert!(steps.iter().any(|step| step == told), "{steps:?}");
        }
        let repo = Repo::new().await;
        let root = Path::new(&repo.project.path).parent().unwrap().to_owned();
        // Stand-ins for Claude that write down how they ran.
        let claude = |name: &str| {
            let path = root.join(name);
            std::fs::write(&path, format!("#!/bin/sh\nenv > \"$0.env\"\necho \"$*\" > \"$0.args\"\ncat > /dev/null\necho fix/{name}-login\n")).unwrap();
            std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o700)).unwrap();
            path
        };
        set(&repo.st, "claude", json!({"binary": claude("default")})).await;
        let home = root.join("account");
        let personal = crate::providers::add(&repo.st.db.lock(), "claude", "Personal", None, home.to_str()).unwrap().id;
        let own = json!({"binary": claude("personal"), "args": ["--own"], "env": [{"name": "REGION", "value": "eu", "secret": false}]});
        set(&repo.st, &personal, own).await;

        // The provider of the session names it, else the first Claude provider that is on.
        named(&repo, &personal, "name done fix/personal-login").await;
        named(&repo, "echo", "name done fix/default-login").await;
        let env = std::fs::read_to_string(root.join("personal.env")).unwrap();
        assert!(env.lines().any(|line| line == format!("CLAUDE_CONFIG_DIR={}", home.display())), "{env}");
        assert!(env.lines().any(|line| line == "REGION=eu"), "{env}");
        let args = std::fs::read_to_string(root.join("personal.args")).unwrap();
        assert!(args.contains("--model haiku") && !args.contains("--own"), "{args}");

        for id in ["claude", &personal] {
            set(&repo.st, id, json!({"enabled": false})).await;
        }
        named(&repo, "echo", "name warning Haiku could not name the branch, so it is called sua-loi. No Claude provider is on.").await;
        repo.assert_nothing_left().await;
    }

    #[tokio::test]
    async fn a_provider_that_cannot_start_leaves_nothing_behind() {
        let repo = Repo::new().await;
        let home = Path::new(&repo.project.path).with_file_name("personal");
        let personal = crate::providers::add(&repo.st.db.lock(), "claude", "Personal", None, home.to_str()).unwrap().id;
        crate::providers::remove(&repo.st, &personal).await.unwrap();
        let off = json!({"enabled": false}).as_object().unwrap().clone();
        crate::providers::change(&repo.st, "codex", off).await.unwrap();
        for (provider, code) in [("unknown", "provider_unknown"), ("codex", "provider_off"), (personal.as_str(), "provider_removed")] {
            let place = Place::NewBranch { branch: "topic".into(), base_branch: None };
            let error = create_session(&repo.st, &repo.project.id, place, provider, None, None, None).await.unwrap_err();
            assert_eq!(error.code, code, "{error}");
        }
        repo.assert_nothing_left().await;
    }

    #[tokio::test]
    async fn a_worktree_that_git_cannot_finish_leaves_nothing_behind() {
        use std::os::unix::fs::PermissionsExt;

        let repo = Repo::new().await;
        repo.git(&["update-ref", "-d", "refs/remotes/origin/main"]).await;
        let hook = Path::new(&repo.project.path).join(".git/hooks/post-checkout");
        std::fs::create_dir_all(hook.parent().unwrap()).unwrap();
        std::fs::write(&hook, "#!/bin/sh\nexit 1\n").unwrap();
        std::fs::set_permissions(&hook, std::fs::Permissions::from_mode(0o700)).unwrap();
        assert_eq!(repo.create("sua loi").await.unwrap_err().code, "worktree_failed");
        repo.assert_nothing_left().await;

        // An existing branch stays, also when the disk does not tell the names apart.
        repo.git(&["branch", "topic"]).await;
        for place in [
            Place::Branch { branch: "topic".into() },
            Place::NewBranch { branch: "Topic".into(), base_branch: None },
        ] {
            assert!(create_session(&repo.st, &repo.project.id, place, "echo", None, None, None).await.is_err());
            assert_eq!(repo.git(&["worktree", "list"]).await.lines().count(), 1);
            assert_eq!(repo.git(&["branch", "--format=%(refname:short)"]).await, "main\ntopic\n");
        }
    }

    #[tokio::test]
    async fn the_user_can_cancel_a_start_until_its_agent_starts() {
        let repo = Repo::new().await;
        // A remote that never answers.
        repo.git(&["remote", "add", "origin", "ext::sleep 60"]).await;
        repo.git(&["config", "protocol.ext.allow", "always"]).await;
        let started = std::time::Instant::now();
        let (created, ()) = tokio::join!(repo.create("sua loi"), async {
            while repo.told.lock().iter().all(|step| !step.starts_with("fetch")) {
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
            assert!(repo.st.starts.lock()["chat"].send(true).is_ok());
        });
        assert_eq!(created.unwrap_err().code, "cancelled");
        assert!(started.elapsed() < Duration::from_secs(10));
        repo.assert_nothing_left().await;

        // Cancelled after the worktree was made, while another start holds the lock.
        repo.git(&["remote", "remove", "origin"]).await;
        repo.git(&["update-ref", "-d", "refs/remotes/origin/main"]).await;
        repo.told.lock().clear();
        let lifecycle = crate::folder_terminal::LIFECYCLE.lock().await;
        let (created, ()) = tokio::join!(repo.create("sua loi"), async {
            while !repo.told.lock().iter().any(|step| step == "worktree done sua-loi") {
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
            assert!(repo.st.starts.lock()["chat"].send(true).is_ok());
            drop(lifecycle);
        });
        assert_eq!(created.unwrap_err().code, "cancelled");
        assert!(repo.told.lock().iter().all(|step| !step.starts_with("agent") && !step.starts_with("fetch")));
        repo.assert_nothing_left().await;
    }
}

#[cfg(test)]
mod restore_tests {
    use super::*;

    #[tokio::test]
    async fn a_deleted_worktree_is_made_again_only_from_a_branch_that_is_free() {
        let root = tempfile::tempdir().unwrap();
        let root = root.path().canonicalize().unwrap();
        let repo = root.join("repo");
        std::fs::create_dir(&repo).unwrap();
        let run = |args: &'static [&'static str]| {
            let repo = repo.clone();
            async move { git::git(&repo, args).await.unwrap() }
        };
        run(&["init", "-qb", "main"]).await;
        run(&["-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-q", "--allow-empty", "-m", "Initial"]).await;
        let st = AppState::new(Box::new(|_, _| {}), store::open_memory().unwrap(), root.join("data"), None, None, Default::default());
        let project = store::project_add(&st.db.lock(), "repo", repo.to_str().unwrap()).unwrap();
        let session = |path: &Path, branch: Option<&str>| {
            let folder = Folder {
                project_id: project.id.clone(), work_dir: path.to_str().unwrap().into(), worktree: true, branch: branch.map(str::to_owned),
            };
            store::session_insert(&st.db.lock(), &folder, "echo", "ask", None).unwrap()
        };
        let path = root.join(".herdsman-worktrees/repo/login");
        let login = session(&path, Some("login"));
        assert!(restore_worktree(&st, &login).await.unwrap().is_none(), "the branch is gone");
        run(&["branch", "login"]).await;
        assert!(restore_worktree(&st, &session(&path, None)).await.unwrap().is_none(), "it had no branch");
        assert!(restore_worktree(&st, &session(&root.join("own"), Some("login"))).await.unwrap().is_none(), "the user made it");
        run(&["switch", "-q", "login"]).await;
        assert!(restore_worktree(&st, &login).await.unwrap().is_none(), "the project folder has the branch");
        run(&["switch", "-q", "main"]).await;
        run(&["worktree", "add", "-q", "../elsewhere", "login"]).await;
        assert!(restore_worktree(&st, &login).await.unwrap().is_none(), "another worktree has the branch");
        std::fs::remove_dir_all(root.join("elsewhere")).unwrap();
        assert!(restore_worktree(&st, &login).await.unwrap().is_none(), "Git keeps the branch for a worktree that can come back");
        run(&["worktree", "prune"]).await;

        // The user was told that the worktree is made again, so the session does not go on elsewhere when that fails.
        std::fs::create_dir_all(path.parent().unwrap().parent().unwrap()).unwrap();
        std::fs::write(path.parent().unwrap(), "").unwrap();
        assert!(restore_worktree(&st, &login).await.unwrap_err().message.starts_with("Could not make the worktree of login again."));
        std::fs::remove_file(path.parent().unwrap()).unwrap();

        // Deleted by hand, so Git still knows it.
        for _ in 0..2 {
            let restored = restore_worktree(&st, &login).await.unwrap().unwrap();
            assert_eq!((restored.work_dir.as_str(), restored.folder_missing), (path.to_str().unwrap(), false));
            assert_eq!(git::current_branch(&path).await.as_deref(), Some("login"));
            assert!(restore_worktree(&st, &restored).await.unwrap().is_none(), "it is there");
            std::fs::remove_dir_all(&path).unwrap();
        }
    }
}

#[cfg(test)]
mod side_chat_tests {
    use super::*;
    use std::path::PathBuf;

    const THREAD: &str = "00000000-89ab-cdef-0123-456789abcdef";

    struct Beside {
        _root: tempfile::TempDir,
        st: Arc<AppState>,
        session: Session,
        transcripts: PathBuf,
    }

    impl Beside {
        fn new() -> Self {
            let root = tempfile::tempdir().unwrap();
            let dir = root.path().canonicalize().unwrap();
            let st = Arc::new(AppState::new(Box::new(|_, _| {}), store::open_memory().unwrap(), dir.join("data"), None, None, Default::default()));
            let session = {
                let db = st.db.lock();
                // An account of its own, because the first one is that of the user.
                let account = crate::providers::add(&db, "claude", "Personal", None, dir.join("personal").to_str()).unwrap().id;
                let project = store::project_add(&db, "demo", dir.to_str().unwrap()).unwrap();
                let session = store::session_insert(&db, &Folder::project(&project), &account, "ask", Some("Login")).unwrap();
                store::session_set_reasoning_effort(&db, &session.id, Some("high"), None, None, false).unwrap();
                store::session_set_field(&db, &session.id, "engine_session_id", Some(THREAD)).unwrap();
                store::session_get(&db, &session.id).unwrap()
            };
            let transcripts = dir.join("personal/projects/-demo");
            std::fs::create_dir_all(&transcripts).unwrap();
            std::fs::create_dir_all(st.session_dir(&session.id)).unwrap();
            let beside = Self { _root: root, st, session, transcripts };
            std::fs::write(beside.transcript(THREAD), "conversation").unwrap();
            beside
        }

        fn transcript(&self, thread: &str) -> PathBuf {
            self.transcripts.join(format!("{thread}.jsonl"))
        }

        /// What follows on the answer of Claude Code, which has written its copy by then.
        async fn open(&self, n: u8, metadata: &Value) -> Session {
            let copy = format!("0000000{n}-89ab-cdef-0123-456789abcdef");
            std::fs::write(self.transcript(&copy), "conversation").unwrap();
            save_side_chat(&self.st, &self.session, &copy, metadata).await.unwrap()
        }

        fn ask(&self, chat: &Session, text: &str) -> Session {
            record_prompt_activity(&self.st, &chat.id, text).unwrap();
            self.find(chat).unwrap()
        }

        fn find(&self, session: &Session) -> AppResult<Session> {
            store::session_get(&self.st.db.lock(), &session.id)
        }

        fn ids(&self, list: fn(&rusqlite::Connection) -> AppResult<Vec<Session>>) -> Vec<String> {
            list(&self.st.db.lock()).unwrap().into_iter().map(|session| session.id).collect()
        }

        async fn close(&self, session: &Session) {
            close_session(&self.st, &session.id, CloseOptions::default()).await.unwrap();
        }
    }

    #[tokio::test]
    async fn a_side_chat_starts_asleep_with_the_settings_of_its_session() {
        let beside = Beside::new();
        let st = &beside.st;
        std::fs::write(st.session_dir(&beside.session.id).join("mcp-selection.json"), "[\"search\"]").unwrap();
        // The user has just changed the mode, which the database does not have yet.
        let metadata = json!({"engine_session_id": THREAD, "permission_mode": "accept_edits", "model": "claude-big", "fast_mode": true});
        let chat = beside.open(1, &metadata).await;

        assert_eq!((chat.side_of.as_ref(), chat.folder(), &chat.provider_id), (Some(&beside.session.id), beside.session.folder(), &beside.session.provider_id));
        assert_eq!((chat.permission_mode.as_str(), chat.model.as_deref(), chat.reasoning_effort.as_deref()), ("accept_edits", Some("claude-big"), Some("high")));
        assert_eq!((chat.title.as_deref(), chat.asleep, chat.status.as_str()), (None, true, "done"));
        assert_eq!((beside.ids(store::session_list), beside.ids(store::side_chats)), (vec![beside.session.id.clone()], vec![chat.id.clone()]));
        let dir = st.session_dir(&chat.id);
        assert_eq!(std::fs::read_to_string(dir.join("mcp-selection.json")).unwrap(), "[\"search\"]");
        assert_eq!(crate::session_metadata::stored(&dir).unwrap().unwrap(), json!({
            "engine_session_id": chat.engine_session_id, "permission_mode": "accept_edits", "model": "claude-big", "fast_mode": true,
        }));

        let asked = beside.ask(&chat, "Which config?\n\n<citations>\nThe user cited these passages.\n[]\n</citations>");
        assert_eq!(asked.title.as_deref(), Some("Which config?"));
        assert_eq!(switch_agent(st, &chat.id, "echo", None).await.unwrap_err().code, "side_chat_agent");
        let hit = store::search(&st.db.lock(), "config", None, 5).unwrap().remove(0);
        assert_eq!((hit.session_id, hit.side_chat), (chat.id, true));
    }

    #[tokio::test]
    async fn only_a_conversation_with_claude_has_side_chats() {
        let beside = Beside::new();
        let source = |session: &Session, metadata: Value| side_chat_source(session, &metadata).map_err(|error| error.code);
        assert_eq!(source(&beside.session, Value::Null).as_deref(), Ok(THREAD));
        // The agent goes on in another thread after an edit.
        assert_eq!(source(&beside.session, json!({"engine_session_id": "next"})).as_deref(), Ok("next"));
        let chat = beside.open(1, &Value::Null).await;
        assert_eq!(source(&chat, Value::Null), Err("unsupported".into()));
        for (change, code) in [
            (Session { engine: "codex".into(), ..beside.session.clone() }, "unsupported"),
            (Session { engine_session_id: None, ..beside.session.clone() }, "no_conversation"),
            (Session { folder_missing: true, ..beside.session.clone() }, "work_dir_missing"),
        ] {
            assert_eq!(source(&change, Value::Null), Err(code.into()));
        }
    }

    #[tokio::test]
    async fn a_deleted_session_goes_with_its_side_chats_and_keeps_its_transcript_and_usage() {
        let beside = Beside::new();
        let st = &beside.st;
        let other = store::session_insert(&st.db.lock(), &beside.session.folder(), &beside.session.provider_id, "ask", Some("Other")).unwrap();
        for (session, text) in [(&beside.session, "deleted words"), (&other, "kept words")] {
            let item = store::IndexItem { session_id: &session.id, project_id: &session.project_id, seq: 1, role: "user", text };
            store::index_messages(&st.db.lock(), &[item], &session.id, 0).unwrap();
        }
        // A turn that ended while the session was not on view.
        let turn = json!({"seq": 1, "ts": 5, "type": "turn_end", "interrupted": false, "model": "opus", "usage": {"input_tokens": 7, "output_tokens": 3}});
        std::fs::write(st.session_dir(&beside.session.id).join("events.ndjson"), format!("{turn}\n")).unwrap();
        let (open, closed) = (beside.open(1, &Value::Null).await, beside.open(2, &Value::Null).await);
        beside.ask(&closed, "Which config?");
        beside.close(&closed).await;

        close_when_free(st, &beside.session.id, || CloseOptions { delete_session: true, ..Default::default() }).await.unwrap();
        for session in [&beside.session, &open, &closed] {
            assert_eq!(beside.find(session).unwrap_err().code, "not_found");
            assert!(!st.session_dir(&session.id).exists());
        }
        assert!(beside.transcript(THREAD).exists());
        assert!(!beside.transcript(closed.engine_session_id.as_deref().unwrap()).exists());
        let count = |sql: &str| st.db.lock().query_row(sql, [], |row| row.get::<_, i64>(0)).unwrap();
        assert_eq!(count("SELECT COUNT(*) FROM usage_turns"), 1);
        assert_eq!(count("SELECT COUNT(*) FROM message_fts"), 1);
        assert_eq!(store::search(&st.db.lock(), "words", None, 5).unwrap()[0].session_id, other.id);
    }

    #[tokio::test]
    async fn an_unused_side_chat_leaves_nothing_behind_and_a_used_one_can_come_back() {
        let beside = Beside::new();
        let (unused, used) = (beside.open(1, &Value::Null).await, beside.open(2, &Value::Null).await);
        beside.ask(&used, "Which config?");
        let gone = |chat: &Session| {
            assert_eq!(beside.find(chat).unwrap_err().code, "not_found");
            assert!(!beside.st.session_dir(&chat.id).exists());
            assert!(!beside.transcript(chat.engine_session_id.as_deref().unwrap()).exists());
        };
        let kept = |chat: &Session| {
            assert!(!beside.find(chat).unwrap().listed);
            assert!(beside.st.session_dir(&chat.id).exists());
            assert!(beside.transcript(chat.engine_session_id.as_deref().unwrap()).exists());
        };

        for chat in [&unused, &used] {
            beside.close(chat).await;
        }
        gone(&unused);
        kept(&used);
        assert!(beside.find(&beside.session).unwrap().listed);

        // A message lists it again. Then it ends with its session.
        beside.ask(&used, "And why?");
        let another = beside.open(3, &Value::Null).await;
        beside.close(&beside.session).await;
        gone(&another);
        for session in [&used, &beside.session] {
            kept(session);
        }
        assert!(beside.ids(store::session_list).is_empty() && beside.ids(store::side_chats).is_empty());
    }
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
