//! Test tích hợp với hc thật + sidecar thật (engine echo, không gọi model).
//! Bỏ qua khi không có hc/node (CI không có hc).
use herdsman_lib::{agent, commands, error::{AppError, AppResult}, hc, providers, secrets, session_sleep, state::AppState, store};
use parking_lot::Mutex;
use serde_json::{json, Value};
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

struct Env {
    st: Arc<AppState>,
    events: Arc<Mutex<Vec<(String, Value)>>>,
    data_dir: PathBuf,
}

fn node() -> Option<PathBuf> {
    std::env::var("HERDSMAN_NODE").ok().map(PathBuf::from).or_else(|| hc::which_in_login_shell("node"))
}

fn make_state(data_dir: &PathBuf, db: rusqlite::Connection) -> Option<Env> {
    make_state_with(data_dir, db, Arc::new(secrets::MemorySecrets::default()))
}

fn make_state_with(data_dir: &PathBuf, db: rusqlite::Connection, keychain: Arc<dyn secrets::SecretStore>) -> Option<Env> {
    let hc_bin = hc::find_hc()?;
    let node = node()?;
    let events: Arc<Mutex<Vec<(String, Value)>>> = Arc::default();
    let ev2 = events.clone();
    let sidecar = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../sidecar/src/index.mjs").canonicalize().ok()?;
    let cursor = Mutex::new(std::collections::HashMap::<String, u64>::new());
    let st = Arc::new_cyclic(|state: &std::sync::Weak<AppState>| {
        let state = state.clone();
        let mut st = AppState::new(
            Box::new(move |name: &str, payload: Value| {
                if let (Some(state), Some(id), Some(delivery)) = (
                    state.upgrade(), payload["session_id"].as_str(), payload["delivery_id"].as_str(),
                ) {
                    let mut cursors = cursor.lock();
                    let last = cursors.entry(id.to_string()).or_default();
                    for event in payload["events"].as_array().unwrap() {
                        if let Some(seq) = event["seq"].as_u64() {
                            assert!(seq <= *last + 1);
                            *last = (*last).max(seq);
                        }
                    }
                    agent::ack_events(&state, id, delivery, *last);
                }
                ev2.lock().push((name.to_string(), payload));
            }),
            db,
            data_dir.clone(),
            Some(hc::Hc { bin: hc_bin }),
            Some(node),
            sidecar,
        );
        st.secrets = keychain;
        st
    });
    Some(Env { st, events, data_dir: data_dir.clone() })
}

fn read_log(data_dir: &PathBuf, sid: &str) -> Vec<Value> {
    std::fs::read_to_string(data_dir.join("sessions").join(sid).join("events.ndjson"))
        .unwrap_or_default()
        .lines()
        .filter_map(|l| serde_json::from_str(l).ok())
        .collect()
}

async fn wait_for(data_dir: &PathBuf, sid: &str, pred: impl Fn(&Value) -> bool, secs: u64) -> Value {
    for _ in 0..secs * 10 {
        if let Some(v) = read_log(data_dir, sid).into_iter().find(|e| pred(e)) {
            return v;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    let log = read_log(data_dir, sid);
    panic!("không thấy event mong đợi trong {secs}s: {:#?}", &log[log.len().saturating_sub(4)..]);
}

#[tokio::test]
async fn session_survives_app_restart_and_permission_flow() {
    let tmp = tempfile::Builder::new().prefix("hsf-").tempdir_in("/tmp").unwrap();
    let data_dir = tmp.path().to_path_buf();
    let db_path = data_dir.join("herdsman.db");
    let Some(env) = make_state(&data_dir, store::open(&db_path).unwrap()) else {
        eprintln!("bỏ qua: không có hc hoặc node");
        return;
    };
    let st = env.st.clone();
    let work = tempfile::tempdir().unwrap();

    let (project, s) = {
        let db = st.db.lock();
        let p = store::project_add(&db, "demo", work.path().to_str().unwrap()).unwrap();
        let s = store::session_insert(&db, &store::Folder::project(&p), "echo", "ask", Some("Session recovery")).unwrap();
        (p, s)
    };
    let term = agent::spawn_new_sidecar(&st, &s).await.expect("chạy sidecar qua hc");
    let hcc = st.hc().unwrap().clone();

    // terminal có đủ label, lọc theo herdsman.app=1 thấy nó
    let listed = hcc.list(&[("herdsman.app", "1"), ("herdsman.session", &s.id)], false).await.unwrap();
    assert_eq!(listed.len(), 1);
    assert_eq!(listed[0].label("herdsman.project"), Some(project.id.as_str()));
    assert_eq!(listed[0].label("herdsman.kind"), Some("session"));

    // agent xin quyền Edit → có diff → Allow → chạy tiếp
    agent::command(&st, &s.id, json!({
        "cmd": "prompt",
        "text": "hãy edit README",
        "images": [{"media_type": "image/png", "data_b64": "AQID"}],
    })).await.unwrap();
    let req = wait_for(&data_dir, &s.id, |e| e["type"] == "permission_request", 10).await;
    assert_eq!(req["tool"], "Edit");
    assert!(req["input"]["old_string"].is_string(), "có dữ liệu để dựng diff");
    // hc thấy trạng thái blocked/permission qua OSC 7501
    let mut blocked = false;
    for _ in 0..30 {
        let t = hcc.get(&term.address).await.unwrap();
        if t.status.as_ref().map(|x| x.state.as_str()) == Some("blocked") {
            blocked = true;
            assert_eq!(t.status.unwrap().kind.as_deref(), Some("permission"));
            break;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    assert!(blocked, "hc phải thấy blocked");

    let named = store::session_insert(&st.db.lock(), &store::Folder::project(&project), &s.engine, "ask", Some("Sửa bộ lọc")).unwrap();
    let named_term = agent::spawn_new_sidecar(&st, &named).await.unwrap();
    wait_for(&data_dir, &named.id, |e| e["type"] == "session_started", 10).await;
    assert!(!read_log(&data_dir, &named.id).iter().any(|e| e["type"] == "user_message"));

    // "tắt app" — bỏ toàn bộ state backend; sidecar trong hc vẫn sống, request vẫn chờ.
    let last_seq_before = read_log(&data_dir, &s.id).last().unwrap()["seq"].as_i64().unwrap();
    drop(st);
    drop(env);
    tokio::time::sleep(Duration::from_secs(2)).await;
    let t = hcc.get(&term.address).await.unwrap();
    assert_eq!(t.state, "live", "agent phải sống khi app tắt");

    // "mở lại app": state mới từ cùng DB; khôi phục view phát lại đủ event, request còn treo
    let env2 = make_state(&data_dir, store::open(&db_path).unwrap()).unwrap();
    let st2 = env2.st.clone();
    // Recover the owner if GUI exited before it saved the hc address.
    store::session_set_terminal(&st2.db.lock(), &s.id, None).unwrap();
    let adopted = commands::resume_session(&st2, &s.id).await.unwrap();
    assert_eq!(adopted.hc_terminal.as_deref(), Some(term.address.as_str()));
    assert_eq!(adopted.status, "blocked");
    let sessions = store::session_all(&st2.db.lock()).unwrap();
    assert!(sessions.iter().any(|row| row.id == named.id && row.title.as_deref() == Some("Sửa bộ lọc")));
    assert!(sessions.iter().any(|row| row.id == s.id));
    assert_eq!(hcc.get(&named_term.address).await.unwrap().state, "live");
    agent::open_view(st2.clone(), s.id.clone());
    let mut got: Vec<Value> = vec![];
    for _ in 0..50 {
        got = env2
            .events
            .lock()
            .iter()
            .filter(|(n, p)| n == "session:events" && p["session_id"] == s.id.as_str())
            .flat_map(|(_, p)| p["events"].as_array().cloned().unwrap_or_default())
            .collect();
        if got.iter().filter_map(|e| e["seq"].as_i64()).max().unwrap_or(0) >= last_seq_before {
            break;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    let seqs: Vec<i64> = got.iter().filter_map(|e| e["seq"].as_i64()).collect();
    assert_eq!(seqs.first(), Some(&1));
    assert!(seqs.windows(2).all(|w| w[1] == w[0] + 1), "không mất event: {seqs:?}");
    assert!(got.iter().any(|e| e["type"] == "permission_request"));
    let image_id = got.iter().find(|e| e["type"] == "user_message").unwrap()
        ["images"][0]["attachment_id"].as_str().unwrap();
    assert_eq!(commands::read_session_image(&st2, &s.id, image_id).await.unwrap(), "AQID");
    assert_eq!(commands::read_session_image(&st2, &named.id, image_id).await.unwrap_err().code, "image_unavailable");
    assert_eq!(commands::read_session_image(&st2, &s.id, "../events.ndjson").await.unwrap_err().code, "invalid_attachment");

    assert!(!got.iter().any(|e| e["type"] == "permission_resolved"), "request không tự hết hạn");

    agent::command(&st2, &s.id, json!({"cmd": "permission_response", "id": req["id"], "decision": "allow"})).await.unwrap();
    let res = wait_for(&data_dir, &s.id, |e| e["type"] == "tool_result", 10).await;
    assert_eq!(res["is_error"], false);
    let turn = wait_for(&data_dir, &s.id, |e| e["type"] == "turn_end", 10).await;

    // A completed turn reaches the UI while the terminal is still live.
    let watcher = tokio::spawn(agent::watch_hc(st2.clone()));
    tokio::time::timeout(Duration::from_secs(5), async {
        loop {
            if env2.events.lock().iter().any(|(name, event)| {
                name == "status:changed"
                    && event["session_id"] == s.id.as_str()
                    && event["state"] == "idle"
                    && event["kind"] == "turn_complete"
                    && event["completion"]["seq"] == turn["seq"]
                    && event["completion"]["ts"] == turn["ts"]
            }) {
                break;
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
    }).await.expect("completed turn should reach the app through hc");
    watcher.abort();
    assert_eq!(hcc.get(&term.address).await.unwrap().state, "live");

    // Chỉ mục tìm kiếm được cập nhật từ luồng view
    tokio::time::sleep(Duration::from_millis(300)).await;
    assert!(!store::search(&st2.db.lock(), "README", None, 10).unwrap().is_empty(), "tìm được nội dung hội thoại");

    // Stop waits for hc to confirm the terminal has finished.
    commands::close_session(&st2, &s.id, Default::default()).await.unwrap();
    assert_eq!(store::session_get(&st2.db.lock(), &s.id).unwrap().status, "done");
    assert_ne!(hcc.get(&term.address).await.unwrap().state, "live");
    hcc.rm(&term.address).await.unwrap();
    assert!(hcc.list(&[("herdsman.session", &s.id)], true).await.unwrap().is_empty());
    env2.events.lock().clear();
    agent::open_view(st2.clone(), s.id.clone());
    tokio::time::timeout(Duration::from_secs(5), async {
        while !env2.events.lock().iter().any(|(_, p)| p["closed"] == true) {
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
    }).await.expect("a stopped session should open its saved history");
    let offline = env2.events.lock().iter()
        .filter(|(name, p)| name == "session:events" && p["session_id"] == s.id.as_str())
        .flat_map(|(_, p)| p["events"].as_array().cloned().unwrap_or_default())
        .collect::<Vec<_>>();
    assert!(offline.iter().any(|e| e["images"][0]["attachment_id"] == image_id));
    assert!(!offline.iter().any(|e| e["type"] == "permission_request"));
    assert!(agent::session_terminals(&st2, &s).await.unwrap().is_empty());

    let (first, second) = tokio::join!(
        commands::resume_session(&st2, &s.id),
        commands::resume_session(&st2, &s.id),
    );
    let resumed = first.unwrap();
    assert_eq!(resumed.hc_terminal, second.unwrap().hc_terminal);
    let terms = agent::session_terminals(&st2, &s).await.unwrap();
    assert_eq!(terms.iter().filter(|term| term.state == "live").count(), 1);
    let resumed_address = resumed.hc_terminal.unwrap();
    assert_ne!(resumed_address, term.address);
    let started = wait_for(&data_dir, &s.id, |e| e["type"] == "session_started" && e["resumed"] == true, 10).await;
    assert_eq!(started["engine"], "echo");
    commands::close_session(&st2, &s.id, Default::default()).await.unwrap();
    hcc.rm(&resumed_address).await.unwrap();

    hcc.kill(&named_term.address).await.unwrap();
    for _ in 0..30 {
        if hcc.get(&named_term.address).await.map(|t| t.state != "live").unwrap_or(true) {
            break;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    hcc.rm(&named_term.address).await.unwrap();
    drop(env2);
    let _ = std::fs::remove_dir_all(&env_dir(&data_dir));
}

fn env_dir(p: &PathBuf) -> PathBuf {
    p.join("sock")
}

/// `hc send` vào terminal sidecar → user_message nguồn hc_send. Agent con có parent = terminal session.
#[tokio::test]
async fn hc_send_and_agent_tree() {
    let tmp = tempfile::Builder::new().prefix("hsg-").tempdir_in("/tmp").unwrap();
    let data_dir = tmp.path().to_path_buf();
    let Some(env) = make_state(&data_dir, store::open_memory().unwrap()) else {
        eprintln!("bỏ qua: không có hc hoặc node");
        return;
    };
    let st = env.st.clone();
    let work = tempfile::tempdir().unwrap();
    let s = {
        let db = st.db.lock();
        let p = store::project_add(&db, "demo", work.path().to_str().unwrap()).unwrap();
        store::session_insert(&db, &store::Folder::project(&p), "echo", "ask", None).unwrap()
    };
    let term = agent::spawn_new_sidecar(&st, &s).await.unwrap();
    wait_for(&data_dir, &s.id, |e| e["type"] == "session_started", 10).await;
    let hc_bin = st.hc().unwrap().bin.clone();

    let out = std::process::Command::new(&hc_bin).args(["send", &term.address, "liet ke file\nva dong thu hai"]).output().unwrap();
    assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stdout));
    let msg = wait_for(&data_dir, &s.id, |e| e["type"] == "user_message", 10).await;
    assert_eq!(msg["source"], "hc_send");
    assert!(msg["text"].as_str().unwrap().contains("liet ke file"));

    // Background programs and registered agents share the same parent metadata.
    let child = std::process::Command::new(&hc_bin)
        .args(["run", "--bg", "--json", "--parent", &term.address, "--", "/bin/sleep", "20"])
        .output()
        .unwrap();
    let child_addr = serde_json::from_slice::<Value>(&child.stdout).unwrap()["address"].as_str().unwrap().to_string();
    let agent = std::process::Command::new(&hc_bin)
        .args(["run", "--bg", "--json", "--parent", &term.address, "--", "/bin/sh", "-c",
            r#"printf '\033]7501;state=working\007'; sleep 20"#])
        .output().unwrap();
    let agent_addr = serde_json::from_slice::<Value>(&agent.stdout).unwrap()["address"].as_str().unwrap().to_string();
    tokio::time::timeout(Duration::from_secs(5), async {
        loop {
            let all = st.hc().unwrap().list(&[], true).await.unwrap();
            let tree = herdsman_lib::commands::build_tree(&term.address, &all, 0).expect("session tree");
            assert!(!tree.children.iter().any(|c| c.terminal == child_addr));
            if tree.children.iter().any(|c| c.terminal == agent_addr) { break }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
    }).await.expect("OSC agent appears beneath its parent");

    let hcc = st.hc().unwrap().clone();
    for t in [&agent_addr, &child_addr, &term.address] {
        let _ = hcc.kill(t).await;
    }
    tokio::time::sleep(Duration::from_millis(500)).await;
    for t in [&agent_addr, &child_addr, &term.address] {
        let _ = hcc.rm(t).await;
    }
}

/// agent đổi model rồi app "tắt" trước khi kịp ghi DB →
/// mở lại, phát lại log thì `sessions.model` khớp model agent đang dùng.
#[tokio::test]
async fn model_change_survives_app_restart() {
    let tmp = tempfile::Builder::new().prefix("hsm-").tempdir_in("/tmp").unwrap();
    let data_dir = tmp.path().to_path_buf();
    let db_path = data_dir.join("herdsman.db");
    let Some(env) = make_state(&data_dir, store::open(&db_path).unwrap()) else {
        eprintln!("bỏ qua: không có hc hoặc node");
        return;
    };
    let st = env.st.clone();
    let work = tempfile::tempdir().unwrap();
    let s = {
        let db = st.db.lock();
        let p = store::project_add(&db, "demo", work.path().to_str().unwrap()).unwrap();
        store::session_insert(&db, &store::Folder::project(&p), "echo", "ask", None).unwrap()
    };
    let term = agent::spawn_new_sidecar(&st, &s).await.unwrap();
    wait_for(&data_dir, &s.id, |e| e["type"] == "session_started", 10).await;

    let list = agent::command(&st, &s.id, json!({"cmd": "list_models"})).await.unwrap();
    assert!(list["models"].as_array().unwrap().len() >= 2);
    // Gửi thẳng tới agent (không qua session_set_model) = app tắt ngay sau ack, DB chưa ghi.
    agent::command(&st, &s.id, json!({"cmd": "set_model", "model": "echo-fast"})).await.unwrap();
    wait_for(&data_dir, &s.id, |e| e["type"] == "model_changed", 10).await;
    drop(st);
    drop(env);

    let env2 = make_state(&data_dir, store::open(&db_path).unwrap()).unwrap();
    let st2 = env2.st.clone();
    agent::open_view(st2.clone(), s.id.clone());
    let mut model = None;
    for _ in 0..50 {
        model = store::session_get(&st2.db.lock(), &s.id).unwrap().model;
        if model.as_deref() == Some("echo-fast") {
            break;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    assert_eq!(model.as_deref(), Some("echo-fast"), "phát lại log phải cập nhật sessions.model");

    agent::close_view(&st2, &s.id);
    let hcc = st2.hc().unwrap().clone();
    let _ = hcc.kill(&term.address).await;
    tokio::time::sleep(Duration::from_millis(500)).await;
    let _ = hcc.rm(&term.address).await;
}

#[tokio::test]
async fn closing_a_session_stops_its_agent_and_only_keeps_children_when_asked() {
    let tmp = tempfile::Builder::new().prefix("hsc-").tempdir_in("/tmp").unwrap();
    let data_dir = tmp.path().to_path_buf();
    let (Some(hc_bin), Some(node)) = (hc::find_hc(), node()) else {
        eprintln!("bỏ qua: không có hc hoặc node");
        return;
    };
    let sidecar = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../sidecar/src/index.mjs")
        .canonicalize()
        .unwrap();
    let wrapped_sidecar = data_dir.join("sidecar-with-child.mjs");
    let pid_file = data_dir.join("child.pid");
    std::fs::write(
        &wrapped_sidecar,
        format!(
            r#"
import {{ spawn }} from 'node:child_process';
import {{ writeFileSync }} from 'node:fs';
const child = spawn('/bin/sleep', ['30'], {{ detached: true, stdio: 'ignore' }});
child.unref();
writeFileSync({}, String(child.pid));
await import({});
"#,
            serde_json::to_string(&pid_file).unwrap(),
            serde_json::to_string(&sidecar).unwrap(),
        ),
    )
    .unwrap();
    let st = Arc::new(AppState::new(
        Box::new(|_, _| {}),
        store::open_memory().unwrap(),
        data_dir.clone(),
        Some(hc::Hc { bin: hc_bin }),
        Some(node),
        wrapped_sidecar,
    ));
    let work = tempfile::tempdir().unwrap();
    let project = store::project_add(&st.db.lock(), "demo", work.path().to_str().unwrap()).unwrap();
    let hcc = st.hc().unwrap().clone();
    for keep_children in [false, true] {
        let s = store::session_insert(&st.db.lock(), &store::Folder::project(&project), "echo", "ask", None).unwrap();
        let term = agent::spawn_new_sidecar(&st, &s).await.expect("chạy sidecar qua hc");
        wait_for(&data_dir, &s.id, |event| event["type"] == "session_started", 10).await;
        let pid = std::fs::read_to_string(&pid_file).unwrap().parse::<u32>().unwrap();
        let pid = sysinfo::Pid::from_u32(pid);
        assert_eq!(hcc.get(&term.address).await.unwrap().state, "live");

        let options = commands::CloseOptions { keep_children, ..Default::default() };
        let closed = commands::close_session(&st, &s.id, options).await;

        let mut system = sysinfo::System::new();
        system.refresh_processes(sysinfo::ProcessesToUpdate::Some(&[pid]), true);
        let child = system.process(pid).filter(|process| {
            !matches!(process.status(), sysinfo::ProcessStatus::Zombie | sysinfo::ProcessStatus::Dead)
        });
        if let Some(process) = child {
            process.kill();
        }
        assert_eq!(child.is_some(), keep_children, "the child process after closing");
        assert_eq!(closed.unwrap(), None);
        assert!(hcc.list(&[("herdsman.session", &s.id)], true).await.unwrap().is_empty(), "session chưa chat bị rm hẳn");
        assert!(store::session_get(&st.db.lock(), &s.id).is_err(), "session chưa chat bị xoá khỏi DB");
    }
}

fn make_repo(root: &std::path::Path) -> PathBuf {
    let repo = root.join("repo");
    std::fs::create_dir_all(&repo).unwrap();
    git(&repo, &["init", "-b", "main"]);
    git(&repo, &["-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "--allow-empty", "-m", "Initial"]);
    repo
}

fn git(repo: &std::path::Path, args: &[&str]) -> String {
    let output = std::process::Command::new("git").current_dir(repo).args(args).output().unwrap();
    assert!(output.status.success(), "{args:?}: {}", String::from_utf8_lossy(&output.stderr));
    String::from_utf8(output.stdout).unwrap()
}

/// The worktree goes only when nothing needs it, and its terminals end with its last session.
#[tokio::test]
async fn closing_the_last_session_of_a_worktree_can_delete_it() {
    let tmp = tempfile::Builder::new().prefix("hsw-").tempdir_in("/tmp").unwrap();
    let root = tmp.path().canonicalize().unwrap();
    let repo = make_repo(&root);
    let data_dir = root.join("data");
    std::fs::create_dir_all(data_dir.join("sock")).unwrap();
    let Some(env) = make_state(&data_dir, store::open_memory().unwrap()) else {
        eprintln!("skipped: hc or node unavailable");
        return;
    };
    let st = env.st;
    let hcc = st.hc().unwrap().clone();
    let project = store::project_add(&st.db.lock(), "demo", repo.to_str().unwrap()).unwrap();
    st.db.lock().execute("INSERT INTO project_actions VALUES ('setup', ?1, 'Setup', 'sleep 60', 1, 1)", [&project.id]).unwrap();
    let create = |place, title| commands::create_session(&st, &project.id, place, "echo", Some("ask"), Some(title), None);
    let first = create(commands::Place::NewBranch { branch: "feature/login".into(), base_branch: None }, "First").await.unwrap();
    let worktree = PathBuf::from(&first.work_dir);
    let existing = || commands::Place::Worktree { path: first.work_dir.clone() };
    let second = create(existing(), "Second").await.unwrap();
    let main = create(commands::Place::Project, "Main").await.unwrap();
    let terminal = |folder: String| {
        let hcc = hcc.clone();
        async move {
            let labels = [("herdsman.app", "1".into()), ("herdsman.kind", "terminal".into()), ("herdsman.folder", folder.clone())];
            hcc.run(&[], &folder, &labels).await.unwrap().address
        }
    };
    let in_worktree = terminal(first.work_dir.clone()).await;
    let in_project = terminal(project.path.clone()).await;
    let is_live = |address: &str| {
        let (hcc, address) = (hcc.clone(), address.to_owned());
        async move { hcc.get(&address).await.is_ok_and(|terminal| terminal.state == "live") }
    };
    let agent_of = |session: &store::Session| session.hc_terminal.clone().unwrap();
    let delete = |confirm_dirty| commands::CloseOptions { delete_worktree: true, confirm_dirty, ..Default::default() };
    let listed = || store::session_list(&st.db.lock()).unwrap().into_iter().filter_map(|session| session.title).collect::<Vec<_>>();

    // Refused: another session works there.
    assert_eq!(commands::close_session(&st, &second.id, delete(true)).await.unwrap_err().code, "worktree_in_use");
    assert_eq!(commands::close_session(&st, &main.id, delete(true)).await.unwrap_err().code, "worktree_in_use");
    assert!(is_live(&agent_of(&second)).await && is_live(&agent_of(&main)).await);
    assert_eq!(commands::close_session(&st, &first.id, Default::default()).await.unwrap(), None);
    assert!(!is_live(&agent_of(&first)).await && is_live(&agent_of(&second)).await && is_live(&in_worktree).await);
    assert_eq!(listed(), ["Second", "Main"]);
    assert!(store::session_get(&st.db.lock(), &first.id).is_ok(), "a closed session stays in History");

    // Refused: the worktree has a file that is not committed.
    let setup = hcc.list(&[("herdsman.folder", &first.work_dir), ("herdsman.setup", "1")], true).await.unwrap().remove(0).address;
    assert!(is_live(&setup).await);
    std::fs::write(worktree.join("ready"), "").unwrap();
    let error = commands::close_session(&st, &second.id, delete(false)).await.unwrap_err();
    assert_eq!(error.code, "dirty_confirm_required");
    assert!(is_live(&agent_of(&second)).await && is_live(&in_worktree).await && worktree.join("ready").exists());

    // Git refuses to remove a locked worktree, but the session is closed all the same.
    git(&repo, &["worktree", "lock", worktree.to_str().unwrap()]);
    let reason = commands::close_session(&st, &second.id, delete(true)).await.unwrap();
    assert!(reason.is_some_and(|reason| reason.contains("lock")));
    assert_eq!(listed(), ["Main"]);
    assert!(!is_live(&agent_of(&second)).await && !is_live(&in_worktree).await && worktree.join("ready").exists());
    assert!(!is_live(&setup).await, "the setup ends with the terminals of the worktree");

    git(&repo, &["worktree", "unlock", worktree.to_str().unwrap()]);
    let third = create(existing(), "Third").await.unwrap();
    assert_eq!(commands::close_session(&st, &third.id, delete(true)).await.unwrap(), None);
    assert!(!worktree.exists());
    assert_eq!(git(&repo, &["worktree", "list"]).lines().count(), 1);
    assert!(!git(&repo, &["branch", "--list", "feature/login"]).is_empty());

    commands::close_session(&st, &main.id, Default::default()).await.unwrap();
    assert!(is_live(&in_project).await, "the terminals of the project folder keep running");
    hcc.kill(&in_project).await.unwrap();
    for address in [in_project, agent_of(&first), agent_of(&second), agent_of(&third), agent_of(&main)] {
        hcc.rm(&address).await.unwrap();
    }
}

/// A start that fails leaves nothing, and a session answers as soon as it is created.
#[tokio::test]
async fn new_session_answers_at_once_or_leaves_nothing() {
    let tmp = tempfile::Builder::new().prefix("hsn-").tempdir_in("/tmp").unwrap();
    let root = tmp.path().canonicalize().unwrap();
    let repo = make_repo(&root);
    let (Some(hc_bin), Some(node)) = (hc::find_hc(), node()) else {
        eprintln!("skipped: hc or node unavailable");
        return;
    };
    let silent = root.join("silent.mjs");
    std::fs::write(&silent, r#"
import { mkdirSync } from 'node:fs';
const value = (name) => process.argv[process.argv.indexOf(name) + 1];
mkdirSync(`${value('--data-dir')}/sessions/${value('--session')}`, { recursive: true });
setInterval(() => {}, 1000);
"#).unwrap();
    let broken_dir = root.join("broken");
    let broken = Arc::new(AppState::new(
        Box::new(|_, _| {}), store::open_memory().unwrap(), broken_dir.clone(),
        Some(hc::Hc { bin: hc_bin }), Some(node), silent,
    ));
    let project = store::project_add(&broken.db.lock(), "demo", repo.to_str().unwrap()).unwrap();
    let place = commands::Place::NewBranch { branch: "feature/login".into(), base_branch: None };
    let error = commands::create_session(&broken, &project.id, place, "echo", Some("ask"), None, None).await.unwrap_err();
    assert_eq!(error.code, "sidecar_unreachable");
    assert!(store::session_all(&broken.db.lock()).unwrap().is_empty());
    assert_eq!(std::fs::read_dir(broken_dir.join("sessions")).unwrap().count(), 0);
    let left = broken.hc().unwrap().list(&[("herdsman.project", &project.id)], true).await.unwrap();
    assert!(left.is_empty(), "{left:?}");
    assert_eq!(git(&repo, &["worktree", "list"]).lines().count(), 1);
    let worktree = root.join(".herdsman-worktrees/repo/feature-login");
    assert!(!worktree.exists());
    assert!(git(&repo, &["branch", "--list", "feature/login"]).is_empty());

    let data_dir = root.join("data");
    std::fs::create_dir_all(data_dir.join("sock")).unwrap();
    let env = make_state(&data_dir, store::open_memory().unwrap()).unwrap();
    let st = env.st;
    let project = store::project_add(&st.db.lock(), "demo", repo.to_str().unwrap()).unwrap();
    st.db.lock().execute("INSERT INTO project_actions VALUES ('setup', ?1, 'Setup', 'printf ready > marker', 1, 1)", [&project.id]).unwrap();
    git(&repo, &["branch", "feature/login"]);
    let place = commands::Place::Branch { branch: "feature/login".into() };
    let session = commands::create_session(&st, &project.id, place, "echo", Some("ask"), Some(" Login "), None).await.unwrap();
    let models = agent::command(&st, &session.id, json!({"cmd": "list_models"})).await.unwrap();
    assert!(!models["models"].as_array().unwrap().is_empty());
    assert_eq!(session.title.as_deref(), Some("Login"));
    assert!(session.listed && session.hc_terminal.is_some());
    assert_eq!((session.work_dir.as_str(), session.branch.as_deref()), (worktree.to_str().unwrap(), Some("feature/login")));
    tokio::time::timeout(Duration::from_secs(5), async {
        while std::fs::read_to_string(worktree.join("marker")).unwrap_or_default() != "ready" {
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
    }).await.expect("the setup runs in the new worktree");
    commands::close_session(&st, &session.id, Default::default()).await.unwrap();
    st.hc().unwrap().rm(session.hc_terminal.as_deref().unwrap()).await.unwrap();
}

#[tokio::test]
async fn a_session_whose_worktree_was_deleted_resumes_in_it() {
    let tmp = tempfile::Builder::new().prefix("hsd-").tempdir_in("/tmp").unwrap();
    let root = tmp.path().canonicalize().unwrap();
    let repo = make_repo(&root);
    let data_dir = root.join("data");
    std::fs::create_dir_all(data_dir.join("sock")).unwrap();
    let Some(env) = make_state(&data_dir, store::open_memory().unwrap()) else {
        eprintln!("skipped: hc or node unavailable");
        return;
    };
    let st = env.st;
    let project = store::project_add(&st.db.lock(), "demo", repo.to_str().unwrap()).unwrap();
    st.db.lock().execute("INSERT INTO project_actions VALUES ('setup', ?1, 'Setup', 'printf x >> marker', 1, 1)", [&project.id]).unwrap();
    let place = commands::Place::NewBranch { branch: "feature/login".into(), base_branch: None };
    let session = commands::create_session(&st, &project.id, place, "echo", Some("ask"), Some("Login"), None).await.unwrap();
    let worktree = PathBuf::from(&session.work_dir);
    let marker = || async {
        tokio::time::timeout(Duration::from_secs(5), async {
            while std::fs::read_to_string(worktree.join("marker")).unwrap_or_default() != "x" {
                tokio::time::sleep(Duration::from_millis(50)).await;
            }
        }).await.expect("the setup runs in the worktree");
    };
    marker().await;
    // The agent went on with another branch.
    git(&worktree, &["switch", "-c", "feature/signup"]);
    let options = commands::CloseOptions { delete_worktree: true, confirm_dirty: true, ..Default::default() };
    assert_eq!(commands::close_session(&st, &session.id, options).await.unwrap(), None);
    assert!(!worktree.exists());

    let resumed = commands::resume_session(&st, &session.id).await.unwrap();
    assert!(resumed.listed && resumed.worktree && !resumed.folder_missing);
    assert_eq!((resumed.work_dir.as_str(), resumed.branch.as_deref()), (session.work_dir.as_str(), Some("feature/signup")));
    assert_eq!(git(&worktree, &["branch", "--show-current"]).trim(), "feature/signup");
    marker().await;
    let first = resumed.hc_terminal.unwrap();
    assert_eq!(st.hc().unwrap().get(&first).await.unwrap().cwd, session.work_dir);

    // Deleted outside the app while the agent is there, on a branch that only Git knows.
    git(&worktree, &["switch", "-c", "feature/reset"]);
    std::fs::remove_dir_all(&worktree).unwrap();
    let resumed = commands::resume_session(&st, &session.id).await.unwrap();
    assert_eq!((resumed.folder_missing, resumed.branch.as_deref()), (false, Some("feature/reset")));
    assert_eq!(git(&worktree, &["branch", "--show-current"]).trim(), "feature/reset");
    let terminal = resumed.hc_terminal.unwrap();
    assert_ne!(terminal, first);
    commands::close_session(&st, &session.id, Default::default()).await.unwrap();
    for address in [terminal, session.hc_terminal.unwrap()] {
        let _ = st.hc().unwrap().rm(&address).await;
    }
}

#[tokio::test]
async fn a_session_whose_worktree_is_gone_resumes_in_the_project_folder() {
    let tmp = tempfile::Builder::new().prefix("hsr-").tempdir_in("/tmp").unwrap();
    let data_dir = tmp.path().to_path_buf();
    let Some(env) = make_state(&data_dir, store::open_memory().unwrap()) else {
        eprintln!("skipped: hc or node unavailable");
        return;
    };
    let st = env.st;
    let work = tempfile::tempdir().unwrap();
    let work = work.path().canonicalize().unwrap();
    let worktree = work.join("worktree");
    std::fs::create_dir(&worktree).unwrap();
    let (project, session) = {
        let db = st.db.lock();
        let project = store::project_add(&db, "demo", work.to_str().unwrap()).unwrap();
        let folder = store::Folder {
            project_id: project.id.clone(), work_dir: worktree.to_str().unwrap().into(),
            worktree: true, branch: Some("feature/login".into()),
        };
        (project, store::session_insert(&db, &folder, "echo", "ask", Some("Login")).unwrap())
    };
    let old = agent::spawn_new_sidecar(&st, &session).await.unwrap();
    agent::command(&st, &session.id, json!({"cmd": "prompt", "text": "hi"})).await.unwrap();
    let end = wait_for(&data_dir, &session.id, |event| event["type"] == "turn_end", 10).await;
    commands::close_session(&st, &session.id, Default::default()).await.unwrap();
    std::fs::remove_dir(&worktree).unwrap();
    store::session_set_listed(&st.db.lock(), &session.id, false).unwrap();
    agent::open_saved_history(st.clone(), session.id.clone());
    assert!(store::session_list(&st.db.lock()).unwrap().is_empty(), "reading a closed session does not list it");

    let resumed = commands::resume_session(&st, &session.id).await.unwrap();
    assert_eq!(resumed.folder(), store::Folder::project(&project));
    assert!(resumed.listed && !resumed.folder_missing);
    assert_eq!(resumed.completed_at, end["ts"].as_i64(), "its place in the list stays");
    assert!(env.events.lock().iter().any(|(name, event)| name == "sessions:changed" && event["project_id"] == project.id.as_str()));
    let terminal = resumed.hc_terminal.unwrap();
    assert_ne!(terminal, old.address);
    assert_eq!(st.hc().unwrap().get(&terminal).await.unwrap().cwd, project.path);
    commands::close_session(&st, &session.id, Default::default()).await.unwrap();
    st.hc().unwrap().rm(&terminal).await.unwrap();
}

#[tokio::test]
async fn metadata_recovery_restarts_the_same_agent_session() {
    let tmp = tempfile::Builder::new().prefix("hsf-").tempdir_in("/tmp").unwrap();
    let data_dir = tmp.path().to_path_buf();
    let Some(env) = make_state(&data_dir, store::open(&data_dir.join("test.db")).unwrap()) else {
        eprintln!("skipped: hc or node unavailable");
        return;
    };
    let st = env.st;
    let work = tempfile::tempdir().unwrap();
    let session = {
        let db = st.db.lock();
        let project = store::project_add(&db, "recovery", work.path().to_str().unwrap()).unwrap();
        store::session_insert(&db, &store::Folder::project(&project), "echo", "ask", None).unwrap()
    };
    let hc = st.hc().unwrap();
    let first = agent::spawn_new_sidecar(&st, &session).await.unwrap();
    let original = wait_for(&data_dir, &session.id, |event| event["type"] == "engine_session", 10).await;
    hc.kill(&first.address).await.unwrap();
    let metadata = st.session_dir(&session.id).join("meta.json");
    std::fs::write(&metadata, b"{\"engine_session_id\":").unwrap();
    let resumed = agent::spawn_sidecar(&st, &session).await.unwrap();
    wait_for(&data_dir, &session.id, |event| {
        event["type"] == "session_notice" && event["message"].as_str().is_some_and(|message| message.contains("metadata was recovered"))
    }, 10).await;
    let recovered = wait_for(&data_dir, &session.id, |event| {
        event["type"] == "engine_session" && event["seq"].as_i64() > original["seq"].as_i64()
    }, 10).await;
    hc.kill(&resumed.address).await.unwrap();
    assert_eq!(recovered["engine_session_id"], original["engine_session_id"]);
    let saved: Value = serde_json::from_slice(&std::fs::read(&metadata).unwrap()).unwrap();
    assert_eq!(saved["engine_session_id"], original["engine_session_id"]);
}

/// The conversation as a view that stays open gets it.
fn viewed(env: &Env, sid: &str) -> Vec<Value> {
    env.events.lock().iter()
        .filter(|(name, payload)| name == "session:events" && payload["session_id"] == sid)
        .flat_map(|(_, payload)| {
            assert_ne!(payload["closed"], true, "the view must go on with the next agent");
            payload["events"].as_array().cloned().unwrap()
        })
        .collect()
}

/// Sends a message and returns what the agent answers.
async fn say(env: &Env, sid: &str, text: &str) -> String {
    let before = read_log(&env.data_dir, sid).last().unwrap()["seq"].as_u64();
    agent::command(&env.st, sid, json!({"cmd": "prompt", "text": text})).await.unwrap();
    let after = |event: &Value, kind: &str| event["type"] == kind && event["seq"].as_u64() > before;
    let answer = wait_for(&env.data_dir, sid, |event| after(event, "assistant_message"), 10).await;
    wait_for(&env.data_dir, sid, |event| after(event, "turn_end"), 10).await;
    answer["blocks"][0]["text"].as_str().unwrap().to_owned()
}

/// The test CLI for an engine, which writes what it gets to `<engine>.mjs.log` in `dir`.
fn fake_cli(dir: &std::path::Path, engine: &str) -> PathBuf {
    let cli = dir.join(engine);
    let fixture = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join(format!("../sidecar/test/fixtures/fake-{engine}.mjs"));
    std::fs::copy(fixture, dir.join(format!("{engine}.mjs"))).unwrap();
    std::fs::write(&cli, format!("#!/bin/sh\nexec '{}' '{}.mjs' \"$@\"\n", node().unwrap().display(), cli.display())).unwrap();
    std::fs::set_permissions(&cli, std::os::unix::fs::PermissionsExt::from_mode(0o700)).unwrap();
    cli
}

/// What the backend hands over is what the sidecar applies.
#[tokio::test]
async fn sessions_and_questions_run_with_the_settings_of_their_provider() {
    let tmp = tempfile::Builder::new().prefix("hsq-").tempdir_in("/tmp").unwrap();
    let data_dir = tmp.path().canonicalize().unwrap();
    let Some(env) = make_state(&data_dir, store::open(&data_dir.join("test.db")).unwrap()) else {
        eprintln!("skipped: hc or node unavailable");
        return;
    };
    let st = &env.st;
    let (codex, home, dir) = (fake_cli(&data_dir, "codex"), data_dir.join("work"), data_dir.to_str().unwrap());
    let id = providers::add(&st.db.lock(), "codex", "Work", None, home.to_str()).unwrap().id;
    let change = json!({"binary": codex, "args": ["--test-argument"], "env": [{"name": "TEST_TOKEN", "value": "s3cr3t", "secret": true}]});
    providers::change(st, &id, change.as_object().unwrap().clone()).await.unwrap();

    assert_eq!(providers::probe(st, &id, dir, &["threads"], None).await.unwrap(), json!([]));
    assert_eq!(providers::probe(st, &id, dir, &["models"], None).await.unwrap()["models"], json!([]));
    assert_eq!(providers::probe(st, &id, dir, &["thread", "missing"], None).await.unwrap_err().code, "provider_failed");

    let project = store::project_add(&st.db.lock(), "demo", dir).unwrap();
    let session = store::session_insert(&st.db.lock(), &store::Folder::project(&project), &id, "ask", Some("Plum")).unwrap();
    agent::spawn_new_sidecar(st, &session).await.unwrap();
    let started = wait_for(&data_dir, &session.id, |event| event["type"] == "session_started", 10).await;
    assert_eq!((&started["engine"], &started["provider_id"]), (&json!("codex"), &json!(id)));
    say(&env, &session.id, "hi").await;
    let address = store::session_get(&st.db.lock(), &session.id).unwrap().hc_terminal.unwrap();
    let argv = st.hc().unwrap().get(&address).await.unwrap().argv;
    let file = st.session_dir(&session.id).join("provider-launch.json");
    assert!(argv.contains(&file.to_str().unwrap().to_owned()) && !argv.iter().any(|arg| arg.contains("s3cr3t")), "{argv:?}");
    assert!(!file.exists());
    commands::close_session(st, &session.id, Default::default()).await.unwrap();
    st.hc().unwrap().rm(&address).await.unwrap();

    let log = std::fs::read_to_string(data_dir.join("codex.mjs.log")).unwrap();
    let requests: Vec<Value> = log.lines().map(|line| serde_json::from_str(line).unwrap()).collect();
    for method in ["thread/list", "model/list", "thread/read", "turn/start"] {
        let request = requests.iter().find(|request| request["method"] == method).unwrap_or_else(|| panic!("no {method} in {log}"));
        assert_eq!((&request["env"]["CODEX_HOME"], &request["env"]["TEST_TOKEN"]), (&json!(home), &json!("s3cr3t")), "{method}");
        assert!(request["args"].as_array().unwrap().contains(&json!("--test-argument")), "{method}");
    }
}

#[tokio::test]
async fn the_cli_of_a_provider_signs_in_in_a_terminal_and_updates_itself() {
    let tmp = tempfile::Builder::new().prefix("hsu-").tempdir_in("/tmp").unwrap();
    let data_dir = tmp.path().canonicalize().unwrap();
    let Some(env) = make_state(&data_dir, store::open(&data_dir.join("test.db")).unwrap()) else {
        eprintln!("skipped: hc or node unavailable");
        return;
    };
    let st = env.st;
    let home = data_dir.join("personal");
    let id = providers::add(&st.db.lock(), "claude", "Personal", None, home.to_str()).unwrap().id;
    let change = json!({"binary": fake_cli(&data_dir, "claude")});
    providers::change(&st, &id, change.as_object().unwrap().clone()).await.unwrap();

    let hcc = st.hc().unwrap();
    let address = providers::sign_in(&st, &id).await.unwrap().address;
    tokio::time::timeout(Duration::from_secs(10), async {
        while hcc.get(&address).await.unwrap().state == "live" {
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
    }).await.expect("the test CLI ends by itself");
    // The terminal can break the path into lines.
    let output: String = hcc.read(&address, 50).await.unwrap().split_whitespace().collect();
    hcc.rm(&address).await.unwrap();
    assert!(output.contains(&format!("Signinginto{}", home.display())), "{output}");
    let left = std::fs::read_dir(&data_dir).unwrap().flatten().filter(|file| file.file_name().to_str().unwrap().starts_with("provider-launch"));
    assert_eq!(left.count(), 0, "the secrets are deleted at once");

    assert_eq!(providers::update(&st, &id).await.unwrap(), "Checking for updates");
    // Without the config folder of the provider, the test CLI looks for this file where it runs.
    std::fs::write(data_dir.join("update-fails"), "").unwrap();
    let error = providers::update(&st, &id).await.unwrap_err();
    assert_eq!(error.code, "provider_failed");
    assert!(error.message.contains("Could not find out how Claude Code was installed."), "{}", error.message);
}

#[tokio::test]
async fn a_session_goes_on_with_another_agent_and_returns() {
    let tmp = tempfile::Builder::new().prefix("hsa-").tempdir_in("/tmp").unwrap();
    let data_dir = tmp.path().canonicalize().unwrap();
    let Some(env) = make_state(&data_dir, store::open(&data_dir.join("test.db")).unwrap()) else {
        eprintln!("skipped: hc or node unavailable");
        return;
    };
    let st = env.st.clone();
    let hcc = st.hc().unwrap().clone();
    std::env::set_var("HERDSMAN_CODEX", fake_cli(&data_dir, "codex"));

    let work = tempfile::tempdir().unwrap();
    let project = store::project_add(&st.db.lock(), "switch", work.path().to_str().unwrap()).unwrap();
    let folder = store::Folder::project(&project);
    let session = store::session_insert(&st.db.lock(), &folder, "echo", "auto", Some("Plum")).unwrap();
    let id = session.id.as_str();
    agent::spawn_new_sidecar(&st, &session).await.unwrap();
    wait_for(&data_dir, id, |event| event["type"] == "session_started", 10).await;
    agent::open_view(st.clone(), id.to_owned());
    say(&env, id, "remember the word plum").await;
    let get = || store::session_get(&st.db.lock(), id).unwrap();
    let echo_thread = wait_for(&data_dir, id, |event| event["type"] == "engine_session", 10).await["engine_session_id"].clone();

    assert_eq!(commands::switch_agent(&st, id, "echo", None).await.unwrap_err().code, "same_agent");

    let there = commands::switch_agent(&st, id, "codex", Some("test-model")).await.unwrap();
    assert_eq!((there.engine.as_str(), there.status.as_str(), there.permission_mode.as_str()), ("codex", "idle", "accept_edits"));
    assert_eq!(json!(there.earlier_threads), json!([{"engine": "echo", "provider_id": "echo", "engine_session_id": echo_thread}]));
    assert_eq!(store::setting_get(&st.db.lock(), "codex_model_preference").unwrap().as_deref(), Some("test-model"));
    let answer = say(&env, id, "which word?").await;
    assert!(answer.contains("User: remember the word plum") && answer.ends_with("which word?"), "{answer}");
    let codex_thread = wait_for(&data_dir, id, |event| event["type"] == "engine_session" && event["model"] == "test-model", 10)
        .await["engine_session_id"].clone();

    let back = commands::switch_agent(&st, id, "echo", None).await.unwrap();
    assert_eq!((back.engine.as_str(), back.permission_mode.as_str()), ("echo", "auto"));
    assert_eq!(json!(back.engine_session_id), echo_thread);
    assert_eq!(json!(back.earlier_threads), json!([{"engine": "codex", "provider_id": "codex", "engine_session_id": codex_thread}]));
    assert!(say(&env, id, "go on").await.contains("User: which word?"));

    // Codex does not start, so the session keeps its agent.
    std::fs::write(data_dir.join("codex.mjs.broken"), "").unwrap();
    let error = commands::switch_agent(&st, id, "codex", None).await.unwrap_err();
    assert_eq!(error.code, "agent_switch_failed", "{error}");
    let kept = get();
    assert_eq!((kept.engine.as_str(), kept.status.as_str(), json!(kept.engine_session_id)), ("echo", "idle", echo_thread));
    say(&env, id, "still here?").await;
    std::fs::remove_file(data_dir.join("codex.mjs.broken")).unwrap();

    agent::command(&st, id, json!({"cmd": "prompt", "text": "slow answer"})).await.unwrap();
    assert_eq!(commands::switch_agent(&st, id, "codex", None).await.unwrap_err().code, "agent_busy");
    assert_eq!(hcc.get(&get().hc_terminal.unwrap()).await.unwrap().state, "live");
    agent::command(&st, id, json!({"cmd": "interrupt"})).await.unwrap();
    wait_for(&data_dir, id, |event| event["type"] == "turn_end" && event["interrupted"] == true, 10).await;

    let log = read_log(&data_dir, id);
    for _ in 0..50 {
        if viewed(&env, id).last().is_some_and(|event| event["seq"].as_u64() >= log.last().unwrap()["seq"].as_u64()) {
            break;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    let seqs: Vec<_> = viewed(&env, id).iter().filter_map(|event| event["seq"].as_u64()).collect();
    assert!(seqs.windows(2).all(|pair| pair[1] == pair[0] + 1), "{seqs:?}");
    assert_eq!(viewed(&env, id).iter().filter(|event| event["type"] == "agent_switched").count(),
        log.iter().filter(|event| event["type"] == "agent_switched").count());

    // The app ended after the change in the database, so the new agent starts with the next resume.
    let kept = get();
    agent::close_view(&st, id);
    hcc.kill(kept.hc_terminal.as_deref().unwrap()).await.unwrap();
    let last = read_log(&data_dir, id).last().unwrap()["seq"].as_i64().unwrap();
    store::session_switch_agent(&st.db.lock(), &kept, "codex", codex_thread.as_str(), None, last).unwrap();
    let resumed = commands::resume_session(&st, id).await.unwrap();
    assert_eq!((resumed.engine.as_str(), json!(resumed.engine_session_id)), ("codex", codex_thread));
    assert!(say(&env, id, "and now?").await.contains("User: still here?"));

    let live = agent::session_terminals(&st, &get()).await.unwrap().into_iter().filter(|terminal| terminal.state == "live").count();
    assert_eq!(live, 1);

    st.db.lock().execute(
        "INSERT INTO worker_dispatches (id, coordinator_session_id, request_id, worker_session_id, title, spec, engine, branch, state, created_at)
         VALUES ('worker', ?1, 'request', ?1, 'Task', 'Task', 'codex', 'task', 'running', 0)", [id],
    ).unwrap();
    assert_eq!(commands::switch_agent(&st, id, "echo", None).await.unwrap_err().code, "worker_agent");
    let address = get().hc_terminal.unwrap();
    commands::close_session(&st, id, Default::default()).await.unwrap();
    hcc.rm(&address).await.unwrap();
    assert_eq!(commands::switch_agent(&st, id, "echo", None).await.unwrap_err().code, "worker_agent");
    st.db.lock().execute("DELETE FROM worker_dispatches", []).unwrap();
    // An ended session goes on with the other agent, as after a resume.
    let ended = commands::switch_agent(&st, id, "echo", None).await.unwrap();
    assert_eq!((ended.engine.as_str(), ended.status.as_str(), ended.listed), ("echo", "idle", true));
    let address = get().hc_terminal.unwrap();
    assert_eq!(hcc.get(&address).await.unwrap().state, "live");
    commands::close_session(&st, id, Default::default()).await.unwrap();
    hcc.rm(&address).await.unwrap();
}

/// A Codex account with a folder of its own and its own copy of the test CLI, so that one can break alone.
async fn codex_account(st: &AppState, dir: &std::path::Path, name: &str) -> (String, PathBuf) {
    let own = dir.join(name);
    std::fs::create_dir_all(&own).unwrap();
    let id = providers::add(&st.db.lock(), "codex", name, None, own.join("home").to_str()).unwrap().id;
    let change = json!({"binary": fake_cli(&own, "codex")});
    providers::change(st, &id, change.as_object().unwrap().clone()).await.unwrap();
    (id, own)
}

/// The thread that the agent of a session named after `seq`.
async fn thread_after(data_dir: &PathBuf, sid: &str, seq: u64) -> Value {
    wait_for(data_dir, sid, |event| event["type"] == "engine_session" && event["seq"].as_u64() > Some(seq), 10).await["engine_session_id"].clone()
}

fn last_seq(data_dir: &PathBuf, sid: &str) -> u64 {
    read_log(data_dir, sid).last().unwrap()["seq"].as_u64().unwrap()
}

async fn close_and_remove(st: &Arc<AppState>, sid: &str) {
    let address = store::session_get(&st.db.lock(), sid).unwrap().hc_terminal.unwrap();
    commands::close_session(st, sid, Default::default()).await.unwrap();
    st.hc().unwrap().rm(&address).await.unwrap();
}

/// A Keychain that only gives a value while the agent of the session runs, which tells whether a read came before a switch stopped it.
#[derive(Default)]
struct AnsweredWhileRunning(secrets::MemorySecrets, Mutex<Option<PathBuf>>);

impl secrets::SecretStore for AnsweredWhileRunning {
    fn get(&self, account: &str) -> AppResult<Option<String>> {
        match self.1.lock().as_ref() {
            Some(socket) if std::os::unix::net::UnixStream::connect(socket).is_err() => {
                Err(AppError::new("keychain", "The user did not answer."))
            }
            _ => self.0.get(account),
        }
    }

    fn set(&self, account: &str, value: &str) -> AppResult<()> {
        self.0.set(account, value)
    }

    fn delete(&self, account: &str) -> AppResult<()> {
        self.0.delete(account)
    }
}

#[tokio::test]
async fn a_session_goes_between_two_accounts_of_one_agent() {
    let tmp = tempfile::Builder::new().prefix("hsb-").tempdir_in("/tmp").unwrap();
    let data_dir = tmp.path().canonicalize().unwrap();
    let keychain = Arc::new(AnsweredWhileRunning::default());
    let Some(env) = make_state_with(&data_dir, store::open(&data_dir.join("test.db")).unwrap(), keychain.clone()) else {
        eprintln!("skipped: hc or node unavailable");
        return;
    };
    let st = env.st.clone();
    let hcc = st.hc().unwrap().clone();
    let ((a, _), (b, b_dir)) = (codex_account(&st, &data_dir, "A").await, codex_account(&st, &data_dir, "B").await);
    let secret = json!({"env": [{"name": "TEST_TOKEN", "value": "s3cr3t", "secret": true}]});
    providers::change(&st, &a, secret.as_object().unwrap().clone()).await.unwrap();
    let work = tempfile::tempdir().unwrap();
    let project = store::project_add(&st.db.lock(), "accounts", work.path().to_str().unwrap()).unwrap();
    let session = store::session_insert(&st.db.lock(), &store::Folder::project(&project), &a, "auto", Some("Plum")).unwrap();
    let id = session.id.as_str();
    let get = || store::session_get(&st.db.lock(), id).unwrap();
    agent::spawn_new_sidecar(&st, &session).await.unwrap();
    wait_for(&data_dir, id, |event| event["type"] == "session_started", 10).await;
    say(&env, id, "remember the word plum").await;
    let first = thread_after(&data_dir, id, 0).await;
    assert_eq!(commands::switch_agent(&st, id, &a, None).await.unwrap_err().code, "same_agent");

    // There and back: the record moves, and each account goes on in its own thread.
    let seq = last_seq(&data_dir, id);
    store::setting_set(&st.db.lock(), &format!("{b}_reasoning_effort_preference"), "high").unwrap();
    let there = commands::switch_agent(&st, id, &b, None).await.unwrap();
    let kept = store::preference(&st.db.lock(), &project.id, &b, "reasoning_effort").unwrap();
    assert_eq!((there.reasoning_effort, kept), (None, None), "the effort goes along, and the project keeps it");
    assert_eq!((there.provider_id.as_str(), there.engine.as_str(), there.status.as_str()), (b.as_str(), "codex", "idle"));
    assert_eq!(there.permission_mode, "auto", "the mode is mapped only between kinds");
    assert_eq!(json!(there.earlier_threads), json!([{"engine": "codex", "provider_id": a, "engine_session_id": first}]));
    let answer = say(&env, id, "which word?").await;
    assert!(answer.contains("User: remember the word plum") && answer.ends_with("which word?"), "{answer}");
    let second = thread_after(&data_dir, id, seq).await;
    assert_ne!(second, first);
    let back = commands::switch_agent(&st, id, &a, None).await.unwrap();
    assert_eq!((back.provider_id.as_str(), json!(back.engine_session_id)), (a.as_str(), first.clone()));
    assert_eq!(json!(back.earlier_threads), json!([{"engine": "codex", "provider_id": b, "engine_session_id": second}]));
    assert!(say(&env, id, "go on").await.contains("User: which word?"));

    // B does not start, so the session keeps A, whose secret this run of the app has not read yet.
    std::fs::write(b_dir.join("codex.mjs.broken"), "").unwrap();
    st.provider_secrets.lock().clear();
    *keychain.1.lock() = Some(st.sock_path(id));
    let error = commands::switch_agent(&st, id, &b, None).await.unwrap_err();
    assert_eq!(error.code, "agent_switch_failed", "{error}");
    *keychain.1.lock() = None;
    let kept = get();
    assert_eq!((kept.provider_id.as_str(), kept.status.as_str(), json!(kept.engine_session_id)), (a.as_str(), "idle", first.clone()));
    say(&env, id, "still here?").await;
    std::fs::remove_file(b_dir.join("codex.mjs.broken")).unwrap();

    // Nobody is signed in to B, and nothing stops or is made for it.
    let signed_out = b_dir.join("home/account.json");
    std::fs::write(&signed_out, r#"{"account":null,"requiresOpenaiAuth":true}"#).unwrap();
    let error = commands::switch_agent(&st, id, &b, None).await.unwrap_err();
    assert_eq!((error.code.as_str(), error.message.as_str()), ("provider_signed_out", "B is not signed in. Sign in under Settings → Providers."));
    assert_eq!(hcc.get(&get().hc_terminal.unwrap()).await.unwrap().state, "live");
    let error = commands::create_session(&st, &project.id, commands::Place::Project, &b, None, None, None).await.unwrap_err();
    assert_eq!(error.code, "provider_signed_out");
    assert_eq!(store::session_all(&st.db.lock()).unwrap().len(), 1);
    std::fs::remove_file(&signed_out).unwrap();

    // A failed way back can leave the agent of another account running. It takes no message, and a resume replaces it.
    let kept = get();
    let metadata = std::fs::read(st.session_dir(id).join("meta.json")).unwrap();
    hcc.kill(kept.hc_terminal.as_deref().unwrap()).await.unwrap();
    let seq = last_seq(&data_dir, id);
    let other = store::session_switch_agent(&st.db.lock(), &kept, &b, None, None, seq as i64).unwrap();
    agent::spawn_sidecar(&st, &other).await.unwrap();
    wait_for(&data_dir, id, |event| event["type"] == "session_started" && event["seq"].as_u64() > Some(seq), 10).await;
    store::session_undo_switch(&st.db.lock(), &kept, &b, seq as i64).unwrap();
    std::fs::write(st.session_dir(id).join("meta.json"), metadata).unwrap();
    let error = agent::command(&st, id, json!({"cmd": "prompt", "text": "who are you?"})).await.unwrap_err();
    assert_eq!(error.code, "provider_other", "{error}");
    let resumed = commands::resume_session(&st, id).await.unwrap();
    assert_eq!((resumed.provider_id.as_str(), json!(resumed.engine_session_id)), (a.as_str(), first));
    let started = read_log(&data_dir, id).into_iter().rev().find(|event| event["type"] == "session_started").unwrap();
    assert_eq!(started["provider_id"], a.as_str());
    say(&env, id, "and now?").await;
    let live = || async { agent::session_terminals(&st, &get()).await.unwrap().iter().filter(|terminal| terminal.state == "live").count() };
    assert_eq!(live().await, 1);
    hcc.rm(kept.hc_terminal.as_deref().unwrap()).await.unwrap();

    // A switch replaces such an agent too.
    let kept = get();
    let metadata = std::fs::read(st.session_dir(id).join("meta.json")).unwrap();
    hcc.kill(kept.hc_terminal.as_deref().unwrap()).await.unwrap();
    let seq = last_seq(&data_dir, id);
    let other = store::session_switch_agent(&st.db.lock(), &kept, &b, None, None, seq as i64).unwrap();
    agent::spawn_sidecar(&st, &other).await.unwrap();
    wait_for(&data_dir, id, |event| event["type"] == "session_started" && event["seq"].as_u64() > Some(seq), 10).await;
    store::session_undo_switch(&st.db.lock(), &kept, &b, seq as i64).unwrap();
    std::fs::write(st.session_dir(id).join("meta.json"), metadata).unwrap();
    let echo = commands::switch_agent(&st, id, "echo", None).await.unwrap();
    assert_eq!((echo.provider_id.as_str(), live().await), ("echo", 1));
    hcc.rm(kept.hc_terminal.as_deref().unwrap()).await.unwrap();

    // The agent of a removed account goes on until the session leaves it, and it cannot come back.
    commands::switch_agent(&st, id, &a, None).await.unwrap();
    providers::remove(&st, &a).await.unwrap();
    std::fs::write(b_dir.join("codex.mjs.broken"), "").unwrap();
    let error = commands::switch_agent(&st, id, &b, None).await.unwrap_err();
    assert_eq!(error.code, "agent_switch_failed", "{error}");
    assert!(error.message.starts_with("The agent did not start. Go on with a model of another provider."), "{error}");
    assert_eq!((get().provider_id.as_str(), live().await), (a.as_str(), 0));
    close_and_remove(&st, id).await;
}

#[tokio::test]
async fn an_agent_of_an_earlier_version_asks_for_a_restart() {
    use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
    let tmp = tempfile::Builder::new().prefix("hsa-").tempdir_in("/tmp").unwrap();
    let data_dir = tmp.path().to_path_buf();
    let Some(env) = make_state(&data_dir, store::open(&data_dir.join("test.db")).unwrap()) else {
        eprintln!("skipped: hc or node unavailable");
        return;
    };
    let st = env.st;
    let session = {
        let db = st.db.lock();
        let project = store::project_add(&db, "old", data_dir.to_str().unwrap()).unwrap();
        store::session_insert(&db, &store::Folder::project(&project), "claude", "ask", None).unwrap()
    };
    let labels = [("herdsman.app", "1".into()), ("herdsman.kind", "session".into()), ("herdsman.session", session.id.clone())];
    let terminal = st.hc().unwrap().run(&["sleep".into(), "60".into()], &session.work_dir, &labels).await.unwrap();
    let socket = st.sock_path(&session.id);
    std::fs::create_dir_all(socket.parent().unwrap()).unwrap();
    let listener = tokio::net::UnixListener::bind(socket).unwrap();
    let id = session.id.clone();
    let agent = tokio::spawn(async move {
        while let Ok((stream, _)) = listener.accept().await {
            let (read, mut write) = stream.into_split();
            let mut commands = BufReader::new(read).lines();
            while let Ok(Some(command)) = commands.next_line().await {
                let command: Value = serde_json::from_str(&command).unwrap();
                let reply = if command["cmd"] == "hello" {
                    json!({"type": "hello", "proto": command["proto"], "req": 0, "last_seq": 0, "session_id": id})
                } else {
                    json!({"type": "error", "req": command["req"], "code": "unknown_command", "message": "unknown command"})
                };
                write.write_all(format!("{reply}\n").as_bytes()).await.unwrap();
            }
        }
    });
    let error = commands::switch_agent(&st, &session.id, "echo", None).await.unwrap_err();
    assert_eq!((error.code.as_str(), error.message.as_str()), ("unsupported", "Restart the agent session before you change the agent."));
    assert_eq!(st.hc().unwrap().get(&terminal.address).await.unwrap().state, "live");
    assert_eq!(store::session_get(&st.db.lock(), &session.id).unwrap().engine, "claude");
    agent.abort();
    st.hc().unwrap().kill(&terminal.address).await.unwrap();
    st.hc().unwrap().rm(&terminal.address).await.unwrap();
}

#[tokio::test]
async fn a_session_whose_agent_has_ended_goes_on_with_another_account() {
    let tmp = tempfile::Builder::new().prefix("hse-").tempdir_in("/tmp").unwrap();
    let data_dir = tmp.path().canonicalize().unwrap();
    let Some(env) = make_state(&data_dir, store::open(&data_dir.join("test.db")).unwrap()) else {
        eprintln!("skipped: hc or node unavailable");
        return;
    };
    let st = env.st.clone();
    let ((a, a_dir), (b, _)) = (codex_account(&st, &data_dir, "A").await, codex_account(&st, &data_dir, "B").await);
    let work = tempfile::tempdir().unwrap();
    let project = store::project_add(&st.db.lock(), "ended", work.path().to_str().unwrap()).unwrap();
    let session = store::session_insert(&st.db.lock(), &store::Folder::project(&project), &a, "auto", Some("Plum")).unwrap();
    let id = session.id.as_str();
    let get = || store::session_get(&st.db.lock(), id).unwrap();
    let live = || async { agent::session_terminals(&st, &get()).await.unwrap().iter().filter(|terminal| terminal.state == "live").count() };
    agent::spawn_new_sidecar(&st, &session).await.unwrap();
    wait_for(&data_dir, id, |event| event["type"] == "session_started", 10).await;
    say(&env, id, "remember the word plum").await;
    let first = thread_after(&data_dir, id, 0).await;
    close_and_remove(&st, id).await;
    assert!(!get().listed);

    // It is listed again with the new agent, as after a resume.
    let told = env.events.lock().len();
    let there = commands::switch_agent(&st, id, &b, None).await.unwrap();
    assert_eq!((there.provider_id.as_str(), there.status.as_str(), there.listed), (b.as_str(), "idle", true));
    assert!(env.events.lock()[told..].iter().any(|(name, event)| name == "status:changed" && event["session_id"] == id && event["state"] == "idle"));
    assert!(say(&env, id, "which word?").await.contains("User: remember the word plum"));
    close_and_remove(&st, id).await;

    // A does not start, so the database and the metadata are put back and the session stays ended.
    let meta_path = st.session_dir(id).join("meta.json");
    let stored = || serde_json::from_slice::<Value>(&std::fs::read(&meta_path).unwrap()).unwrap();
    let metadata = stored();
    // The queue is put back as it was too, because the agent that did not start has already rewritten it.
    let queue_path = st.session_dir(id).join("prompt-queue.json");
    let earlier_queue = std::fs::read(&queue_path).ok();
    let queue = json!({"entries": [{"id": "q1", "text": "two", "attachments": [], "state": "queued", "source": "user", "effort": "max"}],
        "seen": [], "reason": "Stopped by you.", "engine": "codex"}).to_string();
    std::fs::write(&queue_path, &queue).unwrap();
    std::fs::write(a_dir.join("codex.mjs.broken"), "").unwrap();
    let error = commands::switch_agent(&st, id, &a, None).await.unwrap_err();
    assert_eq!(error.code, "agent_switch_failed", "{error}");
    assert_eq!((get().provider_id.as_str(), live().await), (b.as_str(), 0));
    assert_eq!(stored(), metadata);
    assert_eq!(std::fs::read_to_string(&queue_path).unwrap(), queue);
    match earlier_queue {
        Some(bytes) => std::fs::write(&queue_path, bytes).unwrap(),
        None => std::fs::remove_file(&queue_path).unwrap(),
    }
    std::fs::remove_file(a_dir.join("codex.mjs.broken")).unwrap();

    // An edit that B has not finished keeps the session with B, unless B was removed.
    let mut unfinished = metadata;
    unfinished["pending_codex_rewind"] = json!({"before_seq": 1, "edit_id": "edit", "turn_id": "turn-1"});
    std::fs::write(&meta_path, unfinished.to_string()).unwrap();
    assert_eq!(commands::switch_agent(&st, id, &a, None).await.unwrap_err().code, "edit_unfinished");
    assert_eq!(get().provider_id, b);
    providers::remove(&st, &b).await.unwrap();
    assert_eq!(commands::resume_session(&st, id).await.unwrap_err().code, "provider_removed");
    assert_eq!(commands::switch_agent(&st, id, &b, None).await.unwrap_err().code, "provider_removed");
    let back = commands::switch_agent(&st, id, &a, None).await.unwrap();
    assert_eq!((back.provider_id.as_str(), json!(back.engine_session_id)), (a.as_str(), first));
    assert!(say(&env, id, "go on").await.contains("User: which word?"));
    close_and_remove(&st, id).await;
}

#[tokio::test]
async fn workers_imports_and_forks_go_on_with_another_account() {
    let tmp = tempfile::Builder::new().prefix("hsw-").tempdir_in("/tmp").unwrap();
    let data_dir = tmp.path().canonicalize().unwrap();
    let Some(env) = make_state(&data_dir, store::open(&data_dir.join("test.db")).unwrap()) else {
        eprintln!("skipped: hc or node unavailable");
        return;
    };
    let st = env.st.clone();
    let ((a, _), (b, _)) = (codex_account(&st, &data_dir, "A").await, codex_account(&st, &data_dir, "B").await);
    let work = tempfile::tempdir().unwrap();
    let project = store::project_add(&st.db.lock(), "workers", work.path().to_str().unwrap()).unwrap();
    let folder = store::Folder::project(&project);

    // A worker keeps its provider until that was removed and its agent has ended.
    let worker = store::session_insert(&st.db.lock(), &folder, &b, "auto", Some("Task")).unwrap();
    st.db.lock().execute(
        "INSERT INTO worker_dispatches (id, coordinator_session_id, request_id, worker_session_id, title, spec, engine, branch, state, created_at)
         VALUES ('worker', ?1, 'request', ?1, 'Task', 'Task', 'codex', 'task', 'running', 0)", [&worker.id],
    ).unwrap();
    agent::spawn_new_sidecar(&st, &worker).await.unwrap();
    wait_for(&data_dir, &worker.id, |event| event["type"] == "session_started", 10).await;
    assert_eq!(commands::switch_agent(&st, &worker.id, &a, None).await.unwrap_err().code, "worker_agent");
    providers::remove(&st, &b).await.unwrap();
    assert_eq!(commands::switch_agent(&st, &worker.id, &a, None).await.unwrap_err().code, "worker_agent");
    close_and_remove(&st, &worker.id).await;
    let moved = commands::switch_agent(&st, &worker.id, &a, None).await.unwrap();
    assert_eq!((moved.provider_id.as_str(), moved.status.as_str()), (a.as_str(), "idle"));
    close_and_remove(&st, &worker.id).await;

    // A conversation from History and a fork name no agent until they run.
    let thread = "01234567-89ab-cdef-0123-456789abcdef";
    for metadata in [json!({"engine_session_id": thread}), json!({"engine_session_id": thread, "model": null, "permission_mode": "ask"})] {
        let session = store::session_insert(&st.db.lock(), &folder, "claude", "ask", Some("Imported")).unwrap();
        let id = session.id.as_str();
        store::session_set_field(&st.db.lock(), id, "engine_session_id", Some(thread)).unwrap();
        let dir = st.session_dir(id);
        std::fs::create_dir_all(&dir).unwrap();
        let log = [
            json!({"type": "user_message", "text": "remember the word plum", "source": "app", "seq": 1, "ts": 1}),
            json!({"type": "assistant_message", "message_id": "reply", "blocks": [{"kind": "text", "text": "Noted."}], "seq": 2, "ts": 2}),
        ];
        std::fs::write(dir.join("events.ndjson"), log.map(|event| format!("{event}\n")).concat()).unwrap();
        std::fs::write(dir.join("meta.json"), metadata.to_string()).unwrap();

        let switched = commands::switch_agent(&st, id, &a, None).await.unwrap();
        assert_eq!(json!(switched.earlier_threads), json!([{"engine": "claude", "provider_id": "claude", "engine_session_id": thread}]));
        let note = wait_for(&data_dir, id, |event| event["type"] == "agent_switched", 10).await;
        assert_eq!((&note["from_provider_id"], &note["to_provider_id"]), (&json!("claude"), &json!(a)));
        let stored: Value = serde_json::from_slice(&std::fs::read(dir.join("meta.json")).unwrap()).unwrap();
        assert_eq!((&stored["provider_id"], &stored["previous"]), (&json!(a), &json!({"engine": "claude", "provider_id": "claude"})));
        assert!(say(&env, id, "which word?").await.contains("User: remember the word plum"));
        close_and_remove(&st, id).await;
    }
}

#[tokio::test]
async fn a_side_chat_answers_from_a_copy_while_its_session_works_and_ends_with_it() {
    let tmp = tempfile::Builder::new().prefix("hsd-").tempdir_in("/tmp").unwrap();
    let data_dir = tmp.path().canonicalize().unwrap();
    let Some(env) = make_state(&data_dir, store::open(&data_dir.join("test.db")).unwrap()) else {
        eprintln!("skipped: hc or node unavailable");
        return;
    };
    let st = env.st.clone();
    let home = data_dir.join("personal");
    let account = providers::add(&st.db.lock(), "claude", "Personal", None, home.to_str()).unwrap().id;
    let change = json!({"binary": fake_cli(&data_dir, "claude")});
    providers::change(&st, &account, change.as_object().unwrap().clone()).await.unwrap();
    let work = tempfile::tempdir().unwrap();
    let project = store::project_add(&st.db.lock(), "beside", work.path().to_str().unwrap()).unwrap();
    let session = store::session_insert(&st.db.lock(), &store::Folder::project(&project), &account, "ask", Some("Plum")).unwrap();
    let id = session.id.as_str();

    // Its conversation, as Claude Code stores it.
    let thread = "01234567-89ab-cdef-0123-456789abcdef";
    let transcripts = home.join("projects").join(session.work_dir.replace(|c: char| !c.is_ascii_alphanumeric(), "-"));
    std::fs::create_dir_all(&transcripts).unwrap();
    std::fs::write(transcripts.join(format!("{thread}.jsonl")), format!("{}\n", json!({
        "uuid": "00000000-0000-4000-8000-000000000001", "parentUuid": null, "type": "user", "sessionId": thread, "cwd": session.work_dir,
        "timestamp": "2026-01-02T03:04:05.000Z", "message": {"role": "user", "content": "remember the word plum"},
    }))).unwrap();
    std::fs::create_dir_all(st.session_dir(id)).unwrap();
    std::fs::write(st.session_dir(id).join("meta.json"), json!({"engine_session_id": thread, "permission_mode": "accept_edits"}).to_string()).unwrap();
    let session = commands::resume_session(&st, id).await.unwrap();
    agent::command(&st, id, json!({"cmd": "prompt", "text": "hold"})).await.unwrap();
    wait_for(&data_dir, id, |event| event["type"] == "status" && event["state"] == "working", 10).await;

    let chat = commands::open_side_chat(&st, id).await.unwrap();
    assert_eq!((chat.side_of.as_deref(), chat.asleep, chat.permission_mode.as_str(), chat.work_dir.as_str()), (Some(id), true, "accept_edits", session.work_dir.as_str()));
    let copy = chat.engine_session_id.clone().unwrap();
    assert!(copy != thread && transcripts.join(format!("{copy}.jsonl")).is_file());
    let woken = commands::resume_session(&st, &chat.id).await.unwrap();
    let got = say(&env, &chat.id, "which word?").await;
    assert!(got.starts_with("GOT <system-reminder>\nFrom here on you are in a side chat") && got.ends_with("\n\nwhich word?"), "{got}");
    // As the app does with the first message.
    store::session_set_title(&st.db.lock(), &chat.id, "which word?", true).unwrap();
    let calls = std::fs::read_to_string(data_dir.join("claude.mjs.log")).unwrap();
    assert!(calls.contains(&format!("--resume={copy}")), "{calls}");

    assert!(!read_log(&data_dir, id).iter().any(|event| event["type"] == "assistant_message"), "the session still works");
    std::fs::write(home.join("release"), "").unwrap();
    let answer = wait_for(&data_dir, id, |event| event["type"] == "assistant_message", 10).await;
    assert_eq!(answer["blocks"][0]["text"], "GOT hold");
    assert!(!read_log(&data_dir, id).iter().any(|event| event.to_string().contains("which word?")));

    commands::close_session(&st, id, Default::default()).await.unwrap();
    for (ended, address) in [(id, session.hc_terminal), (chat.id.as_str(), woken.hc_terminal)] {
        let hcc = st.hc().unwrap();
        assert_ne!(hcc.get(address.as_deref().unwrap()).await.unwrap().state, "live");
        hcc.rm(address.as_deref().unwrap()).await.unwrap();
        assert!(!store::session_get(&st.db.lock(), ended).unwrap().listed);
    }
}

#[tokio::test]
async fn a_codex_conversation_from_history_opens_with_the_account_that_has_it() {
    let tmp = tempfile::Builder::new().prefix("hsh-").tempdir_in("/tmp").unwrap();
    let data_dir = tmp.path().canonicalize().unwrap();
    let Some(env) = make_state(&data_dir, store::open(&data_dir.join("test.db")).unwrap()) else {
        eprintln!("skipped: hc or node unavailable");
        return;
    };
    let st = env.st.clone();
    let ((a, _), (b, b_dir)) = (codex_account(&st, &data_dir, "A").await, codex_account(&st, &data_dir, "B").await);
    let work = tempfile::tempdir().unwrap();
    let cwd = work.path().canonicalize().unwrap().to_str().unwrap().to_owned();
    // Only B has the thread.
    std::fs::create_dir_all(b_dir.join("home/test-threads")).unwrap();
    std::fs::write(b_dir.join("home/test-threads/thread-1"), "").unwrap();
    let open = |provider: &str| commands::open_codex(&st, "thread-1".into(), cwd.clone(), "Plum".into(), provider.into());

    assert_eq!(open(&a).await.unwrap_err().code, "provider_failed");
    assert!(store::session_all(&st.db.lock()).unwrap().is_empty());
    let opened = open(&b).await.unwrap();
    assert_eq!((opened.provider_id.as_str(), opened.engine_session_id.as_deref()), (b.as_str(), Some("thread-1")));
    let started = wait_for(&data_dir, &opened.id, |event| event["type"] == "session_started", 10).await;
    assert_eq!(started["provider_id"], json!(b));
    assert_eq!(open(&a).await.unwrap().id, opened.id, "a conversation is opened once");
    close_and_remove(&st, &opened.id).await;
}

#[tokio::test]
async fn an_idle_session_sleeps_unless_something_keeps_it_awake() {
    let tmp = tempfile::Builder::new().prefix("hsl-").tempdir_in("/tmp").unwrap();
    let root = tmp.path().canonicalize().unwrap();
    let repo = make_repo(&root);
    let data_dir = root.join("data");
    std::fs::create_dir_all(data_dir.join("sock")).unwrap();
    let Some(env) = make_state(&data_dir, store::open_memory().unwrap()) else {
        eprintln!("skipped: hc or node unavailable");
        return;
    };
    let st = env.st;
    let project = store::project_add(&st.db.lock(), "demo", repo.to_str().unwrap()).unwrap();
    let session = commands::create_session(&st, &project.id, commands::Place::Project, "echo", Some("ask"), Some("Sleep"), None).await.unwrap();
    let address = session.hc_terminal.clone().unwrap();
    let hcc = st.hc().unwrap().clone();
    let now = Duration::ZERO;

    assert!(session_sleep::sleep_idle(&st, Duration::from_secs(3600)).await.unwrap().is_empty(), "the log was just written");

    let child = std::process::Command::new(hc::find_hc().unwrap())
        .args(["run", "--json", "--bg", "--no-notify", "--parent", &address, "--", "/bin/sleep", "30"])
        .output().unwrap();
    let child: Value = serde_json::from_slice(&child.stdout).unwrap();
    assert!(session_sleep::sleep_idle(&st, now).await.unwrap().is_empty(), "a terminal of the agent runs");
    let _ = hcc.kill(child["address"].as_str().unwrap()).await;
    let _ = hcc.rm(child["address"].as_str().unwrap()).await;

    let coordinator = store::session_insert(&st.db.lock(), &store::Folder::project(&project), "echo", "ask", Some("Lead")).unwrap();
    st.db.lock().execute(
        "INSERT INTO worker_dispatches (id, coordinator_session_id, request_id, worker_session_id, title, spec, engine, branch, state, created_at)
         VALUES ('d1', ?1, 'r1', ?2, 'Task', 'Do it', 'claude', 'main', 'running', 0)",
        [&coordinator.id, &session.id],
    ).unwrap();
    assert!(session_sleep::sleep_idle(&st, now).await.unwrap().is_empty(), "the task of the worker has not ended");
    st.db.lock().execute("UPDATE worker_dispatches SET state = 'succeeded' WHERE id = 'd1'", []).unwrap();

    agent::command(&st, &session.id, json!({"cmd": "prompt", "text": "slow answer"})).await.unwrap();
    assert!(session_sleep::sleep_idle(&st, now).await.unwrap().is_empty(), "the sidecar refuses during a turn");
    wait_for(&data_dir, &session.id, |event| event["type"] == "turn_end", 15).await;

    assert_eq!(session_sleep::sleep_idle(&st, now).await.unwrap(), [session.id.clone()]);
    assert_ne!(hcc.get(&address).await.map(|terminal| terminal.state).unwrap_or_default(), "live");
    let stored = store::session_get(&st.db.lock(), &session.id).unwrap();
    assert!(stored.listed);
    assert_eq!(stored.status, "done");
    let last = read_log(&data_dir, &session.id).into_iter().rev().find(|event| event["type"] == "status").unwrap();
    assert_eq!((last["state"].as_str(), last["kind"].as_str()), (Some("done"), Some("asleep")));

    let asked = std::time::Instant::now();
    let error = agent::command(&st, &session.id, json!({"cmd": "list_background_tasks"})).await.unwrap_err();
    assert_eq!(error.code, "agent_asleep");
    assert!(asked.elapsed() < Duration::from_millis(500), "answered in {:?}", asked.elapsed());

    let (dir, id) = (&data_dir, &session.id);
    let turns = move |count: usize| async move {
        for _ in 0..100 {
            if read_log(dir, id).iter().filter(|event| event["type"] == "turn_end").count() == count {
                return;
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        panic!("{count} turns did not end");
    };
    // Waking shows each step of the start, in order.
    let steps = || env.events.lock().iter()
        .filter(|(name, payload)| name == "session:starting" && payload["id"] == session.id.as_str())
        .map(|(_, payload)| format!("{} {}", payload["step"].as_str().unwrap(), payload["state"].as_str().unwrap()))
        .collect::<Vec<_>>();
    env.events.lock().clear();
    let woken = commands::resume_session(&st, &session.id).await.unwrap();
    assert!(woken.listed && !woken.asleep);
    assert_eq!(woken.status, "idle");
    assert_eq!(steps(), ["terminal running", "terminal done", "agent running", "agent done", "engine running", "engine done"]);
    agent::command(&st, &session.id, json!({"cmd": "prompt", "text": "again"})).await.unwrap();
    wait_for(&data_dir, &session.id, |event| event["type"] == "user_message" && event["text"] == "again", 10).await;
    let log = read_log(&data_dir, &session.id);
    assert!(log.iter().any(|event| event["type"] == "user_message" && event["text"] == "slow answer"), "the earlier conversation is kept");
    turns(2).await;
    assert_eq!(session_sleep::sleep_idle(&st, now).await.unwrap(), [session.id.clone()]);

    // A message that comes after the agent went to sleep wakes it, and arrives once.
    commands::deliver(&st, &session.id, json!({"cmd": "prompt", "text": "late"})).await.unwrap();
    turns(3).await;
    let late = read_log(&data_dir, &session.id).into_iter().filter(|event| event["type"] == "user_message" && event["text"] == "late").count();
    assert_eq!(late, 1);
    let address = store::session_get(&st.db.lock(), &session.id).unwrap().hc_terminal.unwrap();
    assert_eq!(session_sleep::sleep_idle(&st, now).await.unwrap(), [session.id.clone()]);

    // With no folder to start in, the step that failed says why.
    std::fs::remove_dir_all(&repo).unwrap();
    env.events.lock().clear();
    let error = commands::resume_session(&st, &session.id).await.unwrap_err();
    assert_eq!(steps(), ["folder running", "folder failed"], "{}", error.message);
    let _ = hcc.rm(&address).await;
}
