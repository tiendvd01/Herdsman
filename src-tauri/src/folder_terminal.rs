use crate::commands::files::file_root;
use crate::error::{AppError, AppResult};
use crate::hc::{Hc, Terminal};
use crate::state::AppState;
use crate::store::{self, Folder};
use parking_lot::Mutex;
use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtySize};
use serde::Deserialize;
use std::collections::HashMap;
use std::io::{Read, Write};
use std::sync::{mpsc, Arc};
use std::time::Duration;
use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::{AppHandle, Manager, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};

pub(crate) static LIFECYCLE: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

const FLOATING_LABELS: [(&str, &str); 2] = [
    ("herdsman.app", "1"),
    ("herdsman.kind", "floating-terminal"),
];

type St<'a> = State<'a, Arc<AppState>>;

struct Viewer {
    master: Box<dyn MasterPty + Send>,
    writer: Arc<Mutex<Box<dyn Write + Send>>>,
    child: Box<dyn Child + Send + Sync>,
}

impl Drop for Viewer {
    fn drop(&mut self) {
        if !matches!(self.child.try_wait(), Ok(Some(_))) {
            let _ = self.child.kill();
            let _ = self.child.wait();
        }
    }
}

#[derive(Clone, Default)]
pub(crate) struct Viewers {
    entries: Arc<Mutex<HashMap<(String, String), Viewer>>>,
    window_addresses: Arc<Mutex<HashMap<String, String>>>,
}

impl Viewers {
    fn can_attach_floating(&self, label: &str, address: &str) -> bool {
        label == "main"
            || self.window_addresses.lock().get(label).map(String::as_str) == Some(address)
    }
}

pub(crate) async fn list(hc: &Hc, dir: &str, all: bool) -> AppResult<Vec<Terminal>> {
    let mut terminals = hc
        .list(
            &[
                ("herdsman.app", "1"),
                ("herdsman.kind", "terminal"),
                ("herdsman.folder", dir),
            ],
            all,
        )
        .await?;
    terminals.sort_by_key(|t| t.created_ms);
    Ok(terminals)
}

fn belongs_to(terminal: &Terminal, dir: &str) -> bool {
    terminal.label("herdsman.app") == Some("1")
        && terminal.label("herdsman.kind") == Some("terminal")
        && terminal.label("herdsman.folder") == Some(dir)
}

async fn owned_terminal(hc: &Hc, dir: &str, address: &str) -> AppResult<Terminal> {
    let terminal = hc.get(address).await?;
    if !belongs_to(&terminal, dir) {
        return Err(AppError::new(
            "terminal_not_found",
            "Terminal not found in this folder",
        ));
    }
    Ok(terminal)
}

pub(crate) fn labels(folder: &Folder) -> Vec<(&'static str, String)> {
    vec![
        ("herdsman.app", "1".into()),
        ("herdsman.kind", "terminal".into()),
        ("herdsman.project", folder.project_id.clone()),
        ("herdsman.folder", folder.work_dir.clone()),
    ]
}

/// Puts a new terminal into a tab of the side panel that has one already.
#[derive(Deserialize)]
pub(crate) struct Split {
    /// The address of the terminal with which the tab began.
    tab: String,
    /// From then on the terminals of the tab are below each other, or else side by side.
    stacked: bool,
}

async fn create(hc: &Hc, folder: &Folder, split: Option<Split>) -> AppResult<Terminal> {
    let mut labels = labels(folder);
    if let Some(Split { tab, stacked }) = split {
        labels.extend([("herdsman.tab", tab), ("herdsman.stacked", u8::from(stacked).to_string())]);
    }
    hc.run(&[], &folder.work_dir, &labels).await
}

pub(crate) async fn stop(hc: &Hc, terminal: Terminal) -> AppResult<()> {
    if terminal.state == "live" {
        if let Err(error) = hc.kill(&terminal.address).await {
            if hc.get(&terminal.address).await?.state == "live" {
                return Err(error);
            }
        }
    }
    hc.rm(&terminal.address).await
}

pub(crate) async fn stop_all(st: &AppState, dir: &str) -> AppResult<()> {
    if let Some(hc) = &st.hc {
        for terminal in list(hc, dir, true).await? {
            stop(hc, terminal).await?;
        }
    }
    Ok(())
}

#[tauri::command]
pub(crate) async fn folder_terminal_create(
    st: St<'_>,
    project_id: String,
    session_id: Option<String>,
    split: Option<Split>,
) -> AppResult<Terminal> {
    let _lifecycle = LIFECYCLE.lock().await;
    let folder = file_root(&st.db.lock(), &project_id, session_id.as_deref())?;
    create(st.hc()?, &folder, split).await
}

#[tauri::command]
pub(crate) async fn folder_terminal_list(
    st: St<'_>,
    project_id: String,
    session_id: Option<String>,
) -> AppResult<Vec<Terminal>> {
    let folder = file_root(&st.db.lock(), &project_id, session_id.as_deref())?;
    list(st.hc()?, &folder.work_dir, false).await
}

#[tauri::command]
pub(crate) async fn folder_terminal_stop(
    st: St<'_>,
    project_id: String,
    session_id: Option<String>,
    address: String,
) -> AppResult<()> {
    let folder = file_root(&st.db.lock(), &project_id, session_id.as_deref())?;
    let hc = st.hc()?;
    stop(hc, owned_terminal(hc, &folder.work_dir, &address).await?).await
}

fn size(rows: u16, cols: u16) -> PtySize {
    PtySize {
        rows: rows.max(1),
        cols: cols.max(1),
        pixel_width: 0,
        pixel_height: 0,
    }
}

fn pty_error(error: impl std::fmt::Display) -> AppError {
    AppError::new("terminal_view", error.to_string())
}

fn attach(
    mut cmd: CommandBuilder,
    dimensions: PtySize,
) -> AppResult<(Viewer, Box<dyn Read + Send>)> {
    let pair = native_pty_system().openpty(dimensions).map_err(pty_error)?;
    let reader = pair.master.try_clone_reader().map_err(pty_error)?;
    let writer = pair.master.take_writer().map_err(pty_error)?;
    cmd.env("TERM", "xterm-256color");
    let child = pair.slave.spawn_command(cmd).map_err(pty_error)?;
    Ok((
        Viewer {
            master: pair.master,
            writer: Arc::new(Mutex::new(writer)),
            child,
        },
        reader,
    ))
}

fn hc_attach_command(hc: &Hc, address: &str) -> CommandBuilder {
    let mut cmd = CommandBuilder::new(&hc.bin);
    cmd.args(["attach", "--history", "1000", "--", address]);
    cmd
}

/// Passes on the output until it ends or `send` fails. A PTY hands it over in pieces of 1 KB, and each message costs
/// the window time, so what arrives shortly after a message goes together into the next one.
fn forward(mut reader: Box<dyn Read + Send>, send: impl Fn(Vec<u8>) -> bool) {
    const PIECES: usize = 256;
    let (pieces, arrived) = mpsc::sync_channel::<Vec<u8>>(PIECES);
    std::thread::spawn(move || {
        let mut buffer = [0; 8192];
        while let Ok(count @ 1..) = reader.read(&mut buffer) {
            if pieces.send(buffer[..count].to_vec()).is_err() {
                break;
            }
        }
    });
    while let Ok(mut bytes) = arrived.recv() {
        bytes.extend(arrived.try_iter().take(PIECES).flatten());
        if !send(bytes) {
            break;
        }
        std::thread::sleep(Duration::from_millis(4));
    }
}

async fn start_view(
    hc: &Hc,
    viewers: &Viewers,
    window: &WebviewWindow,
    terminal: Terminal,
    id: String,
    dimensions: PtySize,
    output: Channel<InvokeResponseBody>,
) -> AppResult<()> {
    if terminal.state != "live" {
        return Err(AppError::new("terminal_ended", "The terminal has ended."));
    }
    let cmd = hc_attach_command(hc, &terminal.address);

    let key = (window.label().to_owned(), id);
    let mut entries = viewers.entries.lock();
    if window.get_webview_window(window.label()).is_none() {
        return Err(AppError::new(
            "terminal_view",
            "The terminal window has closed.",
        ));
    }
    if entries.contains_key(&key) {
        return Err(AppError::new(
            "terminal_view",
            "The terminal view already exists",
        ));
    }
    let (viewer, reader) = attach(cmd, dimensions)?;
    entries.insert(key.clone(), viewer);
    drop(entries);

    let viewers = viewers.clone();
    std::thread::spawn(move || {
        forward(reader, |bytes| output.send(InvokeResponseBody::Raw(bytes)).is_ok());
        let viewer = viewers.entries.lock().remove(&key);
        drop(viewer);
        let _ = output.send(InvokeResponseBody::Raw(Vec::new()));
    });
    Ok(())
}

#[tauri::command]
pub(crate) async fn folder_terminal_attach(
    st: St<'_>,
    viewers: State<'_, Viewers>,
    window: WebviewWindow,
    project_id: String,
    session_id: Option<String>,
    address: String,
    id: String,
    rows: u16,
    cols: u16,
    output: Channel<InvokeResponseBody>,
) -> AppResult<()> {
    if window.label() != "main" {
        return Err(AppError::new("terminal_view", "Expected the main window."));
    }
    let folder = file_root(&st.db.lock(), &project_id, session_id.as_deref())?;
    let hc = st.hc()?;
    let terminal = owned_terminal(hc, &folder.work_dir, &address).await?;
    start_view(
        hc,
        &viewers,
        &window,
        terminal,
        id,
        size(rows, cols),
        output,
    )
    .await
}

async fn floating_list(hc: &Hc) -> AppResult<Vec<Terminal>> {
    let mut terminals = hc.list(&FLOATING_LABELS, false).await?;
    terminals.sort_by(|a, b| {
        a.created_ms
            .cmp(&b.created_ms)
            .then(a.address.cmp(&b.address))
    });
    Ok(terminals)
}

/// Without `argv` it runs the shell of the user.
pub(crate) async fn create_floating(hc: &Hc, argv: &[String], cwd: &str) -> AppResult<Terminal> {
    hc.run(
        argv,
        cwd,
        &FLOATING_LABELS.map(|(key, value)| (key, value.into())),
    )
    .await
}

#[tauri::command]
pub(crate) async fn floating_terminal_list(st: St<'_>) -> AppResult<Vec<Terminal>> {
    floating_list(st.hc()?).await
}

fn terminal_directory(
    st: &AppState,
    project_id: Option<&str>,
    session_id: Option<&str>,
    home: impl FnOnce() -> AppResult<String>,
) -> AppResult<String> {
    match project_id {
        Some(id) => Ok(file_root(&st.db.lock(), id, session_id)?.work_dir),
        None => home(),
    }
}

#[tauri::command]
pub(crate) async fn open_terminal_window(
    window: WebviewWindow,
    app: AppHandle,
    st: St<'_>,
    project_id: Option<String>,
    session_id: Option<String>,
) -> AppResult<()> {
    let terminal =
        floating_terminal_create(window, app.clone(), st.clone(), project_id, session_id).await?;
    let hc = st.hc()?.clone();
    let label = format!("terminal-{}", ulid::Ulid::new());
    let encoded_address = serde_json::Value::String(terminal.address.clone());
    let viewers = app.state::<Viewers>().inner().clone();
    // The terminal page can attach as soon as its WebView loads.
    viewers
        .window_addresses
        .lock()
        .insert(label.clone(), terminal.address.clone());
    let window = WebviewWindowBuilder::new(&app, &label, WebviewUrl::App("index.html".into()))
        .title("Herdsman Terminal")
        .inner_size(800.0, 500.0)
        .min_inner_size(360.0, 200.0)
        .disable_drag_drop_handler()
        .initialization_script(format!("window.__HERDSMAN_TERMINAL__ = {encoded_address};"))
        .transparent(true)
        .visible(false)
        .build();
    let window = match window {
        Ok(window) => window,
        Err(error) => {
            viewers.window_addresses.lock().remove(&label);
            let _ = stop(&hc, terminal).await;
            return Err(pty_error(error));
        }
    };
    #[cfg(target_os = "macos")]
    let _ = crate::glass::install(&window);

    let address = terminal.address;
    window.on_window_event(move |event| {
        if matches!(event, WindowEvent::Destroyed) {
            viewers.window_addresses.lock().remove(&label);
            let hc = hc.clone();
            let address = address.clone();
            let label = label.clone();
            let viewers = viewers.clone();
            tauri::async_runtime::spawn(async move {
                viewers.entries.lock().retain(|(owner, _), _| owner != &label);
                if let Ok(terminal) = hc.get(&address).await {
                    let _ = stop(&hc, terminal).await;
                }
            });
        }
    });

    if let Err(error) = window.show() {
        let _ = window.destroy();
        return Err(pty_error(error));
    }
    let _ = window.set_focus();
    Ok(())
}

/// Opens the folder as a new tab in the Rex session named after the project, creating that session
/// (and launching Rex) when it doesn't exist yet.
#[tauri::command]
pub(crate) async fn open_in_rex(
    app: AppHandle,
    st: St<'_>,
    project_id: Option<String>,
    session_id: Option<String>,
) -> AppResult<()> {
    let cwd = terminal_directory(&st, project_id.as_deref(), session_id.as_deref(), || {
        Ok(app.path().home_dir().map_err(pty_error)?.to_string_lossy().into_owned())
    })?;
    let name = match project_id {
        Some(id) => store::project_get(&st.db.lock(), &id)?.name,
        None => String::new(),
    };
    let output = tokio::process::Command::new("/usr/bin/osascript")
        .args(["-e", REX_SCRIPT, "--"])
        .arg(&name)
        .arg(&cwd)
        .output()
        .await;
    match output {
        Ok(output) if output.status.success() => Ok(()),
        Ok(output) => Err(AppError::new(
            "rex_unavailable",
            format!("Could not open the folder in Rex: {}", String::from_utf8_lossy(&output.stderr).trim()),
        )),
        Err(_) => Err(AppError::new("rex_unavailable", "Could not open the folder in Rex. Check that Rex is installed.")),
    }
}

/// argv: session name (empty = the session Rex shows), folder.
const REX_SCRIPT: &str = r#"on run argv
  set sessionName to item 1 of argv
  set folderPath to item 2 of argv
  tell application "Rex"
    activate
    if sessionName is "" then
      run command "exec \"$SHELL\" -l" at folderPath
      return
    end if
    repeat with s in sessions
      if name of s is sessionName and remote of s is false then
        show s
        run command "exec \"$SHELL\" -l" in s at folderPath
        return
      end if
    end repeat
    new session named sessionName at folderPath
  end tell
end run"#;

#[tauri::command]
pub(crate) async fn floating_terminal_create(
    window: WebviewWindow,
    app: AppHandle,
    st: St<'_>,
    project_id: Option<String>,
    session_id: Option<String>,
) -> AppResult<Terminal> {
    if window.label() != "main" {
        return Err(AppError::new("terminal_view", "Expected the main window."));
    }
    let hc = st.hc()?;
    if !hc.server_ok().await {
        return Err(AppError::new(
            "hc_disconnected",
            "hc is not connected. Try again when it reconnects.",
        ));
    }
    let cwd = terminal_directory(&st, project_id.as_deref(), session_id.as_deref(), || {
        Ok(app
            .path()
            .home_dir()
            .map_err(pty_error)?
            .to_string_lossy()
            .into_owned())
    })?;
    create_floating(hc, &[], &cwd).await
}

async fn owned_floating_terminal(hc: &Hc, address: &str) -> AppResult<Terminal> {
    let terminal = hc.get(address).await?;
    if !FLOATING_LABELS
        .iter()
        .all(|(key, value)| terminal.label(key) == Some(*value))
    {
        return Err(AppError::new(
            "terminal_not_found",
            "Floating terminal not found.",
        ));
    }
    Ok(terminal)
}

#[tauri::command]
pub(crate) async fn floating_terminal_stop(
    st: St<'_>,
    window: WebviewWindow,
    address: String,
) -> AppResult<()> {
    if window.label() != "main" {
        return Err(AppError::new("terminal_view", "Expected the main window."));
    }
    let hc = st.hc()?;
    stop(hc, owned_floating_terminal(hc, &address).await?).await
}

#[tauri::command]
pub(crate) async fn floating_terminal_attach(
    st: St<'_>,
    viewers: State<'_, Viewers>,
    window: WebviewWindow,
    address: String,
    id: String,
    rows: u16,
    cols: u16,
    output: Channel<InvokeResponseBody>,
) -> AppResult<()> {
    if !viewers.can_attach_floating(window.label(), &address) {
        return Err(AppError::new("terminal_view", "This window cannot attach to this terminal."));
    }
    let hc = st.hc()?;
    let terminal = owned_floating_terminal(hc, &address).await?;
    start_view(
        hc,
        &viewers,
        &window,
        terminal,
        id,
        size(rows, cols),
        output,
    )
    .await
}

#[tauri::command]
pub(crate) async fn folder_terminal_input(
    viewers: State<'_, Viewers>,
    window: WebviewWindow,
    id: String,
    data: Vec<u8>,
) -> AppResult<()> {
    let writer = viewers
        .entries
        .lock()
        .get(&(window.label().to_owned(), id))
        .map(|viewer| viewer.writer.clone());
    if let Some(writer) = writer {
        tokio::task::spawn_blocking(move || writer.lock().write_all(&data))
            .await
            .map_err(pty_error)??;
    }
    Ok(())
}

#[tauri::command]
pub(crate) fn folder_terminal_resize(
    viewers: State<'_, Viewers>,
    window: WebviewWindow,
    id: String,
    rows: u16,
    cols: u16,
) -> AppResult<()> {
    if let Some(viewer) = viewers.entries.lock().get(&(window.label().to_owned(), id)) {
        viewer.master.resize(size(rows, cols)).map_err(pty_error)?;
    }
    Ok(())
}

#[tauri::command]
pub(crate) async fn folder_terminal_detach(
    viewers: State<'_, Viewers>,
    window: WebviewWindow,
    id: String,
) -> AppResult<()> {
    let viewer = viewers.entries.lock().remove(&(window.label().to_owned(), id));
    drop(viewer);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::hc::TestCore;
    use std::time::Instant;

    #[test]
    fn standalone_terminal_can_only_attach_to_its_address() {
        let viewers = Viewers::default();
        viewers
            .window_addresses
            .lock()
            .insert("terminal-first".into(), "shell-first".into());

        assert!(viewers.can_attach_floating("main", "shell-second"));
        assert!(viewers.can_attach_floating("terminal-first", "shell-first"));
        assert!(!viewers.can_attach_floating("terminal-first", "shell-second"));
        assert!(!viewers.can_attach_floating("terminal-second", "shell-first"));
    }

    #[test]
    fn a_burst_of_output_goes_together_and_stays_in_order() {
        struct Pieces(std::vec::IntoIter<Vec<u8>>);
        impl Read for Pieces {
            fn read(&mut self, buffer: &mut [u8]) -> std::io::Result<usize> {
                let piece = self.0.next().unwrap_or_default();
                buffer[..piece.len()].copy_from_slice(&piece);
                Ok(piece.len())
            }
        }
        let pieces: Vec<_> = (0..1000u32).map(|n| n.to_be_bytes().repeat(256)).collect();

        let sent = Mutex::new(Vec::new());
        forward(Box::new(Pieces(pieces.clone().into_iter())), |bytes| {
            sent.lock().push(bytes);
            true
        });
        let sent = sent.into_inner();
        assert!(sent.len() < 100, "{} messages", sent.len());
        assert!(sent.concat() == pieces.concat());

        let count = Mutex::new(0);
        forward(Box::new(Pieces(pieces.into_iter())), |_| {
            *count.lock() += 1;
            false
        });
        assert_eq!(count.into_inner(), 1);
    }

    fn wait_for_output(reader: Box<dyn Read + Send>) -> mpsc::Receiver<String> {
        let (sender, receiver) = mpsc::channel();
        std::thread::spawn(move || {
            let mut reader = reader;
            let mut buf = [0; 2048];
            while let Ok(n) = reader.read(&mut buf) {
                if n == 0
                    || sender
                        .send(String::from_utf8_lossy(&buf[..n]).into_owned())
                        .is_err()
                {
                    break;
                }
            }
        });
        receiver
    }

    fn expect_output(receiver: &mpsc::Receiver<String>, needle: &str) {
        let deadline = Instant::now() + Duration::from_secs(8);
        let mut output = String::new();
        while let Ok(chunk) =
            receiver.recv_timeout(deadline.saturating_duration_since(Instant::now()))
        {
            output.push_str(&chunk);
            if output.contains(needle) {
                return;
            }
        }
        panic!("Expected terminal output {needle:?}, received {output:?}");
    }

    #[tokio::test]
    async fn shell_contract_create_attach_resize_detach_reattach_and_stop() {
        let scratch = tempfile::Builder::new()
            .prefix("hwt-")
            .tempdir_in("/tmp")
            .unwrap();
        let Some(core) = TestCore::new(scratch.path()) else {
            eprintln!("skipping the terminal contract because hc is unavailable");
            return;
        };
        let hc = &core.0;
        let db = store::open(&scratch.path().join("test.db")).unwrap();
        let root = scratch.path().canonicalize().unwrap();
        let project = store::project_add(&db, "test", root.to_str().unwrap()).unwrap();
        let worktree = root.join("worktree");
        std::fs::create_dir(&worktree).unwrap();
        let in_worktree = Folder {
            project_id: project.id.clone(),
            work_dir: worktree.to_str().unwrap().into(),
            worktree: true,
            branch: None,
        };
        let [session, other] =
            [(); 2].map(|_| store::session_insert(&db, &in_worktree, "echo", "ask", None).unwrap());
        let main = file_root(&db, &project.id, None).unwrap();
        let folder = file_root(&db, &project.id, Some(&session.id)).unwrap();
        let dir = folder.work_dir.as_str();

        let project_terminal = create(hc, &main, None).await.unwrap();
        assert_eq!(project_terminal.cwd, main.work_dir);
        let first = create(hc, &folder, None).await.unwrap();
        let split = serde_json::from_value(serde_json::json!({ "tab": first.address, "stacked": true })).unwrap();
        let second = create(hc, &folder, split).await.unwrap();
        assert_eq!(first.cwd, folder.work_dir);
        // hc keeps the tab of a terminal, so that it is the same in every session and after a restart of the app.
        let tab = |t: &Terminal| [t.label("herdsman.tab"), t.label("herdsman.stacked")].map(|label| label.map(str::to_owned));
        assert_eq!(tab(&second), [Some(first.address.clone()), Some("1".into())]);
        assert_eq!(list(hc, dir, false).await.unwrap().iter().map(tab).collect::<Vec<_>>(), [[None, None], tab(&second)]);
        // The other session of the worktree has the same terminals, the project folder has its own.
        let shared = file_root(&db, &project.id, Some(&other.id)).unwrap().work_dir;
        let addresses = |terminals: Vec<Terminal>| terminals.into_iter().map(|t| t.address).collect::<Vec<_>>();
        assert_eq!(
            addresses(list(hc, &shared, false).await.unwrap()),
            [first.address.clone(), second.address.clone()]
        );
        assert_eq!(
            addresses(list(hc, &main.work_dir, false).await.unwrap()),
            [project_terminal.address.clone()]
        );
        assert_eq!(
            owned_terminal(hc, &main.work_dir, &first.address).await.unwrap_err().code,
            "terminal_not_found"
        );

        let (viewer, reader) = attach(hc_attach_command(hc, &first.address), size(24, 80)).unwrap();
        let output = wait_for_output(reader);
        // Give the interactive hc client time to enter raw mode before sending shell input.
        expect_output(&output, "\x1b[");
        tokio::time::sleep(Duration::from_millis(250)).await;
        viewer
            .writer
            .lock()
            .write_all(b"printf 'ready_%s\\n' \"$(pwd -P)\"; sleep 60\r")
            .unwrap();
        expect_output(&output, &format!("ready_{dir}"));
        viewer.master.resize(size(32, 96)).unwrap();
        tokio::time::timeout(Duration::from_secs(5), async {
            loop {
                let result = tokio::process::Command::new(&hc.bin)
                    .args(["get", "--json", &first.address])
                    .output()
                    .await
                    .unwrap();
                let terminal: serde_json::Value = serde_json::from_slice(&result.stdout).unwrap();
                if terminal["rows"] == 32 && terminal["cols"] == 96 {
                    break;
                }
                tokio::time::sleep(Duration::from_millis(50)).await;
            }
        })
        .await
        .expect("hc should receive the new terminal dimensions");
        viewer.writer.lock().write_all(b"\x03").unwrap();
        tokio::time::sleep(Duration::from_millis(250)).await;
        viewer
            .writer
            .lock()
            .write_all(b"printf 'resized_%s\\n' \"$(stty size)\"\r")
            .unwrap();
        expect_output(&output, "resized_32 96");

        drop(viewer);
        drop(output);
        assert_eq!(hc.get(&first.address).await.unwrap().state, "live");
        let (viewer, reader) = attach(hc_attach_command(hc, &first.address), size(24, 80)).unwrap();
        let output = wait_for_output(reader);
        expect_output(&output, "resized_32 96");
        drop(viewer);

        let start_app = || {
            AppState::new(
                Box::new(|_, _| {}),
                store::open(&scratch.path().join("test.db")).unwrap(),
                scratch.path().to_owned(),
                Some(hc.clone()),
                None,
                Default::default(),
            )
        };
        let app = start_app();
        let home = || Ok("/tmp".to_owned());
        assert_eq!(terminal_directory(&app, None, None, home).unwrap(), "/tmp");
        assert_eq!(
            terminal_directory(&app, Some(&project.id), None, home).unwrap(),
            project.path
        );
        let cwd = terminal_directory(&app, Some(&project.id), Some(&session.id), home).unwrap();
        let floating = create_floating(hc, &[], &cwd).await.unwrap();
        let next = create_floating(hc, &[], &project.path).await.unwrap();
        assert_eq!(floating_list(hc).await.unwrap().len(), 2);
        assert_eq!(floating.cwd, dir);
        assert_eq!(list(hc, dir, false).await.unwrap().len(), 2);
        assert!(owned_terminal(hc, dir, &floating.address).await.is_err());
        let (viewer, reader) = attach(hc_attach_command(hc, &floating.address), size(24, 80)).unwrap();
        let output = wait_for_output(reader);
        expect_output(&output, "\x1b[");
        tokio::time::sleep(Duration::from_millis(250)).await;
        viewer
            .writer
            .lock()
            .write_all(b"printf 'float_%s\\n' ready; sleep 2; printf 'float_%s\\n' continued\r")
            .unwrap();
        expect_output(&output, "float_ready");
        drop(viewer);
        drop(output);
        drop(app);

        let reopened_app = start_app();
        let found = floating_list(reopened_app.hc().unwrap())
            .await
            .unwrap()
            .remove(0);
        assert_eq!(found.address, floating.address);
        let (viewer, reader) = attach(hc_attach_command(hc, &found.address), size(24, 80)).unwrap();
        let output = wait_for_output(reader);
        expect_output(&output, "float_continued");
        drop(viewer);
        assert!(owned_floating_terminal(hc, &first.address).await.is_err());
        stop(
            hc,
            owned_floating_terminal(hc, &found.address).await.unwrap(),
        )
        .await
        .unwrap();
        assert_eq!(floating_list(hc).await.unwrap()[0].address, next.address);
        stop(hc, next).await.unwrap();

        hc.kill(&first.address).await.unwrap();
        let live = list(hc, dir, false).await.unwrap();
        assert_eq!(live.len(), 1);
        assert_eq!(live[0].address, second.address);
        assert_eq!(list(hc, dir, true).await.unwrap().len(), 2);
        stop_all(&start_app(), dir).await.unwrap();
        assert!(list(hc, dir, true).await.unwrap().is_empty());
        assert_eq!(hc.get(&project_terminal.address).await.unwrap().state, "live");
        stop(hc, project_terminal).await.unwrap();
    }
}
