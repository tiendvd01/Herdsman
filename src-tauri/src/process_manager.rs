use crate::commands::{sessions::stop_session_runtime, St};
use crate::error::{AppError, AppResult};
use crate::hc::Terminal;
use crate::store::{self, Session, Workspace};
use crate::{agent, workspace_terminal};
use rusqlite::Connection;
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use sysinfo::{Pid, ProcessRefreshKind, ProcessesToUpdate, System, MINIMUM_CPU_UPDATE_INTERVAL};

#[derive(Serialize)]
pub(crate) struct ManagedProcess {
    address: String,
    kind: String,
    state: String,
    exit_code: Option<i32>,
    reason: Option<String>,
    leftover: bool,
    name: String,
    project: Option<String>,
    workspace: Option<Workspace>,
    session: Option<Session>,
    cwd: String,
    pid: Option<u32>,
    command: Option<String>,
    launch_command: Option<String>,
    created_ms: Option<u64>,
    usage: Vec<ProcessUsage>,
}

#[derive(Serialize)]
struct ProcessUsage {
    pid: u32,
    name: String,
    command: Option<String>,
    cpu_percent: Option<f64>,
    memory_bytes: u64,
}

#[derive(Serialize)]
pub(crate) struct ProcessSnapshot {
    processes: Vec<ManagedProcess>,
    logical_cpus: usize,
    total_memory_bytes: u64,
}

fn sample_usage(mut processes: Vec<ManagedProcess>) -> ProcessSnapshot {
    let mut system = System::new();
    system.refresh_memory();
    system.refresh_cpu_list(sysinfo::CpuRefreshKind::nothing());
    let logical_cpus = system.cpus().len();
    let refresh = ProcessRefreshKind::nothing()
        .with_cpu()
        .with_memory()
        .without_tasks();
    let first_sample = if processes
        .iter()
        .any(|row| row.state == "live" && row.pid.is_some() && !row.address.contains('/'))
    {
        system.refresh_processes_specifics(ProcessesToUpdate::All, true, refresh);
        let identities: HashMap<_, _> = system
            .processes()
            .iter()
            .map(|(&pid, process)| (pid, process.start_time()))
            .collect();
        std::thread::sleep(MINIMUM_CPU_UPDATE_INTERVAL);
        system.refresh_processes_specifics(ProcessesToUpdate::All, true, refresh);
        identities
    } else {
        HashMap::new()
    };

    let mut roots = HashMap::new();
    let mut children: HashMap<Pid, Vec<Pid>> = HashMap::new();
    for (index, row) in processes.iter().enumerate() {
        let Some(pid) = row
            .pid
            .filter(|&pid| row.state == "live" && pid > 0 && !row.address.contains('/'))
            .map(Pid::from_u32)
        else {
            continue;
        };
        let Some(process) = system.process(pid) else {
            continue;
        };
        if row
            .created_ms
            .is_some_and(|created| process.start_time() + 1 < created / 1000)
        {
            continue;
        }
        roots.entry(pid).or_insert(index);
    }
    for (&pid, process) in system.processes() {
        if let Some(parent) = process.parent().and_then(|pid| system.process(pid)) {
            if parent.start_time() <= process.start_time() && !roots.contains_key(&pid) {
                children.entry(parent.pid()).or_default().push(pid);
            }
        }
    }
    let mut seen = HashSet::new();
    let mut owned = Vec::new();
    for (pid, index) in roots {
        let mut pending = vec![pid];
        while let Some(pid) = pending.pop() {
            if !seen.insert(pid) {
                continue;
            }
            if let Some(process) = system.process(pid) {
                owned.push((pid, index, process.start_time()));
            }
            if let Some(children) = children.get(&pid) {
                pending.extend(children);
            }
        }
    }

    let owned_pids: Vec<_> = owned.iter().map(|&(pid, _, _)| pid).collect();
    if !owned_pids.is_empty() {
        system.refresh_processes_specifics(
            ProcessesToUpdate::Some(&owned_pids),
            false,
            ProcessRefreshKind::nothing()
                .with_cmd(sysinfo::UpdateKind::Always)
                .without_tasks(),
        );
    }
    for (pid, index, started) in owned {
        let Some(process) = system
            .process(pid)
            .filter(|process| process.start_time() == started)
        else {
            continue;
        };
        let raw_cpu = f64::from(process.cpu_usage());
        let cpu_percent =
            (logical_cpus > 0 && raw_cpu.is_finite() && first_sample.get(&pid) == Some(&started))
                .then(|| raw_cpu / logical_cpus as f64);
        processes[index].usage.push(ProcessUsage {
            pid: pid.as_u32(),
            name: process.name().to_string_lossy().into_owned(),
            command: (!process.cmd().is_empty())
                .then(|| shell_words::join(process.cmd().iter().map(|arg| arg.to_string_lossy()))),
            cpu_percent,
            memory_bytes: process.memory(),
        });
    }
    for row in &mut processes {
        row.usage.sort_by_key(|process| process.pid);
    }

    ProcessSnapshot {
        processes,
        logical_cpus,
        total_memory_bytes: system.total_memory(),
    }
}

fn managed_kind(term: &Terminal) -> Option<&str> {
    match term.label("herdsman.kind") {
        Some(kind @ ("session" | "terminal" | "floating-terminal"))
            if term.label("herdsman.app") == Some("1") =>
        {
            Some(kind)
        }
        _ => None,
    }
}

fn labeled_session(db: &Connection, term: &Terminal) -> Option<Session> {
    let session = store::session_get(db, term.label("herdsman.session")?).ok()?;
    (term.label("herdsman.workspace") == Some(session.workspace_id.as_str())
        && term.label("herdsman.engine") == Some(session.engine.as_str()))
    .then_some(session)
}

fn owning_session(db: &Connection, term: &Terminal) -> Option<Session> {
    labeled_session(db, term)
        .filter(|session| session.hc_terminal.as_deref() == Some(term.address.as_str()))
}

#[tauri::command]
pub(crate) async fn managed_process_list(st: St<'_>) -> AppResult<ProcessSnapshot> {
    let terms = st.hc()?.list(&[("herdsman.app", "1")], true).await?;
    let rows = managed_rows(&st.db.lock(), terms)?;
    tokio::task::spawn_blocking(move || sample_usage(rows))
        .await
        .map_err(|error| AppError::new("process_usage", error.to_string()))
}

fn managed_rows(db: &Connection, terms: Vec<Terminal>) -> AppResult<Vec<ManagedProcess>> {
    let projects: HashMap<_, _> = store::project_list(db)?
        .into_iter()
        .map(|project| (project.id, project.name))
        .collect();
    let mut rows: Vec<_> = terms
        .into_iter()
        .filter_map(|term| {
            let kind = managed_kind(&term)?.to_owned();
            let workspace = term
                .label("herdsman.workspace")
                .and_then(|id| store::workspace_get(db, id).ok());
            let project = workspace
                .as_ref()
                .and_then(|ws| projects.get(&ws.project_id).cloned());
            let session = (kind == "session")
                .then(|| {
                    if term.state == "live" {
                        owning_session(db, &term)
                    } else {
                        labeled_session(db, &term)
                    }
                })
                .flatten();
            let leftover = kind != "floating-terminal"
                && (workspace
                    .as_ref()
                    .is_none_or(|ws| ws.deleted_at.is_some() || ws.archived_at.is_some())
                    || project.is_none()
                    || (kind == "session" && session.is_none()));
            let title = term
                .title
                .as_deref()
                .filter(|title| !title.trim().is_empty());
            let name = match kind.as_str() {
                "session" => session
                    .as_ref()
                    .and_then(|s| s.title.clone())
                    .or_else(|| term.label("herdsman.engine").map(str::to_owned))
                    .unwrap_or_else(|| "Agent session".into()),
                "terminal" => title.unwrap_or("Workspace terminal").to_owned(),
                _ => title.unwrap_or("Floating terminal").to_owned(),
            };
            Some(ManagedProcess {
                address: term.address,
                kind,
                state: term.state,
                exit_code: term.exit_code,
                reason: term.reason,
                leftover,
                name,
                project,
                workspace,
                session,
                cwd: term.cwd,
                pid: term.pid,
                command: term
                    .foreground
                    .map(|foreground| foreground.name)
                    .or_else(|| {
                        std::path::Path::new(term.argv.first()?)
                            .file_name()?
                            .to_str()
                            .map(str::to_owned)
                    }),
                launch_command: (!term.argv.is_empty()).then(|| shell_words::join(&term.argv)),
                created_ms: term.created_ms,
                usage: Vec::new(),
            })
        })
        .collect();
    rows.sort_by(|a, b| {
        b.created_ms
            .cmp(&a.created_ms)
            .then(a.address.cmp(&b.address))
    });
    Ok(rows)
}

#[tauri::command]
pub(crate) async fn managed_process_stop(
    st: St<'_>,
    address: String,
    created_ms: Option<u64>,
) -> AppResult<()> {
    let _lifecycle = workspace_terminal::LIFECYCLE.lock().await;
    let hc = st.hc()?;
    let term = hc.get(&address).await?;
    let Some(kind) = managed_kind(&term).filter(|_| {
        term.state == "live" && term.address == address && term.created_ms == created_ms
    }) else {
        return Err(AppError::new(
            "process_changed",
            "This process is no longer running. Refresh and try again.",
        ));
    };
    if kind == "session" {
        let session = owning_session(&st.db.lock(), &term);
        if let Some(session) = session {
            let _session_lock = agent::lock_session_lifecycle(&st, &session)?;
            stop_session_runtime(&st, &session, Some((&address, created_ms))).await?;
            return Ok(());
        }
        hc.kill(&address).await
    } else {
        workspace_terminal::stop(hc, term).await
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[cfg(unix)]
    #[test]
    fn samples_local_process_trees_and_excludes_remote_pids() {
        let mut child = std::process::Command::new("sleep")
            .arg("15")
            .spawn()
            .unwrap();
        let parent = std::process::id();
        let managed = |address: &str, pid, state: &str| ManagedProcess {
            address: address.into(),
            kind: "terminal".into(),
            state: state.into(),
            exit_code: None,
            reason: None,
            leftover: false,
            name: String::new(),
            project: None,
            workspace: None,
            session: None,
            cwd: String::new(),
            pid: Some(pid),
            command: None,
            launch_command: None,
            created_ms: None,
            usage: Vec::new(),
        };
        let snapshot = sample_usage(vec![
            managed("t0", parent, "finished"),
            managed("t1", parent, "live"),
            managed("t2", child.id(), "live"),
            managed("remote/t1", parent, "live"),
        ]);
        let _ = child.kill();
        let _ = child.wait();

        assert!(snapshot.logical_cpus > 0);
        assert!(snapshot.total_memory_bytes > 0);
        assert!(snapshot.processes[0].usage.is_empty());
        let root = &snapshot.processes[1].usage;
        assert!(root.iter().any(|usage| usage.pid == parent
            && usage.memory_bytes > 0
            && usage
                .cpu_percent
                .is_some_and(|cpu| (0.0..=100.0).contains(&cpu))));
        assert!(!root.iter().any(|usage| usage.pid == child.id()));
        let child_usage = &snapshot.processes[2].usage[0];
        assert_eq!(child_usage.pid, child.id());
        let argv = shell_words::split(child_usage.command.as_deref().unwrap()).unwrap();
        assert!(argv[0].ends_with("sleep"));
        assert_eq!(argv[1..], ["15"]);
        assert!(snapshot.processes[3].usage.is_empty());
    }

    #[test]
    fn lists_only_recognized_herdsman_runtimes() {
        let mut terminal: Terminal = serde_json::from_value(json!({
            "address": "hc:test",
            "state": "live",
            "labels": {
                "herdsman.app": "1",
                "herdsman.kind": "terminal"
            }
        }))
        .unwrap();

        assert_eq!(managed_kind(&terminal), Some("terminal"));
        terminal.state = "finished".into();
        assert_eq!(managed_kind(&terminal), Some("terminal"));
        terminal.labels.remove("herdsman.app");
        assert_eq!(managed_kind(&terminal), None);
        terminal.labels.insert("herdsman.app".into(), "1".into());
        terminal
            .labels
            .insert("herdsman.kind".into(), "other".into());
        assert_eq!(managed_kind(&terminal), None);
    }

    #[test]
    fn previous_agent_runtime_keeps_its_session_in_history() {
        let db = store::open_memory().unwrap();
        let project = store::project_add(&db, "Project", "/project").unwrap();
        let workspace = store::workspace_insert(
            &db,
            "workspace",
            &project.id,
            None,
            "project",
            &project.path,
            None,
            None,
        )
        .unwrap();
        let session =
            store::session_insert(&db, &workspace.id, "codex", "ask", Some("Build")).unwrap();
        store::session_set_terminal(&db, &session.id, Some("t2")).unwrap();
        let mut previous: Terminal = serde_json::from_value(json!({
            "address": "t1",
            "state": "finished",
            "exit_code": 7,
            "labels": {
                "herdsman.app": "1",
                "herdsman.kind": "session",
                "herdsman.session": session.id,
                "herdsman.workspace": workspace.id,
                "herdsman.engine": "codex"
            }
        }))
        .unwrap();
        let rows = managed_rows(&db, vec![previous.clone()]).unwrap();
        assert_eq!(rows[0].name, "Build");
        assert_eq!(rows[0].exit_code, Some(7));
        assert!(!rows[0].leftover);
        assert_eq!(rows[0].session.as_ref().unwrap().id, session.id);

        previous.state = "live".into();
        let rows = managed_rows(&db, vec![previous]).unwrap();
        assert!(rows[0].leftover);
        assert!(rows[0].session.is_none());
    }
}
