use crate::{
    error::{AppError, AppResult},
    state::AppState,
    store,
    worktree_cleanup::Merged,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    collections::{BTreeMap, BTreeSet},
    path::Path,
    sync::Arc,
    time::Duration,
};
use tauri::State;
use tokio::process::Command;

use accounts::{Accounts, Signed};

pub mod accounts;
pub mod attachments;
pub(crate) mod checkout;
pub mod detail;
pub mod items;
pub mod mentions;

#[derive(Default)]
pub struct PullRequests(tokio::sync::Mutex<()>);

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct PullRequestAuthor {
    login: String,
    avatar_url: Option<String>,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct PullRequest {
    number: u64,
    title: String,
    state: String,
    is_draft: bool,
    review_decision: Option<String>,
    merge_state_status: String,
    base_ref_name: String,
    head_ref_name: Option<String>,
    head_ref_oid: Option<String>,
    updated_at: Option<String>,
    author: Option<PullRequestAuthor>,
    #[serde(default)]
    ci: Option<String>,
    #[serde(default)]
    role: String,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct WorktreePull {
    number: u64,
    head_ref_name: String,
    #[serde(default)]
    head_ref_oid: String,
    state: String,
    is_draft: bool,
}

/// The branches that were merged. One with an open pull request is still in use.
fn merged_branches(pulls: &[WorktreePull]) -> Vec<Merged> {
    let open = |branch: &str| pulls.iter().any(|pull| pull.state == "OPEN" && pull.head_ref_name == branch);
    pulls.iter()
        .filter(|pull| pull.state == "MERGED" && !open(&pull.head_ref_name))
        .map(|pull| Merged { branch: pull.head_ref_name.clone(), head: pull.head_ref_oid.clone() })
        .collect()
}

/// The pull requests of a repository, as the last refresh found them.
#[derive(Clone, Deserialize, Serialize)]
struct Snapshot {
    /// The open ones.
    pulls: Vec<PullRequest>,
    recent_pulls: Vec<PullRequest>,
    worktree_pulls: Vec<WorktreePull>,
}

fn error(code: &str, message: &str) -> AppError {
    AppError::new(code, message)
}

fn repository_name(value: &str) -> Option<String> {
    let (owner, repo) = value.split_once('/')?;
    let valid = |part: &str| {
        !part.is_empty()
            && part != "."
            && part != ".."
            && part
                .bytes()
                .all(|ch| ch.is_ascii_alphanumeric() || b"-_.".contains(&ch))
    };
    (valid(owner) && valid(repo)).then(|| value.to_ascii_lowercase())
}

fn origin_repo(origin: &str) -> Option<(&str, String)> {
    let origin = origin.trim();
    let (host, path) = if let Some(path) = origin.strip_prefix("https://github.com/") {
        ("github.com", path)
    } else if let Some(rest) = origin.strip_prefix("ssh://git@") {
        rest.split_once('/')?
    } else {
        origin.strip_prefix("git@")?.split_once(':')?
    };
    if !host.as_bytes().first()?.is_ascii_alphanumeric()
        || !host
            .bytes()
            .all(|ch| ch.is_ascii_alphanumeric() || b"-_.".contains(&ch))
    {
        return None;
    }
    let repo = repository_name(path.strip_suffix(".git").unwrap_or(path))?;
    Some((host, repo))
}

async fn is_github_host(host: &str) -> bool {
    if host.eq_ignore_ascii_case("github.com") {
        return true;
    }

    let mut ssh = Command::new("ssh");
    ssh.args(["-G", "-l", "git", "--", host]);
    let Ok(output) = command(ssh).await else {
        return false;
    };
    output.status.success()
        && String::from_utf8_lossy(&output.stdout).lines().any(|line| {
            line.strip_prefix("hostname ")
                .is_some_and(|name| name.trim().eq_ignore_ascii_case("github.com"))
        })
}

async fn command(mut command: Command) -> AppResult<std::process::Output> {
    command.kill_on_drop(true);
    tokio::time::timeout(Duration::from_secs(20), command.output())
        .await
        .map_err(|_| error("offline", "GitHub request timed out."))?
        .map_err(|_| error("unavailable", "Could not run a required command."))
}

pub(crate) async fn discover_github_origin(path: &Path) -> Option<String> {
    let mut git = Command::new("git");
    // Let Git apply includes and url.*.insteadOf before resolving any SSH alias.
    git.arg("-C").arg(path).args(["remote", "get-url", "--", "origin"]);
    let result = command(git).await.ok()?;
    if !result.status.success() {
        return None;
    }
    let urls = std::str::from_utf8(&result.stdout).ok()?;
    let mut urls = urls.lines();
    let (host, repo) = origin_repo(urls.next()?)?;
    if urls.next().is_some() {
        return None;
    }
    is_github_host(host).await.then_some(repo)
}

#[derive(Clone)]
struct GitHubCli {
    path: std::path::PathBuf,
    token: Option<Arc<str>>,
}

impl GitHubCli {
    fn command(&self) -> Command {
        let mut cmd = Command::new(&self.path);
        cmd.env("GH_PROMPT_DISABLED", "1")
            .env("GH_NO_UPDATE_NOTIFIER", "1");
        if let Some(token) = &self.token {
            cmd.env("GH_TOKEN", token.as_ref());
        }
        cmd
    }

    async fn with_account(mut self, account: &str) -> AppResult<Self> {
        let mut cmd = self.command();
        cmd.args([
            "auth",
            "token",
            "--hostname",
            "github.com",
            "--user",
            account,
        ])
        .env_remove("GH_TOKEN")
        .env_remove("GITHUB_TOKEN");
        let output = command(cmd).await?;
        let token = std::str::from_utf8(&output.stdout)
            .unwrap_or_default()
            .trim();
        if !output.status.success() || token.is_empty() {
            return Err(error(
                "access",
                "Sign in with GitHub CLI or choose another account in Settings → GitHub.",
            ));
        }
        self.token = Some(Arc::from(token));
        Ok(self)
    }
}

async fn github_cli() -> AppResult<GitHubCli> {
    let path = tokio::task::spawn_blocking(|| crate::hc::which_in_login_shell("gh"))
        .await
        .ok()
        .flatten()
        .or_else(|| {
            std::env::split_paths(&std::env::var_os("PATH")?)
                .map(|path| path.join("gh"))
                .find(|path| path.is_file())
        })
        .ok_or_else(|| {
            error(
                "unavailable",
                "Install GitHub CLI and sign in with gh auth login.",
            )
        })?;
    Ok(GitHubCli { path, token: None })
}

pub(crate) async fn github_cli_binary() -> Option<std::path::PathBuf> {
    github_cli().await.ok().map(|cli| cli.path)
}

async fn api(gh: &GitHubCli, args: &[&str]) -> AppResult<Value> {
    let mut cmd = gh.command();
    cmd.args(["api", "--hostname", "github.com"]).args(args);
    let output = command(cmd).await?;
    if !output.status.success() {
        return Err(failure(&output.stderr));
    }
    Ok(serde_json::from_slice(&output.stdout)?)
}

/// What a failed request says about the access to GitHub.
fn failure(stderr: &[u8]) -> AppError {
    let message = String::from_utf8_lossy(stderr);
    if message.contains("gh auth login")
        || message.contains("HTTP 404")
        || message.contains("HTTP 401")
        || message.contains("HTTP 403") && !message.to_lowercase().contains("rate limit")
        || message.contains("Could not resolve to a Repository")
        || message.contains("Resource not accessible")
    {
        return error("access", "GitHub access is unavailable. Check your GitHub CLI sign-in and repository permissions.");
    }
    error(
        "offline",
        "Could not refresh from GitHub. Try again shortly.",
    )
}

const PULLS_QUERY: &str = r#"
query($owner:String!, $name:String!, $endCursor:String) {
  viewer { login }
  repository(owner:$owner,name:$name) {
    pullRequests(states:OPEN,first:50,after:$endCursor) {
      pageInfo { endCursor hasNextPage }
      nodes {
        number title state isDraft reviewDecision mergeStateStatus baseRefName headRefName updatedAt headRefOid
        headRepository { nameWithOwner }
        author { login avatarUrl(size:48) }
        statusCheckRollup { state }
        reviewRequests(first:100) { nodes { requestedReviewer { ... on User { login } } } }
      }
    }
    recent: pullRequests(states:[MERGED,CLOSED],first:50,orderBy:{field:UPDATED_AT,direction:DESC}) {
      nodes {
        number title state isDraft reviewDecision mergeStateStatus baseRefName headRefName updatedAt headRefOid
        headRepository { nameWithOwner }
        author { login avatarUrl(size:48) }
        statusCheckRollup { state }
      }
    }
  }
}"#;

async fn graphql(
    gh: &GitHubCli,
    repo: &str,
    query: &str,
    fields: &[&str],
) -> AppResult<Vec<Value>> {
    let (owner, name) = repo
        .split_once('/')
        .ok_or_else(|| error("repository", "Invalid repository."))?;
    let query = format!("query={query}");
    let owner = format!("owner={owner}");
    let name = format!("name={name}");
    let mut args = vec![
        "graphql",
        "--paginate",
        "--slurp",
        "-f",
        &query,
        "-f",
        &owner,
        "-f",
        &name,
    ];
    args.extend_from_slice(fields);
    Ok(serde_json::from_value(api(gh, &args).await?)?)
}

fn same_account(value: &Value, account: &str) -> bool {
    value
        .as_str()
        .is_some_and(|login| login.eq_ignore_ascii_case(account))
}

fn verify_viewer(page: &Value, account: &str) -> AppResult<()> {
    if !same_account(&page["data"]["viewer"]["login"], account) {
        return Err(error(
            "access",
            "GitHub CLI account changed. Refresh to continue.",
        ));
    }
    Ok(())
}

async fn remote_snapshot(gh: &GitHubCli, repo: &str, account: &str) -> AppResult<Snapshot> {
    let pull_request = |node: &Value, role: &str| -> AppResult<PullRequest> {
        let mut pr: PullRequest = serde_json::from_value(node.clone())?;
        pr.ci = node["statusCheckRollup"]["state"].as_str().map(str::to_owned);
        pr.role = role.into();
        Ok(pr)
    };
    let mut pulls = BTreeMap::new();
    let mut recent_pulls = Vec::new();
    let mut worktree_pulls = BTreeMap::new();
    for (index, page) in graphql(gh, repo, PULLS_QUERY, &[])
        .await?
        .into_iter()
        .enumerate()
    {
        verify_viewer(&page, account)?;
        let repository = &page["data"]["repository"];
        let open = repository["pullRequests"]["nodes"]
            .as_array()
            .ok_or_else(|| {
                error(
                    "access",
                    "Could not list pull requests for this repository.",
                )
            })?;
        let recent = repository["recent"]["nodes"]
            .as_array()
            .filter(|_| index == 0);
        for node in open.iter().chain(recent.into_iter().flatten()) {
            if same_account(&node["headRepository"]["nameWithOwner"], repo) {
                let pull: WorktreePull = serde_json::from_value(node.clone())?;
                if pull.number > 0 && !pull.head_ref_name.is_empty() {
                    worktree_pulls.insert(pull.number, pull);
                }
            }
        }
        let authored = |node: &Value| same_account(&node["author"]["login"], account);
        for node in recent.into_iter().flatten() {
            recent_pulls.push(pull_request(node, if authored(node) { "authored" } else { "" })?);
        }
        for node in open {
            let requested = || {
                let requests = node["reviewRequests"]["nodes"].as_array();
                requests.into_iter().flatten().any(|request| same_account(&request["requestedReviewer"]["login"], account))
            };
            let role = if authored(node) {
                "authored"
            } else if requested() {
                "requested"
            } else {
                ""
            };
            let pr = pull_request(node, role)?;
            pulls.insert(pr.number, pr);
        }
    }
    Ok(Snapshot {
        pulls: pulls.into_values().collect(),
        recent_pulls,
        worktree_pulls: worktree_pulls.into_values().collect(),
    })
}

fn snapshot_key(account: &str, repo: &str) -> String {
    format!("pull_request_lists:{}:{repo}", account.to_ascii_lowercase())
}

fn cached(st: &AppState, key: &str) -> AppResult<Option<Snapshot>> {
    store::setting_get(&st.db.lock(), key)?
        .map(|raw| serde_json::from_str(&raw).map_err(Into::into))
        .transpose()
}


#[derive(Serialize)]
pub struct GitHubProject {
    #[serde(flatten)]
    project: store::Project,
    repository: String,
}

async fn discover_projects(st: &AppState) -> AppResult<Vec<GitHubProject>> {
    let projects = store::project_list_by_status(&st.db.lock(), None)?;
    let mut repositories = Vec::new();
    for project in projects.into_iter().filter(|project| !project.missing) {
        if let Some(repository) = discover_github_origin(Path::new(&project.path)).await {
            repositories.push(GitHubProject { project, repository });
        }
    }
    Ok(repositories)
}

async fn project_repositories(st: &AppState) -> AppResult<BTreeSet<String>> {
    let projects = discover_projects(st).await?;
    Ok(projects.into_iter().map(|project| project.repository).collect())
}

#[tauri::command]
pub async fn github_projects(st: State<'_, Arc<AppState>>) -> AppResult<Vec<GitHubProject>> {
    discover_projects(&st).await
}

#[tauri::command]
pub async fn pull_requests_refresh(
    st: State<'_, Arc<AppState>>,
    tracker: State<'_, PullRequests>,
    accounts: State<'_, Accounts>,
    github_account: Option<String>,
) -> AppResult<Value> {
    let _guard = tracker.0.lock().await;
    let mut groups = BTreeMap::<String, Vec<_>>::new();
    for GitHubProject { project, repository } in discover_projects(&st).await? {
        groups.entry(repository).or_default().push(project);
    }
    if groups.is_empty() {
        return Ok(serde_json::json!({"projects": {}}));
    }
    let mut results = serde_json::Map::new();
    let repositories = groups.keys().cloned().collect();
    let mut signed = accounts
        .by_repository(github_account.as_deref(), &repositories)
        .await?;
    let mut jobs = tokio::task::JoinSet::new();
    for (repo, projects) in groups {
        let Some(Signed { login: account, gh }) = signed.remove(&repo) else {
            continue;
        };
        let st = Arc::clone(&st);
        jobs.spawn(async move {
            let key = snapshot_key(&account, &repo);
            let old = cached(&st, &key)?;
            let (snapshot, issue) = match remote_snapshot(&gh, &repo, &account).await {
                Ok(snapshot) => {
                    store::setting_set(&st.db.lock(), &key, &serde_json::to_string(&snapshot)?)?;
                    (Some(snapshot), None)
                }
                Err(issue) if issue.code == "offline" => (old, Some(issue.message)),
                Err(issue) => (None, Some(issue.message)),
            };
            Ok::<_, AppError>((repo, account, projects, snapshot, issue))
        });
    }
    let mut merged = Vec::new();
    while let Some(result) = jobs.join_next().await {
        let (repo, account, projects, snapshot, issue) =
            result.map_err(|_| error("unavailable", "Could not refresh Pull Requests."))??;
        let pulls = snapshot
            .as_ref()
            .map(|state| state.pulls.as_slice())
            .unwrap_or_default();
        let recent_pulls = snapshot
            .as_ref()
            .map(|state| state.recent_pulls.as_slice())
            .unwrap_or_default();
        let worktree_pulls = snapshot
            .as_ref()
            .map(|state| state.worktree_pulls.as_slice())
            .unwrap_or_default();
        if issue.is_none() {
            let branches = merged_branches(worktree_pulls);
            merged.extend(projects.iter().map(|project| (project.clone(), branches.clone())));
        }
        for project in &projects {
            results.insert(
                project.id.clone(),
                serde_json::json!({"repository": repo, "account": account, "error": issue, "stale": issue.is_some() && snapshot.is_some(), "pulls": pulls, "recentPulls": recent_pulls, "worktreePulls": worktree_pulls}),
            );
        }
    }
    let cleanup = Arc::clone(&st);
    tokio::spawn(async move {
        for (project, branches) in merged {
            crate::worktree_cleanup::clean_up(&cleanup, &project, &branches).await;
        }
    });
    Ok(serde_json::json!({"projects": results}))
}

#[tauri::command]
pub async fn pull_request_open(repository: String, number: u64) -> AppResult<()> {
    let repo = repository_name(&repository)
        .filter(|_| number > 0)
        .ok_or_else(|| error("repository", "Invalid pull request link."))?;
    open_github_url(format!("https://github.com/{repo}/pull/{number}"), "pull request").await
}

async fn open_github_url(url: String, subject: &str) -> AppResult<()> {
    let launcher = if cfg!(target_os = "macos") {
        "open"
    } else {
        "xdg-open"
    };
    let mut cmd = Command::new(launcher);
    cmd.arg(url);
    if command(cmd).await?.status.success() {
        Ok(())
    } else {
        Err(AppError::new(
            "unavailable",
            format!("Could not open the {subject} in your browser."),
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::path::Path;

    #[test]
    fn validates_origins_and_browser_paths() {
        assert_eq!(
            origin_repo("git@github.com:Org/Repo.git"),
            Some(("github.com", "org/repo".into()))
        );
        assert_eq!(
            origin_repo("https://github.com/Org/Repo.git"),
            Some(("github.com", "org/repo".into()))
        );
        for origin in [
            "git@github-soratech:Org/Repo.git",
            "ssh://git@github-soratech/Org/Repo.git",
        ] {
            assert_eq!(
                origin_repo(origin),
                Some(("github-soratech", "org/repo".into()))
            );
        }
        for invalid in [
            "git@-G:Org/Repo",
            "git@github.com;command:Org/Repo",
            "https://github.com.evil/Org/Repo",
            "https://github.com/Org/..",
            "https://github.com/user@evil/Repo",
            "https://github.com/Org/Repo?query",
            "https://github.com/Org/Repo/extra",
        ] {
            assert_eq!(origin_repo(invalid), None);
        }
        assert_ne!(snapshot_key("a", "org/repo"), snapshot_key("b", "org/repo"));
    }

    #[tokio::test]
    async fn discovers_origin_after_git_config_rewrite() {
        let repo = tempfile::tempdir().unwrap();
        async fn git(path: &Path, args: &[&str]) {
            let mut git = Command::new("git");
            git.arg("-C").arg(path).args(args);
            assert!(command(git).await.unwrap().status.success());
        }

        let path = repo.path();
        assert!(discover_github_origin(path).await.is_none());
        git(repo.path(), &["init", "--quiet"]).await;
        assert!(discover_github_origin(path).await.is_none());
        git(
            repo.path(),
            &[
                "remote",
                "add",
                "origin",
                "git@herdsman-config-test:Org/Repo.git",
            ],
        )
        .await;
        git(
            repo.path(),
            &[
                "config",
                "--local",
                "url.https://github.com/.insteadOf",
                "git@herdsman-config-test:",
            ],
        )
        .await;

        assert_eq!(
            discover_github_origin(path).await.as_deref(),
            Some("org/repo")
        );
    }

    #[tokio::test]
    async fn refresh_tells_the_open_the_recent_and_the_own_pull_requests_apart() {
        use std::{fs, os::unix::fs::PermissionsExt};

        let fixture = tempfile::tempdir().unwrap();
        let dir = fixture.path();
        let gh = dir.join("gh");
        fs::write(
            &gh,
            r#"#!/bin/sh
cd "$(dirname "$0")" || exit 1
case "$*" in
  "auth token --hostname github.com --user me") printf "test-token" ;;
  *pullRequests*) test "$GH_TOKEN" = "test-token" && cat pulls ;;
  *) exit 1 ;;
esac
"#,
        )
        .unwrap();
        fs::set_permissions(&gh, fs::Permissions::from_mode(0o700)).unwrap();
        let gh = GitHubCli {
            path: gh,
            token: None,
        };
        let gh = gh.with_account("me").await.unwrap();
        let write =
            |name: &str, value: Value| fs::write(dir.join(name), value.to_string()).unwrap();
        let list = |requested| {
            let reviewers = if requested {
                vec![json!({"requestedReviewer":{"login":"me"}})]
            } else {
                vec![]
            };
            json!([{"data":{"viewer":{"login":"me"},"repository":{"pullRequests":{"nodes":[
                {"number":1,"title":"Change","headRefName":"feature/work","state":"OPEN","isDraft":false,
                 "mergeStateStatus":"CLEAN","baseRefName":"main","updatedAt":"2026-11-26T00:00:00Z",
                 "headRepository":{"nameWithOwner":"Org/Repo"},
                 "author":{"login":"other","avatarUrl":"https://avatars.githubusercontent.com/u/1"},"reviewRequests":{"nodes":reviewers}},
                {"number":2,"title":"Contributor change","headRefName":"feature/work","state":"OPEN","isDraft":false,
                 "mergeStateStatus":"CLEAN","baseRefName":"main","statusCheckRollup":{"state":"SUCCESS"},
                 "headRepository":{"nameWithOwner":"other/repo"},
                 "author":{"login":"contributor","avatarUrl":"https://avatars.githubusercontent.com/u/2"}}
            ]},"recent":{"nodes":[
                {"number":3,"title":"Merged change","headRefName":"feature/work","state":"MERGED","isDraft":false,
                 "mergeStateStatus":"UNKNOWN","baseRefName":"main","headRepository":{"nameWithOwner":"org/repo"},
                 "author":{"login":"me","avatarUrl":"https://avatars.githubusercontent.com/u/3"}},
                {"number":4,"title":"Closed change","headRefName":"feature/closed","state":"CLOSED","isDraft":false,
                 "mergeStateStatus":"UNKNOWN","baseRefName":"main","headRepository":{"nameWithOwner":"org/repo"}}
            ]}}}}])
        };
        write("pulls", list(true));
        let snapshot = remote_snapshot(&gh, "org/repo", "me").await.unwrap();
        let shown = |pulls: &[PullRequest]| pulls.iter().map(|pull| (pull.number, pull.state.clone(), pull.role.clone())).collect::<Vec<_>>();
        assert_eq!(shown(&snapshot.pulls), [(1, "OPEN".into(), "requested".into()), (2, "OPEN".into(), "".into())]);
        assert_eq!(shown(&snapshot.recent_pulls), [(3, "MERGED".into(), "authored".into()), (4, "CLOSED".into(), "".into())]);
        assert_eq!(snapshot.pulls[0].head_ref_name.as_deref(), Some("feature/work"));
        assert_eq!(snapshot.pulls[0].updated_at.as_deref(), Some("2026-11-26T00:00:00Z"));
        assert_eq!(snapshot.pulls[1].ci.as_deref(), Some("SUCCESS"));
        let author = snapshot.pulls[1].author.as_ref().unwrap();
        assert_eq!(author.login, "contributor");
        assert_eq!(author.avatar_url.as_deref(), Some("https://avatars.githubusercontent.com/u/2"));
        let branches: Vec<_> = snapshot.worktree_pulls.iter().map(|pull| (pull.number, pull.state.as_str())).collect();
        assert_eq!(branches, [(1, "OPEN"), (3, "MERGED"), (4, "CLOSED")]);

        // Nobody waits for the review any more.
        write("pulls", list(false));
        assert_eq!(remote_snapshot(&gh, "org/repo", "me").await.unwrap().pulls[0].role, "");
        assert!(remote_snapshot(&gh, "org/repo", "somebody-else").await.is_err());
    }

    #[test]
    fn a_branch_is_merged_when_no_pull_request_of_it_is_open() {
        let pull = |number: u64, branch: &str, state: &str| WorktreePull {
            number, head_ref_name: branch.into(), head_ref_oid: format!("head-{number}"), state: state.into(), is_draft: false,
        };
        let merged = merged_branches(&[
            pull(1, "done", "MERGED"), pull(2, "again", "MERGED"), pull(3, "again", "OPEN"), pull(4, "dropped", "CLOSED"),
        ]);
        assert_eq!(merged, [Merged { branch: "done".into(), head: "head-1".into() }]);
        // Snapshots of older versions have no head commit, so nothing is deleted because of them.
        let old: WorktreePull = serde_json::from_value(serde_json::json!({"number": 1, "headRefName": "done", "state": "MERGED", "isDraft": false})).unwrap();
        assert_eq!(merged_branches(&[old])[0].head, "");
    }
}
