//! The actions of a project: commands that run in a terminal of its folder or of one of its worktrees.
use crate::commands::files::file_root;
use crate::commands::St;
use crate::error::{AppError, AppResult};
use crate::folder_terminal::{self, LIFECYCLE};
use crate::hc::{Terminal, TerminalChildren};
use crate::state::AppState;
use crate::store::{self, Folder, Project, Session};
use rusqlite::{params, Connection, OptionalExtension, Row};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

/// The ID of the action that a terminal runs.
const ACTION: &str = "herdsman.action";
const ACTION_NAME: &str = "herdsman.action_name";
/// Set when the action prepares a new worktree.
const SETUP: &str = "herdsman.setup";
/// The exit code of the command, once it has ended.
const EXIT: &str = "herdsman.exit";

/// Runs the command $2 and labels the terminal with its exit code. The shell afterwards keeps the output
/// on view, because hc cannot attach to a terminal that has ended. The trap is for Ctrl+C.
const WRAPPER: &str = r#"trap : INT
/bin/sh -c "$2"
code=$?
"$1" label "$HC_TERMINAL_ID" "herdsman.exit=$code" >/dev/null 2>&1
exec "${SHELL:-/bin/sh}" -l"#;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Action {
    /// Empty for a new action.
    #[serde(default)]
    id: String,
    name: String,
    command: String,
    /// Runs in each worktree that the app creates.
    on_worktree_create: bool,
}

const SELECT: &str = "SELECT id, name, command, on_worktree_create FROM project_actions";

fn action_row(row: &Row) -> rusqlite::Result<Action> {
    Ok(Action { id: row.get(0)?, name: row.get(1)?, command: row.get(2)?, on_worktree_create: row.get(3)? })
}

fn list(db: &Connection, project_id: &str) -> AppResult<Vec<Action>> {
    let mut query = db.prepare(&format!("{SELECT} WHERE project_id = ?1 ORDER BY created_at, rowid"))?;
    let actions = query.query_map([project_id], action_row)?.collect::<Result<_, _>>()?;
    Ok(actions)
}

fn get(db: &Connection, project_id: &str, id: &str) -> AppResult<Action> {
    db.query_row(&format!("{SELECT} WHERE project_id = ?1 AND id = ?2"), [project_id, id], action_row)
        .optional()?
        .ok_or_else(|| AppError::new("action_unavailable", "This action no longer exists."))
}

/// Adds the action, or replaces the one with its ID. A deleted one comes back with its ID.
fn save(db: &Connection, project_id: &str, mut action: Action) -> AppResult<Action> {
    action.name = action.name.trim().to_owned();
    if action.name.is_empty() || action.command.trim().is_empty() {
        return Err(AppError::new("invalid_action", "An action needs a name and a command."));
    }
    if action.id.is_empty() {
        action.id = store::new_id();
    }
    db.execute(
        "INSERT INTO project_actions (id, project_id, name, command, on_worktree_create, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)
         ON CONFLICT(id) DO UPDATE SET name = excluded.name, command = excluded.command,
           on_worktree_create = excluded.on_worktree_create
         WHERE project_id = excluded.project_id",
        params![action.id, project_id, action.name, action.command, action.on_worktree_create, store::now_ms()],
    )?;
    get(db, project_id, &action.id)
}

/// Whether the terminal only has the shell left that follows the command of an action. The user can have started something in it.
pub(crate) fn has_ended(terminal: &Terminal) -> bool {
    terminal.label(EXIT).is_some() && TerminalChildren::capture(terminal).is_empty()
}

#[tauri::command(async)]
pub fn project_action_list(st: St<'_>, project_id: String) -> AppResult<Vec<Action>> {
    list(&st.db.lock(), &project_id)
}

#[tauri::command(async)]
pub fn project_action_save(st: St<'_>, project_id: String, action: Action) -> AppResult<Action> {
    save(&st.db.lock(), &project_id, action)
}

#[tauri::command(async)]
pub fn project_action_delete(st: St<'_>, project_id: String, id: String) -> AppResult<()> {
    st.db.lock().execute("DELETE FROM project_actions WHERE project_id = ?1 AND id = ?2", [project_id, id])?;
    Ok(())
}

#[tauri::command]
pub async fn project_action_run(
    st: St<'_>, project_id: String, session_id: Option<String>, id: String,
) -> AppResult<Terminal> {
    start(&st, &project_id, session_id.as_deref(), &id).await
}

/// Runs a command from the conversation, like an action that is not saved.
#[tauri::command]
pub async fn folder_command_run(
    st: St<'_>, project_id: String, session_id: Option<String>, command: String,
) -> AppResult<Terminal> {
    run_command(&st, &project_id, session_id.as_deref(), command).await
}

async fn run_command(st: &AppState, project_id: &str, session_id: Option<&str>, command: String) -> AppResult<Terminal> {
    let name = command.lines().map(str::trim).find(|line| !line.is_empty() && !line.starts_with('#'))
        .ok_or_else(|| AppError::new("invalid_command", "There is no command to run."))?
        .chars().take(60).collect();
    let _lifecycle = LIFECYCLE.lock().await;
    let (project, folder) = {
        let db = st.db.lock();
        (store::project_get(&db, project_id)?, file_root(&db, project_id, session_id)?)
    };
    run(st, &project, &folder, &Action { id: store::new_id(), name, command, on_worktree_create: false }, false).await
}

/// Runs an action in the folder of the session, else in that of the project.
/// Returns its terminal, also when it runs there already.
async fn start(st: &AppState, project_id: &str, session_id: Option<&str>, id: &str) -> AppResult<Terminal> {
    let _lifecycle = LIFECYCLE.lock().await;
    let (project, folder, action) = {
        let db = st.db.lock();
        (
            store::project_get(&db, project_id)?,
            file_root(&db, project_id, session_id)?,
            get(&db, project_id, id)?,
        )
    };
    let running = folder_terminal::list(st.hc()?, &folder.work_dir, false).await?
        .into_iter()
        .find(|terminal| terminal.label(ACTION) == Some(&action.id) && terminal.label(EXIT).is_none());
    match running {
        Some(terminal) => Ok(terminal),
        None => run(st, &project, &folder, &action, false).await,
    }
}

async fn run(st: &AppState, project: &Project, folder: &Folder, action: &Action, setup: bool) -> AppResult<Terminal> {
    let hc = st.hc()?;
    // hc runs programs with the environment of its server, which can lack the PATH of the login shell.
    let mut argv = vec!["/usr/bin/env".into(), format!("HERDSMAN_PROJECT_ROOT={}", project.path)];
    if let Ok(path) = std::env::var("PATH") {
        argv.push(format!("PATH={path}"));
    }
    argv.extend([
        "/bin/sh".into(), "-c".into(), WRAPPER.into(), "herdsman-action".into(),
        hc.bin.to_string_lossy().into_owned(), action.command.clone(),
    ]);
    let mut labels = folder_terminal::labels(folder);
    labels.extend([(ACTION, action.id.clone()), (ACTION_NAME, action.name.clone())]);
    if setup {
        labels.push((SETUP, "1".into()));
    }
    let mut terminal = hc.run(&argv, &folder.work_dir, &labels).await?;
    // hc answers without the labels.
    terminal.labels = labels.into_iter().map(|(key, value)| (key.to_owned(), value)).collect();
    Ok(terminal)
}

/// Starts the actions that prepare a worktree which was made just now. A failure does not end its session.
pub(crate) async fn prepare_worktree(st: &AppState, project: &Project, folder: &Folder) {
    let actions = list(&st.db.lock(), &project.id).unwrap_or_else(|error| {
        eprintln!("Could not read the actions of the project: {error}");
        Vec::new()
    });
    for action in actions.iter().filter(|action| action.on_worktree_create) {
        if let Err(error) = run(st, project, folder, action, true).await {
            st.emit("setup:failed", json!({
                "project_id": project.id, "folder": folder.work_dir, "name": action.name, "error": error.message,
            }));
        }
    }
}

/// What to tell the user when this change of a terminal is the failure of an action that prepares a worktree.
pub(crate) fn failed_setup(previous: Option<&Terminal>, terminal: &Terminal) -> Option<Value> {
    // The user knows about a command that ended with Ctrl+C.
    let code = terminal.label(EXIT).filter(|code| !matches!(*code, "0" | "130"))?;
    if terminal.label(SETUP).is_none() || previous.is_some_and(|previous| previous.label(EXIT).is_some()) {
        return None;
    }
    Some(json!({
        "project_id": terminal.label("herdsman.project"), "folder": terminal.label("herdsman.folder"),
        "name": terminal.label(ACTION_NAME), "address": terminal.address, "error": format!("Exit code {code}."),
    }))
}

/// Waits for the actions that prepare the worktree of this session, as long as the user keeps the session.
pub(crate) async fn wait_ready(st: &AppState, session: &Session) -> AppResult<()> {
    loop {
        let (listed, mut actions) = {
            let db = st.db.lock();
            (store::session_get(&db, &session.id)?.listed, list(&db, &session.project_id)?)
        };
        if !listed {
            return Err(AppError::new("session_closed", "The session of the worker was closed."));
        }
        actions.retain(|action| action.on_worktree_create);
        if actions.is_empty() {
            return Ok(());
        }
        let terminals = folder_terminal::list(st.hc()?, &session.work_dir, true).await?;
        let mut running = false;
        for Action { id, name, .. } in &actions {
            // An older one can be left from a deleted worktree that had the same path.
            let terminal = terminals.iter().rev()
                .find(|terminal| terminal.label(SETUP).is_some() && terminal.label(ACTION) == Some(id));
            let problem = match terminal.map(|terminal| (terminal.label(EXIT), terminal.state.as_str())) {
                Some((Some("0"), _)) => continue,
                Some((Some(code), _)) => format!("failed with exit code {code}"),
                Some((None, "live")) => {
                    running = true;
                    continue;
                }
                _ => "did not start or was closed before its end".into(),
            };
            return Err(AppError::new("setup_failed", format!("The action \"{name}\" {problem} in the new worktree.")));
        }
        if !running {
            return Ok(());
        }
        tokio::time::sleep(std::time::Duration::from_secs(1)).await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::hc::{Hc, TestCore};
    use std::sync::Arc;
    use std::time::Duration;

    fn action(name: &str, command: &str, on_worktree_create: bool) -> Action {
        Action { id: String::new(), name: name.into(), command: command.into(), on_worktree_create }
    }

    #[test]
    fn actions_belong_to_one_project_and_keep_their_order() {
        let db = store::open_memory().unwrap();
        let [one, two] = ["/one", "/two"].map(|path| store::project_add(&db, path, path).unwrap().id);
        for (name, command) in [(" ", "true"), ("Tests", " \n")] {
            assert_eq!(save(&db, &one, action(name, command, false)).unwrap_err().code, "invalid_action");
        }
        let first = save(&db, &one, action(" Setup ", "pnpm install", true)).unwrap();
        let second = save(&db, &one, action("Dev server", "pnpm dev", false)).unwrap();
        assert_eq!(first.name, "Setup");

        let changed = Action { name: "Install".into(), ..first.clone() };
        assert_eq!(save(&db, &one, changed.clone()).unwrap(), changed);
        assert_eq!(list(&db, &one).unwrap(), [changed.clone(), second]);
        assert!(list(&db, &two).unwrap().is_empty());
        assert_eq!(save(&db, &two, first).unwrap_err().code, "action_unavailable");
        assert_eq!(get(&db, &one, &changed.id).unwrap(), changed);

        db.execute("DELETE FROM projects WHERE id = ?1", [&one]).unwrap();
        assert!(list(&db, &one).unwrap().is_empty());
    }

    #[test]
    fn a_failed_setup_is_told_once() {
        let terminal = |labels: Value| serde_json::from_value::<Terminal>(json!({
            "address": "t1", "state": "live", "labels": labels,
        })).unwrap();
        let running = terminal(json!({ SETUP: "1", ACTION_NAME: "Install" }));
        let failed = terminal(json!({ SETUP: "1", ACTION_NAME: "Install", EXIT: "7" }));
        assert!(failed_setup(None, &running).is_none());
        let failure = failed_setup(Some(&running), &failed).unwrap();
        assert_eq!((&failure["name"], &failure["error"]), (&json!("Install"), &json!("Exit code 7.")));
        assert!(failed_setup(Some(&failed), &failed).is_none());
        for code in ["0", "130"] {
            assert!(failed_setup(Some(&running), &terminal(json!({ SETUP: "1", EXIT: code }))).is_none());
        }
        // The user ran it by hand.
        assert!(failed_setup(None, &terminal(json!({ ACTION_NAME: "Install", EXIT: "7" }))).is_none());
    }

    /// Waits until the command has ended, and returns its exit code.
    async fn exit_code(hc: &Hc, address: &str) -> String {
        tokio::time::timeout(Duration::from_secs(10), async {
            loop {
                if let Some(code) = hc.get(address).await.unwrap().label(EXIT) {
                    return code.to_owned();
                }
                tokio::time::sleep(Duration::from_millis(50)).await;
            }
        }).await.expect("the command should end")
    }

    #[tokio::test]
    async fn actions_run_in_a_terminal_of_the_folder_and_prepare_worktrees() {
        let scratch = tempfile::Builder::new().prefix("hact-").tempdir_in("/tmp").unwrap();
        let Some(core) = TestCore::new(scratch.path()) else {
            eprintln!("skipping the action contract because hc is unavailable");
            return;
        };
        let hc = &core.0;
        let root = scratch.path().canonicalize().unwrap();
        let worktree = root.join("worktree");
        std::fs::create_dir(&worktree).unwrap();
        let db = store::open_memory().unwrap();
        let project = store::project_add(&db, "test", root.to_str().unwrap()).unwrap();
        let folder = Folder {
            project_id: project.id.clone(), work_dir: worktree.to_str().unwrap().into(), worktree: true, branch: None,
        };
        let session = store::session_insert(&db, &folder, "echo", "ask", None).unwrap();
        let add = |db: &Connection, action| save(db, &project.id, action).unwrap();
        let env = add(&db, action("Env", "echo \"it's $HERDSMAN_PROJECT_ROOT\" > env.txt\npwd >> env.txt", false));
        let server = add(&db, action("Server", "echo started; sleep 60", false));
        let (events, mut failures) = tokio::sync::mpsc::unbounded_channel();
        let st = Arc::new(AppState::new(
            Box::new(move |event, payload| if event == "setup:failed" { let _ = events.send(payload); }),
            db, root.clone(), Some(hc.clone()), None, Default::default(),
        ));
        let watcher = tokio::spawn(crate::agent::watch_hc(st.clone()));

        // In the folder of the session, else in that of the project.
        for (session_id, dir) in [(Some(session.id.as_str()), &worktree), (None, &root)] {
            let terminal = start(&st, &project.id, session_id, &env.id).await.unwrap();
            assert_eq!(terminal.label(ACTION_NAME), Some("Env"));
            assert_eq!(exit_code(hc, &terminal.address).await, "0");
            assert_eq!(
                std::fs::read_to_string(dir.join("env.txt")).unwrap(),
                format!("it's {}\n{}\n", root.display(), dir.display()),
            );
        }

        // A command from the conversation is no saved action, and its first command names the terminal.
        let command = "# Write it down\necho one > command.txt\necho two >> command.txt\n";
        let terminal = run_command(&st, &project.id, Some(&session.id), command.into()).await.unwrap();
        assert_eq!(terminal.label(ACTION_NAME), Some("echo one > command.txt"));
        assert_eq!(exit_code(hc, &terminal.address).await, "0");
        assert_eq!(std::fs::read_to_string(worktree.join("command.txt")).unwrap(), "one\ntwo\n");
        assert_eq!(list(&st.db.lock(), &project.id).unwrap().len(), 2);
        assert_eq!(run_command(&st, &project.id, None, "\n# nothing\n".into()).await.unwrap_err().code, "invalid_command");

        // It runs once in each folder, and Ctrl+C leaves a shell with the output.
        let running = start(&st, &project.id, Some(&session.id), &server.id).await.unwrap();
        assert_eq!(start(&st, &project.id, Some(&session.id), &server.id).await.unwrap().address, running.address);
        let elsewhere = start(&st, &project.id, None, &server.id).await.unwrap();
        assert_ne!(elsewhere.address, running.address);
        tokio::time::sleep(Duration::from_millis(500)).await;
        let sent = tokio::process::Command::new(&hc.bin).args(["keys", &running.address, "ctrl+c"]).output().await.unwrap();
        assert!(sent.status.success(), "{}", String::from_utf8_lossy(&sent.stderr));
        assert_eq!(exit_code(hc, &running.address).await, "130");
        hc.send(&running.address, "echo shell-$((40 + 2))").await.unwrap();
        tokio::time::timeout(Duration::from_secs(10), async {
            loop {
                let output = hc.read(&running.address, 200).await.unwrap();
                if output.contains("shell-42") {
                    assert!(output.contains("started"));
                    break;
                }
                tokio::time::sleep(Duration::from_millis(100)).await;
            }
        }).await.expect("the terminal should have a shell");
        assert_ne!(start(&st, &project.id, Some(&session.id), &server.id).await.unwrap().address, running.address);

        // Every action that is set to run in new worktrees does, and workers wait for them.
        wait_ready(&st, &session).await.unwrap();
        let slow = add(&st.db.lock(), action("Slow", "sleep 1; touch slow.txt", true));
        let quick = add(&st.db.lock(), action("Quick", "touch quick.txt", true));
        assert!(wait_ready(&st, &session).await.unwrap_err().message.contains("\"Slow\" did not start"));
        prepare_worktree(&st, &project, &folder).await;
        wait_ready(&st, &session).await.unwrap();
        assert!(worktree.join("slow.txt").exists() && worktree.join("quick.txt").exists());

        // A failure names the action, for the worker and for the user.
        st.db.lock().execute("DELETE FROM project_actions WHERE id IN (?1, ?2)", [&slow.id, &quick.id]).unwrap();
        let broken = add(&st.db.lock(), action("Broken", "exit 7", true));
        prepare_worktree(&st, &project, &folder).await;
        assert_eq!(
            wait_ready(&st, &session).await.unwrap_err().message,
            "The action \"Broken\" failed with exit code 7 in the new worktree."
        );
        let failure = tokio::time::timeout(Duration::from_secs(5), failures.recv()).await.unwrap().unwrap();
        assert_eq!((&failure["name"], &failure["folder"]), (&json!("Broken"), &json!(folder.work_dir)));

        // Closing the worktree ends a setup without an exit code, so nobody is told that it failed.
        st.db.lock().execute("DELETE FROM project_actions WHERE id = ?1", [&broken.id]).unwrap();
        add(&st.db.lock(), action("Endless", "sleep 60", true));
        prepare_worktree(&st, &project, &folder).await;
        let waiting = tokio::spawn({
            let (st, session) = (st.clone(), session.clone());
            async move { wait_ready(&st, &session).await }
        });
        tokio::time::sleep(Duration::from_millis(500)).await;
        folder_terminal::stop_all(&st, &folder.work_dir).await.unwrap();
        assert!(waiting.await.unwrap().unwrap_err().message.contains("\"Endless\" did not start or was closed"));
        tokio::time::sleep(Duration::from_millis(500)).await;
        assert!(failures.try_recv().is_err());
        assert_eq!(hc.get(&elsewhere.address).await.unwrap().state, "live");
        watcher.abort();
    }
}
