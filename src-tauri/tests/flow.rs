//! Test tích hợp với hc thật + sidecar thật (engine echo, không gọi model).
//! Bỏ qua khi không có hc/node (CI không có hc).
use herdsman_lib::{agent, commands, hc, state::AppState, store};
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
    let hc_bin = hc::find_hc()?;
    let node = node()?;
    let events: Arc<Mutex<Vec<(String, Value)>>> = Arc::default();
    let ev2 = events.clone();
    let sidecar = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../sidecar/src/index.mjs").canonicalize().ok()?;
    let cursor = Mutex::new(std::collections::HashMap::<String, u64>::new());
    let st = Arc::new_cyclic(|state: &std::sync::Weak<AppState>| {
        let state = state.clone();
        AppState::new(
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
        )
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
    panic!("không thấy event mong đợi trong {secs}s");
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
