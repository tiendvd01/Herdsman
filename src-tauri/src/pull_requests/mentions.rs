use super::{
    accounts::{signed_in_as, Accounts, Signed},
    api, command, error, failure, open_github_url, project_repositories, repository_name, same_account, verify_viewer,
    AppResult, GitHubCli,
};
use serde::Serialize;
use serde_json::Value;
use std::{
    collections::{BTreeMap, HashSet},
    sync::{Arc, Mutex},
};
use tauri::State;
use crate::state::AppState;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IssueMention {
    thread_id: String,
    account: String,
    repository: String,
    number: u64,
    title: String,
    /// `mention` or `assign`: what called the user last.
    reason: String,
    unread: bool,
    updated_at: String,
    /// Who mentioned or assigned the user, when GitHub tells.
    actor: Option<Value>,
    acted_at: String,
    /// The comment with the mention. A mention in the description has none.
    comment_id: Option<u64>,
    #[serde(skip)]
    last_read_at: Option<String>,
}

/// The notification of an issue. Its reason can be any one of GitHub.
fn issue_thread(thread: &Value, repositories: &HashSet<String>, account: &str) -> Option<IssueMention> {
    let subject = &thread["subject"];
    if subject["type"] != "Issue" {
        return None;
    }
    let repository = repository_name(thread["repository"]["full_name"].as_str()?)?;
    if !repositories.contains(&repository) {
        return None;
    }
    let issue = subject["url"].as_str()?;
    let path = issue.strip_prefix("https://api.github.com/repos/")?;
    let (repo, number) = path.rsplit_once("/issues/")?;
    let number = number.parse().ok()?;
    if number == 0 || !repo.eq_ignore_ascii_case(&repository) {
        return None;
    }

    let updated_at = thread["updated_at"].as_str()?.to_owned();
    Some(IssueMention {
        thread_id: thread["id"].as_str()?.to_owned(),
        account: account.to_owned(),
        repository,
        number,
        title: subject["title"].as_str()?.to_owned(),
        reason: thread["reason"].as_str()?.to_owned(),
        unread: thread["unread"].as_bool()?,
        acted_at: updated_at.clone(),
        updated_at,
        actor: None,
        comment_id: None,
        last_read_at: thread["last_read_at"].as_str().map(str::to_owned),
    })
}

/// A mention or an assignment of the user.
#[derive(Clone)]
struct Action {
    reason: &'static str,
    actor: Value,
    at: String,
    comment_id: Option<u64>,
}

const ACTION_FIELDS: &str = r#"
fragment action on Issue {
  createdAt body author { ...who }
  timelineItems(last: 100, since: $since, itemTypes: [ISSUE_COMMENT, ASSIGNED_EVENT]) {
    nodes {
      ... on IssueComment { databaseId createdAt body author { ...who } }
      ... on AssignedEvent { createdAt actor { ...who } assignee { ... on User { login } } }
    }
  }
}
fragment who on Actor { login avatarUrl(size: 48) }
"#;

/// The latest mention or assignment of the user by somebody else.
fn latest_action(issue: &Value, account: &str, since: &str) -> Option<Action> {
    let events = issue["timelineItems"]["nodes"].as_array();
    std::iter::once(issue)
        .chain(events.into_iter().flatten())
        .filter_map(|event| {
            let (reason, actor) = if same_account(&event["assignee"]["login"], account) {
                ("assign", &event["actor"])
            } else if mentions(event["body"].as_str().unwrap_or_default(), account) {
                ("mention", &event["author"])
            } else {
                return None;
            };
            let at = event["createdAt"].as_str()?;
            (at >= since && !same_account(&actor["login"], account)).then(|| Action {
                reason,
                actor: actor.clone(),
                at: at.to_owned(),
                comment_id: event["databaseId"].as_u64(),
            })
        })
        .max_by(|a, b| a.at.cmp(&b.at))
}

/// The latest action in each of the issues. None for an issue that GitHub does not give.
async fn read_actions(gh: &GitHubCli, account: &str, since: &str, issues: &[&IssueMention]) -> AppResult<Vec<Option<Option<Action>>>> {
    let list: String = issues
        .iter()
        .enumerate()
        .map(|(index, issue)| {
            let (owner, name) = issue.repository.split_once('/').expect("validated repository");
            format!("i{index}: repository(owner: \"{owner}\", name: \"{name}\") {{ issue(number: {}) {{ ...action }} }}\n", issue.number)
        })
        .collect();
    let mut cmd = gh.command();
    cmd.args(["api", "--hostname", "github.com", "graphql", "-f"])
        .arg(format!("query=query($since: DateTime!) {{ viewer {{ login }}\n{list}}}{ACTION_FIELDS}"))
        .args(["-f", &format!("since={since}")]);
    let output = command(cmd).await?;
    // An issue that is gone fails the command, but the answer has the others.
    let page: Value = serde_json::from_slice(&output.stdout).map_err(|_| failure(&output.stderr))?;
    verify_viewer(&page, account)?;
    Ok((0..issues.len())
        .map(|index| {
            let issue = &page["data"][format!("i{index}")]["issue"];
            issue.is_object().then(|| latest_action(issue, account, since))
        })
        .collect())
}

/// The latest action by the ID of the notification, with the time of the update that it was read for.
static ACTIONS: Mutex<BTreeMap<String, (String, Option<Action>)>> = Mutex::new(BTreeMap::new());

fn minutes_ago(minutes: i64) -> String {
    chrono::DateTime::from_timestamp_millis(crate::store::now_ms() - minutes * 60_000)
        .expect("system time within supported range")
        .format("%Y-%m-%dT%H:%M:%SZ")
        .to_string()
}

/// Keeps the issues in which somebody mentioned or assigned the user, with who did it last.
async fn with_actions(gh: &GitHubCli, account: &str, since: &str, threads: Vec<IssueMention>) -> Vec<IssueMention> {
    let mut actions: BTreeMap<String, Option<Action>> = {
        let known = ACTIONS.lock().unwrap();
        threads
            .iter()
            .filter_map(|thread| {
                let (updated_at, action) = known.get(&thread.thread_id)?;
                (*updated_at == thread.updated_at).then(|| (thread.thread_id.clone(), action.clone()))
            })
            .collect()
    };
    let unknown: Vec<&IssueMention> = threads.iter().filter(|thread| !actions.contains_key(&thread.thread_id)).collect();
    // The timeline can be behind a fresh notification, so that one is read again the next time.
    let settled = minutes_ago(2);
    for issues in unknown.chunks(25) {
        let found = match read_actions(gh, account, since, issues).await {
            Ok(found) => found,
            Err(e) => {
                eprintln!("[herdsman] could not read who mentioned or assigned the user: {}", e.message);
                break;
            }
        };
        let mut known = ACTIONS.lock().unwrap();
        for (issue, action) in issues.iter().zip(found) {
            let Some(action) = action else { continue };
            if issue.updated_at < settled {
                known.insert(issue.thread_id.clone(), (issue.updated_at.clone(), action.clone()));
            }
            actions.insert(issue.thread_id.clone(), action);
        }
    }
    threads
        .into_iter()
        .filter_map(|mut thread| {
            let Some(action) = actions.remove(&thread.thread_id) else {
                // Without an answer the reason of the notification has to do.
                return matches!(thread.reason.as_str(), "mention" | "assign").then_some(thread);
            };
            let action = action?;
            // A later comment without a mention also makes the notification unread.
            thread.unread &= thread.last_read_at.as_ref().is_none_or(|read| action.at > *read);
            thread.reason = action.reason.to_owned();
            thread.actor = Some(action.actor).filter(Value::is_object);
            thread.acted_at = action.at;
            thread.comment_id = action.comment_id;
            Some(thread)
        })
        .collect()
}

#[tauri::command]
pub async fn issue_mentions(
    st: State<'_, Arc<AppState>>,
    accounts: State<'_, Accounts>,
    github_account: Option<String>,
) -> AppResult<Vec<IssueMention>> {
    let repositories = project_repositories(&st).await?;
    if repositories.is_empty() {
        return Ok(Vec::new());
    }
    // Each account has its own notifications, and only its repositories count.
    let mut inboxes = BTreeMap::new();
    let signed = accounts.by_repository(github_account.as_deref(), &repositories).await?;
    for (repository, Signed { login, gh }) in signed {
        let (_, repositories) = inboxes.entry(login).or_insert_with(|| (gh, HashSet::new()));
        repositories.insert(repository);
    }
    let since = minutes_ago(30 * 24 * 60);
    let endpoint = format!("notifications?all=true&participating=true&per_page=100&since={since}");
    let mut mentions = Vec::new();
    for (account, (gh, repositories)) in inboxes {
        let pages = api(&gh, &[&endpoint, "--paginate", "--slurp"]).await?;
        let pages: Vec<Vec<Value>> = serde_json::from_value(pages)?;
        let threads = pages.iter().flatten().filter_map(|thread| issue_thread(thread, &repositories, &account)).collect();
        mentions.extend(with_actions(&gh, &account, &since, threads).await);
    }
    mentions.sort_by(|a, b| b.acted_at.cmp(&a.acted_at));
    Ok(mentions)
}

#[tauri::command]
pub async fn issue_mention_mark_read(account: String, thread_id: String) -> AppResult<()> {
    if thread_id.is_empty() || !thread_id.bytes().all(|b| b.is_ascii_digit()) {
        return Err(error("thread", "Invalid notification."));
    }
    let gh = signed_in_as(&account).await?;
    let endpoint = format!("notifications/threads/{thread_id}");
    // GitHub answers 205 with an empty body, which `api` cannot parse as JSON.
    match api(&gh, &["--method", "PATCH", &endpoint]).await {
        Err(e) if e.code != "json" => Err(e),
        _ => Ok(()),
    }
}

const ISSUE_CONTEXT_QUERY: &str = r#"
query($owner: String!, $name: String!, $number: Int!) {
  viewer { login }
  repository(owner: $owner, name: $name) {
    issue(number: $number) {
      title
      body
      comments(last: 100) { nodes { databaseId url createdAt author { login avatarUrl(size: 48) } body } }
    }
  }
}
"#;

#[tauri::command]
pub async fn issue_mention_context(
    account: String,
    repository: String,
    number: u64,
) -> AppResult<Value> {
    let repo = issue_repository(&repository, number)?;
    let (owner, name) = repo.split_once('/').expect("validated repository");
    let gh = signed_in_as(&account).await?;
    let page = api(
        &gh,
        &[
            "graphql",
            "-f",
            &format!("query={ISSUE_CONTEXT_QUERY}"),
            "-f",
            &format!("owner={owner}"),
            "-f",
            &format!("name={name}"),
            "-F",
            &format!("number={number}"),
        ],
    )
    .await?;
    verify_viewer(&page, &account)?;
    let issue = &page["data"]["repository"]["issue"];
    let (Some(viewer), Some(title), Some(comments)) = (
        page["data"]["viewer"]["login"].as_str(),
        issue["title"].as_str(),
        issue["comments"]["nodes"].as_array(),
    ) else {
        return Err(error(
            "access",
            "Could not load the GitHub issue discussion.",
        ));
    };
    let comments: Vec<&Value> = comments
        .iter()
        .filter(|comment| comment["body"].is_string())
        .collect();
    let mentioned = comments
        .iter()
        .rev()
        .find(|comment| {
            mentions(comment["body"].as_str().unwrap_or_default(), viewer) && !same_account(&comment["author"]["login"], viewer)
        });
    let recent = &comments[comments.len().saturating_sub(20)..];
    Ok(serde_json::json!({
        "viewer": viewer,
        "title": title,
        "body": issue["body"].as_str().unwrap_or_default(),
        "comments": recent,
        "mentionedComment": mentioned,
    }))
}

/// True when `text` contains `@login` as a whole handle (GitHub logins are case-insensitive).
fn mentions(text: &str, login: &str) -> bool {
    let text = text.to_ascii_lowercase();
    let handle = format!("@{}", login.to_ascii_lowercase());
    text.match_indices(&handle).any(|(at, _)| {
        let before = text[..at].chars().next_back();
        let after = text[at + handle.len()..].chars().next();
        !before.is_some_and(|c| c.is_ascii_alphanumeric() || c == '/' || c == '`')
            && !after.is_some_and(|c| c.is_ascii_alphanumeric() || c == '-' || c == '/')
    })
}

pub(super) fn issue_repository(repository: &str, number: u64) -> AppResult<String> {
    repository_name(repository)
        .filter(|_| number > 0)
        .ok_or_else(|| error("repository", "Invalid issue link."))
}

#[tauri::command]
pub async fn issue_mention_open(
    repository: String,
    number: u64,
    comment_id: Option<u64>,
) -> AppResult<()> {
    let repo = issue_repository(&repository, number)?;
    let anchor = comment_id
        .map(|id| format!("#issuecomment-{id}"))
        .unwrap_or_default();
    open_github_url(
        format!("https://github.com/{repo}/issues/{number}{anchor}"),
        "issue",
    )
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn detects_whole_handle_mentions() {
        assert!(mentions("Hi @Alice, can you look?", "alice"));
        assert!(mentions("@alice", "alice"));
        assert!(!mentions("@alice-bot please", "alice"));
        assert!(!mentions("mail me at x@alice.com", "alice"));
        assert!(!mentions("@alicex", "alice"));
        assert!(!mentions("org/@alice", "alice"));
    }

    fn thread(id: &str, number: u64, reason: &str, last_read_at: Option<&str>) -> IssueMention {
        let thread = json!({
            "id": id, "reason": reason, "unread": true, "updated_at": "2026-12-05T00:00:00Z", "last_read_at": last_read_at,
            "repository": { "full_name": "org/repo" },
            "subject": { "type": "Issue", "title": "Fix issue", "url": format!("https://api.github.com/repos/org/repo/issues/{number}") }
        });
        issue_thread(&thread, &HashSet::from(["org/repo".to_owned()]), "me").unwrap()
    }

    #[test]
    fn finds_the_latest_action_of_somebody_else() {
        let since = "2026-12-01T00:00:00Z";
        let comment = |id: u64, day: u32, author: &str, body: &str| {
            json!({ "databaseId": id, "createdAt": format!("2026-12-{day:02}T00:00:00Z"), "author": { "login": author }, "body": body })
        };
        let assigned = |day: u32, actor: &str, assignee: &str| {
            json!({ "createdAt": format!("2026-12-{day:02}T00:00:00Z"), "actor": { "login": actor }, "assignee": { "login": assignee } })
        };
        let latest = |body: &str, events: Vec<Value>| {
            let issue = json!({ "createdAt": "2026-12-02T00:00:00Z", "body": body, "author": { "login": "bob" }, "timelineItems": { "nodes": events } });
            latest_action(&issue, "Me", since).map(|action| (action.reason, action.actor["login"].as_str().unwrap().to_owned(), action.comment_id))
        };
        assert_eq!(latest("Hi @me", vec![]), Some(("mention", "bob".into(), None)));
        assert_eq!(latest("Hi @me", vec![comment(7, 3, "carol", "@me look"), comment(8, 4, "carol", "Any news?"), comment(9, 5, "me", "I am @me")]), Some(("mention", "carol".into(), Some(7))));
        assert_eq!(latest("", vec![comment(7, 3, "carol", "@me look"), assigned(4, "dave", "me"), assigned(5, "dave", "erin")]), Some(("assign", "dave".into(), None)));
        assert_eq!(latest("", vec![assigned(4, "me", "me"), comment(8, 5, "carol", "Any news?")]), None);
        let old = json!({ "createdAt": "2026-11-01T00:00:00Z", "body": "@me", "author": { "login": "bob" } });
        assert!(latest_action(&old, "me", since).is_none());
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn lists_who_acted_last_and_reads_each_update_of_an_issue_once() {
        use std::{fs, os::unix::fs::PermissionsExt};
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("gh");
        // One issue is gone, so the command fails and still gives the others.
        fs::write(&path, "#!/bin/sh\ncd \"$(dirname \"$0\")\" && echo call >> calls && cat reply && exit 1\n").unwrap();
        fs::set_permissions(&path, fs::Permissions::from_mode(0o755)).unwrap();
        let mentioned = json!({ "issue": {
            "createdAt": "2026-12-01T00:00:00Z", "body": "", "author": { "login": "bob" },
            "timelineItems": { "nodes": [{ "databaseId": 7, "createdAt": "2026-12-03T00:00:00Z", "body": "@me look", "author": { "login": "carol" } }] }
        } });
        let quiet = json!({ "issue": { "createdAt": "2026-12-01T00:00:00Z", "body": "", "author": { "login": "bob" }, "timelineItems": { "nodes": [] } } });
        let reply = json!({ "data": { "viewer": { "login": "me" }, "i0": mentioned, "i1": mentioned, "i2": quiet, "i3": { "issue": null }, "i4": { "issue": null } } });
        fs::write(dir.path().join("reply"), reply.to_string()).unwrap();
        let gh = GitHubCli { path, token: None };
        let threads = || vec![
            thread("901", 1, "author", None),
            thread("902", 2, "mention", Some("2026-12-04T00:00:00Z")),
            thread("903", 3, "mention", None),
            thread("904", 4, "assign", None),
            thread("905", 5, "comment", None),
        ];
        let list = with_actions(&gh, "me", "2026-11-20T00:00:00Z", threads()).await;
        let shown: Vec<_> = list.iter().map(|item| (item.number, item.reason.as_str(), item.unread, item.comment_id, item.acted_at.as_str())).collect();
        assert_eq!(shown, [
            (1, "mention", true, Some(7), "2026-12-03T00:00:00Z"),
            (2, "mention", false, Some(7), "2026-12-03T00:00:00Z"),
            (4, "assign", true, None, "2026-12-05T00:00:00Z"),
        ]);
        assert_eq!(list[0].actor.as_ref().unwrap()["login"], "carol");

        // The next time only the issues without an answer are read again.
        fs::write(dir.path().join("reply"), json!({ "data": { "viewer": { "login": "me" } } }).to_string()).unwrap();
        assert_eq!(with_actions(&gh, "me", "2026-11-20T00:00:00Z", threads()).await.len(), 3);
        with_actions(&gh, "me", "2026-11-20T00:00:00Z", threads().into_iter().take(3).collect()).await;
        assert_eq!(fs::read_to_string(dir.path().join("calls")).unwrap().lines().count(), 2);
    }

    #[test]
    fn accepts_only_matching_issue_threads() {
        let mut thread = json!({
            "id": "123",
            "reason": "mention",
            "unread": true,
            "updated_at": "2026-12-01T02:15:00Z",
            "repository": { "full_name": "Org/Repo" },
            "subject": {
                "type": "Issue",
                "title": "Fix issue",
                "url": "https://api.github.com/repos/Org/Repo/issues/42"
            }
        });
        assert!(issue_thread(&thread, &HashSet::from(["other/repo".to_owned()]), "me").is_none());
        let repositories = HashSet::from(["org/repo".to_owned()]);
        let item = issue_thread(&thread, &repositories, "me").unwrap();
        assert_eq!(
            (item.thread_id.as_str(), item.account.as_str(), item.repository.as_str(), item.number, item.unread),
            ("123", "me", "org/repo", 42, true)
        );

        thread["subject"]["type"] = json!("PullRequest");
        assert!(issue_thread(&thread, &repositories, "me").is_none());
        thread["subject"]["type"] = json!("Issue");
        thread["subject"]["url"] = json!("https://api.github.com/repos/Other/Repo/issues/42");
        assert!(issue_thread(&thread, &repositories, "me").is_none());
    }
}
