//! What the user can do on a pull request or an issue, and the issues of the projects.
use super::{
    accounts::{signed_in_as, Accounts, Signed},
    api, command,
    detail::Part,
    error, failure, graphql,
    mentions::issue_repository,
    project_repositories, verify_viewer, GitHubCli,
};
use crate::{
    error::{AppError, AppResult},
    state::AppState,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{collections::HashSet, sync::Arc};
use tauri::State;

const ITEM_QUERY: &str = r#"
query($owner:String!, $name:String!, $number:Int!) {
  viewer { login }
  repository(owner:$owner,name:$name) {
    viewerPermission viewerDefaultMergeMethod mergeCommitAllowed squashMergeAllowed rebaseMergeAllowed
    item: issueOrPullRequest(number:$number) {
      ... on Issue {
        id state viewerCanClose viewerCanReopen viewerCanLabel viewerCanAssign
        labels(first:50) { nodes { id name color } }
        assignees(first:20) { nodes { id login avatarUrl(size:48) } }
      }
      ... on PullRequest {
        id state viewerCanClose viewerCanReopen viewerCanLabel viewerCanUpdate
        labels(first:50) { nodes { id name color } }
        isDraft mergeable headRefOid viewerDidAuthor changedFiles author { login avatarUrl(size:48) }
        reviewDecision mergedAt mergedBy { login avatarUrl(size:48) }
        reviewRequests(first:20) { nodes { requestedReviewer { ... on User { login avatarUrl(size:48) } ... on Team { name avatarUrl(size:48) } } } }
        latestReviews(first:20) { nodes { state author { login avatarUrl(size:48) } } }
        comments(last:50) { nodes { id url createdAt body author { login avatarUrl(size:48) } } }
      }
    }
  }
}"#;

async fn read_item(
    gh: &GitHubCli,
    repo: &str,
    number: u64,
    account: &str,
) -> AppResult<Value> {
    let number = format!("number={number}");
    let pages = graphql(gh, repo, ITEM_QUERY, &["-F", &number]).await?;
    let page = pages.first().unwrap_or(&Value::Null);
    verify_viewer(page, account)?;
    let repository = &page["data"]["repository"];
    if repository["item"].is_null() {
        return Err(error("access", "GitHub did not return this item."));
    }
    Ok(repository.clone())
}

/// What the account may do on an item, with its labels and people.
#[tauri::command]
pub async fn github_item(account: String, repository: String, number: u64) -> AppResult<Value> {
    let repo = issue_repository(&repository, number)?;
    read_item(&signed_in_as(&account).await?, &repo, number, &account).await
}

const EVENTS_QUERY: &str = r#"
query($owner:String!, $name:String!, $number:Int!) {
  viewer { login }
  repository(owner:$owner,name:$name) {
    item: issueOrPullRequest(number:$number) {
      ... on Issue {
        timelineItems(last:100,itemTypes:[CLOSED_EVENT,REOPENED_EVENT,LABELED_EVENT,UNLABELED_EVENT,ASSIGNED_EVENT,UNASSIGNED_EVENT,RENAMED_TITLE_EVENT,CROSS_REFERENCED_EVENT]) { nodes { ...Event } }
      }
      ... on PullRequest {
        timelineItems(last:100,itemTypes:[CLOSED_EVENT,REOPENED_EVENT,LABELED_EVENT,UNLABELED_EVENT,ASSIGNED_EVENT,UNASSIGNED_EVENT,RENAMED_TITLE_EVENT,CROSS_REFERENCED_EVENT,MERGED_EVENT,READY_FOR_REVIEW_EVENT,CONVERT_TO_DRAFT_EVENT,REVIEW_REQUESTED_EVENT]) { nodes { ...Event } }
      }
    }
  }
}
fragment Event on Node {
  __typename id
  ... on ClosedEvent { createdAt actor { ...Who } stateReason }
  ... on ReopenedEvent { createdAt actor { ...Who } }
  ... on LabeledEvent { createdAt actor { ...Who } label { name } }
  ... on UnlabeledEvent { createdAt actor { ...Who } label { name } }
  ... on AssignedEvent { createdAt actor { ...Who } assignee { ... on Actor { login } } }
  ... on UnassignedEvent { createdAt actor { ...Who } assignee { ... on Actor { login } } }
  ... on RenamedTitleEvent { createdAt actor { ...Who } currentTitle }
  ... on CrossReferencedEvent {
    createdAt actor { ...Who }
    source { ... on Issue { number url repository { nameWithOwner } } ... on PullRequest { number url repository { nameWithOwner } } }
  }
  ... on MergedEvent { createdAt actor { ...Who } }
  ... on ReadyForReviewEvent { createdAt actor { ...Who } }
  ... on ConvertToDraftEvent { createdAt actor { ...Who } }
  ... on ReviewRequestedEvent { createdAt actor { ...Who } requestedReviewer { ... on Actor { login } ... on Team { name } } }
}
fragment Who on Actor { login avatarUrl(size:48) }"#;

async fn read_events(gh: &GitHubCli, repo: &str, number: u64, account: &str) -> AppResult<Vec<Value>> {
    let number = format!("number={number}");
    let pages = graphql(gh, repo, EVENTS_QUERY, &["-F", &number]).await?;
    let page = pages.first().unwrap_or(&Value::Null);
    verify_viewer(page, account)?;
    let mut events = page["data"]["repository"]["item"]["timelineItems"]["nodes"]
        .as_array()
        .cloned()
        .ok_or_else(|| error("access", "GitHub did not return the events of this item."))?;
    let merged = events.iter().find(|event| event["__typename"] == "MergedEvent")
        .and_then(|event| event["createdAt"].as_str().map(str::to_owned));
    // GitHub leaves an event empty when the account may not see it, and a merge closes the pull request too.
    events.retain(|event| {
        !event.is_null() && !(event["__typename"] == "ClosedEvent" && merged.is_some() && event["createdAt"].as_str() >= merged.as_deref())
    });
    Ok(events)
}

/// What people did on an item besides writing, such as a label or a reference from another item.
#[tauri::command]
pub async fn github_events(account: String, repository: String, number: u64) -> AppResult<Vec<Value>> {
    let repo = issue_repository(&repository, number)?;
    read_events(&signed_in_as(&account).await?, &repo, number, &account).await
}

const OPTIONS_QUERY: &str = r#"
query($owner:String!, $name:String!, $search:String!) {
  repository(owner:$owner,name:$name) {
    labels(first:100,query:$search,orderBy:{field:NAME,direction:ASC}) { nodes { id name color } }
    assignableUsers(first:50,query:$search) { nodes { id login avatarUrl(size:48) } }
  }
}"#;

/// The labels and the people of a repository that match `search`.
#[tauri::command]
pub async fn github_item_options(
    account: String,
    repository: String,
    search: String,
) -> AppResult<Value> {
    let repo = issue_repository(&repository, 1)?;
    let gh = signed_in_as(&account).await?;
    let search = format!("search={}", search.trim());
    let pages = graphql(&gh, &repo, OPTIONS_QUERY, &["-f", &search]).await?;
    let page = pages.first().unwrap_or(&Value::Null);
    Ok(page["data"]["repository"].clone())
}

async fn read_files(gh: &GitHubCli, repo: &str, number: u64, head: &str) -> AppResult<Value> {
    let pull = format!("repos/{repo}/pulls/{number}");
    let endpoint = format!("{pull}/files?per_page=100");
    let fields = "[.[] | {filename, previous_filename, status, additions, deletions, patch}]";
    let files = api(gh, &[&endpoint, "--jq", fields]).await?;
    // GitHub gives the files of its latest commit, and a comment needs the commit of its line.
    if api(gh, &[&pull]).await?["head"]["sha"].as_str() != Some(head) {
        return Err(error("changed", "The pull request changed while its files loaded. Try again shortly."));
    }
    Ok(files)
}

/// The first 100 changed files of a pull request with their patches, as of the commit `head`.
#[tauri::command]
pub async fn pull_request_files(
    account: String,
    repository: String,
    number: u64,
    head: String,
) -> AppResult<Value> {
    let repo = issue_repository(&repository, number)?;
    read_files(&signed_in_as(&account).await?, &repo, number, &head).await
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum ItemAction {
    Comment { body: String },
    /// Merges only `head`, the commit that the user saw.
    Merge { method: String, head: String },
    /// Approves, or requests changes, which needs a text.
    Review { approve: bool, body: String },
    MarkReady,
    Close { pull: bool },
    Reopen { pull: bool },
    Label { id: String, on: bool },
    Assignee { id: String, on: bool },
    Reviewer { id: String },
    /// Comments at once on a line of the commit `head`.
    LineComment { head: String, path: String, line: u32, side: String, body: String },
    Reply { thread: String, body: String },
}

/// The mutation of an action, and its variables besides the id of the item.
fn mutation(action: ItemAction) -> AppResult<(&'static str, Vec<(&'static str, String)>)> {
    Ok(match action {
        ItemAction::Comment { body }
        | ItemAction::Review { approve: false, body }
        | ItemAction::LineComment { body, .. }
        | ItemAction::Reply { body, .. }
            if body.trim().is_empty() =>
        {
            return Err(error("text", "Write something first."));
        }
        ItemAction::Comment { body } => (
            "mutation($id:ID!,$body:String!){addComment(input:{subjectId:$id,body:$body}){clientMutationId}}",
            vec![("body", body)],
        ),
        ItemAction::Merge { method, head } => (
            "mutation($id:ID!,$method:PullRequestMergeMethod!,$head:GitObjectID!){mergePullRequest(input:{pullRequestId:$id,mergeMethod:$method,expectedHeadOid:$head}){clientMutationId}}",
            vec![("method", method), ("head", head)],
        ),
        ItemAction::Review { approve, body } => {
            let event = if approve { "APPROVE" } else { "REQUEST_CHANGES" };
            let mut variables = vec![("event", event.to_owned())];
            if !body.trim().is_empty() {
                variables.push(("body", body));
            }
            (
                "mutation($id:ID!,$event:PullRequestReviewEvent!,$body:String){addPullRequestReview(input:{pullRequestId:$id,event:$event,body:$body}){clientMutationId}}",
                variables,
            )
        }
        ItemAction::MarkReady => (
            "mutation($id:ID!){markPullRequestReadyForReview(input:{pullRequestId:$id}){clientMutationId}}",
            Vec::new(),
        ),
        ItemAction::Close { pull: true } => (
            "mutation($id:ID!){closePullRequest(input:{pullRequestId:$id}){clientMutationId}}",
            Vec::new(),
        ),
        ItemAction::Close { pull: false } => (
            "mutation($id:ID!){closeIssue(input:{issueId:$id}){clientMutationId}}",
            Vec::new(),
        ),
        ItemAction::Reopen { pull: true } => (
            "mutation($id:ID!){reopenPullRequest(input:{pullRequestId:$id}){clientMutationId}}",
            Vec::new(),
        ),
        ItemAction::Reopen { pull: false } => (
            "mutation($id:ID!){reopenIssue(input:{issueId:$id}){clientMutationId}}",
            Vec::new(),
        ),
        ItemAction::Label { id, on: true } => (
            "mutation($id:ID!,$label:ID!){addLabelsToLabelable(input:{labelableId:$id,labelIds:[$label]}){clientMutationId}}",
            vec![("label", id)],
        ),
        ItemAction::Label { id, on: false } => (
            "mutation($id:ID!,$label:ID!){removeLabelsFromLabelable(input:{labelableId:$id,labelIds:[$label]}){clientMutationId}}",
            vec![("label", id)],
        ),
        ItemAction::Assignee { id, on: true } => (
            "mutation($id:ID!,$user:ID!){addAssigneesToAssignable(input:{assignableId:$id,assigneeIds:[$user]}){clientMutationId}}",
            vec![("user", id)],
        ),
        ItemAction::Assignee { id, on: false } => (
            "mutation($id:ID!,$user:ID!){removeAssigneesFromAssignable(input:{assignableId:$id,assigneeIds:[$user]}){clientMutationId}}",
            vec![("user", id)],
        ),
        // `union` keeps the reviewers that were asked before.
        ItemAction::Reviewer { id } => (
            "mutation($id:ID!,$user:ID!){requestReviews(input:{pullRequestId:$id,userIds:[$user],union:true}){pullRequest{reviewRequests(first:100){nodes{requestedReviewer{... on User{id}}}}}}}",
            vec![("user", id)],
        ),
        ItemAction::LineComment { head, path, line, side, body } => (
            "mutation($id:ID!,$head:GitObjectID!,$path:String!,$line:Int!,$side:DiffSide!,$body:String!){addPullRequestReview(input:{pullRequestId:$id,event:COMMENT,commitOID:$head,threads:[{path:$path,line:$line,side:$side,body:$body}]}){clientMutationId}}",
            vec![("head", head), ("path", path), ("line", line.to_string()), ("side", side), ("body", body)],
        ),
        ItemAction::Reply { thread, body } => (
            "mutation($thread:ID!,$body:String!){addPullRequestReviewThreadReply(input:{pullRequestReviewThreadId:$thread,body:$body}){clientMutationId}}",
            vec![("thread", thread), ("body", body)],
        ),
    })
}

async fn act(gh: &GitHubCli, id: &str, action: ItemAction) -> AppResult<()> {
    let reviewer = match &action {
        ItemAction::Reviewer { id } => Some(id.clone()),
        _ => None,
    };
    let (query, variables) = mutation(action)?;
    let mut cmd = gh.command();
    cmd.args(["api", "--hostname", "github.com", "graphql"])
        .args(["-f", &format!("query={query}"), "-f", &format!("id={id}")]);
    for (name, value) in variables {
        // -F sends a number, but it also reads a file when a text starts with @.
        let flag = if name == "line" { "-F" } else { "-f" };
        cmd.args([flag, &format!("{name}={value}")]);
    }
    let unanswered = |issue: AppError| match issue.code.as_str() {
        "offline" => error("offline", "GitHub did not answer, so this may have gone through. Check on GitHub before you try again."),
        _ => issue,
    };
    let output = command(cmd).await.map_err(unanswered)?;
    let reply: Value = serde_json::from_slice(&output.stdout).unwrap_or_default();
    if let Some(reason) = reply["errors"][0]["message"].as_str() {
        return Err(AppError::new("refused", reason));
    }
    if !output.status.success() {
        return Err(unanswered(failure(&output.stderr)));
    }
    // GitHub drops a reviewer who cannot open the repository, and reports no error.
    let requests = &reply["data"]["requestReviews"]["pullRequest"]["reviewRequests"]["nodes"];
    let requested = |user: &String| {
        let mut requests = requests.as_array().into_iter().flatten();
        requests.any(|request| request["requestedReviewer"]["id"] == user.as_str())
    };
    if reviewer.is_some_and(|user| !requested(&user)) {
        return Err(error("refused", "GitHub did not add this reviewer. The person may not have access to the repository."));
    }
    Ok(())
}

#[tauri::command]
pub async fn github_item_action(account: String, id: String, action: ItemAction) -> AppResult<()> {
    act(&signed_in_as(&account).await?, &id, action).await
}

const ISSUES_QUERY: &str = r#"
query($owner:String!, $name:String!, $endCursor:String) {
  viewer { login }
  repository(owner:$owner,name:$name) {
    issues(states:OPEN,first:100,after:$endCursor,orderBy:{field:UPDATED_AT,direction:DESC}) {
      pageInfo { endCursor hasNextPage }
      nodes { ...fields }
    }
  }
}"#;

// The latest of a busy repository can miss those of the user. Without `pageInfo` only one page is read.
const CLOSED_ISSUES_QUERY: &str = r#"
query($owner:String!, $name:String!, $login:String!) {
  viewer { login }
  repository(owner:$owner,name:$name) {
    issues(states:CLOSED,first:100,orderBy:{field:UPDATED_AT,direction:DESC}) { nodes { ...fields } }
    assigned: issues(states:CLOSED,first:100,filterBy:{assignee:$login},orderBy:{field:UPDATED_AT,direction:DESC}) { nodes { ...fields } }
    created: issues(states:CLOSED,first:100,filterBy:{createdBy:$login},orderBy:{field:UPDATED_AT,direction:DESC}) { nodes { ...fields } }
  }
}"#;

const ISSUE_FIELDS: &str = r#"
fragment fields on Issue {
  number title createdAt updatedAt stateReason author { login avatarUrl(size:48) }
  assignees(first:20) { nodes { login avatarUrl(size:48) } }
  comments { totalCount }
}"#;

/// All open issues of a repository, or the latest closed ones, newest first.
async fn read_issues(gh: &GitHubCli, repo: &str, account: &str, closed: bool) -> AppResult<Vec<Value>> {
    let login = format!("login={account}");
    let (query, variables) = if closed {
        (CLOSED_ISSUES_QUERY, vec!["-f", login.as_str()])
    } else {
        (ISSUES_QUERY, Vec::new())
    };
    let mut issues = Vec::new();
    for page in graphql(gh, repo, &format!("{query}{ISSUE_FIELDS}"), &variables).await? {
        verify_viewer(&page, account)?;
        for list in ["issues", "assigned", "created"] {
            let nodes = page["data"]["repository"][list]["nodes"].as_array();
            issues.extend(nodes.into_iter().flatten().cloned());
        }
    }
    let mut seen = HashSet::new();
    issues.retain(|issue| seen.insert(issue["number"].as_u64()));
    issues.sort_by(|a, b| b["updatedAt"].as_str().cmp(&a["updatedAt"].as_str()));
    Ok(issues)
}

#[derive(Serialize)]
pub struct RepositoryIssues {
    repository: String,
    account: String,
    issues: Part<Vec<Value>>,
}

/// The open issues of each repository of the projects, or the latest closed ones.
#[tauri::command]
pub async fn issue_list(
    st: State<'_, Arc<AppState>>,
    accounts: State<'_, Accounts>,
    github_account: Option<String>,
    closed: bool,
) -> AppResult<Vec<RepositoryIssues>> {
    let repositories = project_repositories(&st).await?;
    if repositories.is_empty() {
        return Ok(Vec::new());
    }
    let signed = accounts.by_repository(github_account.as_deref(), &repositories).await?;
    let mut jobs = tokio::task::JoinSet::new();
    for (repository, Signed { login, gh }) in signed {
        jobs.spawn(async move {
            let issues = read_issues(&gh, &repository, &login, closed).await.into();
            RepositoryIssues { repository, account: login, issues }
        });
    }
    let mut lists = Vec::new();
    while let Some(list) = jobs.join_next().await {
        lists.push(list.map_err(|_| error("unavailable", "Could not read the issues."))?);
    }
    lists.sort_unstable_by(|a, b| a.repository.cmp(&b.repository));
    Ok(lists)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::{fs, os::unix::fs::PermissionsExt, path::Path};

    /// A CLI that notes its arguments in `args` and answers with `reply`, `stderr` and `status`.
    fn fake_gh(dir: &Path) -> GitHubCli {
        let path = dir.join("gh");
        let script = r#"#!/bin/sh
cd "$(dirname "$0")" || exit 1
printf '%s\n' "$@" > args
cat reply; cat stderr >&2; exit "$(cat status)"
"#;
        fs::write(&path, script).unwrap();
        fs::set_permissions(&path, fs::Permissions::from_mode(0o700)).unwrap();
        GitHubCli { path, token: None }
    }

    fn action(value: Value) -> ItemAction {
        serde_json::from_value(value).unwrap()
    }

    #[tokio::test]
    async fn an_action_passes_on_what_the_user_wrote_and_why_github_refuses() {
        let dir = tempfile::tempdir().unwrap();
        let gh = fake_gh(dir.path());
        let answer = |reply: Value, stderr: &str, status: &str| {
            for (file, text) in [("reply", reply.to_string().as_str()), ("stderr", stderr), ("status", status)] {
                fs::write(dir.path().join(file), text).unwrap();
            }
        };

        answer(json!({ "data": {} }), "", "0");
        let body = "@me \"quotes\" $id {}\nsecond=line";
        act(&gh, "I_1", action(json!({ "type": "comment", "body": body }))).await.unwrap();
        let args = fs::read_to_string(dir.path().join("args")).unwrap();
        assert!(args.contains("addComment(") && !args.contains("mutation{"));
        assert!(args.ends_with(&format!("-f\nid=I_1\n-f\nbody={body}\n")));

        let head = "a".repeat(40);
        act(&gh, "PR_1", action(json!({ "type": "merge", "method": "SQUASH", "head": head }))).await.unwrap();
        let args = fs::read_to_string(dir.path().join("args")).unwrap();
        assert!(args.contains("expectedHeadOid:$head") && args.contains(&format!("head={head}")));

        let on_line = json!({ "type": "lineComment", "head": head, "path": "@a.rs", "line": 12, "side": "LEFT", "body": body });
        act(&gh, "PR_1", action(on_line)).await.unwrap();
        let args = fs::read_to_string(dir.path().join("args")).unwrap();
        assert!(args.ends_with(&format!("-f\nhead={head}\n-f\npath=@a.rs\n-F\nline=12\n-f\nside=LEFT\n-f\nbody={body}\n")));

        let refused = json!({ "data": null, "errors": [{ "message": "At least 1 approving review is required." }] });
        answer(refused, "gh: At least 1 approving review is required.", "1");
        let approve = || action(json!({ "type": "review", "approve": true, "body": "" }));
        let issue = act(&gh, "PR_1", approve()).await.unwrap_err();
        assert_eq!((issue.code.as_str(), issue.message.as_str()), ("refused", "At least 1 approving review is required."));

        answer(json!(null), "error connecting to api.github.com", "1");
        let issue = act(&gh, "PR_1", approve()).await.unwrap_err();
        assert!(issue.code == "offline" && issue.message.contains("may have gone through"));

        fs::remove_file(dir.path().join("args")).unwrap();
        for kind in ["comment", "review", "lineComment", "reply"] {
            let empty = action(json!({
                "type": kind, "approve": false, "head": head, "path": "a.rs", "line": 1, "side": "RIGHT", "thread": "T", "body": " \n"
            }));
            assert_eq!(act(&gh, "PR_1", empty).await.unwrap_err().code, "text");
        }
        assert!(!dir.path().join("args").exists());
    }

    /// The actions as `GitHubItemAction` in `src/lib/api.ts` writes them.
    #[test]
    fn every_action_of_the_frontend_has_its_mutation() {
        for (sent, name, variables) in [
            (json!({ "type": "comment", "body": "Hi" }), "addComment", "body"),
            (json!({ "type": "merge", "method": "SQUASH", "head": "a" }), "mergePullRequest", "method head"),
            (json!({ "type": "review", "approve": true, "body": "" }), "addPullRequestReview", "event"),
            (json!({ "type": "review", "approve": false, "body": "No" }), "addPullRequestReview", "event body"),
            (json!({ "type": "markReady" }), "markPullRequestReadyForReview", ""),
            (json!({ "type": "close", "pull": true }), "closePullRequest", ""),
            (json!({ "type": "close", "pull": false }), "closeIssue", ""),
            (json!({ "type": "reopen", "pull": true }), "reopenPullRequest", ""),
            (json!({ "type": "reopen", "pull": false }), "reopenIssue", ""),
            (json!({ "type": "label", "id": "L", "on": true }), "addLabelsToLabelable", "label"),
            (json!({ "type": "label", "id": "L", "on": false }), "removeLabelsFromLabelable", "label"),
            (json!({ "type": "assignee", "id": "U", "on": true }), "addAssigneesToAssignable", "user"),
            (json!({ "type": "assignee", "id": "U", "on": false }), "removeAssigneesFromAssignable", "user"),
            (json!({ "type": "reviewer", "id": "U" }), "requestReviews", "user"),
            (json!({ "type": "lineComment", "head": "a", "path": "a.rs", "line": 1, "side": "LEFT", "body": "Hi" }), "addPullRequestReview", "head path line side body"),
            (json!({ "type": "reply", "thread": "T", "body": "Hi" }), "addPullRequestReviewThreadReply", "thread body"),
        ] {
            let (query, given) = mutation(action(sent)).unwrap();
            assert!(query.contains(&format!("{{{name}(input:")), "{name}: {query}");
            assert_eq!(given.iter().map(|(name, _)| *name).collect::<Vec<_>>().join(" "), variables, "{name}");
            for (variable, _) in given {
                assert!(query.contains(&format!("${variable}:")), "{name}: {variable}");
            }
        }
    }

    #[tokio::test]
    async fn files_of_another_commit_are_refused() {
        let dir = tempfile::tempdir().unwrap();
        let gh = fake_gh(dir.path());
        for (file, text) in [("reply", r#"{"head":{"sha":"new"}}"#), ("stderr", ""), ("status", "0")] {
            fs::write(dir.path().join(file), text).unwrap();
        }
        read_files(&gh, "acme/api", 4, "new").await.unwrap();
        assert_eq!(read_files(&gh, "acme/api", 4, "old").await.unwrap_err().code, "changed");
    }

    #[tokio::test]
    async fn a_reviewer_that_github_drops_is_reported() {
        let dir = tempfile::tempdir().unwrap();
        let gh = fake_gh(dir.path());
        fs::write(dir.path().join("stderr"), "").unwrap();
        fs::write(dir.path().join("status"), "0").unwrap();
        let requests = json!([{ "requestedReviewer": { "id": "U_1" } }, { "requestedReviewer": {} }]);
        let reply = json!({ "data": { "requestReviews": { "pullRequest": { "reviewRequests": { "nodes": requests } } } } });
        fs::write(dir.path().join("reply"), reply.to_string()).unwrap();
        let ask = |id: &str| action(json!({ "type": "reviewer", "id": id }));
        act(&gh, "PR_1", ask("U_1")).await.unwrap();
        assert_eq!(act(&gh, "PR_1", ask("U_2")).await.unwrap_err().code, "refused");
    }

    #[tokio::test]
    async fn events_leave_out_hidden_ones_and_the_close_of_a_merge() {
        let dir = tempfile::tempdir().unwrap();
        let gh = fake_gh(dir.path());
        let event = |kind: &str, day: u64| json!({ "__typename": kind, "createdAt": format!("2026-12-{day:02}T02:15:00Z") });
        let nodes = json!([event("ClosedEvent", 1), event("ReopenedEvent", 2), null, event("MergedEvent", 3), event("ClosedEvent", 3), event("CrossReferencedEvent", 4)]);
        let reply = json!([{ "data": { "viewer": { "login": "Me" }, "repository": { "item": { "timelineItems": { "nodes": nodes } } } } }]);
        for (file, text) in [("reply", reply.to_string().as_str()), ("stderr", ""), ("status", "0")] {
            fs::write(dir.path().join(file), text).unwrap();
        }
        let events = read_events(&gh, "me/app", 4, "me").await.unwrap();
        assert_eq!(events, [event("ClosedEvent", 1), event("ReopenedEvent", 2), event("MergedEvent", 3), event("CrossReferencedEvent", 4)]);
        assert_eq!(read_events(&gh, "me/app", 4, "work").await.unwrap_err().code, "access");
    }

    #[tokio::test]
    async fn open_issues_come_from_all_pages_of_the_account() {
        let dir = tempfile::tempdir().unwrap();
        let gh = fake_gh(dir.path());
        let page = |number: u64| {
            json!({ "data": { "viewer": { "login": "Me" }, "repository": { "issues": { "nodes": [{ "number": number }] } } } })
        };
        for (file, text) in [("reply", json!([page(2), page(1)]).to_string()), ("stderr", String::new()), ("status", "0".into())] {
            fs::write(dir.path().join(file), text).unwrap();
        }
        assert_eq!(read_issues(&gh, "me/app", "me", false).await.unwrap(), [json!({ "number": 2 }), json!({ "number": 1 })]);
        let args = fs::read_to_string(dir.path().join("args")).unwrap();
        assert!(args.contains("--paginate") && args.contains("states:OPEN,first:100,after:$endCursor") && args.contains("hasNextPage"));
        assert_eq!(read_issues(&gh, "me/app", "work", false).await.unwrap_err().code, "access");

        fs::write(dir.path().join("status"), "1").unwrap();
        fs::write(dir.path().join("stderr"), "gh: Could not resolve to a Repository").unwrap();
        let list = RepositoryIssues { repository: "me/app".into(), account: "me".into(), issues: read_issues(&gh, "me/app", "me", false).await.into() };
        assert_eq!(json!(list)["issues"]["error"]["code"], "access");
    }

    #[tokio::test]
    async fn closed_issues_are_listed_once_and_newest_first() {
        let dir = tempfile::tempdir().unwrap();
        let gh = fake_gh(dir.path());
        let nodes = |days: &[u64]| {
            let nodes: Vec<Value> = days.iter().map(|day| json!({ "number": day, "updatedAt": format!("2026-12-{day:02}T02:15:00Z") })).collect();
            json!({ "nodes": nodes })
        };
        let repository = json!({ "issues": nodes(&[9, 8]), "assigned": nodes(&[8, 2]), "created": nodes(&[9, 5, 2]) });
        let reply = json!([{ "data": { "viewer": { "login": "Me" }, "repository": repository } }]);
        for (file, text) in [("reply", reply.to_string().as_str()), ("stderr", ""), ("status", "0")] {
            fs::write(dir.path().join(file), text).unwrap();
        }
        let issues = read_issues(&gh, "me/app", "me", true).await.unwrap();
        assert_eq!(issues.iter().map(|issue| issue["number"].as_u64().unwrap()).collect::<Vec<_>>(), [9, 8, 5, 2]);
        let args = fs::read_to_string(dir.path().join("args")).unwrap();
        assert!(args.ends_with("-f\nlogin=me\n") && args.contains("states:CLOSED"));
        assert!(!args.contains("states:OPEN") && !args.contains("pageInfo"));
    }
}
