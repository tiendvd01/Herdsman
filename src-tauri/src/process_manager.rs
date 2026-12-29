use crate::commands::{sessions::stop_session_runtime, St};
use crate::error::{AppError, AppResult};
use crate::hc::Terminal;
use crate::store::{self, Session};
use crate::{agent, folder_terminal};
use rusqlite::Connection;
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::time::Instant;
use sysinfo::{
    DiskRefreshKind, Disks, Pid, ProcessRefreshKind, ProcessesToUpdate, System,
    MINIMUM_CPU_UPDATE_INTERVAL,
};

#[derive(Serialize)]
pub(crate) struct ManagedProcess {
    address: String,
    leftover: bool,
    name: String,
    project: Option<String>,
    session: Option<Session>,
    cwd: String,
    pid: Option<u32>,
    created_ms: Option<u64>,
    usage: Vec<ProcessUsage>,
}

#[derive(Serialize)]
struct ProcessUsage {
    pid: u32,
    cpu_percent: Option<f64>,
    memory_bytes: u64,
}

#[derive(Serialize)]
pub(crate) struct ProcessSnapshot {
    processes: Vec<ManagedProcess>,
    total_memory_bytes: u64,
}

#[derive(Serialize)]
pub(crate) struct SystemUsage {
    cpu_percent: f32,
    logical_cpus: usize,
    used_memory_bytes: u64,
    total_memory_bytes: u64,
    disk_available_bytes: u64,
    disk_total_bytes: u64,
}

/// CPU usage is the change since the last refresh, so one `System` stays between two calls.
static SYSTEM: parking_lot::Mutex<Option<(System, Instant)>> = parking_lot::Mutex::new(None);

/// The whole machine. The disk is the one that holds `data_dir`.
fn sample_system(data_dir: &Path) -> SystemUsage {
    let mut sampled = SYSTEM.lock();
    let (system, refreshed) = sampled.get_or_insert_with(|| {
        let mut system = System::new();
        system.refresh_cpu_usage();
        (system, Instant::now())
    });
    std::thread::sleep(MINIMUM_CPU_UPDATE_INTERVAL.saturating_sub(refreshed.elapsed()));
    system.refresh_cpu_usage();
    system.refresh_memory();
    *refreshed = Instant::now();
    let disks = Disks::new_with_refreshed_list_specifics(DiskRefreshKind::nothing().with_storage());
    let disk = disks
        .list()
        .iter()
        .filter(|disk| data_dir.starts_with(disk.mount_point()))
        .max_by_key(|disk| disk.mount_point().as_os_str().len());
    SystemUsage {
        cpu_percent: system.global_cpu_usage(),
        logical_cpus: system.cpus().len(),
        used_memory_bytes: system.used_memory(),
        total_memory_bytes: system.total_memory(),
        disk_available_bytes: disk.map_or(0, |disk| disk.available_space()),
        disk_total_bytes: disk.map_or(0, |disk| disk.total_space()),
    }
}

#[tauri::command]
pub(crate) async fn system_usage(st: St<'_>) -> AppResult<SystemUsage> {
    let data_dir = st.data_dir.clone();
    tokio::task::spawn_blocking(move || sample_system(&data_dir))
        .await
        .map_err(|error| AppError::new("system_usage", error.to_string()))
}

#[derive(Serialize)]
pub(crate) struct OpenHcTerminal {
    address: String,
    kind: String,
    /// None when neither its label nor its folder names a project.
    project_id: Option<String>,
    name: Option<String>,
    cwd: String,
    parent: Option<String>,
    created_ms: Option<u64>,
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
        .any(|row| row.pid.is_some() && !row.address.contains('/'))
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
            .filter(|&pid| pid > 0 && !row.address.contains('/'))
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
            cpu_percent,
            memory_bytes: process.memory(),
        });
    }

    ProcessSnapshot {
        processes,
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

fn owning_session(db: &Connection, term: &Terminal) -> Option<Session> {
    let session = store::session_get(db, term.label("herdsman.session")?).ok()?;
    (term.label("herdsman.engine") == Some(session.engine.as_str())
        && session.hc_terminal.as_deref() == Some(term.address.as_str()))
    .then_some(session)
}

#[tauri::command]
pub(crate) async fn hc_terminal_list(st: St<'_>) -> AppResult<Vec<OpenHcTerminal>> {
    // Finished parents can still own live children in hc.
    let terms = st.hc()?.list(&[], true).await?;
    let rows = open_hc_terminals(&st.db.lock(), &terms)?;
    Ok(rows)
}

fn open_hc_terminals(db: &Connection, terms: &[Terminal]) -> AppResult<Vec<OpenHcTerminal>> {
    let folders = store::folder_projects(db)?;
    let mut children = HashMap::<&str, Vec<&str>>::new();
    let mut pending = Vec::new();
    for term in terms {
        if managed_kind(term).is_some() {
            // A floating terminal has no label of its project, only the folder in which it started.
            let project = term.label("herdsman.project").or_else(|| {
                Path::new(&term.cwd)
                    .ancestors()
                    .find_map(|dir| folders.get(dir).map(String::as_str))
            });
            pending.push((term.address.as_str(), project));
        } else if let Some(parent) = term.parent.as_deref() {
            children.entry(parent).or_default().push(&term.address);
        }
    }
    // The terminals of the app and what they started, which belongs to the same project.
    let mut owned = HashMap::new();
    while let Some((address, project)) = pending.pop() {
        if owned.insert(address, project).is_none() {
            if let Some(children) = children.get(address) {
                pending.extend(children.iter().map(|&child| (child, project)));
            }
        }
    }

    let mut open: Vec<_> = terms
        .iter()
        .filter(|term| term.state == "live")
        .filter_map(|term| Some((term, *owned.get(term.address.as_str())?)))
        .map(|(term, project)| {
            let kind = managed_kind(term).unwrap_or("child");
            let session_title = (kind == "session")
                .then(|| owning_session(db, term).and_then(|session| session.title))
                .flatten();
            let name = session_title.or_else(|| {
                [term.name.as_deref(), term.title.as_deref()]
                    .into_iter()
                    .flatten()
                    .find(|name| !name.trim().is_empty())
                    .map(str::to_owned)
            });
            OpenHcTerminal {
                address: term.address.clone(),
                kind: kind.into(),
                project_id: project.map(str::to_owned),
                name,
                cwd: term.cwd.clone(),
                parent: term.parent.clone(),
                created_ms: term.created_ms,
            }
        })
        .collect();
    open.sort_by(|a, b| {
        b.created_ms
            .cmp(&a.created_ms)
            .then(a.address.cmp(&b.address))
    });
    Ok(open)
}

#[tauri::command]
pub(crate) async fn managed_process_list(st: St<'_>) -> AppResult<ProcessSnapshot> {
    let terms = st
        .hc()?
        .list(
            &[("herdsman.app", "1"), ("herdsman.kind", "session")],
            false,
        )
        .await?;
    let rows = managed_rows(&st.db.lock(), terms)?;
    tokio::task::spawn_blocking(move || sample_usage(rows))
        .await
        .map_err(|error| AppError::new("process_usage", error.to_string()))
}

fn managed_rows(db: &Connection, terms: Vec<Terminal>) -> AppResult<Vec<ManagedProcess>> {
    let projects: HashMap<_, _> = store::project_list_by_status(db, None)?
        .into_iter()
        .map(|project| (project.id, project.name))
        .collect();
    let mut rows: Vec<_> = terms
        .into_iter()
        .filter_map(|term| {
            if term.state != "live" || managed_kind(&term) != Some("session") {
                return None;
            }
            let project = term
                .label("herdsman.project")
                .and_then(|id| projects.get(id).cloned());
            let session = owning_session(db, &term);
            let leftover = project.is_none() || session.is_none();
            let name = session
                .as_ref()
                .and_then(|s| s.title.clone())
                .or_else(|| term.label("herdsman.engine").map(str::to_owned))
                .unwrap_or_else(|| "Agent session".into());
            Some(ManagedProcess {
                address: term.address,
                leftover,
                name,
                project,
                session,
                cwd: term.cwd,
                pid: term.pid,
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
    let _lifecycle = folder_terminal::LIFECYCLE.lock().await;
    let hc = st.hc()?;
    let term = hc.get(&address).await?;
    if managed_kind(&term) != Some("session")
        || term.state != "live"
        || term.address != address
        || term.created_ms != created_ms
    {
        return Err(AppError::new(
            "process_changed",
            "This process is no longer running. Refresh and try again.",
        ));
    }
    let session = owning_session(&st.db.lock(), &term);
    if let Some(session) = session {
        let _session_lock = agent::lock_session_lifecycle(&st, &session)?;
        stop_session_runtime(&st, &session, Some((&address, created_ms))).await?;
        return Ok(());
    }
    hc.kill(&address).await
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
        let managed = |address: &str, pid| ManagedProcess {
            address: address.into(),
            leftover: false,
            name: String::new(),
            project: None,
            session: None,
            cwd: String::new(),
            pid: Some(pid),
            created_ms: None,
            usage: Vec::new(),
        };
        let snapshot = sample_usage(vec![
            managed("t1", parent),
            managed("t2", child.id()),
            managed("remote/t1", parent),
        ]);
        let _ = child.kill();
        let _ = child.wait();

        assert!(snapshot.total_memory_bytes > 0);
        let root = &snapshot.processes[0].usage;
        assert!(root.iter().any(|usage| usage.pid == parent
            && usage.memory_bytes > 0
            && usage
                .cpu_percent
                .is_some_and(|cpu| (0.0..=100.0).contains(&cpu))));
        assert!(!root.iter().any(|usage| usage.pid == child.id()));
        let child_usage = &snapshot.processes[1].usage[0];
        assert_eq!(child_usage.pid, child.id());
        assert!(child_usage.memory_bytes > 0);
        assert!(snapshot.processes[2].usage.is_empty());
    }

    #[test]
    fn samples_the_cpu_the_memory_and_the_disk_of_the_data_folder() {
        for _ in 0..2 {
            let usage = sample_system(&std::env::temp_dir());
            assert!((0.0..=100.0).contains(&usage.cpu_percent));
            assert!(usage.logical_cpus > 0);
            assert!(
                usage.used_memory_bytes > 0 && usage.used_memory_bytes <= usage.total_memory_bytes
            );
            assert!(
                usage.disk_available_bytes > 0
                    && usage.disk_available_bytes <= usage.disk_total_bytes
            );
        }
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
    fn hc_inventory_includes_open_app_terminals_and_process_manager_lists_live_agent_roots() {
        let db = store::open_memory().unwrap();
        let project = store::project_add(&db, "Project", "/project").unwrap();
        let folder = store::Folder::project(&project);
        let session = store::session_insert(&db, &folder, "codex", "ask", Some("Build")).unwrap();
        store::session_set_terminal(&db, &session.id, Some("t1")).unwrap();
        let root: Terminal = serde_json::from_value(json!({
            "address": "t1",
            "state": "live",
            "labels": {
                "herdsman.app": "1",
                "herdsman.kind": "session",
                "herdsman.session": session.id,
                "herdsman.project": project.id,
                "herdsman.engine": "codex"
            }
        }))
        .unwrap();
        let mut previous = root.clone();
        previous.address = "t0".into();
        previous.state = "finished".into();
        let mut terms: Vec<Terminal> = serde_json::from_value(json!([
            {"address": "t2", "state": "live", "labels": {"herdsman.app": "1", "herdsman.kind": "terminal"}},
            {"address": "t3", "state": "live", "cwd": "/project/src", "labels": {"herdsman.app": "1", "herdsman.kind": "floating-terminal"}},
            {"address": "t4", "state": "live", "cwd": "/project-two", "labels": {"herdsman.app": "1", "herdsman.kind": "floating-terminal"}},
            {"address": "t5", "state": "finished", "parent": "t0"},
            {"address": "t6", "state": "live", "parent": "t5"},
            {"address": "t7", "state": "live"},
            {"address": "t8", "state": "live", "parent": "t7"},
        ]))
        .unwrap();
        terms.extend([root, previous]);

        let open = open_hc_terminals(&db, &terms).unwrap();
        let own = Some(project.id.as_str());
        assert_eq!(
            open.iter()
                .map(|term| (term.address.as_str(), term.kind.as_str(), term.project_id.as_deref()))
                .collect::<Vec<_>>(),
            [
                ("t1", "session", own),
                ("t2", "terminal", None),
                ("t3", "floating-terminal", own),
                ("t4", "floating-terminal", None),
                ("t6", "child", own)
            ]
        );
        assert_eq!(open[0].name.as_deref(), Some("Build"));
        assert_eq!(open[4].parent.as_deref(), Some("t5"));

        let rows = managed_rows(&db, terms.clone()).unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].address, "t1");
        assert_eq!(rows[0].name, "Build");
        assert_eq!(rows[0].project.as_deref(), Some("Project"));
        assert!(!rows[0].leftover);
        assert_eq!(rows[0].session.as_ref().unwrap().id, session.id);

        // An agent in a closed project still has its session; one without a session is left over.
        store::project_delete(&db, &project.id).unwrap();
        assert!(!managed_rows(&db, terms.clone()).unwrap()[0].leftover);
        db.execute("DELETE FROM sessions", []).unwrap();
        let rows = managed_rows(&db, terms).unwrap();
        assert!(rows[0].leftover && rows[0].session.is_none());
        assert_eq!(rows[0].project.as_deref(), Some("Project"));
    }
}
