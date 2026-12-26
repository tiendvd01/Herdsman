use super::{git, git_output, literal_paths, parse_porcelain_changes, parse_raw_changes, Change, RAW_CHANGES, STATUS_ARGS};
use crate::error::{AppError, AppResult};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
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
        ..Change::default()
    }
}

/// The status with the lines and the version of each file.
pub async fn changes(root: &Path) -> AppResult<Status> {
    let compare = |area: &'static [&'static str]| async move {
        let args = [&["--no-optional-locks", "diff", "--no-ext-diff", "--no-textconv", "--find-renames"], area, RAW_CHANGES].concat();
        parse_raw_changes(&git(root, &args).await?)
    };
    let (mut status, staged, unstaged) = tokio::try_join!(status(root), compare(&["--cached"]), compare(&[]))?;
    for (listed, compared) in [(&mut status.staged, staged), (&mut status.unstaged, unstaged)] {
        let mut compared: HashMap<_, _> = compared.into_iter().map(|change| (change.path.clone(), change)).collect();
        for change in listed.iter_mut() {
            if let Some(found) = compared.remove(&change.path) {
                (change.added, change.deleted, change.version) = (found.added, found.deleted, found.version);
            }
        }
    }
    // shortcut: the lines of new files count until this many bytes are read, ask Git for each file when a total has to be exact.
    let mut budget = 4_000_000;
    for change in status.unstaged.iter_mut().chain(&mut status.conflicts) {
        let file = root.join(&change.path);
        let Ok(metadata) = tokio::fs::symlink_metadata(&file).await else { continue };
        // Git has no ID for what is only in the folder.
        change.version = format!("{:?}", metadata.modified().ok());
        if change.status != "??" || !metadata.is_file() || metadata.len() > budget {
            continue;
        }
        budget -= metadata.len();
        let text = tokio::fs::read(&file).await.unwrap_or_default();
        if !text.contains(&0) {
            let ends = text.iter().filter(|byte| **byte == b'\n').count() as u64;
            change.added = Some(ends + u64::from(text.last().is_some_and(|byte| *byte != b'\n')));
            change.deleted = Some(0);
        }
    }
    Ok(status)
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
    async fn tells_the_lines_of_each_change_and_when_its_diff_is_another_one() {
        let repo = init_repo().await;
        let root = repo.path();
        // Before the first commit too.
        std::fs::write(root.join("old.txt"), "one\ntwo\nthree\nfour\n").unwrap();
        std::fs::write(root.join("kept.txt"), "one\n").unwrap();
        git(root, &["add", "."]).await.unwrap();
        let lines = |changes: &[Change]| changes.iter().map(|c| (c.path.clone(), c.added, c.deleted)).collect::<Vec<_>>();
        assert_eq!(lines(&changes(root).await.unwrap().staged), [("kept.txt".into(), Some(1), Some(0)), ("old.txt".into(), Some(4), Some(0))]);
        git(root, &["commit", "-m", "Initial"]).await.unwrap();

        git(root, &["mv", "old.txt", "new\tname.txt"]).await.unwrap();
        std::fs::write(root.join("new\tname.txt"), "one\ntwo\nthree\nFOUR\nfive\n").unwrap();
        git(root, &["add", "."]).await.unwrap();
        std::fs::write(root.join("kept.txt"), "One\n").unwrap();
        std::fs::write(root.join("added.txt"), "a\nb").unwrap();
        std::fs::write(root.join("binary"), [0, 255, 10]).unwrap();
        let before = changes(root).await.unwrap();
        assert_eq!(lines(&before.staged), [("new\tname.txt".into(), Some(2), Some(1))]);
        assert_eq!(before.staged[0].original.as_deref(), Some("old.txt"));
        assert_eq!(lines(&before.unstaged),
            [("kept.txt".into(), Some(1), Some(1)), ("added.txt".into(), Some(2), Some(0)), ("binary".into(), None, None)]);

        // As many lines as before, but others.
        std::fs::write(root.join("kept.txt"), "Uno\n").unwrap();
        std::fs::File::options().write(true).open(root.join("kept.txt")).unwrap()
            .set_modified(std::time::SystemTime::now() + std::time::Duration::from_secs(5)).unwrap();
        let after = changes(root).await.unwrap();
        assert_ne!(after.unstaged[0].version, before.unstaged[0].version);
        assert_eq!(after.unstaged[1].version, before.unstaged[1].version);
        assert_eq!(after.staged[0].version, before.staged[0].version);
    }

    #[tokio::test]
    async fn lists_conflicts_beside_other_changes() {
        let repo = init_repo().await;
        let root = repo.path();
        let commit = |text: &'static str| async move {
            std::fs::write(root.join("both.txt"), text).unwrap();
            git(root, &["add", "."]).await.unwrap();
            git(root, &["commit", "-m", text]).await.unwrap();
        };
        commit("base\n").await;
        git(root, &["switch", "-c", "topic"]).await.unwrap();
        commit("topic\n").await;
        git(root, &["switch", "main"]).await.unwrap();
        commit("main\n").await;
        assert!(git(root, &["merge", "topic"]).await.is_err());
        std::fs::write(root.join("new.txt"), "one\n").unwrap();
        let status = changes(root).await.unwrap();
        assert_eq!((status.conflicts.len(), &*status.conflicts[0].path), (1, "both.txt"));
        assert_eq!((status.unstaged.len(), status.unstaged[0].added), (1, Some(1)));
        assert!(diff(root, "both.txt", Area::Conflicts).await.unwrap().contains("topic"));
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
