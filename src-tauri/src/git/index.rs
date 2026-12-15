use super::{git, git_output, literal_paths, parse_porcelain_changes, Change, STATUS_ARGS};
use crate::error::{AppError, AppResult};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::process::Output;
use tokio::process::Command;

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Area {
    Staged,
    Unstaged,
    Conflicts,
}

#[derive(Default, Serialize)]
pub struct Status {
    pub staged: Vec<Change>,
    pub unstaged: Vec<Change>,
    pub conflicts: Vec<Change>,
}

impl Status {
    fn entries(&self, area: Area) -> &[Change] {
        match area {
            Area::Staged => &self.staged,
            Area::Unstaged => &self.unstaged,
            Area::Conflicts => &self.conflicts,
        }
    }
}

pub async fn checkout_root(dir: &Path) -> AppResult<Option<PathBuf>> {
    let output = Command::new("git")
        .arg("-C")
        .arg(dir)
        .args(["rev-parse", "--show-toplevel"])
        .env("LC_ALL", "C")
        .output()
        .await?;
    if !output.status.success() {
        let message = String::from_utf8_lossy(&output.stderr);
        if message.starts_with("fatal: not a git repository")
            || message.starts_with("fatal: this operation must be run in a work tree")
        {
            return Ok(None);
        }
        return Err(command_error(&output, "Could not locate the Git checkout."));
    }
    let root = String::from_utf8(output.stdout)
        .map_err(|_| AppError::new("git", "The Git checkout path is not UTF-8."))?;
    let root = root.strip_suffix('\n').unwrap_or(&root);
    Ok(Some(tokio::fs::canonicalize(root).await?))
}

pub async fn same_repository(left: &Path, right: &Path) -> AppResult<bool> {
    async fn common_dir(dir: &Path) -> AppResult<PathBuf> {
        let output = git(dir, &["rev-parse", "--git-common-dir"]).await?;
        let path = output.strip_suffix('\n').unwrap_or(&output);
        Ok(tokio::fs::canonicalize(dir.join(path)).await?)
    }
    Ok(common_dir(left).await? == common_dir(right).await?)
}

pub async fn status(root: &Path) -> AppResult<Status> {
    let output = Command::new("git")
        .arg("-C")
        .arg(root)
        .arg("--no-optional-locks")
        .args(STATUS_ARGS)
        .output()
        .await?;
    if !output.status.success() {
        return Err(command_error(&output, "Could not read the Git status."));
    }
    let output = String::from_utf8(output.stdout)
        .map_err(|_| AppError::new("git", "The Git checkout contains a path that is not UTF-8."))?;
    let mut result = Status::default();
    for change in parse_porcelain_changes(&output) {
        let [index, worktree] = change.status.as_bytes() else {
            continue;
        };
        match change.status.as_str() {
            "DD" | "AU" | "UD" | "UA" | "DU" | "AA" | "UU" => {
                result.conflicts.push(change);
                continue;
            }
            "??" => {
                result.unstaged.push(change);
                continue;
            }
            "!!" => continue,
            _ => {}
        }
        if *index != b' ' {
            result.staged.push(change_in_area(&change, *index));
        }
        if *worktree != b' ' {
            result.unstaged.push(change_in_area(&change, *worktree));
        }
    }
    Ok(result)
}

fn change_in_area(change: &Change, kind: u8) -> Change {
    Change {
        status: char::from(kind).to_string(),
        path: change.path.clone(),
        original: if matches!(kind, b'R' | b'C') {
            change.original.clone()
        } else {
            None
        },
    }
}

pub async fn diff(root: &Path, path: &str, area: Area) -> AppResult<String> {
    let snapshot = status(root).await?;
    let Some(change) = snapshot
        .entries(area)
        .iter()
        .find(|change| change.path == path)
    else {
        return Ok(String::new());
    };
    if change.status == "??" {
        let file = format!("./{path}");
        return git_output(
            root,
            &[
                "diff",
                "--no-index",
                "--no-ext-diff",
                "--no-color",
                "--",
                "/dev/null",
                &file,
            ],
            true,
        )
        .await;
    }
    let mut args = vec![
        "diff",
        "--no-ext-diff",
        "--no-textconv",
        "--no-color",
        "--find-renames",
    ];
    match area {
        Area::Staged => args.push("--cached"),
        Area::Conflicts => args.push("--cc"),
        Area::Unstaged => {}
    }
    args.push("--");
    let paths = literal_paths(path, change.original.as_deref());
    args.extend(paths.iter().map(String::as_str));
    git(root, &args).await
}

fn command_error(output: &Output, fallback: &str) -> AppError {
    let stdout = String::from_utf8_lossy(&output.stdout);
    let stderr = String::from_utf8_lossy(&output.stderr);
    let text = [stdout.trim(), stderr.trim()]
        .into_iter()
        .filter(|text| !text.is_empty())
        .collect::<Vec<_>>()
        .join("\n");
    AppError::new(
        "git",
        if text.is_empty() {
            fallback.to_owned()
        } else {
            text
        },
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    async fn init_repo() -> tempfile::TempDir {
        let repo = tempfile::tempdir().unwrap();
        let root = repo.path();
        git(root, &["init", "-b", "main"]).await.unwrap();
        git(root, &["config", "user.name", "Git Test"])
            .await
            .unwrap();
        git(root, &["config", "user.email", "test@example.com"])
            .await
            .unwrap();
        git(root, &["config", "commit.gpgSign", "false"])
            .await
            .unwrap();
        repo
    }

    #[tokio::test]
    async fn reads_staged_and_unstaged_diffs_for_the_same_file() {
        let repo = init_repo().await;
        let root = repo.path();
        let path = "tên [file].md";
        std::fs::write(root.join(path), "initial\n").unwrap();
        git(root, &["--literal-pathspecs", "add", "--", path])
            .await
            .unwrap();
        git(root, &["commit", "-m", "Initial"]).await.unwrap();

        std::fs::write(root.join(path), "staged\n").unwrap();
        git(root, &["--literal-pathspecs", "add", "--", path])
            .await
            .unwrap();
        std::fs::write(root.join(path), "unstaged\n").unwrap();
        let snapshot = status(root).await.unwrap();
        assert_eq!(snapshot.staged[0].path, path);
        assert_eq!(snapshot.unstaged[0].path, path);
        let staged = diff(root, path, Area::Staged).await.unwrap();
        assert!(staged.contains("-initial") && staged.contains("+staged"));
        assert!(!staged.contains("unstaged"));
        let unstaged = diff(root, path, Area::Unstaged).await.unwrap();
        assert!(unstaged.contains("-staged") && unstaged.contains("+unstaged"));

        std::fs::write(root.join(path), "staged\n").unwrap();
        assert!(diff(root, path, Area::Unstaged).await.unwrap().is_empty());
        assert_eq!(diff(root, path, Area::Staged).await.unwrap(), staged);
    }

    #[tokio::test]
    async fn reads_untracked_and_staged_files_with_literal_names_before_the_first_commit() {
        let repo = init_repo().await;
        let root = repo.path();
        let exact = ":(literal)[with]\nnewline";
        let other = "--second";
        std::fs::write(root.join(exact), "first\n").unwrap();
        std::fs::write(root.join(other), "second\n").unwrap();
        assert!(diff(root, exact, Area::Unstaged)
            .await
            .unwrap()
            .contains("+first"));
        git(root, &["--literal-pathspecs", "add", "--", exact])
            .await
            .unwrap();
        assert!(diff(root, exact, Area::Staged)
            .await
            .unwrap()
            .contains("+first"));
        let snapshot = status(root).await.unwrap();
        assert_eq!(snapshot.staged[0].path, exact);
        assert_eq!(snapshot.unstaged[0].path, other);
    }

    #[tokio::test]
    async fn reads_a_staged_rename_with_unstaged_edits() {
        let repo = init_repo().await;
        let root = repo.path();
        std::fs::write(root.join("old.txt"), "original\n").unwrap();
        git(root, &["add", "--", "old.txt"]).await.unwrap();
        git(root, &["commit", "-m", "Initial"]).await.unwrap();
        git(root, &["mv", "old.txt", "new.txt"]).await.unwrap();
        std::fs::write(root.join("new.txt"), "edited\n").unwrap();
        let snapshot = status(root).await.unwrap();
        assert_eq!(snapshot.staged[0].status, "R");
        assert_eq!(snapshot.staged[0].original.as_deref(), Some("old.txt"));
        assert_eq!(snapshot.unstaged[0].path, "new.txt");
        assert!(snapshot.unstaged[0].original.is_none());
        assert!(diff(root, "new.txt", Area::Staged)
            .await
            .unwrap()
            .contains("rename from old.txt"));
    }
}
