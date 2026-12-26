//! Client cho hc (herdr-core) qua CLI `hc … --json`.
//! Mọi tiến trình agent/task chạy trong terminal của hc, không phải tiến trình con của app.
use crate::error::{AppError, AppResult};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;
use sysinfo::{Pid, ProcessRefreshKind, ProcessStatus, ProcessesToUpdate, Signal, System};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::Command;

/// The exit code of `hc exec` when it ended the program after its time.
pub(crate) const EXEC_TIMED_OUT: i32 = 124;

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct HcStatus {
    pub state: String,
    #[serde(default)]
    pub kind: Option<String>,
    #[serde(default)]
    pub progress: Option<u8>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Foreground {
    pub name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Terminal {
    pub address: String,
    #[serde(default)]
    pub argv: Vec<String>,
    #[serde(default)]
    pub cwd: String,
    pub state: String,
    #[serde(default)]
    pub status: Option<HcStatus>,
    #[serde(default)]
    pub exit_code: Option<i32>,
    #[serde(default)]
    pub reported: bool,
    #[serde(default)]
    pub labels: HashMap<String, String>,
    #[serde(default)]
    pub parent: Option<String>,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub created_ms: Option<u64>,
    #[serde(default)]
    pub pid: Option<u32>,
    #[serde(default)]
    pub foreground: Option<Foreground>,
    #[serde(default)]
    pub reason: Option<String>,
}

impl Terminal {
    pub fn is_agent(&self) -> bool {
        self.reported || self.status.is_some() || self.argv.first()
            .and_then(|arg| Path::new(arg).file_name())
            .and_then(|name| name.to_str())
            .is_some_and(|name| matches!(name, "codex" | "claude" | "pi"))
    }

    pub fn label(&self, k: &str) -> Option<&str> {
        self.labels.get(k).map(|s| s.as_str())
    }
}

#[derive(Default)]
pub(crate) struct TerminalChildren(HashMap<Pid, u64>);

impl TerminalChildren {
    pub(crate) fn is_empty(&self) -> bool {
        self.0.is_empty()
    }

    pub(crate) fn contains(&self, pid: Pid) -> bool {
        self.0.contains_key(&pid)
    }

    pub(crate) fn capture(terminal: &Terminal) -> Self {
        let (Some(pid), Some(created_ms)) = (terminal.pid, terminal.created_ms) else {
            return Self::default();
        };
        if terminal.state != "live" || pid == 0 || terminal.address.contains('/') {
            return Self::default();
        }
        let root = Pid::from_u32(pid);
        let refresh = ProcessRefreshKind::nothing().without_tasks();
        let mut system = System::new();
        system.refresh_processes_specifics(ProcessesToUpdate::All, true, refresh);
        if !system
            .process(root)
            .is_some_and(|process| process.start_time().abs_diff(created_ms / 1000) <= 1)
        {
            return Self::default();
        }

        let mut children = HashMap::<Pid, Vec<(Pid, u64)>>::new();
        for (&pid, process) in system.processes() {
            if let Some(parent) = process.parent().and_then(|pid| system.process(pid)) {
                if pid != root && process.start_time() >= parent.start_time() {
                    children
                        .entry(parent.pid())
                        .or_default()
                        .push((pid, process.start_time()));
                }
            }
        }
        let mut descendants = HashMap::new();
        let mut pending = vec![root];
        while let Some(pid) = pending.pop() {
            for (child, started) in children.remove(&pid).into_iter().flatten() {
                descendants.insert(child, started);
                pending.push(child);
            }
        }
        Self(descendants)
    }

    pub(crate) async fn stop_remaining(mut self) -> AppResult<()> {
        let mut system = System::new();
        let refresh = ProcessRefreshKind::nothing().without_tasks();
        let pids: Vec<_> = self.0.keys().copied().collect();
        // Once the terminal exits, surviving descendants can be reparented to init.
        for signal in [Signal::Term, Signal::Kill] {
            for attempt in 0..=10 {
                if self.0.is_empty() {
                    return Ok(());
                }
                system.refresh_processes_specifics(ProcessesToUpdate::Some(&pids), true, refresh);
                self.0.retain(|pid, started| {
                    system.process(*pid).is_some_and(|process| {
                        if process.start_time() != *started
                            || matches!(process.status(), ProcessStatus::Zombie | ProcessStatus::Dead)
                        {
                            return false;
                        }
                        if attempt == 0 {
                            process.kill_with(signal);
                        }
                        true
                    })
                });
                if !self.0.is_empty() && attempt < 10 {
                    tokio::time::sleep(Duration::from_millis(25)).await;
                }
            }
        }
        if self.0.is_empty() {
            return Ok(());
        }
        Err(AppError::new(
            "terminal_children_running",
            "Could not stop every process started by the terminal.",
        ))
    }
}

#[derive(Clone)]
pub struct Hc {
    pub bin: PathBuf,
}

/// Tìm `hc`: biến môi trường, các vị trí cài đặt thường gặp, rồi PATH.
pub fn find_hc() -> Option<PathBuf> {
    if let Ok(p) = std::env::var("HERDSMAN_HC") {
        return Some(PathBuf::from(p));
    }
    let home = std::env::var("HOME").unwrap_or_default();
    for c in [format!("{home}/.local/bin/hc"), "/opt/homebrew/bin/hc".into(), "/usr/local/bin/hc".into()] {
        if Path::new(&c).exists() {
            return Some(PathBuf::from(c));
        }
    }
    which_in_login_shell("hc")
}

/// Find tools whose PATH entries are configured by the user's shell.
pub fn which_in_login_shell(prog: &str) -> Option<PathBuf> {
    let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".into());
    let command = format!("command -v {prog}");
    // NVM is often loaded only by interactive shell startup files.
    ["-lc", "-lic"].into_iter().find_map(|mode| {
        let out = std::process::Command::new(&shell)
            .args([mode, &command])
            .output()
            .ok()?;
        if !out.status.success() {
            return None;
        }
        let stdout = String::from_utf8_lossy(&out.stdout);
        let path = Path::new(stdout.lines().last()?.trim());
        (path.is_absolute() && path.is_file()).then(|| path.to_path_buf())
    })
}

impl Hc {
    async fn call(&self, args: &[String]) -> AppResult<Value> {
        // `--json` đứng ngay sau subcommand: phần sau `--` là argv của chương trình chạy trong terminal.
        let mut full: Vec<&str> = Vec::with_capacity(args.len() + 1);
        if let Some((sub, rest)) = args.split_first() {
            full.push(sub);
            full.push("--json");
            full.extend(rest.iter().map(|s| s.as_str()));
        }
        let out = Command::new(&self.bin)
            .args(&full)
            .output()
            .await
            .map_err(|e| AppError::new("hc_unavailable", format!("could not run hc: {e}")))?;
        let text = String::from_utf8_lossy(&out.stdout);
        let v: Value = serde_json::from_str(text.trim()).unwrap_or(Value::Null);
        if let Some(err) = v.get("error") {
            let kind = err.get("kind").and_then(|k| k.as_str()).unwrap_or("hc_error");
            let msg = err.get("message").and_then(|k| k.as_str()).unwrap_or("hc error");
            return Err(AppError::new(&format!("hc_{kind}"), msg.to_string()));
        }
        if !out.status.success() && v.is_null() {
            return Err(AppError::new("hc_error", String::from_utf8_lossy(&out.stderr).to_string()));
        }
        Ok(v)
    }

    pub async fn version(&self) -> AppResult<String> {
        let out = Command::new(&self.bin).arg("--version").output().await?;
        Ok(String::from_utf8_lossy(&out.stdout).trim().to_string())
    }

    pub async fn server_ok(&self) -> bool {
        self.call(&["server".into(), "status".into()]).await.is_ok()
    }

    /// Runs a program without a terminal and waits for it. hc keeps its arguments, but nothing of its `input`.
    pub async fn exec(&self, cwd: &str, argv: &[String], input: &str, seconds: u32) -> AppResult<std::process::Output> {
        // Only hc ends the program, after its time. A CLI that ends while it renews its sign-in can lose it.
        let mut child = Command::new(&self.bin)
            .args(["exec", "-i", "--timeout", &seconds.to_string(), "--cwd", cwd, "--"])
            .args(argv)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| AppError::new("hc_unavailable", format!("could not run hc: {e}")))?;
        let mut stdin = child.stdin.take().expect("piped stdin");
        // A program that ends early closes its input. Its exit code says so.
        let _ = stdin.write_all(input.as_bytes()).await;
        drop(stdin);
        Ok(child.wait_with_output().await?)
    }

    /// `hc run --bg`: chạy một chương trình sống độc lập với app.
    pub async fn run(&self, argv: &[String], cwd: &str, labels: &[(&str, String)]) -> AppResult<Terminal> {
        let mut terminal = self.run_named(argv, cwd, labels, None).await?;
        // hc answers without the labels.
        terminal.labels = labels.iter().map(|(key, value)| (key.to_string(), value.clone())).collect();
        Ok(terminal)
    }

    pub async fn run_named(&self, argv: &[String], cwd: &str, labels: &[(&str, String)], name: Option<&str>) -> AppResult<Terminal> {
        let mut args: Vec<String> = vec!["run".into(), "--bg".into(), "--no-parent".into(), "--outlive-parent".into(), "--no-notify".into()];
        if let Some(name) = name {
            args.extend(["--name".into(), name.into()]);
        }
        args.push("--cwd".into());
        args.push(cwd.into());
        for (k, v) in labels {
            args.push("--label".into());
            args.push(format!("{k}={v}"));
        }
        args.push("--".into());
        args.extend(argv.iter().cloned());
        let v = self.call(&args).await?;
        Ok(serde_json::from_value(v)?)
    }

    /// Danh sách terminal đầy đủ (labels, parent, status). `hc ls --json` chỉ trả dạng rút gọn,
    /// nên lấy snapshot đầu tiên của `hc events` (gồm cả terminal đã kết thúc) rồi lọc.
    pub async fn list(&self, labels: &[(&str, &str)], all: bool) -> AppResult<Vec<Terminal>> {
        let mut args: Vec<String> = vec!["events".into(), "--json".into()];
        for (k, v) in labels {
            args.push("--label".into());
            args.push(format!("{k}={v}"));
        }
        let mut child = Command::new(&self.bin)
            .args(&args)
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::null())
            .kill_on_drop(true)
            .spawn()
            .map_err(|e| AppError::new("hc_unavailable", format!("could not run hc: {e}")))?;
        let stdout = child.stdout.take().ok_or_else(|| AppError::new("hc_events", "could not read stdout"))?;
        let mut lines = BufReader::new(stdout).lines();
        let first = tokio::time::timeout(std::time::Duration::from_secs(10), lines.next_line())
            .await
            .map_err(|_| AppError::new("hc_timeout", "hc returned no snapshot"))??;
        let _ = child.kill().await;
        let v: Value = serde_json::from_str(first.as_deref().unwrap_or("{}"))?;
        if let Some(err) = v.get("error") {
            return Err(AppError::new("hc_error", err.to_string()));
        }
        let terms: Vec<Terminal> = serde_json::from_value(v.get("terminals").cloned()
            .ok_or_else(|| AppError::new("hc_events", "hc returned no terminal snapshot"))?)?;
        Ok(terms.into_iter().filter(|t| all || t.state == "live").collect())
    }

    pub async fn get(&self, t: &str) -> AppResult<Terminal> {
        let v = self.call(&["get".into(), t.into()]).await?;
        Ok(serde_json::from_value(v)?)
    }

    pub async fn kill(&self, t: &str) -> AppResult<()> {
        self.call(&["kill".into(), t.into()]).await.map(|_| ())
    }

    pub async fn rm(&self, t: &str) -> AppResult<()> {
        self.call(&["rm".into(), t.into()]).await.map(|_| ())
    }

    pub async fn label(&self, t: &str, labels: &[(&str, &str)]) -> AppResult<()> {
        let mut args: Vec<String> = vec!["label".into(), t.into()];
        for (k, v) in labels {
            args.push(format!("{k}={v}"));
        }
        self.call(&args).await.map(|_| ())
    }

    pub async fn send(&self, t: &str, text: &str) -> AppResult<()> {
        self.call(&["send".into(), "--".into(), t.into(), text.into()]).await.map(|_| ())
    }

    pub async fn read(&self, t: &str, lines: u32) -> AppResult<String> {
        self.read_output(t, lines).await.map(|(text, _)| text)
    }

    pub async fn read_output(&self, t: &str, lines: u32) -> AppResult<(String, bool)> {
        let v = self.call(&["read".into(), t.into(), "--lines".into(), lines.to_string()]).await?;
        let text = v.get("text").and_then(Value::as_str).unwrap_or_default();
        let complete = v.get("complete").and_then(Value::as_bool).unwrap_or(false);
        Ok((text.to_owned(), complete))
    }

    /// Theo dõi `hc events` (lọc label). Gọi `on_event(type, terminal)` cho mỗi sự kiện; trả về khi stream kết thúc.
    pub async fn follow_events<F>(&self, label: (&str, &str), mut on_event: F) -> AppResult<()>
    where
        F: FnMut(&str, Option<&str>, &Value),
    {
        let mut child = Command::new(&self.bin)
            .args(["events", "--json", "--label", &format!("{}={}", label.0, label.1)])
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::null())
            .kill_on_drop(true)
            .spawn()?;
        let stdout = child.stdout.take().ok_or_else(|| AppError::new("hc_events", "could not read stdout"))?;
        let mut lines = BufReader::new(stdout).lines();
        while let Some(line) = lines.next_line().await? {
            let Ok(v) = serde_json::from_str::<Value>(&line) else { continue };
            if v.get("terminals").is_some() {
                on_event("snapshot", None, &v);
                continue;
            }
            let params = v.get("params").cloned().unwrap_or(Value::Null);
            let ty = params.get("type").and_then(|t| t.as_str()).unwrap_or("");
            let term = params.get("terminal").and_then(|t| t.as_str());
            on_event(ty, term, &params);
        }
        let _ = child.wait().await;
        Ok(())
    }
}

#[cfg(test)]
pub(crate) fn shell_quote(path: &Path) -> String {
    format!("'{}'", path.to_string_lossy().replace('\'', "'\\''"))
}

/// An hc server for one test, which keeps its files in `scratch` and stops with the test.
#[cfg(test)]
pub(crate) struct TestCore(pub(crate) Hc);

#[cfg(test)]
impl TestCore {
    /// None when hc is not installed.
    pub(crate) fn new(scratch: &Path) -> Option<Self> {
        use std::os::unix::fs::PermissionsExt;

        let hc = find_hc()?;
        let wrapper = scratch.join("hc");
        std::fs::write(&wrapper, format!(
            "#!/bin/sh\nexport HC_SESSION={} XDG_CONFIG_HOME={dir} XDG_STATE_HOME={dir} XDG_RUNTIME_DIR={dir}\nunset HC_SOCKET\nexec {} \"$@\"\n",
            ulid::Ulid::new().to_string().to_lowercase(),
            shell_quote(&hc),
            dir = shell_quote(scratch),
        )).unwrap();
        std::fs::set_permissions(&wrapper, std::fs::Permissions::from_mode(0o700)).unwrap();
        Some(Self(Hc { bin: wrapper }))
    }
}

#[cfg(test)]
impl Drop for TestCore {
    fn drop(&mut self) {
        let _ = std::process::Command::new(&self.0.bin).args(["server", "stop"]).output();
    }
}
