//! PATH for programs Herdsman starts.
//!
//! An app opened from Finder or the Dock inherits a minimal PATH without Homebrew, nvm, fnm or
//! volta, so `node`, `npx`, hooks and MCP servers such as `codegraph` cannot be found. The user's
//! login shell is probed once: `-l` and `-i` so profile and rc files (where nvm lives) both run.
//! `node` is often a lazy shell function, so it is resolved by running it and asking for
//! `process.execPath`. Markers bracket each value, which ignores rc-file noise.

use std::io::Read;
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::sync::OnceLock;
use std::time::{Duration, Instant};

const NODE_MARKER: &str = "__HERDSMAN_NODE__:";
const PATH_MARKER: &str = "__HERDSMAN_PATH__:";
const PROBE_TIMEOUT: Duration = Duration::from_secs(10);

#[derive(Debug, Default, PartialEq)]
pub struct ShellEnv {
    /// Absolute node binary from the login shell.
    pub node: Option<String>,
    /// `$PATH` from the login shell.
    pub path: Option<String>,
}

static SHELL_ENV: OnceLock<ShellEnv> = OnceLock::new();

/// The login shell's node and PATH, probed once per app run.
pub fn probe() -> &'static ShellEnv {
    SHELL_ENV.get_or_init(|| {
        let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".into());
        probe_shell(&shell, PROBE_TIMEOUT)
    })
}

fn probe_shell(shell: &str, timeout: Duration) -> ShellEnv {
    let script = format!(
        "printf '\\n{NODE_MARKER}'; node -e 'process.stdout.write(process.execPath)' 2>/dev/null; \
         printf '\\n{PATH_MARKER}%s\\n' \"$PATH\""
    );
    let Ok(mut child) = Command::new(shell)
        .args(["-lic", &script])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
    else {
        return ShellEnv::default();
    };
    // An rc file can wait forever (prompts, plugins), so the probe is bounded.
    let mut stdout = child.stdout.take().expect("piped stdout");
    let reader = std::thread::spawn(move || {
        let mut text = String::new();
        let _ = stdout.read_to_string(&mut text);
        text
    });
    let started = Instant::now();
    let succeeded = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status.success(),
            Ok(None) if started.elapsed() < timeout => std::thread::sleep(Duration::from_millis(20)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                break false;
            }
        }
    };
    // After a kill, a grandchild may still hold stdout open; leave the reader instead of waiting.
    if !succeeded {
        return ShellEnv::default();
    }
    parse(&reader.join().unwrap_or_default())
}

fn parse(text: &str) -> ShellEnv {
    let value = |marker: &str| {
        text.lines()
            .rev()
            .find_map(|line| line.strip_prefix(marker))
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .map(str::to_owned)
    };
    ShellEnv {
        node: value(NODE_MARKER).filter(|node| std::path::Path::new(node).is_file()),
        path: value(PATH_MARKER),
    }
}

/// node's own directory, then the login shell PATH, then `current`, without repeats.
fn merge(env: &ShellEnv, current: &str) -> String {
    let node_dir = env
        .node
        .as_deref()
        .and_then(|node| std::path::Path::new(node).parent())
        .map(|dir| dir.to_string_lossy().into_owned());
    let mut parts: Vec<&str> = Vec::new();
    for entry in node_dir.iter().map(String::as_str)
        .chain(env.path.iter().flat_map(|path| path.split(':')))
        .chain(current.split(':'))
    {
        if !entry.is_empty() && !parts.contains(&entry) {
            parts.push(entry);
        }
    }
    parts.join(":")
}

/// Put the login shell PATH on this process, so every child inherits it. `own_tools` are the folders of
/// the tools that came with Herdsman. They go last, so that what the user installed wins.
/// Runs at startup, before any other thread reads the environment.
pub fn apply_to_process(own_tools: Vec<PathBuf>) {
    if cfg!(windows) {
        return;
    }
    let env = probe();
    if env.node.is_none() && env.path.is_none() {
        eprintln!("herdsman: could not read PATH from the login shell; node tools may be missing");
    }
    let mut current = std::env::var("PATH").unwrap_or_default();
    for dir in own_tools.iter().filter(|dir| dir.is_dir()) {
        current.push(':');
        current.push_str(&dir.to_string_lossy());
    }
    std::env::set_var("PATH", merge(env, &current));
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    fn fake_shell(dir: &std::path::Path, body: &str) -> String {
        let shell = dir.join("shell");
        std::fs::write(&shell, format!("#!/bin/sh\n{body}\n")).unwrap();
        std::fs::set_permissions(&shell, std::fs::Permissions::from_mode(0o700)).unwrap();
        shell.to_string_lossy().into_owned()
    }

    #[test]
    fn reads_node_and_path_from_the_login_shell_despite_startup_noise() {
        let dir = tempfile::tempdir().unwrap();
        let node = dir.path().join("bin/node");
        std::fs::create_dir_all(node.parent().unwrap()).unwrap();
        std::fs::write(&node, "#!/bin/sh\nprintf '%s' \"$0\"\n").unwrap();
        std::fs::set_permissions(&node, std::fs::Permissions::from_mode(0o700)).unwrap();
        let bin = node.parent().unwrap().to_string_lossy().into_owned();
        let shell = fake_shell(dir.path(), &format!("echo 'welcome'\nexport PATH='{bin}:/usr/bin:/bin'\nexec /bin/sh -c \"$2\""));
        let env = probe_shell(&shell, Duration::from_secs(5));
        assert_eq!(env.node.as_deref(), Some(node.to_string_lossy().as_ref()));
        assert_eq!(env.path, Some(format!("{bin}:/usr/bin:/bin")));
    }

    #[test]
    fn failing_or_hanging_shells_give_nothing() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(probe_shell(&fake_shell(dir.path(), "exit 1"), Duration::from_secs(5)), ShellEnv::default());
        let started = Instant::now();
        assert_eq!(probe_shell(&fake_shell(dir.path(), "sleep 30"), Duration::from_millis(200)), ShellEnv::default());
        assert!(started.elapsed() < Duration::from_secs(5));
        assert_eq!(probe_shell("/no/such/shell", Duration::from_secs(1)), ShellEnv::default());
    }

    #[test]
    fn merge_puts_node_first_and_drops_repeats() {
        let env = ShellEnv {
            node: Some("/home/u/.nvm/versions/node/v24/bin/node".into()),
            path: Some("/home/u/.local/bin:/opt/homebrew/bin:/usr/bin".into()),
        };
        assert_eq!(
            merge(&env, "/usr/bin:/bin"),
            "/home/u/.nvm/versions/node/v24/bin:/home/u/.local/bin:/opt/homebrew/bin:/usr/bin:/bin"
        );
        assert_eq!(merge(&ShellEnv::default(), "/usr/bin:/bin"), "/usr/bin:/bin");
    }
}
