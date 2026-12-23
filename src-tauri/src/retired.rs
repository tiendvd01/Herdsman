//! The sessions that migration 0019 deleted. Their agents and terminals outlive the app that started them.
use crate::error::AppResult;
use crate::hc::{Hc, Terminal, TerminalChildren};
use crate::state::AppState;
use std::collections::HashSet;
use std::io::ErrorKind;
use std::path::Path;

/// Ends those agents and terminals and deletes the files of the sessions. What fails is tried again at the next start.
pub(crate) async fn clean_up(st: &AppState) -> AppResult<()> {
    let retired: HashSet<String> = {
        let db = st.db.lock();
        let mut query = db.prepare("SELECT id FROM retired")?;
        let ids = query.query_map([], |row| row.get(0))?;
        ids.collect::<Result<_, _>>()?
    };
    if retired.is_empty() {
        return Ok(());
    }
    let hc = st.hc()?;
    let mut kept = HashSet::new();
    for terminal in hc.list(&[("herdsman.app", "1")], true).await? {
        let owners: Vec<_> = ["herdsman.session", "herdsman.workspace"].into_iter()
            .filter_map(|label| terminal.label(label))
            .map(str::to_owned)
            .collect();
        if !owners.iter().any(|id| retired.contains(id)) || of_other_data(&terminal, &st.data_dir) {
            continue;
        }
        if let Err(error) = end(hc, terminal).await {
            eprintln!("Could not end a terminal of a deleted session: {error}");
            kept.extend(owners);
        }
    }
    for id in retired.difference(&kept) {
        delete_files(st, id).await?;
        st.db.lock().execute("DELETE FROM retired WHERE id = ?1", [id])?;
    }
    Ok(())
}

/// A copy of a data folder has the same IDs as the original, whose agents must go on.
fn of_other_data(terminal: &Terminal, data_dir: &Path) -> bool {
    terminal.argv.iter().skip_while(|arg| *arg != "--data-dir").nth(1).is_some_and(|dir| Path::new(dir) != data_dir)
}

async fn end(hc: &Hc, terminal: Terminal) -> AppResult<()> {
    let children = TerminalChildren::capture(&terminal);
    crate::folder_terminal::stop(hc, terminal).await?;
    children.stop_remaining().await
}

async fn delete_files(st: &AppState, id: &str) -> std::io::Result<()> {
    for deleted in [
        tokio::fs::remove_dir_all(st.session_dir(id)).await,
        tokio::fs::remove_file(st.lock_path(id)).await,
        tokio::fs::remove_file(st.sock_path(id)).await,
    ] {
        deleted.or_else(|error| if error.kind() == ErrorKind::NotFound { Ok(()) } else { Err(error) })?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{hc::TestCore, store};
    use std::path::PathBuf;

    fn state(data_dir: PathBuf, hc: Option<Hc>, ids: &[&str]) -> AppState {
        let db = store::open_memory().unwrap();
        for id in ids {
            db.execute("INSERT INTO retired (id) VALUES (?1)", [id]).unwrap();
        }
        AppState::new(Box::new(|_, _| {}), db, data_dir, hc, None, Default::default())
    }

    fn retired(st: &AppState) -> i64 {
        st.db.lock().query_row("SELECT COUNT(*) FROM retired", [], |row| row.get(0)).unwrap()
    }

    #[tokio::test]
    async fn only_agents_and_terminals_of_deleted_sessions_end() {
        let scratch = tempfile::Builder::new().prefix("hret-").tempdir_in("/tmp").unwrap();
        let Some(core) = TestCore::new(scratch.path()) else {
            eprintln!("skipping the clean-up of old terminals because hc is unavailable");
            return;
        };
        let hc = &core.0;
        let data_dir = scratch.path().join("data");
        let st = state(data_dir.clone(), Some(hc.clone()), &["session", "copied", "workspace"]);
        for id in ["session", "copied"] {
            std::fs::create_dir_all(st.session_dir(id).join("images")).unwrap();
        }
        std::fs::create_dir_all(st.lock_path("session").parent().unwrap()).unwrap();
        std::fs::write(st.lock_path("session"), "").unwrap();

        let run = |kind: &'static str, labels: &[(&'static str, &str)], argv: &[&str]| {
            let labels: Vec<_> = [("herdsman.app", "1"), ("herdsman.kind", kind)].iter().chain(labels)
                .map(|(key, value)| (*key, value.to_string())).collect();
            let argv: Vec<_> = argv.iter().map(|arg| arg.to_string()).collect();
            async move { hc.run(&argv, "/tmp", &labels).await.unwrap().address }
        };
        let pid_file = scratch.path().join("child");
        // With job control the child gets a process group of its own, as the commands of an agent do.
        let script = format!("set -m; nohup sleep 300 >/dev/null 2>&1 & echo $! > '{}'; wait", pid_file.display());
        let workspace = ("herdsman.workspace", "workspace");
        run("session", &[("herdsman.session", "session"), workspace], &["/bin/bash", "-c", &script, "agent", "--data-dir", data_dir.to_str().unwrap()]).await;
        run("terminal", &[workspace], &[]).await;
        let copied = run("session", &[("herdsman.session", "copied"), workspace], &["/bin/bash", "-c", "sleep 300", "agent", "--data-dir", "/elsewhere"]).await;
        let floating = run("floating-terminal", &[], &[]).await;
        let child = tokio::time::timeout(std::time::Duration::from_secs(5), async {
            loop {
                match std::fs::read_to_string(&pid_file) {
                    Ok(pid) if pid.ends_with('\n') => break pid.trim().to_owned(),
                    _ => tokio::time::sleep(std::time::Duration::from_millis(20)).await,
                }
            }
        }).await.unwrap();
        let alive = || std::process::Command::new("kill").args(["-0", &child]).output().unwrap().status.success();
        assert!(alive());

        clean_up(&st).await.unwrap();
        let mut left: Vec<_> = hc.list(&[("herdsman.app", "1")], true).await.unwrap().into_iter().map(|terminal| terminal.address).collect();
        left.sort();
        let mut expected = [copied, floating];
        expected.sort();
        assert_eq!(left, expected);
        assert!(!alive());
        assert!(!st.session_dir("session").exists() && !st.session_dir("copied").exists() && !st.lock_path("session").exists());
        assert_eq!(retired(&st), 0);
    }

    #[tokio::test]
    async fn nothing_is_forgotten_while_hc_cannot_be_reached() {
        let root = tempfile::tempdir().unwrap();
        for hc in [None, Some(Hc { bin: root.path().join("missing") })] {
            let st = state(root.path().join("data"), hc, &["session"]);
            std::fs::create_dir_all(st.session_dir("session")).unwrap();
            assert!(clean_up(&st).await.is_err());
            assert_eq!(retired(&st), 1);
            assert!(st.session_dir("session").exists());
        }
    }
}
