//! Deletes the worktrees that the sessions of a project no longer need, when its settings say so.
//! The branch and the sessions stay, and a session that is continued gets its worktree back.
use crate::error::{AppError, AppResult};
use crate::folder_terminal::{self, LIFECYCLE};
use crate::git::{self, git};
use crate::hc::{Terminal, TerminalChildren};
use crate::project_settings::{self, ProjectSettings};
use crate::state::AppState;
use crate::store::{self, Project, Session};
use crate::{agent, commands, orchestration, project_actions};
use serde_json::json;
use std::path::Path;
use std::sync::Arc;
use std::time::Duration;

const HOUR: i64 = 60 * 60 * 1000;

#[derive(Debug, Clone, Copy, PartialEq)]
enum Reason {
    Merged,
    Unused,
}

/// A branch with a merged pull request, and the last commit of that pull request.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct Merged {
    pub branch: String,
    pub head: String,
}

/// Looks for unused worktrees each hour.
pub(crate) async fn watch(st: Arc<AppState>) {
    // The terminals that still run are known by then.
    tokio::time::sleep(Duration::from_secs(60)).await;
    loop {
        let projects = store::project_list_by_status(&st.db.lock(), None).unwrap_or_default();
        for project in projects {
            clean_up(&st, &project, &[]).await;
        }
        tokio::time::sleep(Duration::from_secs(60 * 60)).await;
    }
}

/// Deletes what the rules of the project allow. What cannot be deleted now is looked at again the next time.
pub(crate) async fn clean_up(st: &AppState, project: &Project, merged: &[Merged]) {
    static RUNNING: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    let _running = RUNNING.lock().await;
    let settings = project_settings::get(&st.db.lock(), &project.id).unwrap_or_default();
    if project.missing || settings.delete_after_days.is_none() && !(settings.delete_merged && !merged.is_empty()) {
        return;
    }
    let repo = Path::new(&project.path);
    let worktrees = git::linked_worktrees(repo).await.unwrap_or_else(|error| {
        eprintln!("Could not list the worktrees of {}: {error}", project.name);
        Vec::new()
    });
    for worktree in &worktrees {
        let (Some(branch), path) = (&worktree.branch, Path::new(&worktree.path)) else { continue };
        // Git does not see another worktree in an ignored folder of this one, and would delete it too.
        let has_another = worktrees.iter().any(|other| other != worktree && Path::new(&other.path).starts_with(path));
        if has_another || !git::made_by_app(repo, path, &st.data_dir.join("worktrees")) {
            continue;
        }
        match delete(st, project, &settings, merged, &worktree.path, branch).await {
            Ok(Some(reason)) => {
                let reason = match reason { Reason::Merged => "merged", Reason::Unused => "unused" };
                st.emit("worktree:deleted", json!({"project_id": project.id, "branch": branch, "reason": reason}));
                st.emit("sessions:changed", json!({"project_id": project.id}));
            }
            Ok(None) => {}
            Err(error) => eprintln!("Could not delete worktree {}: {error}", worktree.path),
        }
    }
}

/// Deletes the worktree when a rule says so and nothing needs it. None when it stays.
async fn delete(
    st: &AppState, project: &Project, settings: &ProjectSettings, merged: &[Merged], path: &str, branch: &str,
) -> AppResult<Option<Reason>> {
    // Most worktrees stay, so look without a lock first.
    if reason(st, settings, merged, path, branch).await?.is_none() {
        return Ok(None);
    }
    let _lifecycle = LIFECYCLE.lock().await;
    let sessions = sessions_in(st, path)?;
    // Another app with the same data can start or stop one of them.
    let Ok(_locks) = sessions.iter().map(|session| agent::lock_session_lifecycle(st, session)).collect::<AppResult<Vec<_>>>() else {
        return Ok(None);
    };
    let checked = store::now_ms();
    let Some(reason) = reason(st, settings, merged, path, branch).await? else { return Ok(None) };
    if in_use(st, &sessions, path).await? {
        return Ok(None);
    }
    // The agent can have switched the branch since the session started.
    store::work_dir_set_branch(&st.db.lock(), path, branch)?;
    for session in &sessions {
        if last_activity(st, session) >= checked {
            return Ok(None);
        }
        commands::stop_runtime(st, session, None, true).await?;
    }
    // A message can still have arrived until the agent ended. Then the user goes on here.
    if sessions.iter().any(|session| agent::last_user_message_at(&log(st, session)).is_some_and(|at| at >= checked)) {
        return Ok(None);
    }
    folder_terminal::stop_all(st, path).await?;
    // Without force, so that Git refuses when there is anything to lose after all.
    git::worktree_remove(Path::new(&project.path), Path::new(path), false).await?;
    Ok(Some(reason))
}

fn sessions_in(st: &AppState, path: &str) -> AppResult<Vec<Session>> {
    // A session of the command line can have worked in a folder below.
    Ok(store::session_all(&st.db.lock())?.into_iter().filter(|session| Path::new(&session.work_dir).starts_with(path)).collect())
}

/// The rule by which this worktree can go now.
async fn reason(st: &AppState, settings: &ProjectSettings, merged: &[Merged], path: &str, branch: &str) -> AppResult<Option<Reason>> {
    // A worktree without a session has nothing that says when it was used.
    let Some(used) = sessions_in(st, path)?.iter().map(|session| last_activity(st, session)).max() else { return Ok(None) };
    let idle = store::now_ms() - used;
    let dir = Path::new(path);
    if idle < HOUR || git::current_branch(dir).await.as_deref() != Some(branch) {
        return Ok(None);
    }
    if settings.delete_merged {
        for pull in merged.iter().filter(|pull| pull.branch == branch && is_commit(&pull.head)) {
            // Fails for a commit that is not here, too.
            if git(dir, &["merge-base", "--is-ancestor", "HEAD", &pull.head]).await.is_ok() {
                return Ok(Some(Reason::Merged));
            }
        }
    }
    Ok(settings.delete_after_days.filter(|days| idle >= i64::from(*days) * 24 * HOUR).map(|_| Reason::Unused))
}

pub(crate) fn is_commit(id: &str) -> bool {
    matches!(id.len(), 40 | 64) && id.bytes().all(|byte| byte.is_ascii_hexdigit())
}

fn log(st: &AppState, session: &Session) -> std::path::PathBuf {
    st.session_dir(&session.id).join("events.ndjson")
}

/// The log grows with every event of the agent. `updated_at` changes for other reasons too.
fn last_activity(st: &AppState, session: &Session) -> i64 {
    let changed = log(st, session).metadata().and_then(|log| log.modified()).ok()
        .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
        .map_or(0, |time| time.as_millis() as i64);
    changed.max(session.created_at).max(session.ended_at.unwrap_or(0))
}

/// Whether anything runs in the worktree, or it has what Git does not, or Git would refuse to delete it.
async fn in_use(st: &AppState, sessions: &[Session], path: &str) -> AppResult<bool> {
    let dir = Path::new(path);
    {
        let db = st.db.lock();
        if store::project_list_by_status(&db, None)?.iter().any(|project| Path::new(&project.path).starts_with(dir)) {
            return Ok(true);
        }
        for session in sessions {
            if matches!(session.status.as_str(), "working" | "blocked") || orchestration::is_involved(&db, &session.id)? {
                return Ok(true);
            }
        }
    }
    if git::worktree_is_fixed(dir).await? || !git(dir, &["status", "--porcelain", "--untracked-files=normal"]).await?.is_empty() {
        return Ok(true);
    }
    let mut idle = Vec::new();
    for terminal in st.hc()?.list(&[], false).await? {
        if let Some(id) = terminal.label("herdsman.session").filter(|id| sessions.iter().any(|session| session.id == *id)) {
            if matches!(agent::derive_status(&terminal), "working" | "blocked") {
                return Ok(true);
            }
            // Commands in the background can go on after a turn. Only the sidecar knows them.
            let tasks = agent::command(st, id, json!({"cmd": "list_background_tasks"})).await;
            if !tasks.is_ok_and(|reply| reply["tasks"].as_array().is_some_and(Vec::is_empty)) {
                return Ok(true);
            }
            idle.push(terminal);
        } else if Path::new(&terminal.cwd).starts_with(dir) {
            if !project_actions::has_ended(&terminal) {
                return Ok(true);
            }
            idle.push(terminal);
        }
    }
    let inside = dir.to_owned();
    let runs = tokio::task::spawn_blocking(move || has_program(&inside, &idle)).await
        .map_err(|error| AppError::new("processes", error.to_string()))?;
    Ok(runs || has_unsaved_repository(dir).await?)
}

/// Whether a program is in the folder that does not belong to these terminals. It can run in Rex, or have left the agent that started it.
fn has_program(dir: &Path, idle: &[Terminal]) -> bool {
    use sysinfo::{Pid, ProcessRefreshKind, ProcessesToUpdate, System, UpdateKind};
    let mut system = System::new();
    let refresh = ProcessRefreshKind::nothing().without_tasks().with_cwd(UpdateKind::Always).with_cmd(UpdateKind::Always);
    system.refresh_processes_specifics(ProcessesToUpdate::All, true, refresh);
    let children: Vec<_> = idle.iter().map(TerminalChildren::capture).collect();
    system.processes().iter().any(|(pid, process)| {
        process.cwd().is_some_and(|cwd| cwd.starts_with(dir))
            && !idle.iter().any(|terminal| terminal.pid.map(Pid::from_u32) == Some(*pid))
            && !children.iter().any(|children| children.contains(*pid))
            // Its index server leaves the agent, and stays for as long as the agent is there.
            && !process.cmd().iter().any(|word| Path::new(word).ends_with("bin/codegraph.js"))
    })
}

/// Whether an ignored folder has a repository with work that is nowhere else. Git would delete it without a word.
async fn has_unsaved_repository(dir: &Path) -> AppResult<bool> {
    // Git lists the files of an ignored folder, but does not look into a repository there.
    let ignored = git(dir, &["ls-files", "--others", "--ignored", "--exclude-standard", "-z"]).await?;
    for repository in ignored.split('\0').filter(|path| path.ends_with('/')) {
        for look in [
            &["status", "--porcelain", "--untracked-files=normal"][..],
            // Git reads a pattern without a wildcard as a folder, and the stash is a single ref.
            &["rev-list", "-n1", "HEAD", "--branches", "--glob=refs/stas[h]", "--not", "--remotes", "--tags"],
        ] {
            if !git(&dir.join(repository), look).await.is_ok_and(|unsaved| unsaved.is_empty()) {
                return Ok(true);
            }
        }
    }
    Ok(false)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::hc::TestCore;

    struct Fixture {
        _core: TestCore,
        root: std::path::PathBuf,
        repo: std::path::PathBuf,
        st: AppState,
        project: Project,
        deleted: Arc<parking_lot::Mutex<Vec<String>>>,
    }

    impl Fixture {
        async fn git(&self, dir: &Path, args: &[&str]) -> String {
            git(dir, args).await.unwrap().trim().to_owned()
        }

        /// A worktree with a commit of its own and a session that was last active so many days ago.
        async fn worktree(&self, branch: &str, days: i64) -> (String, Session) {
            let path = git::worktree_path(&self.repo, &git::slug(branch), &self.root.join("data/worktrees"));
            git::worktree_add(&self.repo, &path, branch, "main").await.unwrap();
            self.git(&path, &["commit", "-q", "--allow-empty", "-m", branch]).await;
            let path = path.canonicalize().unwrap().to_str().unwrap().to_owned();
            let session = self.session(&path, days);
            (path, session)
        }

        fn session(&self, path: &str, days: i64) -> Session {
            let db = self.st.db.lock();
            // The branch at the start can be another one than now.
            let folder = store::Folder { project_id: self.project.id.clone(), work_dir: path.into(), worktree: true, branch: Some("old".into()) };
            let session = store::session_insert(&db, &folder, "echo", "ask", Some("Work")).unwrap();
            db.execute("UPDATE sessions SET created_at = ?2 WHERE id = ?1", rusqlite::params![session.id, store::now_ms() - days * 24 * HOUR]).unwrap();
            store::session_get(&db, &session.id).unwrap()
        }

        fn set(&self, delete_merged: bool, days: Option<u32>) {
            let settings = json!({"delete_merged": delete_merged, "delete_after_days": days}).to_string();
            store::setting_set(&self.st.db.lock(), &store::project_settings_key(&self.project.id), &settings).unwrap();
        }

        /// What a cleanup deletes.
        async fn clean(&self, merged: &[Merged]) -> Vec<String> {
            clean_up(&self.st, &self.project, merged).await;
            std::mem::take(&mut self.deleted.lock())
        }
    }

    /// Answers for an agent whose terminal is this one.
    async fn sidecar(socket: std::path::PathBuf, id: String, tasks: Arc<parking_lot::Mutex<serde_json::Value>>, hc: crate::hc::Hc, terminal: String) {
        use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
        std::fs::create_dir_all(socket.parent().unwrap()).unwrap();
        let listener = tokio::net::UnixListener::bind(socket).unwrap();
        while let Ok((stream, _)) = listener.accept().await {
            let (read, mut write) = stream.into_split();
            let mut commands = BufReader::new(read).lines();
            while let Some(command) = commands.next_line().await.unwrap() {
                let command: serde_json::Value = serde_json::from_str(&command).unwrap();
                let reply = match command["cmd"].as_str() {
                    Some("hello") => json!({"type": "hello", "proto": agent::runtime_contract::proto(), "req": 0, "last_seq": 0, "session_id": id}),
                    Some("list_background_tasks") => json!({"type": "background_tasks", "req": 1, "tasks": *tasks.lock()}),
                    _ => json!({"type": "ack", "req": 1}),
                };
                write.write_all(format!("{reply}\n").as_bytes()).await.unwrap();
                if command["cmd"] == "shutdown" {
                    hc.kill(&terminal).await.unwrap();
                }
            }
        }
    }

    async fn fixture(scratch: &Path) -> Option<Fixture> {
        let core = TestCore::new(scratch)?;
        let root = scratch.canonicalize().unwrap();
        let repo = root.join("repo");
        std::fs::create_dir(&repo).unwrap();
        for args in [
            &["init", "-qb", "main"][..], &["config", "user.name", "Test"], &["config", "user.email", "test@example.com"],
            &["commit", "-q", "--allow-empty", "-m", "Initial"],
        ] {
            git(&repo, args).await.unwrap();
        }
        let db = store::open_memory().unwrap();
        let project = store::project_add(&db, "repo", repo.to_str().unwrap()).unwrap();
        let deleted = Arc::<parking_lot::Mutex<Vec<String>>>::default();
        let log = deleted.clone();
        let st = AppState::new(
            Box::new(move |event, payload| if event == "worktree:deleted" {
                log.lock().push(format!("{} {}", payload["branch"].as_str().unwrap(), payload["reason"].as_str().unwrap()));
            }),
            db, root.join("data"), Some(core.0.clone()), None, Default::default(),
        );
        Some(Fixture { _core: core, root, repo, st, project, deleted })
    }

    #[tokio::test]
    async fn deletes_what_the_rules_allow_and_keeps_the_branch_and_the_sessions() {
        let scratch = tempfile::Builder::new().prefix("hcl-").tempdir_in("/tmp").unwrap();
        let Some(f) = fixture(scratch.path()).await else {
            eprintln!("skipped: hc is unavailable");
            return;
        };
        let (merged, session) = f.worktree("feat/merged", 2).await;
        let (ahead, _) = f.worktree("feat/ahead", 2).await;
        let (unused, _) = f.worktree("feat/unused", 8).await;
        let (shared, _) = f.worktree("feat/shared", 8).await;
        f.session(&shared, 1);
        // Of the user, and without a session.
        let own = f.root.join("own");
        git::worktree_add(&f.repo, &own, "own", "main").await.unwrap();
        f.session(own.to_str().unwrap(), 30);
        let idle = f.root.join(".herdsman-worktrees/repo/idle");
        git::worktree_add(&f.repo, &idle, "idle", "main").await.unwrap();

        let pull = |branch: &str, head: String| Merged { branch: branch.into(), head };
        let merged_head = f.git(Path::new(&merged), &["rev-parse", "HEAD"]).await;
        let ahead_head = f.git(Path::new(&ahead), &["rev-parse", "HEAD"]).await;
        f.git(Path::new(&ahead), &["commit", "-q", "--allow-empty", "-m", "After the merge"]).await;
        let pulls = [
            pull("feat/merged", merged_head.clone()), pull("feat/ahead", ahead_head),
            // Not in this repository, and from an older snapshot.
            pull("feat/shared", "f".repeat(40)), pull("feat/unused", String::new()),
        ];

        assert!(f.clean(&pulls).await.is_empty(), "nothing is deleted by default");
        f.set(true, None);
        assert_eq!(f.clean(&pulls).await, ["feat/merged merged"]);
        assert!(!Path::new(&merged).exists());
        assert_eq!(f.git(&f.repo, &["rev-parse", "feat/merged"]).await, merged_head);
        let kept = store::session_get(&f.st.db.lock(), &session.id).unwrap();
        assert_eq!((kept.branch.as_deref(), kept.listed, kept.folder_missing), (Some("feat/merged"), true, true));

        f.set(false, Some(7));
        assert_eq!(f.clean(&pulls).await, ["feat/unused unused"]);
        for path in [&ahead, &shared, own.to_str().unwrap(), idle.to_str().unwrap()] {
            assert!(Path::new(path).exists(), "{path}");
        }
        assert!(!Path::new(&unused).exists());
    }

    #[tokio::test]
    async fn keeps_what_is_in_use_or_not_saved() {
        let scratch = tempfile::Builder::new().prefix("hck-").tempdir_in("/tmp").unwrap();
        let Some(f) = fixture(scratch.path()).await else {
            eprintln!("skipped: hc is unavailable");
            return;
        };
        f.set(false, Some(7));
        let (path, session) = f.worktree("feat/busy", 30).await;
        let dir = Path::new(&path);
        let hc = f.st.hc().unwrap().clone();
        macro_rules! assert_kept { ($why:expr) => { assert!(f.clean(&[]).await.is_empty() && dir.exists(), $why); } }

        std::fs::write(dir.join("notes.txt"), "").unwrap();
        assert_kept!("an untracked file");
        std::fs::remove_file(dir.join("notes.txt")).unwrap();

        let log = f.st.session_dir(&session.id);
        std::fs::create_dir_all(&log).unwrap();
        std::fs::write(log.join("events.ndjson"), "{}").unwrap();
        assert_kept!("the agent did something just now");
        std::fs::remove_dir_all(&log).unwrap();

        for status in ["working", "blocked"] {
            store::session_set_status(&f.st.db.lock(), &session.id, status).unwrap();
            assert_kept!("the agent is at work or waits");
        }
        store::session_set_status(&f.st.db.lock(), &session.id, "idle").unwrap();

        f.st.db.lock().execute(
            "INSERT INTO worker_dispatches (id, coordinator_session_id, request_id, title, spec, engine, branch, state, created_at)
             VALUES ('d', ?1, 'r', 'Check', 'Check it.', 'claude', '', 'running', 0)", [&session.id],
        ).unwrap();
        assert_kept!("its worker is at work elsewhere");
        f.st.db.lock().execute("UPDATE worker_dispatches SET state = 'succeeded'", []).unwrap();

        std::fs::create_dir(dir.join("packages")).unwrap();
        let below = f.session(dir.join("packages").to_str().unwrap(), 1);
        assert_kept!("a session in a folder below was active");
        f.st.db.lock().execute("DELETE FROM sessions WHERE id = ?1", [&below.id]).unwrap();

        std::fs::write(f.repo.join(".git/info/exclude"), ".env\nnested\n").unwrap();
        f.git(&f.repo, &["worktree", "add", "-q", dir.join("nested/other").to_str().unwrap(), "-b", "other"]).await;
        assert_kept!("another worktree in an ignored folder");
        f.git(&f.repo, &["worktree", "remove", dir.join("nested/other").to_str().unwrap()]).await;

        f.git(&f.repo, &["worktree", "lock", &path]).await;
        assert_kept!("it is locked");
        f.git(&f.repo, &["worktree", "unlock", &path]).await;

        // Another repository in an ignored folder: with a commit of its own, then with all of it on its remote.
        f.git(&f.root, &["clone", "-q", "repo", dir.join("nested/clone").to_str().unwrap()]).await;
        let clone = dir.join("nested/clone");
        f.git(&clone, &["-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-q", "--allow-empty", "-m", "Only here"]).await;
        assert_kept!("a commit in another repository inside");
        f.git(&clone, &["reset", "-q", "--hard", "HEAD~"]).await;
        std::fs::write(clone.join("draft.txt"), "").unwrap();
        assert_kept!("a file in another repository inside");
        f.git(&clone, &["-c", "user.name=Test", "-c", "user.email=test@example.com", "stash", "-qu"]).await;
        assert!(!clone.join("draft.txt").exists());
        assert_kept!("a stash in another repository inside");
        f.git(&clone, &["stash", "drop", "-q"]).await;

        std::fs::write(dir.join("local.json"), "{}").unwrap();
        f.git(dir, &["add", "local.json"]).await;
        f.git(dir, &["commit", "-qm", "Config"]).await;
        for flag in ["skip-worktree", "assume-unchanged"] {
            f.git(dir, &["update-index", &format!("--{flag}"), "local.json"]).await;
            assert_kept!("Git does not look at a file");
            f.git(dir, &["update-index", &format!("--no-{flag}"), "local.json"]).await;
        }

        f.git(dir, &["checkout", "-q", "--detach"]).await;
        assert_kept!("no branch is checked out");
        f.git(dir, &["checkout", "-q", "feat/busy"]).await;

        let lock = agent::lock_session_lifecycle(&f.st, &session).unwrap();
        assert_kept!("another app starts or stops the session");
        drop(lock);

        let inside = store::project_add(&f.st.db.lock(), "inside", &path).unwrap();
        assert_kept!("the worktree is a project");
        f.st.db.lock().execute("DELETE FROM projects WHERE id = ?1", [&inside.id]).unwrap();

        let elsewhere = hc.run(&[], f.root.to_str().unwrap(), &[]).await.unwrap();
        let shell = hc.run(&[], &path, &[]).await.unwrap();
        assert_kept!("a shell of the user");
        folder_terminal::stop(&hc, shell).await.unwrap();
        let labels = |exit: Option<&str>| {
            let folder = session.folder();
            folder_terminal::labels(&folder).into_iter().chain(exit.map(|code| ("herdsman.exit", code.to_owned()))).collect::<Vec<_>>()
        };
        let server = hc.run(&["sleep".into(), "60".into()], &path, &labels(None)).await.unwrap();
        assert_kept!("a server");
        folder_terminal::stop(&hc, server).await.unwrap();
        let mut elsewhere_started = tokio::process::Command::new("sleep").arg("60").current_dir(dir).kill_on_drop(true).spawn().unwrap();
        assert_kept!("a program that hc does not know, such as in a terminal of Rex");
        elsewhere_started.kill().await.unwrap();
        let again = hc.run(&["sh".into(), "-c".into(), "sleep 60; true".into()], &path, &labels(Some("0"))).await.unwrap();
        assert_kept!("a command in the shell that an action left");
        folder_terminal::stop(&hc, again).await.unwrap();

        // An agent that is idle, with a command that it started before.
        let agent_labels = [("herdsman.app", "1"), ("herdsman.kind", "session"), ("herdsman.session", &session.id), ("herdsman.engine", "echo")]
            .map(|(name, value)| (name, value.to_owned()));
        let agent = hc.run(&["sleep".into(), "60".into()], &path, &agent_labels).await.unwrap();
        let tasks = Arc::new(parking_lot::Mutex::new(json!([{"id": "1", "label": "Dev server"}])));
        let sidecar = tokio::spawn(sidecar(f.st.sock_path(&session.id), session.id.clone(), tasks.clone(), hc.clone(), agent.address.clone()));
        assert_kept!("a command that the agent left running");
        assert_eq!(hc.get(&agent.address).await.unwrap().state, "live");
        *tasks.lock() = json!([]);
        assert!(clone.exists(), "a repository with everything on its remote does not keep the worktree");

        // The shell after an action does not count, and an ignored file such as .env goes too.
        std::fs::write(dir.join(".env"), "").unwrap();
        // Not a real shell, because that starts programs of its own while it reads its profile.
        let finished = hc.run(&["cat".into()], &path, &labels(Some("0"))).await.unwrap();
        assert_eq!(f.clean(&[]).await, ["feat/busy unused"]);
        assert!(!dir.exists() && hc.get(&finished.address).await.is_err());
        assert!(!hc.get(&agent.address).await.is_ok_and(|terminal| terminal.state == "live"), "the idle agent ends");
        sidecar.abort();
        assert_eq!(hc.get(&elsewhere.address).await.unwrap().state, "live");
    }
}
