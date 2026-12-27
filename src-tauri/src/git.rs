//! git worktree qua CLI `git` (research R1): giữ hook, config, credential của người dùng.
use crate::error::{AppError, AppResult};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use tokio::process::Command;

pub mod index;

pub(crate) async fn git(dir: &Path, args: &[&str]) -> AppResult<String> {
    git_output(dir, args, false).await
}

async fn git_output(dir: &Path, args: &[&str], allow_differences: bool) -> AppResult<String> {
    let out = Command::new("git").arg("-C").arg(dir).args(args).output().await?;
    if !(out.status.success() || allow_differences && out.status.code() == Some(1)) {
        return Err(AppError::new("git", String::from_utf8_lossy(&out.stderr).trim().to_string()));
    }
    Ok(String::from_utf8_lossy(&out.stdout).to_string())
}

/// Where a new branch starts.
#[derive(Debug, Clone, PartialEq, serde::Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum BaseRef {
    Local { name: String },
    /// Named with its remote, as in "origin/main".
    Remote { name: String },
    Commit { sha: String },
}

/// The remote and the branch in a name such as "origin/main". `remotes` has one on each line.
pub fn split_remote<'a>(remotes: &'a str, name: &'a str) -> Option<(&'a str, &'a str)> {
    remotes.lines()
        .filter_map(|remote| Some((remote, name.strip_prefix(remote)?.strip_prefix('/')?)))
        .max_by_key(|(remote, _)| remote.len())
}

impl BaseRef {
    pub fn label(&self) -> &str {
        match self {
            Self::Local { name } | Self::Remote { name } => name,
            Self::Commit { sha } => sha,
        }
    }
}

pub async fn is_repo(dir: &Path) -> bool {
    git(dir, &["rev-parse", "--git-dir"]).await.is_ok()
}

/// Ids of the `(id, work_dir)` sessions in the same checkout as `dir`, whose files a branch switch there changes.
pub async fn checkout_peers(dir: &Path, sessions: Vec<(String, String)>) -> Vec<String> {
    let root = index::checkout_root(dir).await.ok().flatten();
    let mut shared = HashMap::new();
    for (_, work_dir) in &sessions {
        if shared.contains_key(work_dir) {
            continue;
        }
        let folder = Path::new(work_dir);
        let inside = match &root {
            Some(root) => tokio::fs::canonicalize(folder).await.is_ok_and(|real| real.starts_with(root)),
            None => false,
        };
        // A nested repository or a linked worktree inside the checkout has a top level of its own.
        shared.insert(work_dir, folder == dir || inside && index::checkout_root(folder).await.ok().flatten() == root);
    }
    sessions.iter().filter(|(_, work_dir)| shared[work_dir]).map(|(id, _)| id.clone()).collect()
}

#[derive(Debug, PartialEq, serde::Serialize)]
pub struct Worktree {
    pub path: String,
    /// None while no branch is checked out.
    pub branch: Option<String>,
}

/// The linked worktrees that exist on disk, without the one that holds `dir`. Empty outside a repository.
pub async fn linked_worktrees(dir: &Path) -> AppResult<Vec<Worktree>> {
    if !is_repo(dir).await {
        return Ok(vec![]);
    }
    let output = git(dir, &["worktree", "list", "--porcelain", "-z"]).await?;
    let project = tokio::fs::canonicalize(dir).await?;
    let mut worktrees = Vec::new();
    // Git lists the primary checkout (or bare repository) first.
    for record in output.split("\0\0").skip(1) {
        let Some((path, fields)) = record.split_once('\0') else { continue };
        let Some(path) = path.strip_prefix("worktree ") else { continue };
        if fields.split('\0').any(|field| field == "prunable" || field.starts_with("prunable ")) {
            continue;
        }
        let branch = fields.split('\0').find_map(|field| field.strip_prefix("branch refs/heads/"));
        let Ok(real) = tokio::fs::canonicalize(path).await else { continue };
        if !real.is_dir() || project.starts_with(&real) {
            continue;
        }
        if let Some(path) = real.to_str() {
            worktrees.push(Worktree { path: path.to_owned(), branch: branch.map(str::to_owned) });
        }
    }
    Ok(worktrees)
}

/// The linked worktree in this folder.
pub async fn linked_worktree(dir: &Path, path: &str) -> AppResult<Worktree> {
    let real = tokio::fs::canonicalize(path).await.ok();
    linked_worktrees(dir).await?.into_iter()
        .find(|worktree| Some(Path::new(&worktree.path)) == real.as_deref())
        .ok_or_else(|| AppError::new("worktree_unavailable", "This folder is not a worktree of the project."))
}

/// Every worktree that Git knows and its branch: the primary one, and those whose folder is gone too.
pub async fn registered_worktrees(dir: &Path) -> AppResult<Vec<(PathBuf, Option<String>)>> {
    Ok(git(dir, &["worktree", "list", "--porcelain", "-z"]).await?.split("\0\0").filter_map(|record| {
        let mut fields = record.split('\0');
        let path = fields.next()?.strip_prefix("worktree ")?;
        Some((path.into(), fields.find_map(|field| field.strip_prefix("branch refs/heads/")).map(str::to_owned)))
    }).collect())
}

const HISTORY_LIMIT: usize = 200;

#[derive(serde::Serialize)]
pub struct Commit {
    id: String,
    short_id: String,
    subject: String,
    /// When it was made, in milliseconds.
    time: i64,
}

#[derive(serde::Serialize)]
pub struct History {
    commits: Vec<Commit>,
    truncated: bool,
}

pub async fn history(dir: &Path) -> AppResult<Option<History>> {
    let repo = Command::new("git")
        .arg("-C").arg(dir)
        .args(["rev-parse", "--git-dir"])
        .env("LC_ALL", "C")
        .output().await?;
    if !repo.status.success() {
        let message = String::from_utf8_lossy(&repo.stderr);
        if message.starts_with("fatal: not a git repository") {
            return Ok(None);
        }
        return Err(AppError::new("git", message.trim()));
    }

    let head = Command::new("git")
        .arg("-C").arg(dir)
        .args(["rev-parse", "--quiet", "--verify", "HEAD"])
        .output().await?;
    if head.status.code() == Some(1) && head.stderr.is_empty() {
        return Ok(Some(History { commits: vec![], truncated: false }));
    }
    if !head.status.success() {
        return Err(AppError::new("git", String::from_utf8_lossy(&head.stderr).trim()));
    }
    let head = String::from_utf8_lossy(&head.stdout);
    let count = format!("--max-count={}", HISTORY_LIMIT + 1);
    let log = git(dir, &[
        "log", "--no-show-signature", "--no-notes", "--no-decorate", "--no-color", "-z",
        "--format=%H%x00%h%x00%ct%x00%s", &count, head.trim(), "--",
    ]).await?;
    let mut fields = log.split_terminator('\0');
    let mut commits = Vec::new();
    while let Some(id) = fields.next() {
        let (Some(short_id), Some(time), Some(subject)) =
            (fields.next(), fields.next().and_then(|time| time.parse::<i64>().ok()), fields.next())
        else {
            return Err(AppError::new("git", "Could not read commit history."));
        };
        commits.push(Commit {
            id: id.to_owned(), short_id: short_id.to_owned(), subject: subject.to_owned(), time: time * 1000,
        });
    }
    let truncated = commits.len() > HISTORY_LIMIT;
    commits.truncate(HISTORY_LIMIT);
    Ok(Some(History { commits, truncated }))
}

pub async fn branches(dir: &Path) -> AppResult<Vec<String>> {
    Ok(branches_with_checkouts(dir).await?.0)
}

pub async fn branches_with_checkouts(dir: &Path) -> AppResult<(Vec<String>, Vec<String>)> {
    let out = git(dir, &[
        "for-each-ref", "--format=%(refname:lstrip=2)%09%(if)%(worktreepath)%(then)1%(else)0%(end)", "refs/heads",
    ]).await?;
    let mut branches = Vec::new();
    let mut checked_out = Vec::new();
    for (branch, occupied) in out.lines().filter_map(|line| line.split_once('\t')) {
        branches.push(branch.to_owned());
        if occupied == "1" {
            checked_out.push(branch.to_owned());
        }
    }
    Ok((branches, checked_out))
}

/// The commit that is checked out.
pub async fn head(dir: &Path) -> AppResult<String> {
    Ok(git(dir, &["rev-parse", "--verify", "HEAD^{commit}"]).await?.trim().to_owned())
}

pub async fn current_branch(dir: &Path) -> Option<String> {
    let reference = git(dir, &["symbolic-ref", "--quiet", "HEAD"]).await.ok()?;
    reference.trim_end().strip_prefix("refs/heads/").map(str::to_owned)
}

#[derive(Debug, PartialEq, serde::Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Checkout {
    Branch { name: String },
    Detached,
}

pub async fn checkout(dir: &Path) -> Option<Checkout> {
    if let Some(name) = current_branch(dir).await {
        return Some(Checkout::Branch { name });
    }
    git(dir, &["rev-parse", "--verify", "HEAD"]).await.ok()?;
    Some(Checkout::Detached)
}

pub async fn switch_branch(dir: &Path, branch: &str) -> AppResult<()> {
    if branch.starts_with('-') || !branches(dir).await?.iter().any(|name| name == branch) {
        return Err(AppError::new("branch_unavailable", format!("Branch '{branch}' is no longer available")));
    }
    git(dir, &["switch", "--no-guess", "--no-overwrite-ignore", "--", branch]).await?;
    Ok(())
}

pub async fn default_branch(dir: &Path, branches: &[String]) -> Option<String> {
    let remote_head = git(dir, &["symbolic-ref", "--quiet", "refs/remotes/origin/HEAD"]).await.ok();
    let origin_default = remote_head.as_deref().and_then(|name| name.trim_end().strip_prefix("refs/remotes/origin/"));
    for candidate in [origin_default, Some("main"), Some("master")].into_iter().flatten() {
        if branches.iter().any(|branch| branch == candidate) {
            return Some(candidate.to_owned());
        }
    }
    current_branch(dir).await
        .filter(|current| branches.contains(current))
}

/// Where a new branch starts when nobody says otherwise: the default branch as the remote has it, else the local one.
pub async fn default_base(dir: &Path) -> AppResult<Option<BaseRef>> {
    let on_origin = |name: String| async move {
        let reference = format!("refs/remotes/origin/{name}");
        git(dir, &["show-ref", "--verify", "--quiet", &reference]).await.is_ok()
            .then(|| BaseRef::Remote { name: format!("origin/{name}") })
    };
    let head = git(dir, &["symbolic-ref", "--quiet", "refs/remotes/origin/HEAD"]).await.unwrap_or_default();
    if let Some(name) = head.trim_end().strip_prefix("refs/remotes/origin/") {
        if let Some(base) = on_origin(name.to_owned()).await {
            return Ok(Some(base));
        }
    }
    let Some(name) = default_branch(dir, &branches(dir).await?).await else { return Ok(None) };
    Ok(Some(on_origin(name.clone()).await.unwrap_or(BaseRef::Local { name })))
}

pub fn slug(s: &str) -> String {
    let mut out = String::new();
    for ch in s.to_lowercase().chars() {
        if ch.is_ascii_alphanumeric() {
            out.push(ch);
        } else if !out.ends_with('-') && !out.is_empty() {
            out.push('-');
        }
    }
    let out = out.trim_matches('-').to_string();
    out.chars().take(40).collect()
}

/// The folders for the worktrees of a project: `.herdsman-worktrees/<name of its folder>` beside it, else one below `fallback_root`.
pub fn worktree_roots(project: &Path, fallback_root: &Path) -> [PathBuf; 2] {
    let name = project.file_name().unwrap_or("project".as_ref());
    [project.parent().unwrap_or(project).join(".herdsman-worktrees").join(name), fallback_root.join(name)]
}

/// Whether `path` is where the app makes the worktrees of this project.
pub fn made_by_app(project: &Path, path: &Path, fallback_root: &Path) -> bool {
    worktree_roots(project, fallback_root).iter().any(|root| {
        path.parent() == Some(root) || root.canonicalize().is_ok_and(|root| path.parent() == Some(&root))
    })
}

pub fn worktree_path(project: &Path, slug: &str, fallback_root: &Path) -> PathBuf {
    let [beside, fallback] = worktree_roots(project, fallback_root);
    let root = if std::fs::create_dir_all(&beside).is_ok() { beside } else { fallback };
    root.join(slug)
}

#[cfg(test)]
pub async fn worktree_add(project: &Path, path: &Path, branch: &str, base: &str) -> AppResult<()> {
    let list = branches(project).await?;
    if !list.iter().any(|b| b == base) {
        return Err(AppError::new("base_not_found", format!("Base branch '{base}' does not exist")));
    }
    add_worktree(project, path, branch, &format!("refs/heads/{base}"), &list).await
}

pub(crate) async fn worktree_add_from_commit(project: &Path, path: &Path, branch: &str, commit: &str) -> AppResult<()> {
    add_worktree(project, path, branch, commit, &branches(project).await?).await
}

async fn add_worktree(project: &Path, path: &Path, branch: &str, base: &str, branches: &[String]) -> AppResult<()> {
    if branches.iter().any(|b| b == branch) {
        return Err(AppError::new("branch_exists", format!("Branch '{branch}' already exists")));
    }
    if path.exists() {
        return Err(AppError::new("worktree_failed", format!("Folder {} already exists", path.display())));
    }
    let failed = |error: AppError| AppError::new("worktree_failed", error.message);
    // Git refuses a name that exists, so afterwards the branch is ours and can go again.
    git(project, &["branch", "--no-track", "--", branch, base]).await.map_err(failed)?;
    let added = worktree_add_existing(project, path, branch).await;
    if added.is_err() {
        let _ = git(project, &["branch", "-D", "--", branch]).await;
    }
    added
}

pub async fn worktree_add_existing(project: &Path, path: &Path, branch: &str) -> AppResult<()> {
    // Git checks branch occupancy before registering the checkout.
    static CHECKOUT: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    let _checkout = CHECKOUT.lock().await;
    let (branches, checked_out) = branches_with_checkouts(project).await?;
    let unavailable = || AppError::new("branch_unavailable", format!("Branch '{branch}' is no longer available"));
    if !branches.iter().any(|name| name == branch) {
        return Err(unavailable());
    }
    if checked_out.iter().any(|name| name == branch) {
        return Err(AppError::new("branch_checked_out", format!("Branch '{branch}' is already checked out")));
    }
    if path.exists() {
        return Err(AppError::new("worktree_failed", format!("Folder {} already exists", path.display())));
    }
    if let Err(error) = git(project, &["worktree", "add", "--no-guess-remote", "--", &path.to_string_lossy(), branch]).await {
        // After a hook that fails, the worktree is there all the same.
        let _ = worktree_remove(project, path, true).await;
        return Err(AppError::new("worktree_failed", error.message));
    }

    // If the branch vanished during creation, Git can resolve the name as another ref.
    let head = git(path, &["symbolic-ref", "--quiet", "HEAD"]).await.ok();
    if head.as_deref().map(str::trim_end) != Some(format!("refs/heads/{branch}").as_str()) {
        worktree_remove(project, path, false).await?;
        return Err(unavailable());
    }
    Ok(())
}

/// Các file thay đổi chưa commit (rỗng = sạch). Thư mục không còn → coi như sạch.
pub async fn dirty_files(dir: &Path) -> AppResult<Vec<String>> {
    if !dir.exists() {
        return Ok(vec![]);
    }
    let out = git(dir, &["status", "--porcelain"]).await?;
    Ok(out.lines().map(|l| l.get(3..).unwrap_or(l).to_string()).filter(|l| !l.is_empty()).collect())
}

/// What goes away with a branch.
#[derive(Debug, PartialEq, serde::Serialize)]
pub struct BranchEnd {
    /// The last commit of the branch.
    pub head: String,
    /// The subjects of the commits that nothing else has, the newest first.
    pub commits: Vec<String>,
}

/// None without such a branch. A commit is not lost when another branch, a remote branch or a tag has it, or when `dir`
/// has the same change, as after a cherry-pick. `merged` is the last commit of a merged pull request.
pub async fn branch_end(dir: &Path, branch: &str, merged: Option<&str>) -> AppResult<Option<BranchEnd>> {
    if !branches(dir).await?.iter().any(|name| name == branch) {
        return Ok(None);
    }
    let head = branch_head(dir, branch).await?;
    let this = format!("--exclude={branch}");
    let mut args = vec!["log", "--format=%H %s", "--ignore-missing", &head, "--not", &this, "--branches", "--remotes", "--tags"];
    args.extend(merged);
    args.push("--");
    let own = git(dir, &args).await?;
    let picked = if own.is_empty() { String::new() } else { git(dir, &["cherry", "HEAD", &head]).await? };
    let picked: Vec<_> = picked.lines().filter_map(|line| line.strip_prefix("- ")).collect();
    let commits = own.lines().filter_map(|line| line.split_once(' '))
        .filter(|(id, _)| !picked.contains(id)).map(|(_, subject)| subject.to_owned()).collect();
    Ok(Some(BranchEnd { head, commits }))
}

async fn branch_head(dir: &Path, branch: &str) -> AppResult<String> {
    Ok(git(dir, &["rev-parse", "--verify", &format!("refs/heads/{branch}")]).await?.trim().to_owned())
}

/// Fails when the branch does not end with this commit any more.
pub async fn require_branch_head(dir: &Path, branch: &str, head: &str) -> AppResult<()> {
    if branch_head(dir, branch).await? == head {
        return Ok(());
    }
    Err(AppError::new("branch_changed", format!("Branch '{branch}' has changed in the meantime.")))
}

/// Deletes a branch with all its commits up to `head`, merged or not.
pub async fn branch_delete(dir: &Path, branch: &str, head: &str) -> AppResult<()> {
    require_branch_head(dir, branch, head).await?;
    git(dir, &["branch", "-D", "--", branch]).await.map(|_| ())
}

pub async fn worktree_remove(project: &Path, path: &Path, force: bool) -> AppResult<()> {
    let p = path.to_string_lossy().to_string();
    if !path.exists() {
        // Only this one, because the disk of another one can be away.
        let _ = git(project, &["worktree", "remove", "--force", "--", &p]).await;
        return Ok(());
    }
    let mut args = vec!["worktree", "remove"];
    if force {
        args.push("--force");
    }
    args.extend(["--", &p]);
    let own = git_dir(path).await;
    let Err(error) = git(project, &args).await else { return Ok(()) };
    // Once Git starts to delete, it also lets go of a worktree whose files it cannot all delete.
    if own.map_or(true, |own| own.exists()) {
        return Err(error);
    }
    // What is left must not pass for the worktree.
    if tokio::fs::remove_dir_all(path).await.is_err() && path.exists() {
        let mut leftover = path.as_os_str().to_owned();
        leftover.push(format!(".deleted-{}", crate::store::new_id()));
        tokio::fs::rename(path, leftover).await?;
    }
    Ok(())
}

async fn git_dir(path: &Path) -> AppResult<PathBuf> {
    Ok(PathBuf::from(git(path, &["rev-parse", "--absolute-git-dir"]).await?.trim_end_matches('\n')))
}

/// Whether Git always refuses to delete this worktree, because it is locked or has submodules, or was told not to look at some of its files.
pub async fn worktree_is_fixed(path: &Path) -> AppResult<bool> {
    let own = git_dir(path).await?;
    if own.join("locked").exists() || own.join("modules").exists() {
        return Ok(true);
    }
    Ok(git(path, &["ls-files", "-v", "--stage", "-z"]).await?.split('\0').any(|entry| {
        let Some((entry, file)) = entry.split_once('\t') else { return false };
        // A sparse checkout skips files that are not there.
        let unwatched = entry.starts_with(|tag: char| tag == 'S' || tag.is_ascii_lowercase());
        entry.contains(" 160000 ") || unwatched && path.join(file).symlink_metadata().is_ok()
    }))
}

#[derive(Default, serde::Serialize)]
pub struct Change {
    status: String,
    path: String,
    original: Option<String>,
    /// Lines. None for a binary file.
    added: Option<u64>,
    deleted: Option<u64>,
    /// Another one when the diff of the file is another one.
    version: String,
}

/// For `parse_raw_changes`.
const RAW_CHANGES: &[&str] = &["--raw", "--numstat", "-z"];

async fn commit_diff_output(dir: &Path, commit: &str, options: &[&str], paths: &[String]) -> AppResult<String> {
    if !matches!(commit.len(), 40 | 64) || !commit.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Err(AppError::new("git", "Invalid commit ID."));
    }
    let mut args = vec![
        "diff-tree", "--root", "--diff-merges=first-parent", "-r", "--no-commit-id",
        "--no-relative", "--no-ext-diff", "--no-textconv", "--no-color", "--find-renames",
    ];
    args.extend_from_slice(options);
    args.extend([commit, "--"]);
    args.extend(paths.iter().map(String::as_str));
    git(dir, &args).await
}

pub async fn commit_changes(dir: &Path, commit: &str) -> AppResult<Vec<Change>> {
    parse_raw_changes(&commit_diff_output(dir, commit, RAW_CHANGES, &[]).await?)
}

fn parse_raw_changes(output: &str) -> AppResult<Vec<Change>> {
    let unreadable = || AppError::new("git", "Could not read the changes.");
    let mut fields = output.split_terminator('\0').peekable();
    let mut changes = Vec::new();
    // Git lists the files first, and then the lines of each.
    while let Some(record) = fields.next_if(|field| field.starts_with(':')) {
        let [_, _, old, new, status] = record.split(' ').collect::<Vec<_>>()[..] else { return Err(unreadable()) };
        let first_path = fields.next().ok_or_else(unreadable)?;
        let (path, original) = match status.as_bytes().first() {
            Some(b'R' | b'C') => (fields.next().ok_or_else(unreadable)?, Some(first_path.to_owned())),
            _ => (first_path, None),
        };
        changes.push(Change {
            status: status.chars().take(1).collect(), path: path.to_owned(), original,
            version: format!("{old}-{new}"), ..Change::default()
        });
    }
    let mut lines = HashMap::new();
    while let Some(record) = fields.next() {
        let [added, deleted, path] = record.splitn(3, '\t').collect::<Vec<_>>()[..] else { return Err(unreadable()) };
        // The two paths of a renamed file follow in fields of their own.
        let path = if path.is_empty() { fields.nth(1).ok_or_else(unreadable)? } else { path };
        lines.insert(path, (added.parse().ok(), deleted.parse().ok()));
    }
    for change in &mut changes {
        (change.added, change.deleted) = lines.get(change.path.as_str()).copied().unwrap_or_default();
    }
    Ok(changes)
}

pub async fn commit_file_diff(dir: &Path, commit: &str, path: &str, original: Option<&str>) -> AppResult<String> {
    commit_diff_output(dir, commit, &["--patch"], &literal_paths(path, original)).await
}

fn literal_paths(path: &str, original: Option<&str>) -> Vec<String> {
    [Some(path), original].into_iter().flatten().map(|path| format!(":(top,literal){path}")).collect()
}

/// Diffs HEAD against the point where it forked from `base` (a branch, here or as a remote has it), like a pull request.
async fn branch_diff_output(dir: &Path, base: &str, options: &[&str], paths: &[String]) -> AppResult<String> {
    let mut base_ref = format!("refs/heads/{base}");
    if git(dir, &["show-ref", "--verify", "--quiet", &base_ref]).await.is_err() {
        base_ref = format!("refs/remotes/{base}");
        git(dir, &["show-ref", "--verify", "--quiet", &base_ref]).await
            .map_err(|_| AppError::new("branch_unavailable", format!("Branch '{base}' is no longer available")))?;
    }
    let fork = git(dir, &["merge-base", &base_ref, "HEAD"]).await?;
    let mut args = vec![
        "diff", "--no-relative", "--no-ext-diff", "--no-textconv", "--no-color", "--find-renames",
    ];
    args.extend_from_slice(options);
    args.extend([fork.trim(), "HEAD", "--"]);
    args.extend(paths.iter().map(String::as_str));
    git(dir, &args).await
}

pub async fn branch_changes(dir: &Path, base: &str) -> AppResult<Vec<Change>> {
    parse_raw_changes(&branch_diff_output(dir, base, RAW_CHANGES, &[]).await?)
}

pub async fn branch_file_diff(dir: &Path, base: &str, path: &str, original: Option<&str>) -> AppResult<String> {
    branch_diff_output(dir, base, &["--patch"], &literal_paths(path, original)).await
}

const STATUS_ARGS: &[&str] = &["status", "--porcelain=v1", "-z", "--untracked-files=all"];

fn parse_porcelain_changes(output: &str) -> Vec<Change> {
    let mut fields = output.split_terminator('\0');
    let mut changes = Vec::new();
    while let Some(field) = fields.next() {
        let (Some(status), Some(path)) = (field.get(..2), field.get(3..)) else {
            continue;
        };
        // Porcelain v1 with -z reports the destination before the source.
        let original = if status.contains(['R', 'C']) {
            fields.next().map(str::to_owned)
        } else {
            None
        };
        changes.push(Change { status: status.to_owned(), path: path.to_owned(), original, ..Change::default() });
    }
    changes
}

async fn changed_files(dir: &Path) -> AppResult<Vec<(String, String)>> {
    let output = git(dir, STATUS_ARGS).await?;
    Ok(parse_porcelain_changes(&output)
        .into_iter()
        .map(|change| (change.status.trim().to_owned(), change.path))
        .collect())
}

pub async fn project_changed_files(dir: &Path) -> AppResult<Vec<(String, String)>> {
    let project = tokio::fs::canonicalize(dir).await?;
    let output = Command::new("git")
        .arg("-C").arg(&project)
        .args(["rev-parse", "--show-toplevel"])
        .env("LC_ALL", "C")
        .output().await?;
    if !output.status.success() {
        let message = String::from_utf8_lossy(&output.stderr);
        if message.starts_with("fatal: not a git repository")
            || message.starts_with("fatal: this operation must be run in a work tree")
        {
            return Ok(vec![]);
        }
        return Err(AppError::new("git", message.trim()));
    }
    let root = String::from_utf8_lossy(&output.stdout);
    let root = tokio::fs::canonicalize(root.strip_suffix('\n').unwrap_or(&root)).await?;
    let prefix = project.strip_prefix(&root)
        .map_err(|error| AppError::new("git", error.to_string()))?;
    Ok(changed_files(&root).await?.into_iter().filter_map(|(status, path)| {
        let relative = Path::new(&path).strip_prefix(prefix).ok()?;
        Some((status, relative.to_string_lossy().replace(std::path::MAIN_SEPARATOR, "/")))
    }).collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    async fn init_repo() -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path();
        for args in [
            vec!["init", "-b", "main"],
            vec!["config", "user.email", "t@example.com"],
            vec!["config", "user.name", "t"],
        ] {
            git(p, &args).await.unwrap();
        }
        std::fs::write(p.join("README.md"), "hello\n").unwrap();
        git(p, &["add", "."]).await.unwrap();
        git(p, &["commit", "-m", "init"]).await.unwrap();
        dir
    }

    #[tokio::test]
    async fn checkout_tracks_branch_switches_and_detached_head() {
        let repo = init_repo().await;
        let dir = repo.path();
        assert_eq!(
            checkout(dir).await,
            Some(Checkout::Branch { name: "main".into() })
        );
        git(dir, &["switch", "-c", "feature/login"]).await.unwrap();
        assert_eq!(
            checkout(dir).await,
            Some(Checkout::Branch { name: "feature/login".into() })
        );
        git(dir, &["switch", "--detach"]).await.unwrap();
        assert_eq!(checkout(dir).await, Some(Checkout::Detached));
        let outside = tempfile::tempdir().unwrap();
        assert_eq!(checkout(outside.path()).await, None);
    }

    #[tokio::test]
    async fn checkout_peers_share_one_checkout_but_not_nested_repos_or_linked_worktrees() {
        // macOS temp paths start with /var, a link to /private/var, which is the form Git reports top levels in.
        let repo = init_repo().await;
        let root = repo.path();
        for folder in ["app", "lib", "nested"] {
            std::fs::create_dir(root.join(folder)).unwrap();
        }
        git(&root.join("nested"), &["init", "-b", "main"]).await.unwrap();
        worktree_add(root, &root.join("linked"), "linked", "main").await.unwrap();
        let outside = tempfile::tempdir().unwrap();
        std::fs::create_dir(outside.path().join("sub")).unwrap();
        let sessions: Vec<(String, String)> = [
            ("root", root.to_path_buf()), ("app", root.join("app")), ("lib", root.join("lib")),
            ("nested", root.join("nested")), ("linked", root.join("linked")), ("gone", root.join("gone")),
            ("outside", outside.path().to_path_buf()), ("sub", outside.path().join("sub")), ("lib-again", root.join("lib")),
        ].into_iter().map(|(id, path)| (id.to_owned(), path.to_string_lossy().into_owned())).collect();

        assert_eq!(checkout_peers(root, sessions.clone()).await, ["root", "app", "lib", "lib-again"]);
        assert_eq!(checkout_peers(&root.join("app"), sessions.clone()).await, ["root", "app", "lib", "lib-again"]);
        assert_eq!(checkout_peers(&root.join("linked"), sessions.clone()).await, ["linked"]);
        // Outside a repository, or in a folder that is gone, only the same folder counts.
        assert_eq!(checkout_peers(outside.path(), sessions.clone()).await, ["outside"]);
        assert_eq!(checkout_peers(&root.join("gone"), sessions).await, ["gone"]);
    }

    #[tokio::test]
    async fn switch_branch_preserves_conflicting_edits_and_respects_worktrees() {
        let repo = init_repo().await;
        let dir = repo.path();
        git(dir, &["switch", "-c", "feature"]).await.unwrap();
        let readme = dir.join("README.md");
        std::fs::write(&readme, "feature\n").unwrap();
        git(dir, &["commit", "-am", "feature"]).await.unwrap();

        switch_branch(dir, "main").await.unwrap();
        assert_eq!(current_branch(dir).await.as_deref(), Some("main"));
        assert!(switch_branch(dir, "HEAD").await.is_err());
        std::fs::write(&readme, "local\n").unwrap();
        assert!(switch_branch(dir, "feature").await.is_err());
        assert_eq!(std::fs::read_to_string(&readme).unwrap(), "local\n");
        assert_eq!(current_branch(dir).await.as_deref(), Some("main"));

        std::fs::write(&readme, "hello\n").unwrap();
        let worktrees = tempfile::tempdir().unwrap();
        worktree_add_existing(dir, &worktrees.path().join("feature"), "feature").await.unwrap();
        assert!(switch_branch(dir, "feature").await.is_err());
        assert_eq!(current_branch(dir).await.as_deref(), Some("main"));
    }

    #[tokio::test]
    async fn linked_worktrees_have_a_path_and_a_branch_and_exist() {
        let repo = init_repo().await;
        let worktrees = tempfile::tempdir().unwrap();
        let feature = worktrees.path().join("feature\ncheckout");
        let detached = worktrees.path().join("detached");
        let missing = worktrees.path().join("missing");
        worktree_add(repo.path(), &feature, "feature/login", "main").await.unwrap();
        worktree_add(repo.path(), &missing, "missing", "main").await.unwrap();
        git(repo.path(), &["worktree", "add", "--detach", detached.to_str().unwrap()]).await.unwrap();
        std::fs::remove_dir_all(missing).unwrap();

        let worktree = |path: &Path, branch: Option<&str>| Worktree {
            path: path.canonicalize().unwrap().to_str().unwrap().to_owned(),
            branch: branch.map(str::to_owned),
        };
        let listed = linked_worktrees(repo.path()).await.unwrap();
        assert_eq!(listed.len(), 2);
        assert!(listed.contains(&worktree(&feature, Some("feature/login"))));
        assert!(listed.contains(&worktree(&detached, None)));
        // A project that is a linked worktree itself does not list its own folder.
        assert_eq!(linked_worktrees(&feature).await.unwrap(), [worktree(&detached, None)]);
        let outside = tempfile::tempdir().unwrap();
        assert!(linked_worktrees(outside.path()).await.unwrap().is_empty());
    }

    #[tokio::test]
    async fn history_reads_the_commits_of_the_checkout() {
        let repo = init_repo().await;
        let root = repo.path();
        let empty = tempfile::tempdir().unwrap();
        assert!(history(empty.path()).await.unwrap().is_none());
        git(empty.path(), &["init"]).await.unwrap();
        assert!(history(empty.path()).await.unwrap().unwrap().commits.is_empty());

        git(root, &["switch", "-c", "topic"]).await.unwrap();
        git(root, &["commit", "--allow-empty", "--allow-empty-message", "-m", ""]).await.unwrap();
        let topic = git(root, &["rev-parse", "HEAD"]).await.unwrap();
        git(root, &["switch", "main"]).await.unwrap();
        git(root, &["merge", "--no-ff", "-m", "Merge topic", "topic"]).await.unwrap();

        let history_main = history(root).await.unwrap().unwrap();
        assert_eq!(history_main.commits.len(), 3);
        assert_eq!(history_main.commits[0].subject, "Merge topic");
        assert!(history_main.commits.iter().any(|commit| commit.id == topic.trim()));
        let made: i64 = git(root, &["log", "-1", "--format=%ct"]).await.unwrap().trim().parse().unwrap();
        assert_eq!(history_main.commits[0].time, made * 1000);

        let worktrees = tempfile::tempdir().unwrap();
        let detached = worktrees.path().join("detached");
        git(root, &["worktree", "add", "--detach", detached.to_str().unwrap(), topic.trim()]).await.unwrap();
        let history_detached = history(&detached).await.unwrap().unwrap();
        assert_eq!(history_detached.commits.len(), 2);
        assert_eq!(history_detached.commits[0].id, topic.trim());
        assert_eq!(history_detached.commits[0].subject, "");
        assert!(!history_detached.truncated);
    }

    #[tokio::test]
    async fn commit_changes_and_patches_use_the_root_or_first_parent() {
        let repo = init_repo().await;
        let root = repo.path();
        let initial = git(root, &["rev-parse", "HEAD"]).await.unwrap();
        let initial = initial.trim();
        let added = commit_changes(root, initial).await.unwrap();
        assert_eq!((&*added[0].status, &*added[0].path, added[0].added, added[0].deleted), ("A", "README.md", Some(1), Some(0)));
        assert!(commit_file_diff(root, initial, "README.md", None).await.unwrap().contains("+hello"));

        git(root, &["switch", "-c", "topic"]).await.unwrap();
        let renamed = "read me\t[1].md";
        git(root, &["mv", "README.md", renamed]).await.unwrap();
        std::fs::write(root.join("binary"), [0, 255, 11]).unwrap();
        git(root, &["add", "binary"]).await.unwrap();
        git(root, &["commit", "-m", "Rename and add binary"]).await.unwrap();
        git(root, &["switch", "main"]).await.unwrap();
        std::fs::write(root.join("main-only"), "first parent\n").unwrap();
        git(root, &["add", "main-only"]).await.unwrap();
        git(root, &["commit", "-m", "Main only"]).await.unwrap();
        git(root, &["merge", "--no-ff", "-m", "Merge topic", "topic"]).await.unwrap();
        let merge = git(root, &["rev-parse", "HEAD"]).await.unwrap();
        let merge = merge.trim();
        let changes = commit_changes(root, merge).await.unwrap();
        assert_eq!(changes.len(), 2);
        let rename = changes.iter().find(|change| change.path == renamed).unwrap();
        assert_eq!((&*rename.status, rename.original.as_deref(), rename.added), ("R", Some("README.md"), Some(0)));
        assert!(changes.iter().any(|change| change.path == "binary" && change.added.is_none()));
        std::fs::write(root.join(renamed), "Uncommitted\n").unwrap();
        let patch = commit_file_diff(root, merge, renamed, rename.original.as_deref()).await.unwrap();
        assert!(patch.contains("rename from README.md"));
        assert!(!patch.contains("Uncommitted"));
        assert!(commit_file_diff(root, merge, "binary", None).await.unwrap().contains("Binary files"));
        assert!(commit_changes(root, "--all").await.is_err());
    }

    #[tokio::test]
    async fn project_status_uses_project_relative_paths_and_checkout() {
        let repo = init_repo().await;
        let root = repo.path();
        for folder in ["app", "app-other"] {
            std::fs::create_dir(root.join(folder)).unwrap();
            std::fs::write(root.join(folder).join("main.ts"), "baseline").unwrap();
        }
        git(root, &["add", "."]).await.unwrap();
        git(root, &["commit", "-m", "add projects"]).await.unwrap();

        let worktrees = tempfile::tempdir().unwrap();
        let worktree = worktrees.path().join("feature");
        worktree_add(root, &worktree, "feature", "main").await.unwrap();
        std::fs::write(worktree.join("app/main.ts"), "worktree change").unwrap();
        std::fs::write(root.join("app-other/main.ts"), "outside project").unwrap();
        let project = root.join("app");
        assert!(project_changed_files(&project).await.unwrap().is_empty());
        assert_eq!(
            project_changed_files(&worktree.join("app")).await.unwrap(),
            vec![("M".into(), "main.ts".into())],
        );
        std::fs::write(project.join("main.ts"), "project change").unwrap();
        assert_eq!(
            project_changed_files(&project).await.unwrap(),
            vec![("M".into(), "main.ts".into())],
        );
        assert!(project_changed_files(worktrees.path()).await.unwrap().is_empty());
    }

    #[tokio::test]
    async fn default_branch_prefers_origin_head_then_main_over_current_checkout() {
        let repo = init_repo().await;
        let root = repo.path();
        git(root, &["branch", "trunk"]).await.unwrap();
        git(root, &["switch", "-c", "topic"]).await.unwrap();
        std::fs::write(root.join("README.md"), "topic only").unwrap();
        git(root, &["commit", "-am", "topic work"]).await.unwrap();
        let branches = branches(root).await.unwrap();
        assert_eq!(default_branch(root, &branches).await.as_deref(), Some("main"));

        git(root, &["update-ref", "refs/remotes/origin/trunk", "refs/heads/trunk"]).await.unwrap();
        git(root, &["symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/trunk"]).await.unwrap();
        let base = default_branch(root, &branches).await.unwrap();
        assert_eq!(base, "trunk");
        git(root, &["tag", "trunk", "topic"]).await.unwrap();
        let folder = tempfile::tempdir().unwrap();
        let worktree = folder.path().join("new");
        worktree_add(root, &worktree, "new", &base).await.unwrap();
        assert_eq!(std::fs::read_to_string(worktree.join("README.md")).unwrap(), "hello\n");
        assert_eq!(current_branch(root).await.as_deref(), Some("topic"));
    }

    #[tokio::test]
    async fn worktree_existing_branch_keeps_branch_and_rejects_unavailable_refs() {
        let repo = init_repo().await;
        let root = repo.path();
        let worktrees = tempfile::tempdir().unwrap();
        let path = worktrees.path().join("existing");
        git(root, &["switch", "-c", "feature/login"]).await.unwrap();
        std::fs::write(root.join("README.md"), "existing branch content").unwrap();
        git(root, &["commit", "-am", "feature work"]).await.unwrap();
        git(root, &["switch", "main"]).await.unwrap();
        git(root, &["tag", "tag-only"]).await.unwrap();
        git(root, &["tag", "feature/login"]).await.unwrap();
        let (branches, checked_out) = branches_with_checkouts(root).await.unwrap();
        assert_eq!(branches, ["feature/login", "main"]);
        assert_eq!(checked_out, ["main"]);

        worktree_add_existing(root, &path, "feature/login").await.unwrap();
        assert_eq!(current_branch(&path).await.as_deref(), Some("feature/login"));
        assert_eq!(std::fs::read_to_string(path.join("README.md")).unwrap(), "existing branch content");
        assert_eq!(current_branch(root).await.as_deref(), Some("main"));
        assert_eq!(std::fs::read_to_string(root.join("README.md")).unwrap(), "hello\n");
        assert_eq!(branches_with_checkouts(root).await.unwrap().1, ["feature/login", "main"]);
        let other = worktrees.path().join("other");
        for branch in ["main", "feature/login", "tag-only", "missing"] {
            assert!(worktree_add_existing(root, &other, branch).await.is_err());
            assert!(!other.exists());
        }
        worktree_remove(root, &path, false).await.unwrap();
        assert_eq!(branches_with_checkouts(root).await.unwrap().1, ["main"]);
        let (first, second) = tokio::join!(
            worktree_add_existing(root, &path, "feature/login"),
            worktree_add_existing(root, &other, "feature/login"),
        );
        assert_ne!(first.is_ok(), second.is_ok());
    }

    #[tokio::test]
    async fn worktree_lifecycle() {
        let repo = init_repo().await;
        let wt_root = tempfile::tempdir().unwrap();
        let a = wt_root.path().join("a");
        let b = wt_root.path().join("b");
        worktree_add(repo.path(), &a, "feat-a", "main").await.unwrap();
        worktree_add(repo.path(), &b, "feat-b", "main").await.unwrap();
        assert_eq!(worktree_add(repo.path(), &wt_root.path().join("c"), "feat-a", "main").await.unwrap_err().code, "branch_exists");
        assert_eq!(worktree_add(repo.path(), &wt_root.path().join("d"), "x", "nope").await.unwrap_err().code, "base_not_found");

        // hai worktree sửa cùng file không đè lên nhau
        std::fs::write(a.join("README.md"), "A\n").unwrap();
        std::fs::write(b.join("README.md"), "B\n").unwrap();
        assert_eq!(std::fs::read_to_string(repo.path().join("README.md")).unwrap(), "hello\n");
        assert_eq!(dirty_files(&a).await.unwrap(), vec!["README.md".to_string()]);

        assert!(worktree_remove(repo.path(), &a, false).await.is_err(), "dirty mà không force thì git từ chối");
        assert_eq!(std::fs::read_to_string(a.join("README.md")).unwrap(), "A\n");
        worktree_remove(repo.path(), &a, true).await.unwrap();
        assert!(!a.exists());
        assert_eq!(current_branch(&b).await.as_deref(), Some("feat-b"));
    }

    #[tokio::test]
    async fn the_end_of_a_branch_names_only_the_commits_that_nothing_else_has() {
        let repo = init_repo().await;
        let dir = repo.path();
        let run = |args: &[&str]| std::process::Command::new("git").args(args).current_dir(dir).status().map(|status| assert!(status.success())).unwrap();
        let commit = |file: &str| {
            std::fs::write(dir.join(file), file).unwrap();
            run(&["add", "."]);
            run(&["commit", "-qm", &format!("Add {file}")]);
        };
        let lost = |merged: Option<String>| async move { branch_end(dir, "work", merged.as_deref()).await.unwrap().unwrap().commits };
        assert_eq!(branch_end(dir, "work", None).await.unwrap(), None);
        run(&["switch", "-qc", "work"]);
        commit("one");
        let one = branch_head(dir, "work").await.unwrap();
        commit("two");
        let two = branch_head(dir, "work").await.unwrap();
        run(&["switch", "-q", "main"]);
        assert_eq!(lost(None).await, ["Add two", "Add one"]);
        // A squash merge leaves only the pull request to tell. Commits after it are still lost, and an unknown one says nothing.
        assert_eq!(lost(Some(one.clone())).await, ["Add two"]);
        assert_eq!(lost(Some("0123456789".repeat(4))).await, ["Add two", "Add one"]);
        run(&["commit", "-q", "--allow-empty", "-m", "Another"]);
        run(&["cherry-pick", &one]);
        assert_eq!(lost(None).await, ["Add two"]);
        run(&["update-ref", "refs/remotes/origin/work", &two]);
        assert!(lost(None).await.is_empty());

        assert_eq!(branch_delete(dir, "work", &one).await.unwrap_err().code, "branch_changed");
        branch_delete(dir, "work", &two).await.unwrap();
        assert_eq!(branches(dir).await.unwrap(), ["main"]);
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn a_worktree_that_git_only_half_deletes_does_not_stay_at_its_path() {
        use std::os::unix::fs::PermissionsExt;
        let repo = init_repo().await;
        let root = tempfile::tempdir().unwrap();
        let (path, away) = (root.path().join("half"), root.path().join("away"));
        worktree_add(repo.path(), &path, "half", "main").await.unwrap();
        worktree_add(repo.path(), &away, "away", "main").await.unwrap();
        std::fs::write(repo.path().join(".git/info/exclude"), "cache\n").unwrap();
        let cache = path.join("cache");
        std::fs::create_dir(&cache).unwrap();
        std::fs::write(cache.join("file"), "").unwrap();
        std::fs::set_permissions(&cache, std::fs::Permissions::from_mode(0o500)).unwrap();

        worktree_remove(repo.path(), &path, false).await.unwrap();
        assert!(!path.exists());
        let left: Vec<_> = std::fs::read_dir(root.path()).unwrap().map(|entry| entry.unwrap().path()).filter(|left| *left != away).collect();
        assert_eq!(left.len(), 1, "what could not be deleted stays beside it");
        std::fs::set_permissions(left[0].join("cache"), std::fs::Permissions::from_mode(0o700)).unwrap();
        worktree_add_existing(repo.path(), &path, "half").await.unwrap();

        // Git keeps a worktree whose disk is away when it lets go of one that was deleted by hand.
        std::fs::remove_dir_all(&path).unwrap();
        let elsewhere = root.path().join("elsewhere");
        std::fs::rename(&away, &elsewhere).unwrap();
        worktree_remove(repo.path(), &path, false).await.unwrap();
        std::fs::rename(&elsewhere, &away).unwrap();
        assert_eq!(current_branch(&away).await.as_deref(), Some("away"));
        // Seen from a linked worktree, too.
        let branches: Vec<_> = registered_worktrees(&away).await.unwrap().into_iter().map(|(_, branch)| branch.unwrap()).collect();
        assert_eq!(branches, ["main", "away"]);
    }

    #[tokio::test]
    async fn branch_changes_compare_head_with_its_fork_point() {
        let repo = init_repo().await;
        let root = repo.path();
        let base = current_branch(root).await.unwrap();
        git(root, &["switch", "-c", "topic"]).await.unwrap();
        std::fs::write(root.join("topic.md"), "topic\n").unwrap();
        git(root, &["add", "."]).await.unwrap();
        git(root, &["commit", "-m", "topic"]).await.unwrap();
        git(root, &["switch", &base]).await.unwrap();
        std::fs::write(root.join("base.md"), "base\n").unwrap();
        git(root, &["add", "."]).await.unwrap();
        git(root, &["commit", "-m", "base"]).await.unwrap();
        git(root, &["switch", "topic"]).await.unwrap();

        let changes = branch_changes(root, &base).await.unwrap();
        assert_eq!(changes.iter().map(|c| (&*c.status, &*c.path)).collect::<Vec<_>>(), [("A", "topic.md")]);
        assert!(branch_file_diff(root, &base, "topic.md", None).await.unwrap().contains("+topic"));
        assert!(branch_changes(root, "missing").await.is_err());
        assert!(branch_changes(root, "--all").await.is_err());
        // As the remote has it: the branch is there already.
        git(root, &["update-ref", "refs/remotes/origin/main", "HEAD"]).await.unwrap();
        assert!(branch_changes(root, "origin/main").await.unwrap().is_empty());
    }

    #[test]
    fn slug_works() {
        assert_eq!(slug("Fix #123: Login bị lỗi!"), "fix-123-login-b-l-i");
        assert_eq!(slug("  "), "");
    }
}
