use crate::error::{AppError, AppResult};
use crate::hc::{Hc, Terminal, TerminalChildren};
use crate::state::AppState;
use crate::store::{self, Workspace};
use parking_lot::Mutex;
use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtySize};
use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::Path;
use std::sync::Arc;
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

fn workspace(st: &AppState, id: &str) -> AppResult<Workspace> {
    let ws = store::workspace_get(&st.db.lock(), id)?;
    if ws.archived_at.is_some() {
        return Err(AppError::new(
            "workspace_archived",
            "This workspace is archived",
        ));
    }
    Ok(ws)
}

async fn list(hc: &Hc, ws: &Workspace, all: bool) -> AppResult<Vec<Terminal>> {
    let mut terminals = hc
        .list(
            &[
                ("herdsman.app", "1"),
                ("herdsman.kind", "terminal"),
                ("herdsman.workspace", &ws.id),
            ],
            all,
        )
        .await?;
    terminals.sort_by_key(|t| t.created_ms);
    Ok(terminals)
}

fn belongs_to(terminal: &Terminal, ws: &Workspace) -> bool {
    terminal.label("herdsman.app") == Some("1")
        && terminal.label("herdsman.kind") == Some("terminal")
        && terminal.label("herdsman.workspace") == Some(ws.id.as_str())
}

async fn owned_terminal(hc: &Hc, ws: &Workspace, address: &str) -> AppResult<Terminal> {
    let terminal = hc.get(address).await?;
    if !belongs_to(&terminal, ws) {
        return Err(AppError::new(
            "terminal_not_found",
            "Workspace terminal not found",
        ));
    }
    Ok(terminal)
}

const TERMINAL_VIEW: &str = "herdsman.terminal_view";

async fn create(hc: &Hc, ws: &Workspace, in_tab: bool) -> AppResult<Terminal> {
    let mut labels = vec![
        ("herdsman.app", "1".into()),
        ("herdsman.kind", "terminal".into()),
        ("herdsman.project", ws.project_id.clone()),
        ("herdsman.workspace", ws.id.clone()),
    ];
    if in_tab {
        labels.push((TERMINAL_VIEW, "tab".into()));
    }
    let mut terminal = hc.run(&[], &ws.work_dir, &labels).await?;
    if in_tab {
        terminal.labels.insert(TERMINAL_VIEW.into(), "tab".into());
    }
    Ok(terminal)
}

pub(crate) async fn stop(hc: &Hc, terminal: Terminal) -> AppResult<()> {
    stop_program(hc, &terminal).await?;
    hc.rm(&terminal.address).await
}

async fn stop_program(hc: &Hc, terminal: &Terminal) -> AppResult<()> {
    if terminal.state == "live" {
        if let Err(error) = hc.kill(&terminal.address).await {
            if hc.get(&terminal.address).await?.state == "live" {
                return Err(error);
            }
        }
    }
    Ok(())
}

async fn close_shell_tab(hc: &Hc, terminal: Terminal) -> AppResult<()> {
    let children = TerminalChildren::capture(&terminal);
    stop_program(hc, &terminal).await?;
    children.stop_remaining().await?;
    hc.rm(&terminal.address).await
}

pub(crate) async fn stop_for_workspace(st: &AppState, ws: &Workspace) -> AppResult<()> {
    if let Some(hc) = &st.hc {
        for terminal in list(hc, ws, true).await? {
            stop(hc, terminal).await?;
        }
    }
    Ok(())
}

#[tauri::command]
pub(crate) async fn workspace_terminal_create(
    st: St<'_>,
    workspace_id: String,
) -> AppResult<Terminal> {
    let _lifecycle = LIFECYCLE.lock().await;
    let ws = workspace(&st, &workspace_id)?;
    create(st.hc()?, &ws, false).await
}

#[tauri::command]
pub(crate) async fn workspace_terminal_create_tab(
    st: St<'_>,
    workspace_id: String,
) -> AppResult<Terminal> {
    let _lifecycle = LIFECYCLE.lock().await;
    let ws = workspace(&st, &workspace_id)?;
    create(st.hc()?, &ws, true).await
}

const NVIM_SOCKET: &str = "herdsman.nvim_socket";
const NVIM_NATIVE_TUI: &str = "herdsman.nvim_native_tui";

fn find_neovim_for_tab(terminals: Vec<Terminal>) -> Option<(Terminal, String)> {
    terminals.into_iter().find_map(|terminal| {
        if terminal.label(NVIM_NATIVE_TUI) != Some("1") {
            return None;
        }
        let socket = terminal.label(NVIM_SOCKET)?.to_owned();
        Some((terminal, socket))
    })
}

async fn wait_for_neovim(socket: &str) -> AppResult<()> {
    tokio::time::timeout(Duration::from_secs(5), async {
        while tokio::net::UnixStream::connect(socket).await.is_err() {
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
    })
    .await
    .map_err(|_| AppError::new("nvim_timeout", "Neovim did not open its connection."))
}

async fn open_neovim_buffer(bin: &Path, socket: &str, path: &str) -> AppResult<()> {
    wait_for_neovim(socket).await?;
    let json = serde_json::to_string(path)?.replace('\'', "''");
    let open = format!("execute('hide buffer ' . bufadd(json_decode('{json}')))");
    let output = tokio::time::timeout(
        Duration::from_secs(10),
        tokio::process::Command::new(bin)
            .args(["--server", socket, "--remote-expr", &open])
            .kill_on_drop(true)
            .output(),
    )
    .await
    .map_err(|_| AppError::new("nvim_timeout", "Neovim did not respond."))??;
    if !output.status.success() {
        return Err(AppError::new(
            "nvim_open",
            String::from_utf8_lossy(&output.stderr).trim(),
        ));
    }
    Ok(())
}

pub(crate) fn neovim_on_path() -> Option<std::path::PathBuf> {
    use std::os::unix::fs::PermissionsExt;

    // App startup already imports the login shell PATH.
    std::env::split_paths(&std::env::var_os("PATH")?)
        .filter(|dir| dir.is_absolute())
        .map(|dir| dir.join("nvim"))
        .find(|bin| {
            bin.metadata().is_ok_and(|metadata| {
                metadata.is_file() && metadata.permissions().mode() & 0o111 != 0
            })
        })
}

async fn start_neovim(hc: &Hc, ws: &Workspace, bin: &Path, path: &str) -> AppResult<Terminal> {
    // Unix sockets have a short path limit and Neovim's RPC must stay private to this user.
    let socket_dir = tempfile::Builder::new()
        .prefix("herdsman-nvim-")
        .tempdir_in("/tmp")?;
    let socket = socket_dir.path().join("nvim");
    let socket = socket.to_string_lossy();
    let cleanup = concat!(
        "lua local socket = vim.v.servername; vim.api.nvim_create_autocmd('VimLeave', { callback = function() ",
        "if vim.fn.serverstop(socket) == 1 then vim.fn.delete(vim.fn.fnamemodify(socket, ':h'), 'd') end end })",
    );
    // hc runs programs with the server's environment. Use Herdsman's login-shell PATH for LSP tools.
    let mut argv = vec!["/usr/bin/env".into()];
    if let Ok(path) = std::env::var("PATH") {
        argv.push(format!("PATH={path}"));
    }
    argv.extend([
        bin.to_string_lossy().into_owned(),
        "--embed".into(),
        "--listen".into(),
        socket.to_string(),
        "--cmd".into(),
        cleanup.into(),
        "--".into(),
        path.into(),
    ]);
    // hc owns the editor across app restarts. A remote UI attachment only owns its viewer.
    let mut terminal = hc
        .run(
            &argv,
            &ws.work_dir,
            &[
                ("herdsman.app", "1".into()),
                ("herdsman.kind", "terminal".into()),
                ("herdsman.project", ws.project_id.clone()),
                ("herdsman.workspace", ws.id.clone()),
                (NVIM_SOCKET, socket.to_string()),
                (NVIM_NATIVE_TUI, "1".into()),
            ],
        )
        .await?;
    if let Err(error) = wait_for_neovim(&socket).await {
        if let Err(cleanup) = stop(hc, terminal.clone()).await {
            let _ = socket_dir.keep();
            return Err(AppError::new(
                "nvim_start_cleanup",
                format!(
                    "{} Could not stop terminal {}: {}",
                    error.message, terminal.address, cleanup.message
                ),
            ));
        }
        return Err(error);
    }
    terminal
        .labels
        .insert(NVIM_SOCKET.into(), socket.into_owned());
    terminal.labels.insert(NVIM_NATIVE_TUI.into(), "1".into());
    let _ = socket_dir.keep();
    Ok(terminal)
}

#[tauri::command]
pub(crate) async fn workspace_terminal_open_neovim(
    st: St<'_>,
    workspace_id: String,
    path: String,
) -> AppResult<Terminal> {
    let lifecycle = LIFECYCLE.lock().await;
    let ws = workspace(&st, &workspace_id)?;
    let (path, _) =
        crate::project_files::resolve_workspace(Path::new(&ws.work_dir), Path::new(&path))?;
    if !path.is_file() {
        return Err(AppError::new("unsupported_file", "Choose a regular file."));
    }
    let path = path
        .to_str()
        .ok_or_else(|| AppError::new("invalid_path", "Choose a UTF-8 file path."))?;
    let hc = st.hc()?;
    let bin = neovim_on_path().ok_or_else(|| {
        AppError::new(
            "nvim_unavailable",
            "Install Neovim and make nvim available on your shell PATH.",
        )
    })?;
    let terminal = find_neovim_for_tab(list(hc, &ws, false).await?);
    let Some((terminal, socket)) = terminal else {
        return start_neovim(hc, &ws, &bin, path).await;
    };
    drop(lifecycle);
    open_neovim_buffer(&bin, &socket, path).await?;
    Ok(terminal)
}

#[tauri::command]
pub(crate) async fn workspace_terminal_list(
    st: St<'_>,
    workspace_id: String,
) -> AppResult<Vec<Terminal>> {
    let ws = workspace(&st, &workspace_id)?;
    list(st.hc()?, &ws, false).await
}

async fn close_neovim_tab(hc: &Hc, ws: &Workspace, address: &str) -> AppResult<()> {
    let _lifecycle = LIFECYCLE.lock().await;
    let terminal = owned_terminal(hc, ws, address).await?;
    if terminal.state != "live" {
        return hc.rm(address).await;
    }
    let socket = terminal
        .label(NVIM_SOCKET)
        .ok_or_else(|| AppError::new("nvim_unavailable", "Neovim socket is missing."))?;
    let bin = neovim_on_path().ok_or_else(|| {
        AppError::new("nvim_unavailable", "Neovim is no longer available on PATH.")
    })?;
    wait_for_neovim(socket).await?;
    tokio::time::timeout(Duration::from_secs(5), async {
        let output = tokio::process::Command::new(bin)
            .args([
                "--server",
                socket,
                "--remote-expr",
                "execute('try | qall | catch | echo v:exception | endtry')",
            ])
            .kill_on_drop(true)
            .output()
            .await?;
        let message = String::from_utf8_lossy(&output.stdout);
        if output.status.success() && !message.trim().is_empty() {
            return Err(AppError::new("nvim_close", message.trim()));
        }

        // A successful :qall disconnects the RPC client before it can get a reply.
        while hc.get(address).await?.state == "live" {
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        Ok(())
    })
    .await
    .map_err(|_| AppError::new("nvim_timeout", "Neovim did not exit."))??;
    hc.rm(address).await
}

#[tauri::command]
pub(crate) async fn workspace_terminal_stop(
    st: St<'_>,
    workspace_id: String,
    address: String,
) -> AppResult<()> {
    let ws = workspace(&st, &workspace_id)?;
    let hc = st.hc()?;
    let terminal = owned_terminal(hc, &ws, &address).await?;
    if terminal.label(NVIM_NATIVE_TUI) == Some("1") {
        return close_neovim_tab(hc, &ws, &address).await;
    }
    if terminal.label(TERMINAL_VIEW) == Some("tab") {
        let _lifecycle = LIFECYCLE.lock().await;
        let terminal = owned_terminal(hc, &ws, &address).await?;
        return close_shell_tab(hc, terminal).await;
    }
    stop(hc, terminal).await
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

async fn neovim_attach_command(bin: &Path, socket: &str) -> AppResult<CommandBuilder> {
    wait_for_neovim(socket).await?;
    // Let Neovim draw directly into the tab's PTY at its current dimensions.
    let mut cmd = CommandBuilder::new(bin);
    cmd.args(["--server", socket, "--remote-ui"]);
    cmd.env("COLORTERM", "truecolor");
    Ok(cmd)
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
    let cmd = if terminal.label(NVIM_NATIVE_TUI) == Some("1") {
        let socket = terminal
            .label(NVIM_SOCKET)
            .ok_or_else(|| AppError::new("nvim_unavailable", "Neovim socket is missing."))?;
        let bin = neovim_on_path().ok_or_else(|| {
            AppError::new("nvim_unavailable", "Neovim is no longer available on PATH.")
        })?;
        neovim_attach_command(&bin, socket).await?
    } else {
        hc_attach_command(hc, &terminal.address)
    };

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
    let (viewer, mut reader) = attach(cmd, dimensions)?;
    entries.insert(key.clone(), viewer);
    drop(entries);

    let viewers = viewers.clone();
    std::thread::spawn(move || {
        let mut buffer = [0; 8192];
        while let Ok(count) = reader.read(&mut buffer) {
            if count == 0
                || output
                    .send(InvokeResponseBody::Raw(buffer[..count].to_vec()))
                    .is_err()
            {
                break;
            }
        }
        let viewer = viewers.entries.lock().remove(&key);
        drop(viewer);
        let _ = output.send(InvokeResponseBody::Raw(Vec::new()));
    });
    Ok(())
}

#[tauri::command]
pub(crate) async fn workspace_terminal_attach(
    st: St<'_>,
    viewers: State<'_, Viewers>,
    window: WebviewWindow,
    workspace_id: String,
    address: String,
    id: String,
    rows: u16,
    cols: u16,
    output: Channel<InvokeResponseBody>,
) -> AppResult<()> {
    if window.label() != "main" {
        return Err(AppError::new("terminal_view", "Expected the main window."));
    }
    let ws = workspace(&st, &workspace_id)?;
    let hc = st.hc()?;
    let terminal = owned_terminal(hc, &ws, &address).await?;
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

async fn create_floating(hc: &Hc, cwd: &str) -> AppResult<Terminal> {
    hc.run(
        &[],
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
    workspace_id: Option<&str>,
    project_id: Option<&str>,
    home: impl FnOnce() -> AppResult<String>,
) -> AppResult<String> {
    if let Some(id) = workspace_id {
        return Ok(workspace(st, id)?.work_dir);
    }
    if let Some(id) = project_id {
        return Ok(store::project_get(&st.db.lock(), id)?.path);
    }
    home()
}

#[tauri::command]
pub(crate) async fn open_terminal_window(
    window: WebviewWindow,
    app: AppHandle,
    st: St<'_>,
    workspace_id: Option<String>,
    project_id: Option<String>,
) -> AppResult<()> {
    let terminal =
        floating_terminal_create(window, app.clone(), st.clone(), workspace_id, project_id).await?;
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
    workspace_id: Option<String>,
    project_id: Option<String>,
) -> AppResult<()> {
    let cwd = terminal_directory(&st, workspace_id.as_deref(), project_id.as_deref(), || {
        Ok(app.path().home_dir().map_err(pty_error)?.to_string_lossy().into_owned())
    })?;
    let project_id = match workspace_id.as_deref() {
        Some(id) => Some(workspace(&st, id)?.project_id),
        None => project_id,
    };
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
pub(crate) async fn workspace_open_neovim_in_rex(st: St<'_>, workspace_id: String) -> AppResult<()> {
    static REX_NEOVIM_LIFECYCLE: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    let _lifecycle = REX_NEOVIM_LIFECYCLE.lock().await;
    let ws = workspace(&st, &workspace_id)?;
    if ws.worktree_removed || !Path::new(&ws.work_dir).is_dir() {
        return Err(AppError::new(
            "invalid_path",
            "The workspace folder is unavailable.",
        ));
    }
    let cwd = Path::new(&ws.work_dir).canonicalize()?;
    let app_path = rex_neovim_output(
        tokio::process::Command::new("/usr/bin/osascript")
            .args(["-e", r#"POSIX path of (path to application "Rex")"#]),
    )
    .await?;
    let rex = Path::new(app_path.trim_end_matches('\n'))
        .join("Contents/Helpers/Rex Server.rex/Contents/MacOS/rex");
    let editor_pids = tokio::task::spawn_blocking({
        let cwd = cwd.clone();
        move || neovim_terminal_pids(&cwd)
    })
    .await
    .map_err(|error| AppError::new("rex_unavailable", error.to_string()))?;
    let args = serde_json::to_string(&serde_json::json!({ "editor_pids": editor_pids }))?;
    let session = rex_neovim_output(
        tokio::process::Command::new(rex)
            .env_remove("REX_SERVER")
            .env_remove("REX_SESSION")
            .env_remove("REX_BLOCK")
            .args(["do", "-e", REX_FIND_NEOVIM, "--args", &args, "--json"]),
    )
    .await?;
    let session: String = serde_json::from_str(&session)?;
    let mut show = tokio::process::Command::new("/usr/bin/osascript");
    show.args(["-e", REX_NEOVIM_SCRIPT, "--", &session]);
    if session.is_empty() {
        let name = store::project_get(&st.db.lock(), &ws.project_id)?.name;
        let bin = neovim_on_path().ok_or_else(|| {
            AppError::new(
                "nvim_unavailable",
                "Install Neovim and make nvim available on your shell PATH.",
            )
        })?;
        show.arg(name).arg(cwd).arg(bin);
    }
    rex_neovim_output(&mut show).await?;
    Ok(())
}

fn neovim_terminal_pids(cwd: &Path) -> std::collections::HashSet<u32> {
    use sysinfo::{ProcessRefreshKind, ProcessStatus, ProcessesToUpdate, System, UpdateKind};

    let mut system = System::new();
    system.refresh_processes_specifics(
        ProcessesToUpdate::All,
        true,
        ProcessRefreshKind::nothing().with_cwd(UpdateKind::Always).without_tasks(),
    );
    let mut pids = std::collections::HashSet::new();
    for editor in system.processes().values().filter(|process| {
        process.name() == "nvim"
            && process.cwd() == Some(cwd)
            && !matches!(process.status(), ProcessStatus::Dead | ProcessStatus::Zombie)
    }) {
        pids.insert(editor.pid().as_u32());
        // Rex may report the terminal's login process while Neovim is running below it.
        let mut child = editor;
        while let Some(parent_id) = child.parent() {
            let Some(parent) = system.process(parent_id) else {
                break;
            };
            if parent.start_time() > child.start_time() || !pids.insert(parent_id.as_u32()) {
                break;
            }
            if parent.name() == "login" {
                break;
            }
            child = parent;
        }
    }
    pids
}

async fn rex_neovim_output(command: &mut tokio::process::Command) -> AppResult<String> {
    let output = tokio::time::timeout(Duration::from_secs(15), command.kill_on_drop(true).output())
        .await
        .map_err(|_| AppError::new("rex_unavailable", "Rex did not respond."))?
        .map_err(|error| AppError::new("rex_unavailable", format!("Could not launch Rex: {error}")))?;
    if !output.status.success() {
        return Err(AppError::new(
            "rex_unavailable",
            format!(
                "Could not open Neovim in Rex: {}",
                String::from_utf8_lossy(&output.stderr).trim()
            ),
        ));
    }
    Ok(String::from_utf8_lossy(&output.stdout).into_owned())
}

const REX_FIND_NEOVIM: &str = r#"
local editor_pids = {}
for _, pid in ipairs(rex.args.editor_pids) do editor_pids[pid] = true end
if next(editor_pids) == nil then return "" end

local terminal = "com.superlogical.terminal"
local host = assert(rex.call("server.status")).host_id
local sessions = assert(rex.call("session.list")).sessions or {}

for _, session in ipairs(sessions) do
  local session_id = session.session_id
  if rex.session.attach{session_id = session_id} then
    local listing = rex.session.list_blocks{session_id = session_id}
    for _, block in ipairs(listing and listing.blocks or {}) do
      if block.placement == "placed" and block.creator_name == terminal and block.host_id == host then
        local target = {session_id = session_id, block_id = block.block_id}
        local process = rex.block.call(terminal, "process", target)
        if process and not process.last_exit and process.child
          and editor_pids[process.child.pid] and rex.session.focus_block(target) then
          return session_id
        end
      end
    end
  end
end
return ""
"#;

const REX_NEOVIM_SCRIPT: &str = r#"on run argv
  set targetSession to item 1 of argv
  if targetSession is not "" then
    tell application "Rex"
      repeat with s in sessions
        if remote of s is false and ((id of s) is targetSession or (id of s) ends with ("/" & targetSession)) then
          show s
          return
        end if
      end repeat
    end tell
    error "The Neovim session has closed."
  end if
  set sessionName to item 2 of argv
  set folderPath to item 3 of argv
  set editorCommand to "exec " & quoted form of (item 4 of argv) & " ."
  tell application "Rex"
    activate
    repeat with s in sessions
      if name of s is sessionName and remote of s is false then
        show s
        run command editorCommand in s at folderPath
        return
      end if
    end repeat
    new session named sessionName at folderPath running editorCommand
  end tell
end run"#;

#[tauri::command]
pub(crate) async fn floating_terminal_create(
    window: WebviewWindow,
    app: AppHandle,
    st: St<'_>,
    workspace_id: Option<String>,
    project_id: Option<String>,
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
    let cwd = terminal_directory(&st, workspace_id.as_deref(), project_id.as_deref(), || {
        Ok(app
            .path()
            .home_dir()
            .map_err(pty_error)?
            .to_string_lossy()
            .into_owned())
    })?;
    create_floating(hc, &cwd).await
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
pub(crate) async fn workspace_terminal_input(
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
pub(crate) fn workspace_terminal_resize(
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
pub(crate) async fn workspace_terminal_detach(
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
    use std::os::unix::fs::PermissionsExt;
    use std::path::Path;
    use std::sync::mpsc;
    use std::time::{Duration, Instant};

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

    struct TestCore(Hc);

    impl Drop for TestCore {
        fn drop(&mut self) {
            let _ = std::process::Command::new(&self.0.bin)
                .args(["server", "stop"])
                .output();
        }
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

    fn shell_quote(path: &Path) -> String {
        format!("'{}'", path.to_string_lossy().replace('\'', "'\\''"))
    }

    #[tokio::test]
    async fn shell_contract_create_attach_resize_detach_reattach_and_stop() {
        let Some(hc) = crate::hc::find_hc() else {
            eprintln!("skipping workspace terminal contract because hc is unavailable");
            return;
        };
        let scratch = tempfile::Builder::new()
            .prefix("hwt-")
            .tempdir_in("/tmp")
            .unwrap();
        let wrapper = scratch.path().join("hc");
        std::fs::write(&wrapper, format!(
            "#!/bin/sh\nexport HC_SESSION={} XDG_CONFIG_HOME={} XDG_STATE_HOME={} XDG_RUNTIME_DIR={}\nunset HC_SOCKET\nexec {} \"$@\"\n",
            ulid::Ulid::new().to_string().to_lowercase(),
            shell_quote(scratch.path()),
            shell_quote(scratch.path()),
            shell_quote(scratch.path()),
            shell_quote(&hc),
        )).unwrap();
        std::fs::set_permissions(&wrapper, std::fs::Permissions::from_mode(0o700)).unwrap();
        let core = TestCore(Hc { bin: wrapper });
        let hc = &core.0;
        let db = store::open(&scratch.path().join("test.db")).unwrap();
        let project = store::project_add(&db, "test", scratch.path().to_str().unwrap()).unwrap();
        let project_ws = store::workspace_insert(
            &db,
            "project-ws",
            &project.id,
            None,
            "project",
            &project.path,
            None,
            None,
        )
        .unwrap();
        let worktree = scratch.path().join("worktree");
        std::fs::create_dir(&worktree).unwrap();
        let ws = store::workspace_insert(
            &db,
            "worktree-ws",
            &project.id,
            None,
            "worktree",
            worktree.to_str().unwrap(),
            None,
            None,
        )
        .unwrap();

        let project_terminal = create(hc, &project_ws, false).await.unwrap();
        assert_eq!(project_terminal.cwd, project_ws.work_dir);
        let first = create(hc, &ws, false).await.unwrap();
        let second = create(hc, &ws, true).await.unwrap();
        assert_eq!(first.cwd, ws.work_dir);
        assert_eq!(list(hc, &ws, false).await.unwrap().len(), 2);
        assert!(owned_terminal(hc, &project_ws, &first.address)
            .await
            .is_err());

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
        let dir = worktree.canonicalize().unwrap();
        expect_output(&output, &format!("ready_{}", dir.display()));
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
            terminal_directory(&app, None, Some(&project.id), home).unwrap(),
            project.path
        );
        let cwd = terminal_directory(&app, Some(&ws.id), Some(&project.id), home).unwrap();
        let floating = create_floating(hc, &cwd).await.unwrap();
        let next = create_floating(hc, &project.path).await.unwrap();
        assert_eq!(floating_list(hc).await.unwrap().len(), 2);
        assert_eq!(floating.cwd, ws.work_dir);
        assert_eq!(list(hc, &ws, false).await.unwrap().len(), 2);
        assert!(owned_terminal(hc, &ws, &floating.address).await.is_err());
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
        let live = list(hc, &ws, false).await.unwrap();
        assert_eq!(live.len(), 1);
        assert_eq!(live[0].address, second.address);
        assert_eq!(live[0].label(TERMINAL_VIEW), Some("tab"));
        assert_eq!(list(hc, &ws, true).await.unwrap().len(), 2);
        hc.rm(&first.address).await.unwrap();
        let child_pid = worktree.join("child.pid");
        let script = r#"trap 'exit 0' HUP; (trap '' HUP; exec sleep 30) & echo $! > "$1"; wait"#;
        let command = format!(
            "exec /bin/zsh -fc {} zsh {}",
            shell_words::quote(script),
            shell_quote(&child_pid),
        );
        hc.send(&second.address, &command).await.unwrap();
        let pid = tokio::time::timeout(Duration::from_secs(5), async {
            loop {
                if let Ok(text) = std::fs::read_to_string(&child_pid) {
                    if let Ok(pid) = text.trim().parse::<u32>() {
                        break sysinfo::Pid::from_u32(pid);
                    }
                }
                tokio::time::sleep(Duration::from_millis(25)).await;
            }
        })
        .await
        .expect("terminal child should start");
        let terminal = owned_terminal(hc, &ws, &second.address).await.unwrap();
        close_shell_tab(hc, terminal).await.unwrap();
        let mut system = sysinfo::System::new();
        system.refresh_processes(sysinfo::ProcessesToUpdate::Some(&[pid]), true);
        if let Some(process) = system.process(pid).filter(|process| {
            !matches!(process.status(), sysinfo::ProcessStatus::Zombie | sysinfo::ProcessStatus::Dead)
        }) {
            process.kill();
            panic!("closing the shell tab left a running child process");
        }
        assert!(list(hc, &ws, true).await.unwrap().is_empty());
        assert_eq!(hc.get(&project_terminal.address).await.unwrap().state, "live");
        stop(hc, project_terminal).await.unwrap();

        verify_neovim_reuses_terminal(hc, &project_ws, &ws).await;
    }

    async fn verify_neovim_reuses_terminal(hc: &Hc, project: &Workspace, worktree: &Workspace) {
        let Some(nvim) = neovim_on_path() else {
            eprintln!("skipping Neovim terminal contract because nvim is unavailable");
            return;
        };
        let root = Path::new(&worktree.work_dir);
        let launcher = root.join("nvim-clean");
        std::fs::write(
            &launcher,
            format!(
                "#!/bin/sh\nexec {} --clean --cmd 'set directory=.' \"$@\"\n",
                shell_quote(&nvim)
            ),
        )
        .unwrap();
        std::fs::set_permissions(&launcher, std::fs::Permissions::from_mode(0o700)).unwrap();
        let first = root.join("first.ts");
        let second = root.join("O'Brien | #second.ts");
        std::fs::write(&first, "// NATIVE-PTY-CONTENT\nconst first = 1;\n").unwrap();
        std::fs::write(&second, "const second = 2;\n").unwrap();

        let terminal = start_neovim(hc, worktree, &launcher, first.to_str().unwrap())
            .await
            .unwrap();
        let listed = list(hc, worktree, false).await.unwrap();
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].address, terminal.address);
        assert_eq!(listed[0].label(NVIM_NATIVE_TUI), Some("1"));
        let mut previous = listed[0].clone();
        previous.address = "previous".into();
        previous.labels.remove(NVIM_NATIVE_TUI);
        assert!(find_neovim_for_tab(vec![previous.clone()]).is_none());
        let (selected, socket) = find_neovim_for_tab(vec![previous, listed[0].clone()]).unwrap();
        assert_eq!(selected.address, terminal.address);
        let socket = socket.as_str();
        assert!(list(hc, project, false).await.unwrap().is_empty());
        let command = neovim_attach_command(&nvim, socket).await.unwrap();
        let (viewer, reader) = attach(command, size(29, 143)).unwrap();
        let screen = wait_for_output(reader);
        expect_output(&screen, "NATIVE-PTY-CONTENT");
        let editor_pid: u32 = neovim_expr(&nvim, socket, "getpid()").await.parse().unwrap();
        assert_eq!(selected.pid, Some(editor_pid));
        assert_eq!(
            neovim_expr(&nvim, socket, "printf('%dx%d', &lines, &columns)").await,
            "29x143"
        );
        viewer.master.resize(size(31, 169)).unwrap();
        viewer.writer.lock().write_all(b"j").unwrap();
        tokio::time::timeout(Duration::from_secs(5), async {
            loop {
                let state = neovim_expr(
                    &nvim,
                    socket,
                    "printf('%dx%d:%d', &lines, &columns, line('.'))",
                )
                .await;
                if state == "31x169:2" {
                    break;
                }
                tokio::time::sleep(Duration::from_millis(50)).await;
            }
        })
        .await
        .expect("Neovim should receive the PTY resize and key input");

        drop(viewer);
        drop(screen);
        let (reattached, _) = find_neovim_for_tab(list(hc, worktree, false).await.unwrap()).unwrap();
        assert_eq!(reattached.pid, Some(editor_pid));
        open_neovim_buffer(&nvim, socket, second.to_str().unwrap())
            .await
            .unwrap();
        let command = neovim_attach_command(&nvim, socket).await.unwrap();
        let (mut viewer, reader) = attach(command, size(36, 151)).unwrap();
        let screen = wait_for_output(reader);
        expect_output(&screen, "second");
        assert_eq!(
            neovim_expr(&nvim, socket, "resolve(expand('%:p')) . ':' . getline(1)").await,
            format!(
                "{}:const second = 2;",
                second.canonicalize().unwrap().display()
            )
        );

        let saved_line = "// REOPENED-SAVED-CHANGE";
        neovim_expr(&nvim, socket, &format!("setline(1, '{saved_line}')")).await;
        let swap = neovim_expr(&nvim, socket, "swapname('%')").await;
        let swap = Path::new(&swap);
        assert!(swap.is_file());
        let error = close_neovim_tab(hc, worktree, &terminal.address)
            .await
            .unwrap_err();
        assert!(error.message.contains("E37"), "{}", error.message);
        assert_eq!(hc.get(&terminal.address).await.unwrap().state, "live");
        assert_eq!(neovim_expr(&nvim, socket, "getline(1)").await, saved_line);

        neovim_expr(&nvim, socket, "execute('write')").await;
        close_neovim_tab(hc, worktree, &terminal.address)
            .await
            .unwrap();
        tokio::time::timeout(Duration::from_secs(5), async {
            while viewer.child.try_wait().unwrap().is_none() {
                tokio::time::sleep(Duration::from_millis(50)).await;
            }
        })
        .await
        .expect("the remote UI should exit when its Neovim server stops");
        assert!(!swap.exists());
        assert!(!Path::new(socket).parent().unwrap().exists());
        assert!(list(hc, worktree, true).await.unwrap().is_empty());

        let reopened = start_neovim(hc, worktree, &launcher, second.to_str().unwrap())
            .await
            .unwrap();
        let socket = reopened.label(NVIM_SOCKET).unwrap();
        let command = neovim_attach_command(&nvim, socket).await.unwrap();
        let (_viewer, reader) = attach(command, size(36, 151)).unwrap();
        let screen = wait_for_output(reader);
        expect_output(&screen, saved_line);
        close_neovim_tab(hc, worktree, &reopened.address)
            .await
            .unwrap();
        assert!(list(hc, worktree, true).await.unwrap().is_empty());

        // A process that stays alive without opening the RPC socket must be rolled back.
        let stalled = root.join("nvim-stalled");
        std::fs::write(&stalled, "#!/bin/sh\nexec sleep 60\n").unwrap();
        std::fs::set_permissions(&stalled, std::fs::Permissions::from_mode(0o700)).unwrap();
        let error = start_neovim(hc, worktree, &stalled, second.to_str().unwrap())
            .await
            .unwrap_err();
        assert_eq!(error.code, "nvim_timeout");
        assert!(list(hc, worktree, true).await.unwrap().is_empty());
    }

    async fn neovim_expr(nvim: &Path, socket: &str, expr: &str) -> String {
        let output = tokio::process::Command::new(nvim)
            .args(["--server", socket, "--remote-expr", expr])
            .output()
            .await
            .unwrap();
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
        String::from_utf8(output.stdout).unwrap()
    }
}
