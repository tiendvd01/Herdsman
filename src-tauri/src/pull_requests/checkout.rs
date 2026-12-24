//! Brings the code of a pull request into the repository, for the worktree in which a session works on it.
use super::{accounts::signed_in_as, api, discover_github_origin, error, is_github_host, origin_repo, repository_name};
use crate::{
    commands::git_remote::{fetch_branch, network_git, resolve_base},
    error::AppResult,
    git::{git, BaseRef},
};
use serde_json::Value;
use std::path::Path;

/// The head of an open pull request.
#[derive(Debug, PartialEq)]
pub(crate) struct Head {
    number: u64,
    branch: String,
    commit: String,
    from: From,
}

#[derive(Debug, PartialEq)]
enum From {
    SameRepository,
    Fork { repository: String },
    DeletedFork,
}

/// The code of a pull request, as the repository has it now.
pub(crate) struct Fetched {
    pub commit: String,
    /// The remote branch that a push updates, for example "origin/fix/login". None when only its code could be fetched.
    pub upstream: Option<String>,
    /// The number of a pull request that comes from another repository.
    fork: Option<u64>,
}

impl Fetched {
    pub(crate) fn fork_is_missing(&self) -> bool {
        self.fork.is_some() && self.upstream.is_none()
    }

    /// Makes a push from the local branch update the pull request. For a fork that cannot be reached, it goes nowhere.
    pub(crate) async fn track(&self, repo: &Path, branch: &str) -> AppResult<()> {
        let config = |name: &str| format!("branch.{branch}.{name}");
        if let Some(upstream) = &self.upstream {
            // The full name, because a local branch can be called like the remote one.
            git(repo, &["branch", "--quiet", &format!("--set-upstream-to=refs/remotes/{upstream}"), "--", branch]).await?;
            if self.fork.is_some() {
                // Else `remote.pushDefault` sends a plain `git push` to the base repository.
                let remote = git(repo, &["config", "--get", &config("remote")]).await?;
                git(repo, &["config", &config("pushRemote"), remote.trim_end_matches('\n')]).await?;
            }
        } else if let (Some(number), Err(_)) = (self.fork, git(repo, &["config", "--get", &config("merge")]).await) {
            // As GitHub CLI does it.
            git(repo, &["config", &config("remote"), "origin"]).await?;
            git(repo, &["config", &config("merge"), &format!("refs/pull/{number}/head")]).await?;
        }
        Ok(())
    }

    /// Brings a branch that is checked out in this folder to the state of the pull request. Refuses when that loses a commit or a file.
    pub(crate) async fn update(&self, dir: &Path, branch: &str) -> AppResult<()> {
        let Err(issue) = git(dir, &["merge", "--quiet", "--ff-only", "--no-overwrite-ignore", &self.commit]).await else { return Ok(()) };
        // After a force push, a branch that was once the remote one has no commits of its own.
        let Some(upstream) = &self.upstream else { return Err(issue) };
        let head = git(dir, &["rev-parse", "HEAD"]).await?;
        if git(dir, &["merge-base", "--fork-point", &format!("refs/remotes/{upstream}"), "HEAD"]).await.ok().as_ref() != Some(&head) {
            return Err(issue);
        }
        git(dir, &["switch", "--quiet", "--no-overwrite-ignore", "--no-track", "-C", branch, &self.commit]).await.map(|_| ())
    }

    /// Whether the folder has every commit of the pull request.
    pub(crate) async fn is_in(&self, dir: &Path) -> bool {
        git(dir, &["merge-base", "--is-ancestor", &self.commit, "HEAD"]).await.is_ok()
    }
}

impl Head {
    /// Asks GitHub as the account that works on this repository.
    pub(crate) async fn read(repo: &Path, number: u64, account: &str) -> AppResult<Self> {
        let repository = discover_github_origin(repo).await
            .ok_or_else(|| error("repository", "The origin of this project is not a GitHub repository."))?;
        let gh = signed_in_as(account).await?;
        let pull = api(&gh, &[&format!("repos/{repository}/pulls/{number}")]).await?;
        Self::parse(number, &pull)
    }

    #[cfg(test)]
    pub(crate) fn of_repository(number: u64, branch: &str) -> Self {
        Self { number, branch: branch.into(), commit: String::new(), from: From::SameRepository }
    }

    fn parse(number: u64, pull: &Value) -> AppResult<Self> {
        if pull["state"].as_str() != Some("open") {
            return Err(error("closed", "This pull request is no longer open."));
        }
        let head = &pull["head"];
        let text = |value: &Value| value.as_str().filter(|text| !text.is_empty()).map(str::to_owned);
        let (Some(branch), Some(commit)) = (text(&head["ref"]), text(&head["sha"])) else {
            return Err(error("unavailable", "GitHub did not name the branch of this pull request."));
        };
        let repository = |side: &Value| text(&side["repo"]["full_name"]).and_then(|name| repository_name(&name));
        let from = match repository(head) {
            // Not compared with the name in the URL of origin, because a repository can be renamed.
            Some(name) if Some(&name) == repository(&pull["base"]).as_ref() => From::SameRepository,
            Some(repository) => From::Fork { repository },
            None => From::DeletedFork,
        };
        Ok(Self { number, branch, commit, from })
    }

    /// The name of the local branch. A branch of a fork can have the name of one in the repository.
    pub(crate) fn local_branch(&self) -> String {
        match self.from {
            From::SameRepository => self.branch.clone(),
            // Not below "pr-12/", because a branch "pr-12" of the user would be in the way.
            _ => format!("pr-{}-{}", self.number, self.branch),
        }
    }

    /// Fetches the head branch, because only that can be the upstream of the local one. Else the copy that the
    /// repository itself has of every pull request.
    pub(crate) async fn fetch(&self, repo: &Path) -> AppResult<Fetched> {
        match self.fetch_head_branch(repo).await {
            Ok(Some(fetched)) => return Ok(fetched),
            Ok(None) => {}
            Err(issue) => eprintln!("Could not fetch the branch of pull request #{}: {issue}", self.number),
        }
        let copy = format!("refs/pull/{}/head", self.number);
        network_git(repo, &["fetch", "--quiet", "--no-tags", "--no-recurse-submodules", "--", "origin", &copy]).await?;
        let commit = resolve_base(repo, &BaseRef::Commit { sha: self.commit.clone() }).await?;
        Ok(Fetched { commit, upstream: None, fork: self.fork() })
    }

    fn fork(&self) -> Option<u64> {
        (self.from != From::SameRepository).then_some(self.number)
    }

    async fn fetch_head_branch(&self, repo: &Path) -> AppResult<Option<Fetched>> {
        let (remote, added) = match &self.from {
            From::SameRepository => ("origin".to_owned(), false),
            From::Fork { repository } => remote_of_fork(repo, repository).await?,
            From::DeletedFork => return Ok(None),
        };
        let upstream = format!("{remote}/{}", self.branch);
        let fetched = async {
            fetch_branch(repo, &upstream).await?;
            resolve_base(repo, &BaseRef::Remote { name: upstream.clone() }).await
        }.await;
        match fetched {
            Ok(commit) => Ok(Some(Fetched { commit, upstream: Some(upstream), fork: self.fork() })),
            Err(issue) => {
                if added {
                    git(repo, &["remote", "remove", &remote]).await?;
                }
                Err(issue)
            }
        }
    }
}

/// The remote of a fork, and whether it was added just now. A branch needs one to have an upstream.
async fn remote_of_fork(repo: &Path, repository: &str) -> AppResult<(String, bool)> {
    let remotes = git(repo, &["remote"]).await?;
    for remote in remotes.lines() {
        if github_url(repo, remote).await.is_some_and(|(_, name)| name == repository) {
            return Ok((remote.to_owned(), false));
        }
    }
    // The URL of origin with another repository, so that Git uses the same protocol and the same account.
    let (origin, base) = github_url(repo, "origin").await
        .ok_or_else(|| error("repository", "The origin of this project is not a GitHub repository."))?;
    let origin = origin.strip_suffix(".git").unwrap_or(&origin);
    let url = format!("{}{repository}.git", &origin[..origin.len() - base.len()]);
    let owner = repository.split_once('/').map_or(repository, |(owner, _)| owner);
    let name = [owner.to_owned(), repository.replace('/', "-")].into_iter()
        .find(|name| !remotes.lines().any(|remote| remote.eq_ignore_ascii_case(name)))
        .ok_or_else(|| error("git_remote", "The names for the remote of the fork are taken."))?;
    git(repo, &["remote", "add", "--", &name, &url]).await?;
    Ok((name, true))
}

/// The URL of a remote on GitHub and its repository: as it is in the config, else as Git resolves it.
async fn github_url(repo: &Path, remote: &str) -> Option<(String, String)> {
    for args in [&["config", "--get", &format!("remote.{remote}.url")][..], &["remote", "get-url", "--", remote]] {
        let url = git(repo, args).await.unwrap_or_default();
        let url = url.trim();
        if let Some((host, repository)) = origin_repo(url) {
            if is_github_host(host).await {
                return Some((url.to_owned(), repository));
            }
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::path::PathBuf;

    #[test]
    fn a_pull_request_names_its_head_and_where_it_comes_from() {
        // The repository was renamed after it was cloned.
        let pull = |state: &str, repo: Value| json!({
            "state": state, "base": {"repo": {"full_name": "me/renamed"}}, "head": {"ref": "fix/login", "sha": "a".repeat(40), "repo": repo},
        });
        let parse = |pull: Value| Head::parse(12, &pull);
        let same = parse(pull("open", json!({"full_name": "Me/Renamed"}))).unwrap();
        assert_eq!((&same.from, same.local_branch()), (&From::SameRepository, "fix/login".into()));
        let fork = parse(pull("open", json!({"full_name": "Other/app"}))).unwrap();
        assert_eq!(fork.from, From::Fork { repository: "other/app".into() });
        assert_eq!(fork.local_branch(), "pr-12-fix/login");
        assert_eq!(parse(pull("open", Value::Null)).unwrap().from, From::DeletedFork);
        assert_eq!(parse(json!({"state": "open", "head": {"ref": "a", "sha": "b"}})).unwrap().from, From::DeletedFork);
        assert_eq!(parse(pull("closed", Value::Null)).unwrap_err().code, "closed");
        assert_eq!(parse(json!({"state": "open"})).unwrap_err().code, "unavailable");
    }

    async fn run(dir: &Path, args: &[&str]) -> String {
        git(dir, args).await.unwrap_or_else(|error| panic!("{args:?}: {error}")).trim().to_owned()
    }

    /// A clone of me/app, whose pull request 12 is one commit on "patch" of other/app. Its Git finds GitHub in a folder.
    async fn repositories(root: &Path) -> (PathBuf, String) {
        let [origin, fork, repo] = ["github/me/app.git", "github/other/app.git", "repo"].map(|name| root.join(name));
        run(root, &["init", "-q", "--bare", "-b", "main", origin.to_str().unwrap()]).await;
        run(root, &["init", "-q", "-b", "main", "repo"]).await;
        for (name, value) in [
            ("user.name", "Test"), ("user.email", "test@example.com"),
            (&format!("url.{}/github/.insteadOf", root.display()), "git@github.com:"),
        ] {
            run(&repo, &["config", name, value]).await;
        }
        run(&repo, &["remote", "add", "origin", "git@github.com:me/app.git"]).await;
        run(&repo, &["commit", "-q", "--allow-empty", "-m", "Initial"]).await;
        run(&repo, &["push", "-q", "-u", "origin", "main"]).await;
        run(root, &["clone", "-q", "--bare", origin.to_str().unwrap(), fork.to_str().unwrap()]).await;
        let commit = run(&repo, &["-c", "user.name=Other", "commit-tree", "-p", "HEAD", "-m", "Patch", "HEAD^{tree}"]).await;
        run(&repo, &["push", "-q", fork.to_str().unwrap(), &format!("{commit}:refs/heads/patch")]).await;
        run(&repo, &["push", "-q", "origin", &format!("{commit}:refs/pull/12/head")]).await;
        run(&repo, &["reflog", "expire", "--expire=now", "--all"]).await;
        run(&repo, &["gc", "-q", "--prune=now"]).await;
        assert!(git(&repo, &["cat-file", "-e", &commit]).await.is_err(), "the clone does not have the commit yet");
        (repo, commit)
    }

    #[tokio::test]
    async fn fetches_the_branch_of_a_fork_or_the_copy_in_the_repository() {
        let root = tempfile::tempdir().unwrap();
        let root = root.path().canonicalize().unwrap();
        let (repo, commit) = repositories(&root).await;
        let head = |from| Head { number: 12, branch: "patch".into(), commit: commit.clone(), from };
        let fork_of = |repository: &str| head(From::Fork { repository: repository.into() });

        // No access to the fork: nothing of it stays, and the copy is used.
        for head in [fork_of("private/app"), head(From::DeletedFork)] {
            let fetched = head.fetch(&repo).await.unwrap();
            assert_eq!((fetched.commit.as_str(), fetched.upstream.as_deref(), fetched.fork_is_missing()), (commit.as_str(), None, true));
            assert_eq!(run(&repo, &["remote"]).await, "origin");
        }
        // A push then goes nowhere, and not into the base repository.
        run(&repo, &["branch", "--no-track", "pr-12-patch", &commit]).await;
        let missing = head(From::DeletedFork).fetch(&repo).await.unwrap();
        missing.track(&repo, "pr-12-patch").await.unwrap();
        assert_eq!(run(&repo, &["config", "branch.pr-12-patch.merge"]).await, "refs/pull/12/head");

        // A remote of the user has the name of the owner, and one on another host the name of the repository.
        run(&repo, &["remote", "add", "Other", "/elsewhere"]).await;
        run(&repo, &["remote", "add", "mirror", "git@gitlab.example:other/app.git"]).await;
        let fetched = fork_of("other/app").fetch(&repo).await.unwrap();
        assert_eq!((fetched.commit.as_str(), fetched.upstream.as_deref()), (commit.as_str(), Some("other-app/patch")));
        assert_eq!(run(&repo, &["config", "remote.other-app.url"]).await, "git@github.com:other/app.git");
        run(&repo, &["remote", "remove", "Other"]).await;
        run(&repo, &["remote", "remove", "other-app"]).await;
        let fetched = fork_of("other/app").fetch(&repo).await.unwrap();
        assert_eq!((fetched.upstream.as_deref(), fetched.fork_is_missing()), (Some("other/patch"), false));

        // The branch that could not be connected before is now, also next to a local branch with the name of the remote one.
        run(&repo, &["branch", "--no-track", "other/patch", "main"]).await;
        fetched.track(&repo, "pr-12-patch").await.unwrap();
        for (name, value) in [("remote", "other"), ("merge", "refs/heads/patch"), ("pushRemote", "other")] {
            assert_eq!(run(&repo, &["config", &format!("branch.pr-12-patch.{name}")]).await, value);
        }

        // The next time the remote of the fork is found by its URL.
        run(&repo, &["remote", "rename", "other", "friend"]).await;
        assert_eq!(remote_of_fork(&repo, "other/app").await.unwrap(), ("friend".to_owned(), false));

        // The branch of the same repository.
        run(&repo, &["push", "-q", "origin", &format!("{commit}:refs/heads/patch")]).await;
        assert_eq!(head(From::SameRepository).fetch(&repo).await.unwrap().upstream.as_deref(), Some("origin/patch"));
    }
}
