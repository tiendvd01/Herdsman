use super::{
    accounts::{signed_in_as, Accounts, Signed},
    api, error, open_github_url, project_repositories, repository_name, verify_viewer, AppResult,
};
use serde::Serialize;
use serde_json::Value;
use std::{
    collections::{BTreeMap, HashSet},
    sync::Arc,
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
    /// GitHub notification reason: `mention` or `assign`.
    reason: String,
    unread: bool,
    updated_at: String,
}

fn issue_mention(thread: &Value, repositories: &HashSet<String>, account: &str) -> Option<IssueMention> {
    let subject = &thread["subject"];
    let reason = thread["reason"].as_str()?;
    if !matches!(reason, "mention" | "assign") || subject["type"] != "Issue" {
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

    Some(IssueMention {
        thread_id: thread["id"].as_str()?.to_owned(),
        account: account.to_owned(),
        repository,
        number,
        title: subject["title"].as_str()?.to_owned(),
        reason: reason.to_owned(),
        unread: thread["unread"].as_bool()?,
        updated_at: thread["updated_at"].as_str()?.to_owned(),
    })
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
    let since = chrono::DateTime::from_timestamp_millis(crate::store::now_ms() - 30 * 86_400_000)
        .expect("system time within supported range")
        .format("%Y-%m-%dT%H:%M:%SZ");
    let endpoint = format!("notifications?all=true&participating=true&per_page=100&since={since}");
    let mut mentions = Vec::new();
    for (account, (gh, repositories)) in inboxes {
        let pages = api(&gh, &[&endpoint, "--paginate", "--slurp"]).await?;
        let pages: Vec<Vec<Value>> = serde_json::from_value(pages)?;
        mentions.extend(pages.iter().flatten().filter_map(|thread| issue_mention(thread, &repositories, &account)));
    }
    mentions.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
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
      comments(last: 50) { nodes { databaseId url author { login } body } }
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
        .find(|comment| mentions(comment["body"].as_str().unwrap_or_default(), viewer));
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

    #[test]
    fn accepts_only_direct_mentions_and_assignments_on_matching_issue_threads() {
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
        assert!(issue_mention(&thread, &HashSet::from(["other/repo".to_owned()]), "me").is_none());
        let repositories = HashSet::from(["org/repo".to_owned()]);
        let item = issue_mention(&thread, &repositories, "me").unwrap();
        assert_eq!(
            (item.thread_id.as_str(), item.account.as_str(), item.repository.as_str(), item.number, item.unread),
            ("123", "me", "org/repo", 42, true)
        );

        thread["reason"] = json!("assign");
        assert_eq!(issue_mention(&thread, &repositories, "me").unwrap().reason, "assign");
        thread["reason"] = json!("team_mention");
        assert!(issue_mention(&thread, &repositories, "me").is_none());
        thread["reason"] = json!("mention");
        thread["subject"]["type"] = json!("PullRequest");
        assert!(issue_mention(&thread, &repositories, "me").is_none());
        thread["subject"]["type"] = json!("Issue");
        thread["subject"]["url"] = json!("https://api.github.com/repos/Other/Repo/issues/42");
        assert!(issue_mention(&thread, &repositories, "me").is_none());
    }
}
