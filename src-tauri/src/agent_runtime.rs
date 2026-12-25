//! What belongs to the CLI of an agent: its names, its config folder, and the installed program or the macOS download.
use crate::error::{AppError, AppResult};
use crate::state::AppState;
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use tokio::sync::Mutex;

#[derive(Clone, Copy, PartialEq)]
pub(crate) enum Runtime {
    Claude,
    Codex,
}

static CLAUDE_INSTALL: Mutex<()> = Mutex::const_new(());
static CODEX_INSTALL: Mutex<()> = Mutex::const_new(());

pub(crate) fn executable(path: &Path) -> bool {
    path.metadata()
        .is_ok_and(|metadata| metadata.is_file() && metadata.permissions().mode() & 0o111 != 0)
}

/// Where the app keeps the CLIs that it downloaded. Their versions are pinned.
pub(crate) fn downloads(st: &AppState) -> PathBuf {
    st.data_dir.join("runtimes")
}

impl Runtime {
    pub(crate) fn of(engine: &str) -> Option<Self> {
        [Self::Claude, Self::Codex].into_iter().find(|runtime| runtime.name() == engine)
    }

    /// Also the name of the engine.
    pub(crate) fn name(self) -> &'static str {
        match self {
            Self::Claude => "claude",
            Self::Codex => "codex",
        }
    }

    pub(crate) fn label(self) -> &'static str {
        match self {
            Self::Claude => "Claude",
            Self::Codex => "Codex",
        }
    }

    /// The variable that gives the CLI another config folder.
    pub(crate) fn home_variable(self) -> &'static str {
        match self {
            Self::Claude => "CLAUDE_CONFIG_DIR",
            Self::Codex => "CODEX_HOME",
        }
    }

    /// The config folder that the environment names.
    pub(crate) fn named_home(self) -> Option<PathBuf> {
        std::env::var_os(self.home_variable()).filter(|path| !path.is_empty()).map(PathBuf::from)
    }

    pub(crate) fn default_home(self) -> Option<PathBuf> {
        self.named_home().or_else(|| Some(PathBuf::from(std::env::var_os("HOME")?).join(match self {
            Self::Claude => ".claude",
            Self::Codex => ".codex",
        })))
    }

    fn cached(self, st: &AppState) -> PathBuf {
        downloads(st).join(match self {
            Self::Claude => "claude/claude",
            Self::Codex => "codex/bin/codex",
        })
    }

    pub(crate) fn installed(self, st: &AppState) -> Option<PathBuf> {
        self.found(st).or_else(|| crate::hc::which_in_login_shell(self.name()))
    }

    /// Like `installed`, but without starting a shell, which takes time and blocks.
    pub(crate) fn found(self, st: &AppState) -> Option<PathBuf> {
        let override_var = match self {
            Self::Claude => "HERDSMAN_CLAUDE_PATH",
            Self::Codex => "HERDSMAN_CODEX",
        };
        if let Some(path) = std::env::var_os(override_var).filter(|path| !path.is_empty()) {
            return Some(path.into());
        }
        let path = std::env::var_os("PATH").unwrap_or_default();
        let local_bin = std::env::var_os("HOME").map(|home| PathBuf::from(home).join(".local/bin"));
        std::env::split_paths(&path)
            .filter(|dir| dir.is_absolute())
            .chain(local_bin)
            .map(|dir| dir.join(self.name()))
            .find(|path| executable(path))
            .or_else(|| {
                let cached = self.cached(st);
                executable(&cached).then_some(cached)
            })
    }

    pub(crate) async fn ensure(self, st: &AppState) -> AppResult<PathBuf> {
        let _install = match self {
            Self::Claude => CLAUDE_INSTALL.lock().await,
            Self::Codex => CODEX_INSTALL.lock().await,
        };
        if let Some(path) = self.installed(st) {
            return Ok(path);
        }
        if !cfg!(target_os = "macos") {
            return Err(AppError::new(
                "runtime_missing",
                format!("Install the {} CLI and add it to PATH.", self.name()),
            ));
        }
        let node = st.node.as_ref().ok_or_else(|| {
            AppError::new("node_missing", "Install Node.js to download the agent CLI.")
        })?;
        let output = tokio::process::Command::new(node)
            .arg(st.sidecar.with_file_name("install-runtime.mjs"))
            .arg(self.name())
            .arg(downloads(st))
            .arg(std::env::consts::ARCH)
            .current_dir(&st.data_dir)
            .output()
            .await?;
        let path = self.cached(st);
        if output.status.success() && executable(&path) {
            return Ok(path);
        }
        Err(AppError::new(
            "runtime_download_failed",
            format!(
                "Could not install the {} CLI. {}",
                self.name(),
                String::from_utf8_lossy(&output.stderr).trim(),
            ),
        ))
    }
}
