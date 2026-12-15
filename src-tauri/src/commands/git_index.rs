use super::St;
use crate::error::{AppError, AppResult};
use crate::git::{self, index};
use crate::store;
use std::path::{Path, PathBuf};

fn is_active_worktree(workspace: &store::Workspace) -> bool {
    workspace.dir_kind == "worktree"
        && !workspace.worktree_removed
        && workspace.archived_at.is_none()
        && workspace.deleted_at.is_none()
}

async fn readable_checkout(workspace: &store::Workspace) -> AppResult<Option<PathBuf>> {
    let dir = Path::new(&workspace.work_dir);
    if workspace.worktree_removed || !dir.is_dir() {
        return Ok(None);
    }
    index::checkout_root(dir).await
}

// Call while holding the workspace lifecycle lock so the worktree cannot be removed by the app.
pub(crate) async fn writable_worktree(st: &St<'_>, workspace_id: &str) -> AppResult<PathBuf> {
    let workspace = store::workspace_get(&st.db.lock(), workspace_id)?;
    if !is_active_worktree(&workspace) {
        return Err(AppError::new(
            "git_worktree_required",
            "Git actions require an active worktree.",
        ));
    }
    registered_worktree(&workspace).await
}

async fn registered_worktree(workspace: &store::Workspace) -> AppResult<PathBuf> {
    fn unavailable() -> AppError {
        AppError::new(
            "workspace_unavailable",
            "The linked worktree checkout is unavailable.",
        )
    }
    let repository = workspace.worktree_repo.as_deref().ok_or_else(unavailable)?;
    let root = readable_checkout(workspace)
        .await?
        .ok_or_else(unavailable)?;
    let dir = tokio::fs::canonicalize(&workspace.work_dir).await?;
    let repository = Path::new(repository);
    if root == dir
        && index::same_repository(repository, &root).await?
        && git::linked_worktrees(repository)
            .await?
            .iter()
            .any(|(path, _)| *path == root)
    {
        Ok(root)
    } else {
        Err(unavailable())
    }
}

#[tauri::command]
pub async fn git_index_status(
    st: St<'_>,
    workspace_id: String,
) -> AppResult<Option<index::Status>> {
    let workspace = store::workspace_get(&st.db.lock(), &workspace_id)?;
    let Some(root) = readable_checkout(&workspace).await? else {
        return Ok(None);
    };
    index::status(&root).await.map(Some)
}

#[tauri::command]
pub async fn git_index_diff(
    st: St<'_>,
    workspace_id: String,
    path: String,
    area: index::Area,
) -> AppResult<String> {
    let workspace = store::workspace_get(&st.db.lock(), &workspace_id)?;
    let Some(root) = readable_checkout(&workspace).await? else {
        return Ok(String::new());
    };
    index::diff(&root, &path, area).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::process::Command;

    async fn run_git(dir: &Path, args: &[&str]) {
        let output = Command::new("git")
            .arg("-C")
            .arg(dir)
            .args(args)
            .output()
            .await
            .unwrap();
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
    }

    #[tokio::test]
    async fn write_access_requires_the_registered_checkout() {
        let repo = tempfile::tempdir().unwrap();
        let dirs = tempfile::tempdir().unwrap();
        let linked = dirs.path().join("linked");
        run_git(repo.path(), &["init", "-b", "main"]).await;
        run_git(
            repo.path(),
            &[
                "-c",
                "user.name=Test",
                "-c",
                "user.email=test@example.com",
                "-c",
                "commit.gpgSign=false",
                "commit",
                "--allow-empty",
                "-m",
                "Initial",
            ],
        )
        .await;
        git::worktree_add(repo.path(), &linked, "feature", "main")
            .await
            .unwrap();
        let db = store::open_memory().unwrap();
        let project = store::project_add(&db, "repo", repo.path().to_str().unwrap()).unwrap();
        let mut workspace = store::workspace_insert(
            &db,
            "linked",
            &project.id,
            None,
            "worktree",
            linked.to_str().unwrap(),
            Some("feature"),
            None,
        )
        .unwrap();
        assert!(is_active_worktree(&workspace));
        assert_eq!(
            registered_worktree(&workspace).await.unwrap(),
            linked.canonicalize().unwrap()
        );

        workspace.archived_at = Some(1);
        assert!(!is_active_worktree(&workspace));

        workspace.work_dir = repo.path().to_str().unwrap().to_owned();
        assert!(registered_worktree(&workspace).await.is_err());
        workspace.dir_kind = "project".to_owned();
        workspace.archived_at = None;
        assert!(!is_active_worktree(&workspace));
    }
}
