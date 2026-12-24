//! The accounts that GitHub CLI is signed in to, and which of them works on each repository.
use super::{api, command, error, failure, github_cli, project_repositories, GitHubCli};
use crate::{
    error::{AppError, AppResult},
    state::AppState,
};
use serde::Serialize;
use serde_json::Value;
use std::{
    collections::{BTreeMap, BTreeSet},
    future::Future,
    process::Stdio,
    sync::Arc,
    time::{Duration, Instant},
};
use tauri::{ipc::Channel, State};
use tokio::{
    io::{AsyncBufReadExt, BufReader},
    process::Command,
    sync::{Mutex, Notify},
};

/// Reading the accounts and their access takes seconds, and several lists need it every minute.
const KNOWN_FOR: Duration = Duration::from_secs(300);

/// What an account may do in a repository, from the least to the most.
const PERMISSIONS: [&str; 5] = ["READ", "TRIAGE", "WRITE", "MAINTAIN", "ADMIN"];

#[derive(Default)]
pub struct Accounts {
    known: Mutex<Option<Known>>,
    signing_in: Mutex<()>,
    cancel: Notify,
}

struct Known {
    at: Instant,
    repositories: BTreeSet<String>,
    accounts: Vec<Account>,
}

#[derive(Clone)]
struct Account {
    login: String,
    active: bool,
    /// The rank of its permission. A repository that it cannot open is missing.
    access: BTreeMap<String, usize>,
}

/// An account, with the CLI signed in as it.
#[derive(Clone)]
pub(super) struct Signed {
    pub login: String,
    pub gh: GitHubCli,
}

impl Accounts {
    async fn known(&self, repositories: &BTreeSet<String>) -> AppResult<Vec<Account>> {
        let mut known = self.known.lock().await;
        if let Some(old) = known.as_ref().filter(|old| {
            old.at.elapsed() < KNOWN_FOR && repositories.is_subset(&old.repositories)
        }) {
            return Ok(old.accounts.clone());
        }
        let accounts = read_accounts(&github_cli().await?, repositories).await?;
        *known = Some(Known {
            at: Instant::now(),
            repositories: repositories.clone(),
            accounts: accounts.clone(),
        });
        Ok(accounts)
    }

    async fn forget(&self) {
        *self.known.lock().await = None;
    }

    /// The account that works on each repository: the one picked in Settings, or the one with the most access.
    pub(super) async fn by_repository(
        &self,
        picked: Option<&str>,
        repositories: &BTreeSet<String>,
    ) -> AppResult<BTreeMap<String, Signed>> {
        let gh = github_cli().await?;
        let single = match picked {
            Some(login) => Some(Signed {
                login: login.to_owned(),
                gh: gh.clone().with_account(login).await?,
            }),
            None => environment(&gh).await?,
        };
        if let Some(single) = single {
            return Ok(repositories
                .iter()
                .map(|repository| (repository.clone(), single.clone()))
                .collect());
        }
        let accounts = self.known(repositories).await?;
        let mut signed = BTreeMap::new();
        let mut chosen = BTreeMap::new();
        for repository in repositories {
            let login = account_for(&accounts, repository)
                .ok_or_else(|| error("access", "Add a GitHub account in Settings → GitHub."))?;
            if !signed.contains_key(login) {
                let gh = gh.clone().with_account(login).await?;
                signed.insert(login, gh);
            }
            chosen.insert(
                repository.clone(),
                Signed {
                    login: login.to_owned(),
                    gh: signed[login].clone(),
                },
            );
        }
        Ok(chosen)
    }
}

/// The account with the most access to the repository. The active one of the CLI wins a tie,
/// unless it opens nothing at all, as after its sign-in has ended.
fn account_for<'a>(accounts: &'a [Account], repository: &str) -> Option<&'a str> {
    accounts
        .iter()
        .max_by_key(|Account { access, active, .. }| {
            (access.get(repository), !access.is_empty(), *active)
        })
        .map(|account| account.login.as_str())
}

/// The CLI signed in as the account that a list named.
pub(super) async fn signed_in_as(login: &str) -> AppResult<GitHubCli> {
    let gh = github_cli().await?;
    match environment(&gh).await? {
        Some(account) if account.login.eq_ignore_ascii_case(login) => Ok(account.gh),
        _ => gh.with_account(login).await,
    }
}

/// The account of a token in the environment, which goes before the signed-in accounts in the CLI too.
async fn environment(gh: &GitHubCli) -> AppResult<Option<Signed>> {
    let Some(token) = ["GH_TOKEN", "GITHUB_TOKEN"]
        .into_iter()
        .filter_map(|name| std::env::var(name).ok())
        .find(|token| !token.trim().is_empty())
    else {
        return Ok(None);
    };
    let gh = GitHubCli {
        path: gh.path.clone(),
        token: Some(Arc::from(token.trim())),
    };
    let user = api(&gh, &["user"]).await?;
    let login = user["login"]
        .as_str()
        .ok_or_else(|| error("access", "GitHub does not accept the token in GH_TOKEN."))?
        .to_owned();
    Ok(Some(Signed { login, gh }))
}

/// `gh auth` on the signed-in accounts, whatever token the environment has.
fn auth(gh: &GitHubCli, args: &[&str]) -> Command {
    let mut cmd = gh.command();
    cmd.arg("auth")
        .args(args)
        .args(["--hostname", "github.com"])
        .env_remove("GH_TOKEN")
        .env_remove("GITHUB_TOKEN");
    cmd
}

async fn signed_in(gh: &GitHubCli) -> AppResult<Vec<Account>> {
    let output = command(auth(gh, &["status", "--json", "hosts"])).await?;
    if !output.status.success() {
        return Err(error(
            "access",
            "Could not list GitHub accounts. Check GitHub CLI and try again.",
        ));
    }
    let status: Value = serde_json::from_slice(&output.stdout)?;
    let mut accounts = status["hosts"]["github.com"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|account| {
            Some(Account {
                login: account["login"].as_str()?.to_owned(),
                active: account["active"] == true,
                access: BTreeMap::new(),
            })
        })
        .collect::<Vec<_>>();
    accounts.sort_unstable_by(|a, b| a.login.cmp(&b.login));
    accounts.dedup_by(|a, b| a.login == b.login);
    Ok(accounts)
}

async fn read_accounts(
    gh: &GitHubCli,
    repositories: &BTreeSet<String>,
) -> AppResult<Vec<Account>> {
    let mut accounts = signed_in(gh).await?;
    if accounts.len() < 2 || repositories.is_empty() {
        return Ok(accounts);
    }
    let mut jobs = tokio::task::JoinSet::new();
    for (index, account) in accounts.iter().enumerate() {
        let (gh, login, repositories) = (gh.clone(), account.login.clone(), repositories.clone());
        jobs.spawn(async move {
            let read = async { access(&gh.with_account(&login).await?, &repositories).await };
            (index, read.await)
        });
    }
    while let Some(job) = jobs.join_next().await {
        let (index, read) =
            job.map_err(|_| error("unavailable", "Could not read the GitHub accounts."))?;
        accounts[index].access = match read {
            // An account whose sign-in has ended opens nothing.
            Err(issue) if issue.code == "access" => BTreeMap::new(),
            read => read?,
        };
    }
    Ok(accounts)
}

async fn access(
    gh: &GitHubCli,
    repositories: &BTreeSet<String>,
) -> AppResult<BTreeMap<String, usize>> {
    let fields: String = repositories
        .iter()
        .enumerate()
        .filter_map(|(index, repository)| {
            let (owner, name) = repository.split_once('/')?;
            Some(format!(
                "r{index}: repository(owner: \"{owner}\", name: \"{name}\") {{ viewerPermission }}\n"
            ))
        })
        .collect();
    let mut cmd = gh.command();
    cmd.args(["api", "--hostname", "github.com", "graphql", "-f"])
        .arg(format!("query={{\n{fields}}}"));
    let output = command(cmd).await?;
    // The CLI fails when one repository is out of reach, and still prints the answer for the others.
    let reply: Value = serde_json::from_slice(&output.stdout).unwrap_or_default();
    let Some(data) = reply["data"].as_object() else {
        return Err(failure(&output.stderr));
    };
    let mut errors = reply["errors"].as_array().into_iter().flatten();
    if !errors.all(|issue| matches!(issue["type"].as_str(), Some("NOT_FOUND" | "FORBIDDEN"))) {
        // The repository only looks out of reach, and must not move to another account.
        return Err(error("offline", "GitHub did not say what your accounts can open. Try again shortly."));
    }
    Ok(repositories
        .iter()
        .enumerate()
        .filter_map(|(index, repository)| {
            let permission = data.get(&format!("r{index}"))?["viewerPermission"].as_str()?;
            let rank = PERMISSIONS.iter().position(|name| *name == permission)?;
            Some((repository.clone(), rank))
        })
        .collect())
}

#[derive(Serialize)]
pub struct GitHubAccount {
    login: String,
    /// The repositories of the projects that it works on. Missing when GitHub did not answer.
    repositories: Option<Vec<String>>,
}

#[tauri::command]
pub async fn github_accounts(
    st: State<'_, Arc<AppState>>,
    accounts: State<'_, Accounts>,
) -> AppResult<Vec<GitHubAccount>> {
    let repositories = project_repositories(&st).await?;
    accounts.forget().await;
    let Ok(known) = accounts.known(&repositories).await else {
        // Without an answer from GitHub the accounts can still be managed.
        let accounts = signed_in(&github_cli().await?).await?;
        return Ok(accounts
            .into_iter()
            .map(|Account { login, .. }| GitHubAccount { login, repositories: None })
            .collect());
    };
    let works_on = |login: &str| {
        repositories
            .iter()
            .filter(|repository| account_for(&known, repository) == Some(login))
            .cloned()
            .collect()
    };
    Ok(known
        .iter()
        .map(|Account { login, .. }| GitHubAccount {
            login: login.clone(),
            repositories: Some(works_on(login)),
        })
        .collect())
}

fn device_code(line: &str) -> Option<&str> {
    let code = line.split_once("one-time code:")?.1.trim();
    let (first, second) = code.split_once('-')?;
    [first, second]
        .iter()
        .all(|part| {
            part.len() == 4
                && part
                    .bytes()
                    .all(|ch| ch.is_ascii_uppercase() || ch.is_ascii_digit())
        })
        .then_some(code)
}

/// Runs the sign-in of the CLI, which ends once the user has entered the code on GitHub.
async fn sign_in(gh: &GitHubCli, on_code: impl Fn(&str)) -> AppResult<()> {
    let mut child = auth(
        gh,
        &["login", "--web", "--skip-ssh-key", "--clipboard=false"],
    )
    .env_remove("CLICOLOR_FORCE")
    .env("NO_COLOR", "1")
    .stdin(Stdio::null())
    .stdout(Stdio::null())
    .stderr(Stdio::piped())
    .kill_on_drop(true)
    .spawn()?;
    if let Some(stderr) = child.stderr.take() {
        let mut lines = BufReader::new(stderr).lines();
        while let Some(line) = lines.next_line().await? {
            if let Some(code) = device_code(&line) {
                on_code(code);
            }
        }
    }
    if child.wait().await?.success() {
        Ok(())
    } else {
        Err(error(
            "access",
            "GitHub did not complete the sign-in. The code may have expired.",
        ))
    }
}

/// Signs in to one more account. The active account of the CLI, which the terminal and the agents use, stays.
async fn add_account(
    gh: &GitHubCli,
    on_code: impl Fn(&str),
    cancelled: impl Future<Output = ()>,
) -> AppResult<Option<String>> {
    let active = |accounts: Vec<Account>| {
        accounts
            .into_iter()
            .find(|account| account.active)
            .map(|account| account.login)
    };
    let before = active(signed_in(gh).await?);
    let added = tokio::select! {
        result = sign_in(gh, on_code) => result.map(|()| true),
        () = cancelled => Ok(false),
    };
    // The CLI makes the new account the active one, also when the sign-in ends just before it is cancelled.
    let now = active(signed_in(gh).await?);
    if let Some(before) = before.filter(|before| now.as_ref() != Some(before)) {
        let switch = auth(gh, &["switch", "--user", &before]);
        if !command(switch).await?.status.success() {
            return Err(AppError::new(
                "unavailable",
                format!("GitHub CLI now uses the new account in the terminal too. To go back, run: gh auth switch --user {before}"),
            ));
        }
    }
    Ok(if added? { now } else { None })
}

/// Returns the login of the added account, or nothing when the sign-in was cancelled.
#[tauri::command]
pub async fn github_sign_in(
    accounts: State<'_, Accounts>,
    on_code: Channel<String>,
) -> AppResult<Option<String>> {
    // A sign-in that was left open gives way to the new one.
    accounts.cancel.notify_waiters();
    let _turn = accounts.signing_in.lock().await;
    let cancelled = accounts.cancel.notified();
    let show = |code: &str| {
        let _ = on_code.send(code.to_owned());
    };
    let added = add_account(&github_cli().await?, show, cancelled).await;
    accounts.forget().await;
    added
}

#[tauri::command]
pub fn github_sign_in_cancel(accounts: State<'_, Accounts>) {
    accounts.cancel.notify_waiters();
}

#[tauri::command]
pub async fn github_sign_out(accounts: State<'_, Accounts>, login: String) -> AppResult<()> {
    let gh = github_cli().await?;
    let output = command(auth(&gh, &["logout", "--user", &login])).await?;
    accounts.forget().await;
    if output.status.success() {
        Ok(())
    } else {
        Err(error(
            "access",
            "GitHub CLI could not remove this account. Refresh the accounts and try again.",
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::{cell::RefCell, fs, os::unix::fs::PermissionsExt, path::Path};

    /// A CLI with the accounts `work` and `me`, of which the file `active` names the active one.
    fn fake_gh(dir: &Path, cases: &str) -> GitHubCli {
        let path = dir.join("gh");
        let script = format!(
            r#"#!/bin/sh
cd "$(dirname "$0")" || exit 1
case "$*" in
  {cases}
  "auth token --hostname github.com --user "*) for login; do :; done; printf "%s-token" "$login" ;;
  "auth status "*)
    active=$(cat active)
    is() {{ test "$1" = "$active" && printf true || printf false; }}
    printf '{{"hosts":{{"github.com":[{{"login":"work","active":%s}},{{"login":"me","active":%s}}]}}}}' "$(is work)" "$(is me)" ;;
  "auth switch --user "*) printf "%s" "$4" > active ;;
  *) exit 1 ;;
esac
"#
        );
        fs::write(&path, script).unwrap();
        fs::set_permissions(&path, fs::Permissions::from_mode(0o700)).unwrap();
        fs::write(dir.join("active"), "work").unwrap();
        GitHubCli { path, token: None }
    }

    fn repositories() -> BTreeSet<String> {
        ["acme/api", "me/app", "other/open", "other/secret"].map(str::to_owned).into()
    }

    #[tokio::test]
    async fn the_account_with_the_most_access_works_on_each_repository() {
        let dir = tempfile::tempdir().unwrap();
        let gh = fake_gh(
            dir.path(),
            r#"*viewerPermission*) cat "$GH_TOKEN"; cat stderr >&2; exit 1 ;;"#,
        );
        let write = |file: &str, text: &str| fs::write(dir.path().join(file), text).unwrap();
        let answer = |permissions: [Option<&str>; 4], error: &str| {
            let data: serde_json::Map<_, _> = permissions
                .iter()
                .enumerate()
                .map(|(index, permission)| {
                    let repository = permission.map(|name| json!({ "viewerPermission": name }));
                    (format!("r{index}"), json!(repository))
                })
                .collect();
            json!({ "data": data, "errors": [{ "type": error }] }).to_string()
        };
        write("stderr", "gh: Could not resolve to a Repository");
        write("work-token", &answer([Some("WRITE"), Some("READ"), Some("READ"), None], "NOT_FOUND"));
        write("me-token", &answer([None, Some("ADMIN"), Some("READ"), None], "FORBIDDEN"));
        let accounts = read_accounts(&gh, &repositories()).await.unwrap();
        // The active account wins where both can only read, and where neither can.
        for (repository, login) in [("acme/api", "work"), ("me/app", "me"), ("other/open", "work"), ("other/secret", "work")] {
            assert_eq!(account_for(&accounts, repository), Some(login), "{repository}");
        }

        // An account whose sign-in has ended leaves the repositories to the other one.
        write("stderr", "gh: Bad credentials (HTTP 401)");
        write("work-token", r#"{"message":"Bad credentials"}"#);
        let accounts = read_accounts(&gh, &repositories()).await.unwrap();
        for repository in repositories() {
            assert_eq!(account_for(&accounts, &repository), Some("me"), "{repository}");
        }

        // An error that says nothing about the access must not move a repository to another account.
        write("stderr", "gh: Could not resolve to a Repository\nSomething went wrong");
        write("work-token", &answer([None; 4], "SERVICE_UNAVAILABLE"));
        let failed = read_accounts(&gh, &repositories()).await.err().unwrap();
        assert_eq!(failed.code, "offline");
    }

    #[tokio::test]
    async fn adding_an_account_keeps_the_active_one_of_the_cli() {
        let dir = tempfile::tempdir().unwrap();
        let gh = fake_gh(
            dir.path(),
            r#""auth login "*) printf me > active; echo "! First copy your one-time code: AB12-CD34" >&2; test ! -f fail && exec sleep "$(cat wait)" ;;"#,
        );
        let active = || fs::read_to_string(dir.path().join("active")).unwrap();
        let wait = |seconds: &str| fs::write(dir.path().join("wait"), seconds).unwrap();
        let code = RefCell::new(String::new());
        let show = |text: &str| *code.borrow_mut() = text.to_owned();

        wait("0");
        let added = add_account(&gh, show, std::future::pending()).await.unwrap();
        assert_eq!((added.as_deref(), code.borrow().as_str()), (Some("me"), "AB12-CD34"));
        assert_eq!(active(), "work");

        // Cancelled after the CLI has already switched.
        wait("30");
        let cancelled = tokio::time::sleep(Duration::from_millis(500));
        assert_eq!(add_account(&gh, show, cancelled).await.unwrap(), None);
        assert_eq!(active(), "work");

        fs::write(dir.path().join("fail"), "").unwrap();
        assert_eq!(add_account(&gh, show, std::future::pending()).await.err().unwrap().code, "access");
        assert_eq!(active(), "work");
    }

    #[test]
    fn finds_only_a_device_code() {
        assert_eq!(device_code("! First copy your one-time code: 0A1B-2C3D"), Some("0A1B-2C3D"));
        for line in ["Open this URL to continue: https://github.com/login/device", "one-time code: abcd-1234", "one-time code: ABCDE-123"] {
            assert_eq!(device_code(line), None);
        }
    }
}
