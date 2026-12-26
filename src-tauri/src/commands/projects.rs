use super::St;
use crate::error::{AppError, AppResult};
use crate::git;
use crate::state::AppState;
use crate::store::{self, Project};
use serde::Serialize;
use serde_json::json;
use std::path::Path;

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
    let _lifecycle = crate::folder_terminal::LIFECYCLE.lock().await;
    store::project_add(&st.db.lock(), &name, &real.to_string_lossy())
}

#[tauri::command]
pub async fn project_restore(st: St<'_>, id: String) -> AppResult<Project> {
    let _lifecycle = crate::folder_terminal::LIFECYCLE.lock().await;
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
    let _lifecycle = crate::folder_terminal::LIFECYCLE.lock().await;
    if permanent.unwrap_or(false) {
        store::project_require_removed(&st.db.lock(), &id)?;
        kill_live_terminals(&st, &id).await?;
        store::project_purge(&mut st.db.lock(), &id)
    } else {
        store::project_delete(&st.db.lock(), &id)
    }
}

async fn kill_live_terminals(st: &AppState, project_id: &str) -> AppResult<()> {
    if let Some(hc) = &st.hc {
        let terminals = hc.list(&[("herdsman.app", "1"), ("herdsman.project", project_id)], false).await?;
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

#[tauri::command]
pub async fn worktree_list(st: St<'_>, project_id: String) -> AppResult<Vec<git::Worktree>> {
    let project = store::project_get(&st.db.lock(), &project_id)?;
    git::linked_worktrees(Path::new(&project.path)).await
}

/// The models of a provider, in a project or anywhere, and the commands of a new session there.
#[tauri::command]
pub async fn model_catalog(st: St<'_>, project_id: Option<String>, provider: String) -> AppResult<serde_json::Value> {
    let engine = crate::providers::engine_of(&st.db.lock(), &provider)?;
    let dir = match &project_id {
        Some(id) => store::project_get(&st.db.lock(), id)?.path,
        None => st.data_dir.to_string_lossy().into_owned(),
    };
    // Claude only names the skills that Herdsman adds to its sessions when it gets them here too. The models count without them.
    let skills = match &project_id {
        Some(id) if engine == "claude" => crate::project_skills::stage_for_question(&st, id, &provider).await.ok(),
        _ => None,
    };
    let plugin = skills.as_ref().map(|folder| crate::project_skills::plugin_path(folder.path()));
    let mut question = vec!["models"];
    question.extend(plugin.as_deref().filter(|plugin| plugin.is_dir()).and_then(Path::to_str));
    let mut catalog = crate::providers::probe(&st, &provider, &dir, &question, None).await?;
    let preferred = store::setting_get(&st.db.lock(), &format!("{provider}_model_preference"))?;
    catalog["current"] = json!(preferred);
    Ok(catalog)
}

#[tauri::command]
pub async fn open_in_zed(st: St<'_>, project_id: String, session_id: Option<String>) -> AppResult<()> {
    let folder = super::files::file_root(&st.db.lock(), &project_id, session_id.as_deref())?;
    if !Path::new(&folder.work_dir).is_dir() {
        return Err(AppError::new("work_dir_missing", "The folder no longer exists."));
    }
    let mut command = if cfg!(target_os = "macos") {
        let mut command = tokio::process::Command::new("/usr/bin/open");
        command.args(["-b", "dev.zed.Zed"]);
        command
    } else {
        tokio::process::Command::new("zed")
    };
    let status = command.arg("--").arg(&folder.work_dir).status().await;
    if status.is_ok_and(|status| status.success()) {
        Ok(())
    } else {
        Err(AppError::new("zed_unavailable", "Could not open the folder in Zed. Check that Zed is installed."))
    }
}

#[derive(Serialize)]
pub struct BranchInfo {
    is_repo: bool,
    branches: Vec<String>,
    checked_out: Vec<String>,
    default_branch: Option<String>,
    /// Where a new branch starts unless the user says otherwise, for example "origin/main".
    default_base: Option<String>,
    current: Option<String>,
}

#[tauri::command]
pub async fn project_checkout(st: St<'_>, project_id: String, session_id: Option<String>) -> AppResult<Option<git::Checkout>> {
    let folder = super::files::file_root(&st.db.lock(), &project_id, session_id.as_deref())?;
    Ok(git::checkout(Path::new(&folder.work_dir)).await)
}

#[tauri::command]
pub async fn project_switch_branch(st: St<'_>, project_id: String, branch: String, session_id: Option<String>) -> AppResult<()> {
    let folder = super::files::file_root(&st.db.lock(), &project_id, session_id.as_deref())?;
    git::switch_branch(Path::new(&folder.work_dir), &branch).await
}

#[tauri::command]
pub async fn git_branches(st: St<'_>, project_id: String, session_id: Option<String>) -> AppResult<BranchInfo> {
    let folder = super::files::file_root(&st.db.lock(), &project_id, session_id.as_deref())?;
    branches_in(Path::new(&folder.work_dir)).await
}

pub(crate) async fn project_branches(project: &Project) -> AppResult<BranchInfo> {
    branches_in(Path::new(&project.path)).await
}

async fn branches_in(dir: &Path) -> AppResult<BranchInfo> {
    if !git::is_repo(dir).await {
        return Ok(BranchInfo { is_repo: false, branches: vec![], checked_out: vec![], default_branch: None, default_base: None, current: None });
    }
    let (branches, checked_out) = git::branches_with_checkouts(dir).await?;
    let default_branch = git::default_branch(dir, &branches).await;
    let default_base = git::default_base(dir).await?.map(|base| base.label().to_owned());
    Ok(BranchInfo { is_repo: true, branches, checked_out, default_branch, default_base, current: git::current_branch(dir).await })
}
