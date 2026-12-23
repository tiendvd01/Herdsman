use super::{sessions::check_engine, St};
use crate::agent;
use crate::error::{AppError, AppResult};
use crate::git;
use crate::state::AppState;
use crate::store::{self, Project, Session, Workspace};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::path::Path;

pub async fn import_startup_worktrees(st: &AppState) -> AppResult<()> {
    let projects = store::project_list(&st.db.lock())?;
    for project in projects.into_iter().filter(|project| !project.missing) {
        let repo = Path::new(&project.path);
        if !git::is_repo(repo).await {
            continue;
        }
        let result = match git::linked_worktrees(repo).await {
            Ok(worktrees) if !worktrees.is_empty() => store::import_worktrees(&mut st.db.lock(), &project.id, worktrees),
            Ok(_) => Ok(()),
            Err(error) => Err(error),
        };
        if let Err(error) = result {
            eprintln!("Could not import worktrees for {}: {error}", project.path);
        }
    }
    Ok(())
}

#[tauri::command]
pub fn project_list(st: St<'_>, removed: Option<bool>, include_closed: Option<bool>) -> AppResult<Vec<Project>> {
    let status = if include_closed.unwrap_or(false) { None } else { Some(removed.unwrap_or(false)) };
    store::project_list_by_status(&st.db.lock(), status)
}

#[tauri::command]
pub async fn project_add(st: St<'_>, path: String) -> AppResult<Project> {
    let p = Path::new(&path);
    if !p.is_dir() {
        return Err(AppError::new("not_a_directory", "The path is not a folder"));
    }
    let real = std::fs::canonicalize(p)?;
    let name = real.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_else(|| real.to_string_lossy().to_string());
    let _lifecycle = crate::workspace_terminal::LIFECYCLE.lock().await;
    store::project_add(&st.db.lock(), &name, &real.to_string_lossy())
}

#[tauri::command]
pub async fn project_restore(st: St<'_>, id: String) -> AppResult<Project> {
    let _lifecycle = crate::workspace_terminal::LIFECYCLE.lock().await;
    store::project_restore(&st.db.lock(), &id)
}

#[tauri::command]
pub fn project_rename(st: St<'_>, id: String, name: String) -> AppResult<Project> {
    let name = name.trim();
    if name.is_empty() {
        return Err(AppError::new("empty_name", "Name cannot be empty"));
    }
    store::project_rename(&st.db.lock(), &id, name)
}

#[tauri::command]
pub async fn project_delete(st: St<'_>, id: String, confirm: bool, permanent: Option<bool>) -> AppResult<()> {
    if !confirm {
        return Err(AppError::new("confirm_required", "Confirmation required"));
    }
    let _lifecycle = crate::workspace_terminal::LIFECYCLE.lock().await;
    if permanent.unwrap_or(false) {
        store::project_require_removed(&st.db.lock(), &id)?;
        kill_live_terminals(&st, "herdsman.project", &id).await?;
        store::project_purge(&mut st.db.lock(), &id)
    } else {
        store::project_delete(&st.db.lock(), &id)
    }
}

async fn kill_live_terminals(st: &AppState, label: &str, id: &str) -> AppResult<()> {
    if let Some(hc) = &st.hc {
        let terminals = if label == "herdsman.project" {
            // Live terminals keep their launch labels when a workspace moves.
            let terminals = hc.list(&[("herdsman.app", "1")], false).await?;
            let db = st.db.lock();
            terminals.into_iter().filter(|terminal| {
                let workspace = terminal.label("herdsman.workspace")
                    .and_then(|id| store::workspace_get(&db, id).ok());
                match workspace {
                    Some(workspace) => workspace.project_id == id,
                    None => terminal.label(label) == Some(id),
                }
            }).collect()
        } else {
            hc.list(&[("herdsman.app", "1"), (label, id)], false).await?
        };
        for terminal in terminals {
            if let Err(error) = hc.kill(&terminal.address).await {
                if hc.get(&terminal.address).await?.state == "live" {
                    return Err(error);
                }
            }
        }
    }
    Ok(())
}

// ───────────────────────────── Workspace (F11) ─────────────────────────────

#[tauri::command]
pub fn workspace_list(st: St<'_>, project_id: Option<String>, include_archived: Option<bool>, include_closed: Option<bool>) -> AppResult<Vec<Workspace>> {
    store::workspace_list_with_closed_projects(
        &st.db.lock(), project_id.as_deref(), include_archived.unwrap_or(false), include_closed.unwrap_or(false),
    )
}

#[tauri::command]
pub async fn workspace_checkout_peers(st: St<'_>, work_dir: String) -> AppResult<Vec<String>> {
    // A workspace moved to another project, or in a closed one, keeps its folder.
    let workspaces = store::workspace_list_with_closed_projects(&st.db.lock(), None, true, true)?;
    Ok(git::checkout_peers(Path::new(&work_dir), workspaces.into_iter().map(|ws| (ws.id, ws.work_dir)).collect()).await)
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum DirChoice {
    Project,
    Worktree { base_branch: Option<String>, branch: Option<String> },
    WorktreeFromRef { base_ref: super::git_remote::WorktreeBaseRef, branch: Option<String> },
    ExistingWorktree { branch: String },
}

fn new_worktree_branch(branch: Option<String>, name: Option<&str>, workspace_id: &str) -> String {
    branch.map(|branch| branch.trim().to_owned())
        .filter(|branch| !branch.is_empty())
        .unwrap_or_else(|| {
            let slug = name.map(git::slug).filter(|slug| !slug.is_empty())
                .unwrap_or_else(|| workspace_id[workspace_id.len() - 6..].to_owned());
            format!("herdsman/{slug}")
        })
}

#[derive(Serialize)]
pub struct CreatedWorkspace {
    pub(crate) workspace: Workspace,
    pub(crate) session: Session,
}

#[tauri::command]
pub async fn workspace_model_catalog(st: St<'_>, project_id: String, engine: String) -> AppResult<serde_json::Value> {
    let project = store::project_get(&st.db.lock(), &project_id)?;
    let mut catalog = match engine.as_str() {
        "codex" => agent::codex_probe(&st, &project.path, &["models"]).await?,
        "claude" => {
            let node = st.node.as_ref().ok_or_else(|| AppError::new("node_missing", "Node.js is unavailable."))?;
            let mut command = tokio::process::Command::new(node);
            command.arg(st.sidecar.with_file_name("model-catalog.mjs"))
                .current_dir(&project.path)
                .kill_on_drop(true);
            if cfg!(target_os = "macos") {
                command.env("HERDSMAN_CLAUDE_PATH", crate::agent_runtime::Runtime::Claude.ensure(&st).await?);
            }
            let output = tokio::time::timeout(std::time::Duration::from_secs(20), command.output())
                .await
                .map_err(|_| AppError::new("timeout", "Model discovery timed out."))??;
            if !output.status.success() {
                return Err(AppError::new("models_unavailable", "Could not load Claude models."));
            }
            serde_json::from_slice(&output.stdout)?
        }
        _ => return Err(AppError::new("unsupported", "This engine does not have a model catalog.")),
    };
    let preferred = store::setting_get(&st.db.lock(), &format!("{engine}_model_preference"))?;
    catalog["current"] = json!(preferred);
    Ok(catalog)
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn workspace_create(
    st: St<'_>,
    project_id: String,
    name: Option<String>,
    dir: DirChoice,
    engine: Option<String>,
    permission_mode: Option<String>,
    name_from_prompt: Option<bool>,
) -> AppResult<CreatedWorkspace> {
    let created = create_workspace(st.inner(), project_id, name, dir, engine, permission_mode, None).await?;
    if name_from_prompt.unwrap_or(false) && created.workspace.name.is_some() {
        store::workspace_mark_name_from_prompt(&st.db.lock(), &created.workspace.id)?;
    }
    Ok(created)
}

pub(crate) async fn create_workspace(
    st: &std::sync::Arc<AppState>,
    project_id: String,
    name: Option<String>,
    dir: DirChoice,
    engine: Option<String>,
    permission_mode: Option<String>,
    worktree_repo: Option<&str>,
) -> AppResult<CreatedWorkspace> {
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
    let project = store::project_get(&st.db.lock(), &project_id)?;
    if project.missing {
        return Err(AppError::new("project_missing", "The project folder no longer exists"));
    }
    let name = name.map(|n| n.trim().to_string()).filter(|n| !n.is_empty());
    let ws_id = store::new_id();

    let repo = Path::new(worktree_repo.unwrap_or(&project.path));
    if !matches!(&dir, DirChoice::Project) && !git::is_repo(repo).await {
        return Err(AppError::new("not_a_repo", "The project is not a git repo; cannot create a worktree"));
    }
    let (dir_kind, work_dir, branch, base) = match dir {
        DirChoice::Project => ("project", project.path.clone(), None, None),
        DirChoice::Worktree { base_branch, branch } => {
            let base_branch = match base_branch {
                Some(base) => base,
                None => git::default_branch(repo, &git::branches(repo).await?).await
                    .ok_or_else(|| AppError::new("base_not_found", "No default branch is available"))?,
            };
            let branch = new_worktree_branch(branch, name.as_deref(), &ws_id);
            let slug = git::slug(&branch);
            let path = git::worktree_path(repo, &slug, &st.data_dir.join("worktrees"));
            git::worktree_add(repo, &path, &branch, &base_branch).await?;
            ("worktree", path.to_string_lossy().to_string(), Some(branch), Some(base_branch))
        }
        DirChoice::WorktreeFromRef { base_ref, branch } => {
            let commit = base_ref.resolve(repo).await?;
            let branch = new_worktree_branch(branch, name.as_deref(), &ws_id);
            let slug = git::slug(&branch);
            let path = git::worktree_path(repo, &slug, &st.data_dir.join("worktrees"));
            git::worktree_add_from_commit(repo, &path, &branch, &commit).await?;
            ("worktree", path.to_string_lossy().to_string(), Some(branch), Some(base_ref.label().to_owned()))
        }
        DirChoice::ExistingWorktree { branch } => {
            let folder = format!("{}-{ws_id}", git::slug(&branch));
            let path = git::worktree_path(repo, &folder, &st.data_dir.join("worktrees"));
            git::worktree_add_existing(repo, &path, &branch).await?;
            ("worktree", path.to_string_lossy().to_string(), Some(branch), None)
        }
    };
    // Worktree workspaces default to their branch name.
    let name = name.or_else(|| branch.clone());

    let created = {
        let db = st.db.lock();
        let ws = store::workspace_insert_in_repo(
            &db, &ws_id, &project_id, name.as_deref(), dir_kind, &work_dir, branch.as_deref(), base.as_deref(), worktree_repo,
        );
        match ws {
            Ok(ws) => store::new_conversation_insert(&db, &ws.id, &engine, mode, None).map(|s| (ws, s)),
            Err(e) => Err(e),
        }
    };
    let rollback = |st: &AppState| {
        let _ = store::discard_failed_workspace(&st.db.lock(), &ws_id);
    };
    let (ws, session) = match created {
        Ok(x) => x,
        Err(e) => {
            rollback(st);
            if dir_kind == "worktree" {
                let _ = git::worktree_remove(repo, Path::new(&work_dir), true).await;
            }
            return Err(e);
        }
    };
    if let Err(e) = agent::spawn_new_sidecar(st, &session, &ws).await {
        rollback(st);
        let _ = std::fs::remove_dir_all(crate::project_skills::plugin_path(&st.session_dir(&session.id)));
        if dir_kind == "worktree" {
            let _ = git::worktree_remove(repo, Path::new(&work_dir), true).await;
        }
        return Err(e);
    }
    let session = store::session_get(&st.db.lock(), &session.id)?;
    if dir_kind == "worktree" {
        let _lifecycle = crate::workspace_terminal::LIFECYCLE.lock().await;
        if let Err(error) = crate::worktree_postscript::start(st.clone(), &ws) {
            eprintln!("Could not reserve worktree postscript: {error}");
        }
        let st = st.clone();
        let workspace_id = ws.id.clone();
        tauri::async_runtime::spawn(async move {
            if let Err(error) = crate::project_codegraph::init_new_worktree(&st, &workspace_id).await {
                eprintln!("Could not initialize CodeGraph for worktree {workspace_id}: {error}");
            }
        });
    }
    Ok(CreatedWorkspace { workspace: ws, session })
}

#[tauri::command]
pub fn workspace_rename(st: St<'_>, id: String, name: String) -> AppResult<Workspace> {
    store::workspace_rename(&st.db.lock(), &id, name.trim())
}

#[tauri::command]
pub async fn workspace_move(st: St<'_>, id: String, from_project_id: String, project_id: String) -> AppResult<Workspace> {
    let _lifecycle = crate::workspace_terminal::LIFECYCLE.lock().await;
    let workspace = store::workspace_move(&mut st.db.lock(), &id, &from_project_id, &project_id)?;
    st.emit("workspace:changed", json!({"project_id": workspace.project_id}));
    Ok(workspace)
}

#[tauri::command]
pub async fn workspace_open_in_zed(st: St<'_>, id: String) -> AppResult<()> {
    let ws = store::workspace_get(&st.db.lock(), &id)?;
    if ws.worktree_removed || !Path::new(&ws.work_dir).is_dir() {
        return Err(AppError::new("workspace_missing", "The workspace folder no longer exists."));
    }

    let mut command = if cfg!(target_os = "macos") {
        let mut command = tokio::process::Command::new("/usr/bin/open");
        command.args(["-b", "dev.zed.Zed"]);
        command
    } else {
        tokio::process::Command::new("zed")
    };
    let status = command.arg("--").arg(&ws.work_dir).status().await;
    if status.is_ok_and(|status| status.success()) {
        Ok(())
    } else {
        Err(AppError::new("zed_unavailable", "Could not open the workspace in Zed. Check that Zed is installed."))
    }
}

#[derive(Serialize)]
pub struct DirtyInfo {
    dirty: bool,
    files: Vec<String>,
}

#[tauri::command]
pub async fn workspace_dirty_check(st: St<'_>, id: String) -> AppResult<DirtyInfo> {
    let ws = store::workspace_get(&st.db.lock(), &id)?;
    if ws.dir_kind != "worktree" || ws.worktree_removed {
        return Ok(DirtyInfo { dirty: false, files: vec![] });
    }
    let files = git::dirty_files(Path::new(&ws.work_dir)).await?;
    Ok(DirtyInfo { dirty: !files.is_empty(), files })
}

async fn remove_worktree(st: &AppState, ws: &Workspace, confirm_dirty: bool) -> AppResult<()> {
    if crate::worktree_postscript::is_running(&st.db.lock(), &ws.id)? {
        return Err(AppError::new("postscript_running", "Wait for Worktree Postscript to finish before removing the checkout."));
    }
    let files = git::dirty_files(Path::new(&ws.work_dir)).await.unwrap_or_default();
    if !files.is_empty() && !confirm_dirty {
        return Err(AppError::new("dirty_confirm_required", format!("The worktree has {} uncommitted file(s)", files.len())));
    }
    let repo = ws.worktree_repo.as_deref().ok_or_else(|| AppError::new("not_a_repo", "The worktree repository is unavailable."))?;
    git::worktree_remove(Path::new(repo), Path::new(&ws.work_dir), true).await
}

async fn stop_workspace_sessions(st: &AppState, ws_id: &str) {
    let sessions = store::session_list(&st.db.lock(), ws_id).unwrap_or_default();
    for s in sessions {
        agent::close_view(st, &s.id);
        if let (Some(t), Some(hc)) = (&s.hc_terminal, &st.hc) {
            if s.status != "done" {
                let dispatch = crate::orchestration::active_dispatch(&st.db.lock(), &s.id).unwrap_or_default();
                let _ = agent::command(st, &s.id, json!({"cmd": "shutdown"})).await;
                tokio::time::sleep(std::time::Duration::from_millis(300)).await;
                let _ = hc.kill(t).await;
                let _ = crate::orchestration::ended_by_user(st, dispatch);
            }
        }
    }
}

/// archive; có tuỳ chọn xoá worktree (cảnh báo nếu còn thay đổi chưa commit).
#[tauri::command]
pub async fn workspace_archive(st: St<'_>, id: String, remove_worktree_dir: bool, confirm_dirty: Option<bool>) -> AppResult<Workspace> {
    let _lifecycle = crate::workspace_terminal::LIFECYCLE.lock().await;
    let ws = store::workspace_get(&st.db.lock(), &id)?;
    if ws.deleted_at.is_some() {
        return Ok(ws);
    }
    let mut removed = None;
    if remove_worktree_dir && ws.dir_kind == "worktree" && !ws.worktree_removed {
        remove_worktree(&st, &ws, confirm_dirty.unwrap_or(false)).await?;
        removed = Some(true);
    }
    crate::workspace_terminal::stop_for_workspace(&st, &ws).await?;
    stop_workspace_sessions(&st, &id).await;
    let ws = store::workspace_set_archived(&st.db.lock(), &id, true, removed)?;
    st.emit("workspace:changed", json!({"project_id": ws.project_id}));
    Ok(ws)
}

#[tauri::command]
pub fn workspace_unarchive(st: St<'_>, id: String) -> AppResult<Workspace> {
    let db = st.db.lock();
    let ws = store::workspace_get(&db, &id)?;
    if ws.dir_kind == "worktree" && ws.worktree_removed {
        return Err(AppError::new("worktree_removed", "The worktree was deleted; cannot unarchive"));
    }
    store::workspace_set_archived(&db, &id, false, None)
}

/// Remove the workspace from the sidebar while keeping its sessions searchable.
#[tauri::command]
pub async fn workspace_delete(st: St<'_>, id: String, remove_worktree_dir: bool, confirm_dirty: Option<bool>) -> AppResult<()> {
    let _lifecycle = crate::workspace_terminal::LIFECYCLE.lock().await;
    let ws = store::workspace_get(&st.db.lock(), &id)?;
    if ws.deleted_at.is_some() {
        return Ok(());
    }
    let removed = remove_worktree_dir && ws.dir_kind == "worktree" && !ws.worktree_removed;
    if removed {
        remove_worktree(&st, &ws, confirm_dirty.unwrap_or(false)).await?;
    }
    crate::workspace_terminal::stop_for_workspace(&st, &ws).await?;
    stop_workspace_sessions(&st, &id).await;
    kill_live_terminals(&st, "herdsman.workspace", &id).await?;
    let sessions = store::session_list(&st.db.lock(), &id)?;
    for s in &sessions {
        if let (Some(t), Some(hc)) = (&s.hc_terminal, &st.hc) {
            let _ = hc.rm(t).await;
        }
    }
    let state = st.inner().clone();
    tokio::task::spawn_blocking(move || {
        for session in sessions {
            agent::backfill_session_index(&state, &session);
        }
    }).await.map_err(|e| AppError::new("index_failed", e.to_string()))?;
    {
        let mut db = st.db.lock();
        let tx = db.transaction()?;
        store::workspace_keep_history(&tx, &id, removed)?;
        tx.execute("UPDATE sessions SET status = 'done', hc_terminal = NULL WHERE workspace_id = ?1", [&id])?;
        tx.commit()?;
    }
    st.emit("workspace:changed", json!({"project_id": ws.project_id}));
    Ok(())
}

#[derive(Serialize)]
pub struct BranchInfo {
    is_repo: bool,
    branches: Vec<String>,
    checked_out: Vec<String>,
    default_branch: Option<String>,
    current: Option<String>,
}

#[tauri::command]
pub async fn project_checkout(st: St<'_>, project_id: String, workspace_id: Option<String>) -> AppResult<Option<git::Checkout>> {
    let dir = super::files::file_root(&st.db.lock(), &project_id, workspace_id.as_deref())?;
    Ok(git::checkout(Path::new(&dir)).await)
}

#[tauri::command]
pub async fn project_switch_branch(st: St<'_>, project_id: String, branch: String, workspace_id: Option<String>) -> AppResult<()> {
    let dir = super::files::file_root(&st.db.lock(), &project_id, workspace_id.as_deref())?;
    git::switch_branch(Path::new(&dir), &branch).await
}

#[tauri::command]
pub async fn git_branches(st: St<'_>, project_id: String, workspace_id: Option<String>) -> AppResult<BranchInfo> {
    let dir = super::files::file_root(&st.db.lock(), &project_id, workspace_id.as_deref())?;
    branches_in(Path::new(&dir)).await
}

pub(crate) async fn project_branches(project: &Project) -> AppResult<BranchInfo> {
    branches_in(Path::new(&project.path)).await
}

async fn branches_in(dir: &Path) -> AppResult<BranchInfo> {
    if !git::is_repo(dir).await {
        return Ok(BranchInfo { is_repo: false, branches: vec![], checked_out: vec![], default_branch: None, current: None });
    }
    let (branches, checked_out) = git::branches_with_checkouts(dir).await?;
    let default_branch = git::default_branch(dir, &branches).await;
    Ok(BranchInfo { is_repo: true, branches, checked_out, default_branch, current: git::current_branch(dir).await })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn moving_a_worktree_keeps_its_sessions_search_and_repository() {
        let root = tempfile::tempdir().unwrap();
        let repo = root.path().join("source");
        let dest = root.path().join("destination");
        std::fs::create_dir(&repo).unwrap();
        std::fs::create_dir(&dest).unwrap();
        for args in [
            &["init", "-b", "main"][..],
            &["-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "--allow-empty", "-m", "Initial"],
        ] {
            assert!(std::process::Command::new("git").current_dir(&repo).args(args).status().unwrap().success());
        }
        let checkout = root.path().join("checkout");
        git::worktree_add(&repo, &checkout, "feature", "main").await.unwrap();
        let st = AppState::new(Box::new(|_, _| {}), store::open_memory().unwrap(), root.path().into(), None, None, Default::default());
        let (source, destination, moved) = {
            let mut db = st.db.lock();
            let source = store::project_add(&db, "Source", repo.to_str().unwrap()).unwrap();
            let destination = store::project_add(&db, "Destination", dest.to_str().unwrap()).unwrap();
            let dir = checkout.to_str().unwrap();
            let ws = store::workspace_insert(&db, "ws", &source.id, Some("Feature"), "worktree", dir, Some("feature"), Some("main")).unwrap();
            store::workspace_insert(&db, "other", &destination.id, None, "worktree", destination.path.as_str(), Some("feature"), None).unwrap();
            let session = store::session_insert(&db, &ws.id, "echo", "ask", None).unwrap();
            store::index_messages(&db, &[store::IndexItem {
                session_id: &session.id, workspace_id: &ws.id, project_id: &source.id,
                seq: 1, role: "user", text: "Find this conversation",
            }], &session.id, 1).unwrap();
            let moved = store::workspace_move(&mut db, &ws.id, &source.id, &destination.id).unwrap();
            assert_eq!(moved.work_dir, ws.work_dir);
            assert_eq!(moved.branch, ws.branch);
            assert_eq!(moved.worktree_repo.as_deref(), Some(source.path.as_str()));
            assert_eq!(store::session_list(&db, &moved.id).unwrap()[0].id, session.id);
            assert!(store::search_sessions(&db, "conversation", Some(&source.id), None, 10).unwrap().is_empty());
            assert_eq!(store::search_sessions(&db, "conversation", Some(&destination.id), None, 10).unwrap()[0].session_id, session.id);
            // A retry after committing the move still returns the same workspace.
            assert_eq!(store::workspace_move(&mut db, &ws.id, &source.id, &destination.id).unwrap().project_id, destination.id);
            (source, destination, moved)
        };
        import_startup_worktrees(&st).await.unwrap();
        assert!(store::workspace_list(&st.db.lock(), Some(&source.id), true).unwrap().is_empty());
        assert_eq!(store::workspace_list(&st.db.lock(), Some(&destination.id), true).unwrap().len(), 2);
        remove_worktree(&st, &moved, false).await.unwrap();
        assert!(!checkout.exists());
    }

    #[tokio::test]
    async fn startup_imports_linked_worktrees_from_the_former_dev_directory() {
        let root = tempfile::tempdir().unwrap();
        let repo = root.path().join("project");
        std::fs::create_dir(&repo).unwrap();
        for args in [
            &["init", "-b", "main"][..],
            &["-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "--allow-empty", "-m", "Initial"],
        ] {
            assert!(std::process::Command::new("git")
                .current_dir(&repo)
                .args(args)
                .status()
                .unwrap()
                .success());
        }

        let checkout = root.path().join("app.herdsman.dev/worktrees/feature");
        git::worktree_add(&repo, &checkout, "herdsman-dev/feature", "main").await.unwrap();

        let st = AppState::new(
            Box::new(|_, _| {}),
            store::open_memory().unwrap(),
            root.path().join("app.herdsman"),
            None,
            None,
            Default::default(),
        );
        let project = store::project_add(&st.db.lock(), "project", repo.to_str().unwrap()).unwrap();
        import_startup_worktrees(&st).await.unwrap();
        import_startup_worktrees(&st).await.unwrap();

        let workspaces = store::workspace_list(&st.db.lock(), Some(&project.id), true).unwrap();
        assert_eq!(workspaces.len(), 1);
        assert_eq!(Path::new(&workspaces[0].work_dir), checkout.canonicalize().unwrap());
        assert_eq!(workspaces[0].branch.as_deref(), Some("herdsman-dev/feature"));
    }
}
