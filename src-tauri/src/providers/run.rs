//! How a provider runs: its program, its variables, and what the app asks it outside of sessions.
use super::{active, get, invalid, matches, require_program, user_home, Content, Provider, ECHO};
use crate::agent_runtime::{downloads, Runtime};
use crate::error::{AppError, AppResult};
use crate::hc::Terminal;
use crate::secrets::SecretStore;
use crate::state::AppState;
use crate::store;
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::{Path, PathBuf};

/// How the names of the private files start that hand a launch over. The app deletes at its start what nobody has read.
pub(crate) const LAUNCH_FILE: &str = "provider-launch";
const PROBE_SECONDS: u32 = 35;
const UPDATE_SECONDS: u32 = 600;
/// How long the CLI of a sign-in has to read its settings, which it deletes then itself.
const SIGN_IN_READ: std::time::Duration = std::time::Duration::from_secs(if cfg!(test) { 1 } else { 30 });
/// Names under the prefixes of an account that choose no account, such as a model.
const NOT_ACCOUNT: [&str; 6] = ["ANTHROPIC_MODEL", "ANTHROPIC_DEFAULT_*", "ANTHROPIC_SMALL_FAST_MODEL*", "ANTHROPIC_LOG", "ANTHROPIC_BETAS", "OPENAI_LOG"];

/// What an agent of a provider gets beside the environment of hc. Without `Debug`, because `env` can hold secrets.
#[derive(Default, Serialize)]
pub struct Launch {
    /// None for Echo, and where the sidecar looks for Claude itself.
    #[serde(skip)]
    pub binary: Option<PathBuf>,
    pub args: Vec<String>,
    pub env: BTreeMap<String, String>,
    /// Names that must not be inherited, or prefixes that end in `*`. They go before `env` applies.
    pub unset: Vec<&'static str>,
    /// Whether the sidecar has Claude prepare its compactions.
    #[serde(skip)]
    pub compact_ahead: bool,
}

impl Launch {
    /// Everything that a probe needs. hc has another PATH than the app.
    fn for_probe(&self) -> Value {
        json!({
            "path": std::env::var("PATH").ok(), "binary": self.binary, "args": self.args, "env": self.env, "unset": self.unset,
        })
    }

    /// Gives a program that the app starts itself the variables of the provider.
    pub fn apply(&self, command: &mut tokio::process::Command) {
        for (name, _) in std::env::vars_os() {
            if self.unset.iter().any(|pattern| matches(pattern, &name.to_string_lossy())) {
                command.env_remove(name);
            }
        }
        command.envs(&self.env);
    }
}

pub(crate) fn launch_path(session_dir: &Path) -> PathBuf {
    session_dir.join(format!("{LAUNCH_FILE}.json"))
}

/// Writes what the sidecar of a session has to apply. None when there is nothing.
pub(crate) fn write_launch(session_dir: &Path, launch: &Launch) -> AppResult<Option<PathBuf>> {
    if launch.args.is_empty() && launch.env.is_empty() && launch.unset.is_empty() {
        return Ok(None);
    }
    std::fs::create_dir_all(session_dir)?;
    let path = launch_path(session_dir);
    crate::mcp::write_private(&path, &serde_json::to_string(launch)?)?;
    Ok(Some(path))
}

/// Runs work with the Keychain, where macOS can wait for an answer of the user.
async fn keychain<T: Send + 'static>(st: &AppState, work: impl FnOnce(&dyn SecretStore) -> T + Send + 'static) -> AppResult<T> {
    let secrets = st.secrets.clone();
    tokio::task::spawn_blocking(move || work(&*secrets)).await.map_err(|error| AppError::new("keychain", error.to_string()))
}

fn entry(id: &str) -> String {
    format!("provider/{id}")
}

pub(super) async fn store_secrets(st: &AppState, values: Vec<(String, String)>) -> AppResult<()> {
    keychain(st, move |secrets| values.iter().try_for_each(|(id, value)| secrets.set(&entry(id), value))).await?
}

pub(super) async fn delete_secrets(st: &AppState, ids: HashSet<String>) {
    st.provider_secrets.lock().retain(|id, _| !ids.contains(id));
    // What stays after an error is an entry that nothing names.
    let _ = keychain(st, move |secrets| ids.iter().for_each(|id| { let _ = secrets.delete(&entry(id)); })).await;
}

/// After a change the user may allow what they refused before.
pub(super) fn forget_refusals(st: &AppState, provider: &Provider) {
    let ids = provider.secrets();
    st.provider_secrets.lock().retain(|id, value| value.is_some() || !ids.contains(id));
}

/// Reads a secret once for each run of the app. None when the Keychain does not give it, which only `again` asks a second time.
fn read_secret(secrets: &dyn SecretStore, known: &Mutex<HashMap<String, Option<String>>>, id: &str, again: bool) -> Option<String> {
    /// Two tasks must not ask the user for the same value.
    static ASKING: Mutex<()> = Mutex::new(());
    let answer = || known.lock().get(id).filter(|value| value.is_some() || !again).cloned();
    if let Some(value) = answer() {
        return value;
    }
    let _asking = ASKING.lock();
    if let Some(value) = answer() {
        return value;
    }
    let value = secrets.get(&entry(id)).ok().flatten();
    known.lock().insert(id.to_owned(), value.clone());
    value
}

/// The variables that the user set.
async fn own_variables(st: &AppState, provider: &Provider, again: bool) -> AppResult<BTreeMap<String, String>> {
    let (env, known, owner) = (provider.settings.env.clone(), st.provider_secrets.clone(), provider.name().to_owned());
    keychain(st, move |secrets| {
        env.into_iter().map(|variable| {
            let value = match variable.content {
                Content::Value(value) => value,
                Content::Secret(id) => read_secret(secrets, &known, &id, again).ok_or_else(|| AppError::new("provider_secret", format!(
                    "Could not read {} of {owner} from the Keychain. Allow Herdsman to read it, or enter it again in Settings → Providers.",
                    variable.name,
                )))?,
            };
            Ok((variable.name, value))
        }).collect()
    }).await?
}

/// The variables of an account and the names that it must not inherit, so that no other account takes its place.
fn environment(runtime: Runtime, home: Option<&str>, mut env: BTreeMap<String, String>) -> (BTreeMap<String, String>, Vec<&'static str>) {
    let account = match runtime {
        Runtime::Claude => ["ANTHROPIC_*", "CLAUDE_CODE_OAUTH_*", "CLAUDE_CODE_USE_*", "CLAUDE_SECURESTORAGE_CONFIG_DIR"],
        Runtime::Codex => ["OPENAI_*", "CODEX_ACCESS_TOKEN", "CODEX_API_KEY", "CODEX_SQLITE_HOME"],
    };
    let own_account = env.keys().any(|name| {
        account.iter().any(|pattern| matches(pattern, name)) && !NOT_ACCOUNT.iter().any(|pattern| matches(pattern, name))
    });
    let own_key = ["ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_API_KEY"].iter().any(|name| env.get(*name).is_some_and(|value| !value.is_empty()));
    // What the user set themselves stays.
    let mut set = |name: &str, value: &str| { env.entry(name.to_owned()).or_insert_with(|| value.to_owned()); };
    if runtime == Runtime::Claude && own_key {
        // Else a settings file, also that of a repository, could send the key to another address.
        set("CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST", "1");
    }
    if let Some(home) = home {
        set(runtime.home_variable(), home);
        if runtime == Runtime::Claude {
            // A sign-in to the Claude Console without a key lies outside of the config folder.
            set("ANTHROPIC_CONFIG_DIR", &format!("{home}/anthropic"));
            // Sessions go on after the user has signed in to this folder with another account.
            set("CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG", "1");
        }
    }
    (env, if home.is_some() || own_account { account.into() } else { Vec::new() })
}

/// The program that the user chose. No other one takes its place.
fn chosen_program(provider: &Provider) -> AppResult<Option<PathBuf>> {
    let program = provider.settings.binary.as_ref().map(PathBuf::from);
    if let Some(program) = &program {
        require_program(program)?;
    }
    Ok(program)
}

/// None when the CLI is not installed.
fn installed_program(st: &AppState, provider: &Provider) -> AppResult<Option<PathBuf>> {
    Ok(chosen_program(provider)?.or_else(|| provider.runtime.installed(st)))
}

/// Downloads the CLI when it is not installed. None where the sidecar looks for Claude itself.
async fn needed_program(st: &AppState, provider: &Provider) -> AppResult<Option<PathBuf>> {
    let program = chosen_program(provider)?;
    if program.is_some() || (provider.runtime == Runtime::Claude && !cfg!(target_os = "macos")) {
        return Ok(program);
    }
    provider.runtime.ensure(st).await.map(Some)
}

async fn launch_with(st: &AppState, provider: &Provider, binary: Option<PathBuf>, again: bool) -> AppResult<Launch> {
    let home = provider.settings.home.as_deref();
    if let Some(home) = home.filter(|home| !Path::new(home).is_dir()) {
        // Claude would make an empty folder, in which nobody is signed in and no conversation exists.
        return Err(invalid(format!("The config folder of {} does not exist: {home}.", provider.name())));
    }
    let (mut env, unset) = environment(provider.runtime, home, own_variables(st, provider, again).await?);
    if let Some(size) = provider.settings.compact_at.filter(|_| provider.runtime == Runtime::Claude) {
        // It wins over the settings files of Claude, but not over a variable that the user set here.
        env.entry("CLAUDE_CODE_AUTO_COMPACT_WINDOW".to_owned()).or_insert_with(|| size.to_string());
    }
    let compact_ahead = provider.runtime == Runtime::Claude && provider.settings.compact_ahead;
    Ok(Launch { binary, args: provider.settings.args.clone(), env, unset, compact_ahead })
}

/// Everything that a start needs. It can take a download or wait for the user, so call it before a lock that others need.
/// A second call is quick, because the values of secrets are known by then.
pub async fn launch(st: &AppState, id: &str) -> AppResult<Launch> {
    if id == ECHO {
        return Ok(Launch::default());
    }
    let provider = active(&st.db.lock(), id)?;
    let program = needed_program(st, &provider).await?;
    launch_with(st, &provider, program, true).await
}

/// Runs the CLI of a provider for the app itself, with its program and its variables. The arguments are meant for
/// sessions. Nothing is downloaded, so that such a call stays quick.
pub async fn command(st: &AppState, id: &str) -> AppResult<tokio::process::Command> {
    let provider = active(&st.db.lock(), id)?;
    let label = provider.runtime.label();
    let program = chosen_program(&provider)?.or_else(|| provider.runtime.found(st))
        .ok_or_else(|| AppError::new("provider_program", format!("{label} is not installed.")))?;
    let launch = launch_with(st, &provider, None, true).await?;
    let mut command = tokio::process::Command::new(program);
    launch.apply(&mut command);
    Ok(command)
}

/// The start of the command for a script that is beside the sidecar.
pub(crate) fn script_command(st: &AppState, name: &str) -> AppResult<Vec<String>> {
    let node = st.node.as_ref().ok_or_else(|| AppError::new("node_missing", "Install Node.js to run Claude and Codex in Herdsman."))?;
    Ok(vec![node.to_string_lossy().into_owned(), st.sidecar.with_file_name(name).to_string_lossy().into_owned()])
}

fn probe_command(st: &AppState, runtime: Runtime, question: &[&str]) -> AppResult<Vec<String>> {
    let mut argv = script_command(st, "probe.mjs")?;
    argv.push(runtime.name().to_owned());
    argv.extend(question.iter().map(|part| part.to_string()));
    Ok(argv)
}

/// Asks a question in hc, where the answer is the one for sessions.
async fn ask(st: &AppState, provider: &Provider, launch: &Launch, cwd: &str, question: &[&str], seconds: u32) -> AppResult<Value> {
    let argv = probe_command(st, provider.runtime, question)?;
    ask_script(st, &argv, &launch.for_probe(), cwd, seconds, provider.runtime.label()).await
}

/// Runs a script of the sidecar in hc that answers with one JSON value. `label` names what it asks.
pub(crate) async fn ask_script(st: &AppState, argv: &[String], input: &Value, cwd: &str, seconds: u32, label: &str) -> AppResult<Value> {
    let output = st.hc()?.exec(cwd, argv, &input.to_string(), seconds).await?;
    let failed = |message: String| AppError::new("provider_failed", message);
    if output.status.success() {
        return serde_json::from_slice(&output.stdout).map_err(|_| failed(format!("Could not read the answer of {label}.")));
    }
    if output.status.code() == Some(crate::hc::EXEC_TIMED_OUT) {
        return Err(failed(format!("{label} did not answer in time.")));
    }
    let message = String::from_utf8_lossy(&output.stderr);
    let reason = message.lines().last().map(str::trim).filter(|line| !line.is_empty());
    Err(failed(reason.map_or_else(|| format!("Could not get an answer from {label}."), str::to_owned)))
}

/// Asks a provider one question: an action of the probe and its argument. `missing` is the answer when the CLI is not
/// installed. Without one the CLI is downloaded.
pub async fn probe(st: &AppState, id: &str, cwd: &str, question: &[&str], missing: Option<Value>) -> AppResult<Value> {
    let provider = active(&st.db.lock(), id)?;
    let program = match missing {
        None => needed_program(st, &provider).await?,
        Some(missing) => match installed_program(st, &provider)? {
            None => return Ok(missing),
            program => program,
        },
    };
    let launch = launch_with(st, &provider, program, false).await?;
    ask(st, &provider, &launch, cwd, question, PROBE_SECONDS).await
}

fn data_dir(st: &AppState) -> String {
    st.data_dir.to_string_lossy().into_owned()
}

/// How much of its limits an account has used. Null when the app must not ask for it.
pub async fn usage(st: &AppState, id: &str) -> AppResult<Value> {
    let provider = get(&st.db.lock(), id)?;
    if provider.removed || !provider.settings.enabled || !provider.settings.usage {
        return Ok(Value::Null);
    }
    probe(st, id, &data_dir(st), &["usage"], Some(Value::Null)).await
}

#[derive(Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Status {
    /// None when the CLI is not installed.
    pub binary: Option<PathBuf>,
    /// The app downloaded the program, so its version is pinned.
    pub managed: bool,
    pub home: Option<PathBuf>,
    pub version: Option<String>,
    pub newest: Option<String>,
    /// None when it could not be found out.
    pub signed_in: Option<bool>,
    pub account: Option<String>,
    pub plan: Option<String>,
    pub method: Option<String>,
    pub problem: Option<String>,
}

fn managed(st: &AppState, program: &Path) -> bool {
    program.starts_with(downloads(st))
}

pub async fn status(st: &AppState, id: &str) -> AppResult<Status> {
    status_with(st, id, true).await
}

/// `newest` asks the registry for the newest version too, which can wait for the network.
async fn status_with(st: &AppState, id: &str, newest: bool) -> AppResult<Status> {
    let provider = active(&st.db.lock(), id)?;
    let Some(program) = installed_program(st, &provider)? else {
        return Ok(Status { home: provider.home(), ..Status::default() });
    };
    let launch = launch_with(st, &provider, Some(program.clone()), true).await?;
    let question: &[&str] = if newest { &["status"] } else { &["status", "quick"] };
    let mut status: Status = serde_json::from_value(ask(st, &provider, &launch, &data_dir(st), question, PROBE_SECONDS).await?)?;
    status.managed = managed(st, &program);
    if status.managed {
        status.newest = None;
    }
    status.binary = Some(program);
    status.home = status.home.or_else(|| provider.home());
    if status.signed_in == Some(false) {
        st.signed_out.lock().insert(id.to_owned());
    } else {
        st.signed_out.lock().remove(id);
    }
    Ok(status)
}

/// Refuses a provider to which nobody is signed in. What cannot be found out does not keep an agent from starting.
pub async fn require_sign_in(st: &AppState, id: &str) -> AppResult<()> {
    if id == ECHO || !status_with(st, id, false).await.is_ok_and(|status| status.signed_in == Some(false)) {
        return Ok(());
    }
    let provider = get(&st.db.lock(), id)?;
    Err(AppError::new("provider_signed_out", format!("{} is not signed in. Sign in under Settings → Providers.", provider.name())))
}

/// Runs the sign-in of the CLI in a floating terminal, because it can ask the user for a code.
pub async fn sign_in(st: &AppState, id: &str) -> AppResult<Terminal> {
    let provider = active(&st.db.lock(), id)?;
    if !provider.built_in() && provider.settings.home.is_none() {
        // This would replace the account of the default folder.
        return Err(invalid(format!("{} uses the sign-in of {}. Sign in there.", provider.name(), provider.runtime.label())));
    }
    let launch = launch(st, id).await?;
    let file = st.data_dir.join(format!("{LAUNCH_FILE}-{}.json", store::new_id()));
    let argv = probe_command(st, provider.runtime, &["login", &file.to_string_lossy()])?;
    let hc = st.hc()?;
    crate::mcp::write_private(&file, &launch.for_probe().to_string())?;
    let started = crate::folder_terminal::create_floating(hc, &argv, &user_home().to_string_lossy()).await;
    if started.is_err() {
        let _ = std::fs::remove_file(&file);
    } else {
        // A terminal that stops before the CLI has read the file would leave its secrets on the disk.
        tokio::spawn(async move {
            tokio::time::sleep(SIGN_IN_READ).await;
            let _ = std::fs::remove_file(file);
        });
    }
    started
}

/// Lets the CLI update itself and returns what it said.
pub async fn update(st: &AppState, id: &str) -> AppResult<String> {
    let provider = active(&st.db.lock(), id)?;
    let label = provider.runtime.label();
    let refused = |message: String| AppError::new("provider_program", message);
    let program = installed_program(st, &provider)?.ok_or_else(|| refused(format!("{label} is not installed.")))?;
    if managed(st, &program) {
        return Err(refused(format!("Herdsman downloaded this program and keeps its version. Install {label} yourself to use another one.")));
    }
    // Codex only knows how it was installed when it has the default folder.
    let launch = Launch { binary: Some(program), env: own_variables(st, &provider, true).await?, ..Launch::default() };
    let answer = ask(st, &provider, &launch, &data_dir(st), &["update"], UPDATE_SECONDS).await?;
    let output = answer["output"].as_str().map(str::trim).filter(|output| !output.is_empty());
    if answer["ok"] == true {
        return Ok(output.unwrap_or_default().to_owned());
    }
    Err(AppError::new("provider_failed", output.map_or_else(|| format!("Could not update {label}."), str::to_owned)))
}

#[cfg(test)]
mod tests {
    use super::super::{add, change, remove};
    use super::*;
    use crate::agent;
    use crate::hc::Hc;
    use std::os::unix::fs::PermissionsExt;
    use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
    use std::sync::Arc;

    const CLAUDE_ACCOUNT: [&str; 4] = ["ANTHROPIC_*", "CLAUDE_CODE_OAUTH_*", "CLAUDE_CODE_USE_*", "CLAUDE_SECURESTORAGE_CONFIG_DIR"];
    const CODEX_ACCOUNT: [&str; 4] = ["OPENAI_*", "CODEX_ACCESS_TOKEN", "CODEX_API_KEY", "CODEX_SQLITE_HOME"];

    /// An app with a stand-in for hc, which writes down its arguments and its input and gives the answer of the test.
    struct App {
        root: PathBuf,
        st: AppState,
        _dir: tempfile::TempDir,
    }

    impl App {
        fn new() -> Self {
            let dir = tempfile::tempdir().unwrap();
            let root = dir.path().canonicalize().unwrap();
            script(&root.join("hc"), "cd \"$(dirname \"$0\")\"\nprintf '%s\\n' \"$@\" > argv\n[ \"$1\" = exec ] && cat > stdin\ncat stderr >&2\ncat stdout\nexit $(cat code)");
            // Without these, a machine without the CLIs would download them.
            script(&root.join("data/runtimes/claude/claude"), "");
            script(&root.join("data/runtimes/codex/bin/codex"), "");
            script(&root.join("cli"), "");
            let db = store::open(&root.join("data/herdsman.db")).unwrap();
            let hc = Hc { bin: root.join("hc") };
            let st = AppState::new(Box::new(|_, _| {}), db, root.join("data"), Some(hc), Some("/bin/node".into()), "/app/index.mjs".into());
            let app = Self { root, st, _dir: dir };
            app.answer(0, "", "");
            app
        }

        fn answer(&self, code: i32, stdout: &str, stderr: &str) {
            for (name, text) in [("code", code.to_string().as_str()), ("stdout", stdout), ("stderr", stderr)] {
                std::fs::write(self.root.join(name), text).unwrap();
            }
        }

        /// The arguments of the last call.
        fn argv(&self) -> Option<Vec<String>> {
            let argv = std::fs::read_to_string(self.root.join("argv")).ok()?;
            std::fs::remove_file(self.root.join("argv")).unwrap();
            Some(argv.lines().map(str::to_owned).collect())
        }

        fn input(&self) -> Value {
            serde_json::from_str(&std::fs::read_to_string(self.root.join("stdin")).unwrap()).unwrap()
        }

        /// A second account with a folder, a program, an argument and a secret.
        async fn account(&self, engine: &str) -> Provider {
            let home = self.root.join(format!("{engine}-account"));
            let id = add(&self.st.db.lock(), engine, &format!("My {engine}"), None, home.to_str()).unwrap().id;
            let program = self.root.join("cli");
            self.set(&id, json!({"binary": program, "args": ["--extra"], "env": [{"name": "KEY", "value": "s3cr3t", "secret": true}]})).await
        }

        async fn set(&self, id: &str, value: Value) -> Provider {
            change(&self.st, id, value.as_object().unwrap().clone()).await.ok().unwrap()
        }
    }

    fn script(path: &Path, body: &str) {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, format!("#!/bin/sh\n{body}\n")).unwrap();
        std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o700)).unwrap();
    }

    fn after<'a>(argv: &'a [String], flag: &str) -> Option<&'a str> {
        argv.iter().skip_while(|arg| *arg != flag).nth(1).map(String::as_str)
    }

    /// What the agents of a provider get when the user has set `env`, and what they do not inherit.
    fn variables(runtime: Runtime, home: Option<&str>, env: &[(&str, &str)]) -> (Value, Vec<&'static str>) {
        let env = env.iter().map(|(name, value)| (name.to_string(), value.to_string())).collect();
        let (env, unset) = environment(runtime, home, env);
        (json!(env), unset)
    }

    #[test]
    fn a_provider_without_an_account_of_its_own_inherits_everything() {
        for runtime in [Runtime::Claude, Runtime::Codex] {
            assert_eq!(variables(runtime, None, &[]), (json!({}), vec![]));
            assert_eq!(variables(runtime, None, &[("HTTPS_PROXY", "proxy")]), (json!({"HTTPS_PROXY": "proxy"}), vec![]));
        }
        // A model chooses no account.
        for name in ["ANTHROPIC_MODEL", "ANTHROPIC_DEFAULT_OPUS_MODEL", "ANTHROPIC_SMALL_FAST_MODEL"] {
            assert_eq!(variables(Runtime::Claude, None, &[(name, "opus")]).1, Vec::<&str>::new(), "{name}");
        }
    }

    #[test]
    fn only_the_sign_in_of_its_own_folder_counts() {
        assert_eq!(variables(Runtime::Codex, Some("/own"), &[]), (json!({"CODEX_HOME": "/own"}), CODEX_ACCOUNT.to_vec()));
        assert_eq!(variables(Runtime::Claude, Some("/own"), &[]), (json!({
            "CLAUDE_CONFIG_DIR": "/own", "ANTHROPIC_CONFIG_DIR": "/own/anthropic", "CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG": "1",
        }), CLAUDE_ACCOUNT.to_vec()));
        let (chosen, _) = variables(Runtime::Claude, Some("/own"), &[("ANTHROPIC_CONFIG_DIR", "/mine")]);
        assert_eq!(chosen["ANTHROPIC_CONFIG_DIR"], "/mine");
    }

    #[test]
    fn a_variable_of_an_account_keeps_the_inherited_ones_out() {
        for (runtime, name, unset) in [
            (Runtime::Claude, "ANTHROPIC_BASE_URL", CLAUDE_ACCOUNT), (Runtime::Claude, "CLAUDE_CODE_USE_BEDROCK", CLAUDE_ACCOUNT),
            (Runtime::Codex, "OPENAI_API_KEY", CODEX_ACCOUNT), (Runtime::Codex, "CODEX_ACCESS_TOKEN", CODEX_ACCOUNT),
        ] {
            assert_eq!(variables(runtime, None, &[(name, "own")]), (json!({(name): "own"}), unset.to_vec()));
        }
    }

    #[test]
    fn settings_files_cannot_send_a_key_of_its_own_elsewhere() {
        for name in ["ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_API_KEY"] {
            let (env, unset) = variables(Runtime::Claude, None, &[(name, "key")]);
            assert_eq!((env, unset), (json!({(name): "key", "CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST": "1"}), CLAUDE_ACCOUNT.to_vec()));
            assert_eq!(variables(Runtime::Claude, None, &[(name, "")]).0, json!({(name): ""}), "an empty key is none");
        }
        // Claude would ignore this token then.
        let (env, _) = variables(Runtime::Claude, Some("/own"), &[("CLAUDE_CODE_OAUTH_TOKEN", "token")]);
        assert_eq!(env["CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST"], Value::Null);
    }

    #[tokio::test]
    async fn a_program_of_the_app_gets_the_variables_of_a_provider() {
        let launch = Launch { env: [("REGION".to_owned(), "eu".to_owned())].into(), unset: vec!["HOM*", "PAT"], ..Launch::default() };
        let mut command = tokio::process::Command::new("/usr/bin/env");
        launch.apply(&mut command);
        let output = String::from_utf8(command.output().await.unwrap().stdout).unwrap();
        let names: Vec<_> = output.lines().filter_map(|line| line.split_once('=')).collect();
        assert!(names.contains(&("REGION", "eu")) && names.iter().any(|(name, _)| *name == "PATH"));
        assert!(!names.iter().any(|(name, _)| *name == "HOME"));
    }

    #[tokio::test]
    async fn agents_of_claude_get_the_size_at_which_to_compact() {
        const SIZE: &str = "CLAUDE_CODE_AUTO_COMPACT_WINDOW";
        let app = App::new();
        for (id, change, expected) in [
            ("claude", json!({}), None),
            ("claude", json!({"compact_at": 300_000}), Some("300000")),
            ("claude", json!({"env": [{"name": SIZE, "value": "400000", "secret": false}]}), Some("400000")),
            ("claude", json!({"compact_at": null, "env": []}), None),
            ("codex", json!({"compact_at": 300_000}), None),
        ] {
            app.set(id, change).await;
            let launch = launch(&app.st, id).await.ok().unwrap();
            assert_eq!(launch.env.get(SIZE).map(String::as_str), expected);
        }
    }

    #[tokio::test]
    async fn a_session_gets_the_settings_of_its_provider_in_a_private_file() {
        let app = App::new();
        let st = &app.st;
        app.answer(0, r#"{"address": "t1", "state": "live"}"#, "");
        let project = store::project_add(&st.db.lock(), "Demo", app.root.to_str().unwrap()).unwrap();
        let session = |provider: &str| store::session_insert(&st.db.lock(), &store::Folder::project(&project), provider, "ask", None).unwrap();
        for engine in ["claude", "codex"] {
            // Nothing is set up for this one, and what an earlier start left does not count.
            let plain = session(engine);
            let file = launch_path(&st.session_dir(&plain.id));
            std::fs::create_dir_all(file.parent().unwrap()).unwrap();
            std::fs::write(&file, "old").unwrap();
            agent::spawn_new_sidecar(st, &plain).await.unwrap();
            let argv = app.argv().unwrap();
            assert_eq!((after(&argv, "--engine"), after(&argv, "--provider-id"), after(&argv, "--provider-file")), (Some(engine), Some(engine), None));
            assert!(engine == "claude" && !cfg!(target_os = "macos") || after(&argv, "--binary").is_some_and(|path| path.ends_with(engine)));
            assert!(!file.exists());
            assert_eq!(argv.iter().any(|arg| arg == "--compact-ahead"), engine == "claude");

            let provider = app.account(engine).await;
            app.set(&provider.id, json!({"compact_ahead": false})).await;
            let own = session(&provider.id);
            let file = launch_path(&st.session_dir(&own.id));
            agent::spawn_new_sidecar(st, &own).await.unwrap();
            let argv = app.argv().unwrap();
            assert_eq!((after(&argv, "--engine"), after(&argv, "--provider-id")), (Some(engine), Some(provider.id.as_str())));
            assert_eq!((after(&argv, "--binary"), after(&argv, "--provider-file")), (app.root.join("cli").to_str(), file.to_str()));
            assert!(!argv.iter().any(|arg| arg.contains("s3cr3t") || arg.contains("--extra") || arg == "--compact-ahead"), "{argv:?}");
            assert_eq!(file.metadata().unwrap().permissions().mode() & 0o777, 0o600);
            let expected = json!(launch(st, &provider.id).await.ok().unwrap());
            assert_eq!((&expected["env"]["KEY"], &expected["args"]), (&json!("s3cr3t"), &json!(["--extra"])));
            assert_eq!(serde_json::from_slice::<Value>(&std::fs::read(&file).unwrap()).unwrap(), expected);

            // The sidecar does not come up, and later hc does not even start it.
            std::fs::write(file.with_file_name("metadata-startup-error"), "broken").unwrap();
            assert!(agent::wait_for_sidecar(st, &own.id).await.is_err());
            assert!(!file.exists());
            app.answer(0, r#"{"error": {"kind": "busy", "message": "no"}}"#, "");
            assert_eq!(agent::spawn_new_sidecar(st, &own).await.err().unwrap().code, "hc_busy");
            assert!(app.argv().unwrap().contains(&"--provider-file".to_owned()) && !file.exists());
            app.answer(0, r#"{"address": "t1", "state": "live"}"#, "");
        }
        let echo = session("echo");
        agent::spawn_new_sidecar(st, &echo).await.unwrap();
        let argv = app.argv().unwrap();
        assert_eq!((after(&argv, "--provider-id"), after(&argv, "--binary"), after(&argv, "--provider-file")), (Some("echo"), None, None));
    }

    #[tokio::test]
    async fn nothing_starts_when_a_part_of_the_account_is_missing() {
        let app = App::new();
        let provider = app.account("claude").await;
        let fails = |code: &'static str, part: String| {
            let (st, id) = (&app.st, provider.id.clone());
            async move {
                let error = launch(st, &id).await.err().unwrap();
                assert_eq!(error.code, code);
                assert!(error.message.contains(&part), "{}", error.message);
            }
        };
        std::fs::rename(app.root.join("cli"), app.root.join("moved")).unwrap();
        fails("provider_program", app.root.join("cli").display().to_string()).await;
        std::fs::rename(app.root.join("moved"), app.root.join("cli")).unwrap();

        let home = provider.home().unwrap();
        std::fs::remove_dir(&home).unwrap();
        fails("invalid_provider", home.display().to_string()).await;
        assert!(!home.exists());
        std::fs::create_dir(&home).unwrap();
        assert!(launch(&app.st, &provider.id).await.is_ok());

        // The entry is gone from the Keychain when the app starts the next time.
        delete_secrets(&app.st, provider.secrets()).await;
        fails("provider_secret", "KEY of My claude".into()).await;
        remove(&app.st, &provider.id).await.unwrap();
        fails("provider_removed", "My claude was removed".into()).await;
    }

    #[tokio::test]
    async fn a_question_goes_through_hc_without_a_trace_of_the_secret() {
        let app = App::new();
        let provider = app.account("codex").await;
        app.answer(0, r#"[{"id": "thread"}]"#, "a warning\n");
        let answer = probe(&app.st, &provider.id, "/work", &["thread", "thread-1"], None).await.unwrap();
        assert_eq!(answer, json!([{"id": "thread"}]));
        assert_eq!(app.argv().unwrap(), [
            "exec", "-i", "--timeout", "35", "--cwd", "/work", "--", "/bin/node", "/app/probe.mjs", "codex", "thread", "thread-1",
        ]);
        assert_eq!(app.input(), json!({
            "path": std::env::var("PATH").unwrap(), "binary": app.root.join("cli"), "args": ["--extra"],
            "env": {"CODEX_HOME": provider.home(), "KEY": "s3cr3t"}, "unset": CODEX_ACCOUNT,
        }));

        for (code, stdout, stderr, message) in [
            (1, "", "node: a note\nRun codex login.\n", "Run codex login."),
            (1, "", "", "Could not get an answer from Codex."),
            (124, "", "[hc] timed out after 35001 ms: ended\n", "Codex did not answer in time."),
            (0, "no JSON", "", "Could not read the answer of Codex."),
        ] {
            app.answer(code, stdout, stderr);
            let error = probe(&app.st, &provider.id, "/work", &["threads"], Some(json!([]))).await.unwrap_err();
            assert_eq!((error.code.as_str(), error.message.as_str()), ("provider_failed", message));
        }
    }

    /// A Keychain that asks the user, who refuses until the test allows it.
    #[derive(Default)]
    struct Dialogs {
        asked: AtomicUsize,
        allowed: AtomicBool,
    }

    impl SecretStore for Dialogs {
        fn get(&self, _: &str) -> AppResult<Option<String>> {
            self.asked.fetch_add(1, Ordering::SeqCst);
            std::thread::sleep(std::time::Duration::from_millis(50));
            if self.allowed.load(Ordering::SeqCst) { Ok(Some("s3cr3t".into())) } else { Err(AppError::new("keychain", "refused")) }
        }

        fn set(&self, _: &str, _: &str) -> AppResult<()> {
            Ok(())
        }

        fn delete(&self, _: &str) -> AppResult<()> {
            Ok(())
        }
    }

    #[tokio::test]
    async fn a_refused_secret_is_only_asked_for_again_when_the_user_does_something() {
        let mut app = App::new();
        let dialogs = Arc::new(Dialogs::default());
        app.st.secrets = dialogs.clone();
        app.answer(0, "{}", "");
        let id = app.account("claude").await.id;
        let asked = || dialogs.asked.swap(0, Ordering::SeqCst);
        let st = &app.st;

        for expected in [1, 0, 0] {
            assert_eq!(usage(st, &id).await.unwrap_err().code, "provider_secret");
            assert_eq!(asked(), expected, "a poll");
        }
        assert_eq!(launch(st, &id).await.err().unwrap().code, "provider_secret");
        assert_eq!(asked(), 1, "a start");
        assert_eq!(status(st, &id).await.err().unwrap().code, "provider_secret");
        assert_eq!(asked(), 1, "a check of the state");
        assert!(usage(st, &id).await.is_err());
        assert_eq!(asked(), 0, "a poll after them");
        app.set(&id, json!({"color": 1})).await;
        assert!(usage(st, &id).await.is_err());
        assert_eq!(asked(), 1, "a poll after a change");
        assert!(app.argv().is_none(), "the CLI does not run without its secret");

        // Two tasks at once, then never again.
        app.set(&id, json!({"color": 2})).await;
        dialogs.allowed.store(true, Ordering::SeqCst);
        let (poll, start) = tokio::join!(usage(st, &id), launch(st, &id));
        assert!(poll.is_ok());
        assert_eq!(start.ok().unwrap().env["KEY"], "s3cr3t");
        assert_eq!(asked(), 1);
        assert!(status(st, &id).await.is_ok() && launch(st, &id).await.is_ok());
        assert_eq!(asked(), 0);
    }

    #[tokio::test]
    async fn the_usage_is_not_read_without_permission() {
        let app = App::new();
        let id = app.account("codex").await.id;
        app.answer(0, r#"{"ts": 1, "limits": {}}"#, "");
        assert_eq!(usage(&app.st, &id).await.unwrap(), json!({"ts": 1, "limits": {}}));
        assert_eq!(app.argv().unwrap().last().unwrap(), "usage");
        for change in [json!({"usage": false}), json!({"usage": true, "enabled": false})] {
            app.set(&id, change).await;
            assert_eq!(usage(&app.st, &id).await.unwrap(), Value::Null);
        }
        remove(&app.st, &id).await.unwrap();
        assert_eq!(usage(&app.st, &id).await.unwrap(), Value::Null);
        assert_eq!(usage(&app.st, "unknown").await.unwrap_err().code, "provider_unknown");
        assert!(app.argv().is_none());
    }

    #[tokio::test]
    async fn the_state_names_the_program_and_remembers_who_is_signed_out() {
        let app = App::new();
        let st = &app.st;
        let provider = app.account("claude").await;
        let answer = |signed_in: Value| json!({"version": "2.1.0", "newest": "2.2.0", "signed_in": signed_in, "account": "me@example.test", "method": "subscription"}).to_string();
        app.answer(0, &answer(json!(false)), "");
        assert_eq!(json!(status(st, &provider.id).await.unwrap()), json!({
            "binary": app.root.join("cli"), "managed": false, "home": provider.home(), "version": "2.1.0", "newest": "2.2.0", "signed_in": false,
            "account": "me@example.test", "plan": null, "method": "subscription", "problem": null,
        }));
        assert!(st.signed_out.lock().contains(&provider.id));
        assert_eq!(app.argv().unwrap().last().unwrap(), "status");
        // The check before a start does not wait for the newest version.
        assert_eq!(require_sign_in(st, &provider.id).await.unwrap_err().code, "provider_signed_out");
        let argv = app.argv().unwrap();
        assert_eq!(argv[argv.len() - 2..], ["status", "quick"]);
        for (known, out) in [(json!(true), false), (json!(false), true), (json!(null), false)] {
            app.answer(0, &answer(known), "");
            status(st, &provider.id).await.unwrap();
            assert_eq!(st.signed_out.lock().contains(&provider.id), out);
        }

        // The version of a program that the app downloaded is pinned.
        app.set(&provider.id, json!({"binary": st.data_dir.join("runtimes/claude/claude")})).await;
        let managed = status(st, &provider.id).await.unwrap();
        assert_eq!((managed.managed, managed.newest, managed.version.as_deref()), (true, None, Some("2.1.0")));
        assert_eq!(update(st, &provider.id).await.unwrap_err().code, "provider_program");
    }

    #[tokio::test]
    async fn signing_in_runs_in_a_floating_terminal() {
        let app = App::new();
        let st = &app.st;
        let provider = app.account("claude").await;
        app.answer(0, r#"{"address": "t9", "state": "live"}"#, "");
        assert_eq!(sign_in(st, &provider.id).await.unwrap().address, "t9");
        let argv = app.argv().unwrap();
        let file = PathBuf::from(argv.last().unwrap());
        assert_eq!(argv[argv.len() - 5..argv.len() - 1], ["/bin/node", "/app/probe.mjs", "claude", "login"]);
        assert_eq!(after(&argv, "--cwd"), user_home().to_str());
        assert!(["herdsman.app=1", "herdsman.kind=floating-terminal"].iter().all(|label| argv.contains(&label.to_string())));
        assert!(!argv.iter().any(|arg| arg.contains("s3cr3t")));
        assert_eq!((file.parent(), file.metadata().unwrap().permissions().mode() & 0o777), (Some(st.data_dir.as_path()), 0o600));
        assert!(file.file_name().unwrap().to_str().unwrap().starts_with(LAUNCH_FILE), "the sweep finds it");
        let handed: Value = serde_json::from_slice(&std::fs::read(&file).unwrap()).unwrap();
        assert_eq!(handed, launch(st, &provider.id).await.ok().unwrap().for_probe());
        // Also when the terminal stops before the CLI has read it.
        tokio::time::sleep(SIGN_IN_READ * 2).await;
        assert!(!file.exists());

        app.answer(0, r#"{"error": {"kind": "busy", "message": "no"}}"#, "");
        assert_eq!(sign_in(st, &provider.id).await.unwrap_err().code, "hc_busy");
        assert!(!PathBuf::from(app.argv().unwrap().last().unwrap()).exists());

        // It would sign in the account of the default folder.
        let shared = add(&st.db.lock(), "claude", "Shared", None, None).unwrap();
        assert_eq!(sign_in(st, &shared.id).await.unwrap_err().code, "invalid_provider");
        assert!(app.argv().is_none());
    }

    #[tokio::test]
    async fn an_update_says_what_the_cli_said() {
        let app = App::new();
        let provider = app.account("codex").await;
        app.answer(0, r#"{"ok": true, "output": " Updated to 0.180.0.\n"}"#, "");
        assert_eq!(update(&app.st, &provider.id).await.unwrap(), "Updated to 0.180.0.");
        let argv = app.argv().unwrap();
        assert_eq!((after(&argv, "--timeout"), argv.last().map(String::as_str)), (Some("600"), Some("update")));
        assert_eq!(app.input(), json!({
            "path": std::env::var("PATH").unwrap(), "binary": app.root.join("cli"), "args": [], "env": {"KEY": "s3cr3t"}, "unset": [],
        }));
        for (output, message) in [("Could not detect the installation.", "Could not detect the installation."), ("", "Could not update Codex.")] {
            app.answer(0, &json!({"ok": false, "output": output}).to_string(), "");
            let error = update(&app.st, &provider.id).await.unwrap_err();
            assert_eq!((error.code.as_str(), error.message.as_str()), ("provider_failed", message));
        }
    }
}
