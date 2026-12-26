use super::files::file_root;
use super::St;
use crate::error::{AppError, AppResult};
use crate::git::{self, index};
use crate::state::AppState;
use crate::store;
use std::path::{Path, PathBuf};

async fn readable_checkout(folder: &store::Folder) -> AppResult<Option<PathBuf>> {
    let dir = Path::new(&folder.work_dir);
    if !dir.is_dir() {
        return Ok(None);
    }
    index::checkout_root(dir).await
}

// Call while holding the lifecycle lock so the worktree cannot be removed by the app.
pub(crate) async fn writable_worktree(
    st: &AppState,
    project_id: &str,
    session_id: Option<&str>,
) -> AppResult<PathBuf> {
    let (folder, project) = {
        let db = st.db.lock();
        (file_root(&db, project_id, session_id)?, store::project_get(&db, project_id)?)
    };
    if !folder.worktree {
        return Err(AppError::new(
            "git_worktree_required",
            "Git actions require a worktree.",
        ));
    }
    let unavailable = || {
        AppError::new(
            "worktree_unavailable",
            "The linked worktree checkout is unavailable.",
        )
    };
    let root = readable_checkout(&folder).await?.ok_or_else(unavailable)?;
    let dir = tokio::fs::canonicalize(&folder.work_dir).await?;
    let repository = Path::new(&project.path);
    if root == dir
        && index::same_repository(repository, &root).await?
        && git::linked_worktrees(repository)
            .await?
            .iter()
            .any(|worktree| Path::new(&worktree.path) == root)
    {
        Ok(root)
    } else {
        Err(unavailable())
    }
}

#[tauri::command]
pub async fn git_index_status(
    st: St<'_>,
    project_id: String,
    session_id: Option<String>,
) -> AppResult<Option<index::Status>> {
    let folder = file_root(&st.db.lock(), &project_id, session_id.as_deref())?;
    let Some(root) = readable_checkout(&folder).await? else {
        return Ok(None);
    };
    index::changes(&root).await.map(Some)
}

#[tauri::command]
pub async fn git_index_diff(
    st: St<'_>,
    project_id: String,
    session_id: Option<String>,
    path: String,
    area: index::Area,
) -> AppResult<String> {
    let folder = file_root(&st.db.lock(), &project_id, session_id.as_deref())?;
    let Some(root) = readable_checkout(&folder).await? else {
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
        let session = |work_dir: &Path, worktree| {
            let folder = store::Folder {
                project_id: project.id.clone(),
                work_dir: work_dir.to_str().unwrap().into(),
                worktree,
                branch: None,
            };
            store::session_insert(&db, &folder, "echo", "ask", None).unwrap().id
        };
        let worktree = session(&linked, true);
        let main = session(repo.path(), false);
        let unregistered = session(repo.path(), true);
        let st = AppState::new(
            Box::new(|_, _| {}), db, dirs.path().into(), None, None, Default::default(),
        );

        let writable = |session| writable_worktree(&st, &project.id, session);
        assert_eq!(
            writable(Some(worktree.as_str())).await.unwrap(),
            linked.canonicalize().unwrap()
        );
        for (session, code) in [
            (None, "git_worktree_required"),
            (Some(main.as_str()), "git_worktree_required"),
            (Some(unregistered.as_str()), "worktree_unavailable"),
        ] {
            assert_eq!(writable(session).await.unwrap_err().code, code);
        }
    }
}
