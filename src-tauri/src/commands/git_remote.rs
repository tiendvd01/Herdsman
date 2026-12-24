use super::{files::file_root, git_index::writable_worktree};
use crate::{
    error::{AppError, AppResult},
    git::{self, git, BaseRef},
    pull_requests::discover_github_origin,
    state::AppState,
    store,
};
use serde::Serialize;
use std::{path::Path, sync::Arc, time::Duration};
use tauri::State;
use tokio::process::Command;

type St<'a> = State<'a, Arc<AppState>>;

/// Gets the latest commit of a remote branch, which is named with its remote.
pub(crate) async fn fetch_branch(dir: &Path, name: &str) -> AppResult<()> {
    /// Two fetches of the same branch at the same time fail, because one finds the ref changed.
    static FETCHING: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    let _fetching = FETCHING.lock().await;
    let remotes = git(dir, &["remote"]).await?;
    let (remote, branch) = git::split_remote(&remotes, name)
        .ok_or_else(|| AppError::new("git_remote", "The remote of this branch is not configured."))?;
    let refspec = format!("+refs/heads/{branch}:refs/remotes/{name}");
    network_git(dir, &["fetch", "--quiet", "--no-tags", "--no-recurse-submodules", "--", remote, &refspec]).await?;
    Ok(())
}

/// The commit from which a branch starts, as the repository has it now.
pub(crate) async fn resolve_base(dir: &Path, base: &BaseRef) -> AppResult<String> {
    let unavailable = || AppError::new("base_not_found", format!("The start point '{}' is unavailable.", base.label()));
    let reference = match base {
        BaseRef::Local { name } => format!("refs/heads/{name}"),
        BaseRef::Remote { name } => {
            if !remote_branches(dir).await?.contains(name) {
                return Err(unavailable());
            }
            format!("refs/remotes/{name}")
        }
        BaseRef::Commit { sha } if is_oid(sha) => sha.to_owned(),
        BaseRef::Commit { .. } => return Err(unavailable()),
    };
    let revision = format!("{reference}^{{commit}}");
    let commit = git(dir, &["rev-parse", "--verify", "--end-of-options", &revision]).await.map_err(|_| unavailable())?;
    let commit = commit.trim();
    if matches!(base, BaseRef::Commit { .. }) && !commit.eq_ignore_ascii_case(&reference) {
        return Err(unavailable());
    }
    Ok(commit.to_owned())
}

fn is_oid(value: &str) -> bool {
    matches!(value.len(), 40 | 64) && value.bytes().all(|byte| byte.is_ascii_hexdigit())
}

async fn remote_branches(dir: &Path) -> AppResult<Vec<String>> {
    let refs = git(
        dir,
        &[
            "for-each-ref",
            "--format=%(refname)%09%(symref)",
            "refs/remotes/",
        ],
    )
    .await?;
    Ok(refs
        .lines()
        .filter_map(|row| {
            let (name, symbolic) = row.split_once('\t')?;
            if !symbolic.is_empty() {
                return None;
            }
            name.strip_prefix("refs/remotes/").map(str::to_owned)
        })
        .collect())
}

#[tauri::command]
pub async fn git_remote_branches(st: St<'_>, project_id: String) -> AppResult<Vec<String>> {
    let project = store::project_get(&st.db.lock(), &project_id)?;
    let dir = Path::new(&project.path);
    if !git::is_repo(dir).await {
        return Ok(Vec::new());
    }
    remote_branches(dir).await
}

#[derive(Serialize)]
pub struct RemoteStatus {
    branch: Option<String>,
    head: Option<String>,
    upstream: Option<String>,
    remote: Option<String>,
    ahead: Option<u64>,
    behind: Option<u64>,
    github_repository: Option<String>,
    writable: bool,
}

struct Tracking {
    full_ref: String,
    label: String,
    remote: String,
    destination: String,
}

impl Tracking {
    fn remote_branch(&self) -> Option<&str> {
        self.destination
            .strip_prefix("refs/heads/")
            .filter(|branch| !branch.is_empty())
    }
}

async fn tracking(dir: &Path, branch: &str) -> AppResult<Option<Tracking>> {
    let branch_ref = format!("refs/heads/{branch}");
    let output = git(dir, &[
        "for-each-ref", "--format=%(upstream)%09%(upstream:short)%09%(upstream:remotename)%09%(upstream:remoteref)",
        &branch_ref,
    ]).await?;
    let mut fields = output.trim_end_matches('\n').split('\t');
    let (Some(full_ref), Some(label), Some(remote), Some(destination)) =
        (fields.next(), fields.next(), fields.next(), fields.next())
    else {
        return Ok(None);
    };
    if full_ref.is_empty() {
        // The branch has the code of a pull request whose own branch cannot be reached, so there is nowhere to push.
        let merge = git(dir, &["config", "--get", &format!("branch.{branch}.merge")]).await.unwrap_or_default();
        let pull = merge.trim().strip_prefix("refs/").filter(|name| name.starts_with("pull/"));
        return Ok(pull.map(|pull| Tracking {
            full_ref: format!("refs/{pull}"), label: pull.to_owned(), remote: "origin".into(), destination: format!("refs/{pull}"),
        }));
    }
    Ok(Some(Tracking {
        full_ref: full_ref.to_owned(),
        label: label.to_owned(),
        remote: remote.to_owned(),
        destination: destination.to_owned(),
    }))
}

async fn counts(dir: &Path, head: &str, upstream: &str) -> AppResult<Option<(u64, u64)>> {
    let revision = format!("{upstream}^{{commit}}");
    let Ok(target) = git(
        dir,
        &["rev-parse", "--verify", "--end-of-options", &revision],
    )
    .await
    else {
        return Ok(None);
    };
    let revisions = format!("{head}...{}", target.trim());
    let output = git(
        dir,
        &["rev-list", "--left-right", "--count", &revisions, "--"],
    )
    .await?;
    let mut fields = output.split_whitespace();
    let result = fields
        .next()
        .and_then(|value| value.parse().ok())
        .zip(fields.next().and_then(|value| value.parse().ok()));
    result
        .map(Some)
        .ok_or_else(|| AppError::new("git", "Could not read upstream commit counts."))
}

async fn head_id(dir: &Path) -> Option<String> {
    git(dir, &["rev-parse", "--verify", "HEAD^{commit}"])
        .await
        .ok()
        .map(|output| output.trim().to_owned())
}

async fn push_remote_available(dir: &Path, remote: &str) -> bool {
    if remote.is_empty() || remote == "." {
        return false;
    }
    git(dir, &["remote", "get-url", "--push", "--all", "--", remote])
        .await
        .is_ok_and(|urls| urls.lines().count() == 1 && !urls.trim().is_empty())
}

async fn remote_status(dir: &Path, writable: bool) -> AppResult<RemoteStatus> {
    let branch = git::current_branch(dir).await;
    let head = head_id(dir).await;
    let tracking = match &branch {
        Some(branch) => tracking(dir, branch).await?,
        None => None,
    };
    let (ahead, behind) = match (&head, &tracking) {
        (Some(head), Some(tracking)) => counts(dir, head, &tracking.full_ref).await?.unzip(),
        _ => (None, None),
    };
    let candidate = tracking
        .as_ref()
        .map_or("origin", |tracking| tracking.remote.as_str());
    let valid_destination = tracking
        .as_ref()
        .is_none_or(|tracking| tracking.remote_branch().is_some());
    let remote =
        if branch.is_some() && valid_destination && push_remote_available(dir, candidate).await {
            Some(candidate.to_owned())
        } else {
            None
        };
    let github_repository = discover_github_origin(dir).await;
    Ok(RemoteStatus {
        branch,
        head,
        upstream: tracking.map(|tracking| tracking.label),
        remote,
        ahead,
        behind,
        github_repository,
        writable,
    })
}

#[tauri::command]
pub async fn git_remote_status(
    st: St<'_>,
    project_id: String,
    session_id: Option<String>,
) -> AppResult<Option<RemoteStatus>> {
    let folder = file_root(&st.db.lock(), &project_id, session_id.as_deref())?;
    let dir = Path::new(&folder.work_dir);
    if !git::is_repo(dir).await {
        return Ok(None);
    }
    let writable = writable_worktree(&st, &project_id, session_id.as_deref()).await.is_ok();
    remote_status(dir, writable).await.map(Some)
}

async fn require_current(dir: &Path, branch: &str, head: &str) -> AppResult<()> {
    if is_oid(head)
        && git::current_branch(dir).await.as_deref() == Some(branch)
        && head_id(dir).await.as_deref() == Some(head)
    {
        Ok(())
    } else {
        Err(AppError::new(
            "git_checkout_changed",
            "The worktree branch or commit changed. Refresh and try again.",
        ))
    }
}

pub(crate) async fn network_git(dir: &Path, args: &[&str]) -> AppResult<String> {
    let mut command = Command::new("git");
    command
        .arg("-C")
        .arg(dir)
        .args(args)
        .env("GIT_TERMINAL_PROMPT", "0")
        .kill_on_drop(true);
    let output = tokio::time::timeout(Duration::from_secs(30), command.output())
        .await
        .map_err(|_| {
            AppError::new(
                "git_remote_timeout",
                "Git did not respond in time. Check the remote state before retrying.",
            )
        })??;
    if !output.status.success() {
        let stdout = String::from_utf8_lossy(&output.stdout);
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(AppError::new(
            "git_remote",
            format!("{}\n{}", stderr.trim(), stdout.trim()).trim(),
        ));
    }
    Ok(String::from_utf8_lossy(&output.stdout).into_owned())
}

async fn push_branch(dir: &Path, branch: &str, head: &str) -> AppResult<()> {
    require_current(dir, branch, head).await?;
    let tracking = tracking(dir, branch).await?;
    let (remote, destination) = match &tracking {
        Some(tracking) => (tracking.remote.as_str(), tracking.destination.to_owned()),
        None => ("origin", format!("refs/heads/{branch}")),
    };
    if !destination.starts_with("refs/heads/")
        || git(dir, &["check-ref-format", &destination]).await.is_err()
        || !push_remote_available(dir, remote).await
    {
        return Err(AppError::new(
            "git_remote",
            "This branch needs a configured remote branch or a single origin push URL.",
        ));
    }
    let refspec = format!("{head}:{destination}");
    network_git(
        dir,
        &[
            "push",
            "--porcelain",
            "--no-force",
            "--no-mirror",
            "--no-follow-tags",
            "--recurse-submodules=no",
            "--",
            remote,
            &refspec,
        ],
    )
    .await?;
    if tracking.is_none() {
        let upstream = format!("refs/remotes/{remote}/{branch}");
        let option = format!("--set-upstream-to={upstream}");
        git(dir, &["branch", &option, "--", branch])
            .await
            .map_err(|error| {
                AppError::new(
                    "git_upstream",
                    format!(
                        "The branch was published, but its upstream could not be set. {}",
                        error.message
                    ),
                )
            })?;
    }
    Ok(())
}

#[tauri::command]
pub async fn git_push_branch(
    st: St<'_>,
    project_id: String,
    session_id: Option<String>,
    expected_branch: String,
    expected_head: String,
) -> AppResult<()> {
    let _lifecycle = crate::folder_terminal::LIFECYCLE.lock().await;
    let dir = writable_worktree(&st, &project_id, session_id.as_deref()).await?;
    push_branch(&dir, &expected_branch, &expected_head).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    async fn run(dir: &Path, args: &[&str]) -> String {
        git(dir, args)
            .await
            .unwrap()
            .trim_end_matches('\n')
            .to_owned()
    }

    async fn repo_with_origin(dir: &Path) -> (std::path::PathBuf, std::path::PathBuf) {
        let repo = dir.join("repo");
        let origin = dir.join("origin");
        run(
            dir,
            &["init", "--initial-branch=main", repo.to_str().unwrap()],
        )
        .await;
        run(
            dir,
            &[
                "init",
                "--initial-branch=main",
                "--bare",
                origin.to_str().unwrap(),
            ],
        )
        .await;
        run(&repo, &["config", "user.name", "Test"]).await;
        run(&repo, &["config", "user.email", "test@example.com"]).await;
        run(&repo, &["commit", "--allow-empty", "-m", "initial"]).await;
        run(
            &repo,
            &["remote", "add", "origin", origin.to_str().unwrap()],
        )
        .await;
        run(&repo, &["push", "--set-upstream", "origin", "main"]).await;
        (repo, origin)
    }

    #[tokio::test]
    async fn publish_tracks_exact_branch_commit_and_push_rejects_non_fast_forward() {
        let temp = TempDir::new().unwrap();
        let (repo, origin) = repo_with_origin(temp.path()).await;
        let worktree = temp.path().join("feature");
        git::worktree_add(&repo, &worktree, "feature", "main")
            .await
            .unwrap();
        run(&worktree, &["commit", "--allow-empty", "-m", "feature"]).await;
        let published_head = head_id(&worktree).await.unwrap();
        let before = remote_status(&worktree, true).await.unwrap();
        assert_eq!(before.branch.as_deref(), Some("feature"));
        assert_eq!(before.remote.as_deref(), Some("origin"));
        assert_eq!(before.upstream, None);
        assert_eq!(before.ahead, None);
        assert!(push_branch(&worktree, "another-branch", &published_head)
            .await
            .is_err());
        push_branch(&worktree, "feature", &published_head)
            .await
            .unwrap();
        assert_eq!(
            run(&origin, &["rev-parse", "refs/heads/feature"]).await,
            published_head
        );

        run(&worktree, &["commit", "--allow-empty", "-m", "next"]).await;
        let next_head = head_id(&worktree).await.unwrap();
        let after = remote_status(&worktree, true).await.unwrap();
        assert_eq!(after.upstream.as_deref(), Some("origin/feature"));
        assert_eq!((after.ahead, after.behind), (Some(1), Some(0)));
        assert!(push_branch(&worktree, "feature", &published_head)
            .await
            .is_err());
        push_branch(&worktree, "feature", &next_head).await.unwrap();

        // The code of a pull request whose fork cannot be reached must not go to the base repository.
        run(&worktree, &["switch", "-q", "--no-track", "-c", "pr-12-patch"]).await;
        assert_eq!(remote_status(&worktree, true).await.unwrap().remote.as_deref(), Some("origin"));
        run(&worktree, &["config", "branch.pr-12-patch.remote", "origin"]).await;
        run(&worktree, &["config", "branch.pr-12-patch.merge", "refs/pull/12/head"]).await;
        let status = remote_status(&worktree, true).await.unwrap();
        assert_eq!((status.remote, status.upstream.as_deref()), (None, Some("pull/12/head")));
        assert!(push_branch(&worktree, "pr-12-patch", &next_head).await.is_err());
        run(&worktree, &["switch", "-q", "feature"]).await;

        run(&worktree, &["reset", "--hard", &published_head]).await;
        let until = remote_status(&worktree, true).await.unwrap();
        assert_eq!((until.ahead, until.behind), (Some(0), Some(1)));
        assert!(push_branch(&worktree, "feature", &published_head)
            .await
            .is_err());
        assert_eq!(
            run(&origin, &["rev-parse", "refs/heads/feature"]).await,
            next_head
        );
    }

    #[tokio::test]
    async fn resolves_remote_branch_and_full_sha_without_using_remote_head_or_tag_objects() {
        let temp = TempDir::new().unwrap();
        let (repo, _) = repo_with_origin(temp.path()).await;
        let remote_head = head_id(&repo).await.unwrap();
        run(
            &repo,
            &[
                "symbolic-ref",
                "refs/remotes/origin/HEAD",
                "refs/remotes/origin/main",
            ],
        )
        .await;
        run(&repo, &["commit", "--allow-empty", "-m", "local"]).await;
        let local_head = head_id(&repo).await.unwrap();
        assert_ne!(remote_head, local_head);
        assert_eq!(remote_branches(&repo).await.unwrap(), ["origin/main"]);

        let resolved = resolve_base(&repo, &BaseRef::Remote { name: "origin/main".into() }).await.unwrap();
        assert_eq!(resolved, remote_head);
        let worktree = temp.path().join("new-worktree");
        git::worktree_add_from_commit(&repo, &worktree, "from-remote", &resolved)
            .await
            .unwrap();
        assert_eq!(
            head_id(&worktree).await.as_deref(),
            Some(remote_head.as_str())
        );
        assert_eq!(
            git::current_branch(&worktree).await.as_deref(),
            Some("from-remote")
        );

        let resolve = |base| {
            let repo = repo.clone();
            async move { resolve_base(&repo, &base).await }
        };
        for base in [BaseRef::Commit { sha: local_head.clone() }, BaseRef::Local { name: "main".into() }] {
            assert_eq!(resolve(base).await.unwrap(), local_head);
        }
        run(&repo, &["tag", "-a", "tag-object", "-m", "tag"]).await;
        let tag = run(&repo, &["rev-parse", "refs/tags/tag-object"]).await;
        for base in [
            BaseRef::Remote { name: "origin/HEAD".into() },
            BaseRef::Local { name: "tag-object".into() },
            BaseRef::Commit { sha: "HEAD".into() },
            BaseRef::Commit { sha: tag },
        ] {
            assert_eq!(resolve(base).await.unwrap_err().code, "base_not_found");
        }
    }

    #[tokio::test]
    async fn fetches_the_latest_commit_of_a_remote_branch_and_keeps_the_last_known_one() {
        let temp = TempDir::new().unwrap();
        let (repo, origin) = repo_with_origin(temp.path()).await;
        let main = BaseRef::Remote { name: "origin/main".into() };
        let known = head_id(&repo).await.unwrap();
        assert_eq!(git::default_base(&repo).await.unwrap(), Some(main.clone()));

        let other = temp.path().join("other");
        run(temp.path(), &["clone", origin.to_str().unwrap(), other.to_str().unwrap()]).await;
        run(&other, &["-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "--allow-empty", "-m", "newer"]).await;
        run(&other, &["push"]).await;
        let newer = head_id(&other).await.unwrap();

        assert_eq!(resolve_base(&repo, &main).await.unwrap(), known);
        fetch_branch(&repo, "origin/main").await.unwrap();
        assert_eq!(resolve_base(&repo, &main).await.unwrap(), newer);
        assert_eq!(head_id(&repo).await.unwrap(), known, "the local branch stays");

        // Another start of a session can fetch at the same time.
        run(&other, &["-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "--allow-empty", "-m", "newest"]).await;
        run(&other, &["push"]).await;
        let (one, two) = tokio::join!(fetch_branch(&repo, "origin/main"), fetch_branch(&repo, "origin/main"));
        one.and(two).unwrap();
        let newer = head_id(&other).await.unwrap();

        for gone in ["origin/missing", "elsewhere/main"] {
            assert!(fetch_branch(&repo, gone).await.is_err());
        }
        std::fs::rename(&origin, temp.path().join("offline")).unwrap();
        assert!(fetch_branch(&repo, "origin/main").await.is_err());
        assert_eq!(resolve_base(&repo, &main).await.unwrap(), newer);

        run(&repo, &["remote", "remove", "origin"]).await;
        assert_eq!(git::default_base(&repo).await.unwrap(), Some(BaseRef::Local { name: "main".into() }));
    }
}
