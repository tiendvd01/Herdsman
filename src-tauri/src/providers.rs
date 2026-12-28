//! Providers: the accounts of Claude and Codex with which agents run. Each one is a row whose settings are JSON.
//! The values of its secret variables live in the Keychain, and the row only names their entries.
use crate::agent_runtime::{executable, Runtime};
use crate::commands::St;
use crate::error::{AppError, AppResult};
use crate::hc::Terminal;
use crate::state::AppState;
use crate::store;
use rusqlite::{params, types::Type, Connection, OptionalExtension, Row};
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::collections::HashSet;
use std::os::unix::fs::DirBuilderExt;
use std::path::{Component, Path, PathBuf};

mod run;
pub use run::*;

/// The test engine. It has no account and no row, and is always there.
const ECHO: &str = "echo";

/// Names that the app needs itself. `*` at the end stands for any rest.
const RESERVED: [&str; 5] = ["PATH", "HOME", "NODE_OPTIONS", "HC_*", "HERDSMAN_*"];
/// Names that would move the config folder or a part of it.
const FOLDERS: [&str; 4] = ["CLAUDE_CONFIG_DIR", "CODEX_HOME", "CLAUDE_SECURESTORAGE_CONFIG_DIR", "CODEX_SQLITE_HOME"];

#[derive(Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct Settings {
    /// Empty while one of the two from the start has the name of its agent.
    pub name: String,
    /// One of the project colors.
    pub color: Option<u8>,
    pub enabled: bool,
    /// The program that the user chose in place of the installed one.
    pub binary: Option<String>,
    /// The config folder, None for the default one. It never changes, because Claude keeps the sign-in under exactly this text.
    pub home: Option<String>,
    pub args: Vec<String>,
    pub env: Vec<Variable>,
    /// Whether the app may read the usage of the account.
    pub usage: bool,
    pub models: Models,
    /// Whether the first message after a long break compacts a large conversation of Claude. The message box decides.
    pub compact_idle: bool,
    /// Whether Claude writes the summary of a compaction ahead while it works.
    pub compact_ahead: bool,
    /// The size in tokens near which Claude compacts by itself, None for its own choice.
    pub compact_at: Option<u32>,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            name: String::new(), color: None, enabled: true, binary: None, home: None, args: Vec::new(), env: Vec::new(),
            usage: true, models: Models::default(), compact_idle: true, compact_ahead: true, compact_at: None,
        }
    }
}

#[derive(Clone, Serialize, Deserialize)]
pub struct Variable {
    pub name: String,
    #[serde(flatten)]
    pub content: Content,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Content {
    Value(String),
    /// The ID of the entry in the Keychain that has the value.
    Secret(String),
}

/// What the user set for the models of a provider, by their IDs.
#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Models {
    pub hidden: Vec<String>,
    pub favorites: Vec<String>,
    pub order: Vec<String>,
    /// Models that the CLI does not list.
    pub custom: Vec<String>,
}

#[derive(Clone)]
pub struct Provider {
    pub id: String,
    pub(crate) runtime: Runtime,
    /// Kept so that its sessions can name it.
    pub removed: bool,
    pub settings: Settings,
}

impl Provider {
    pub fn name(&self) -> &str {
        if self.settings.name.is_empty() { self.runtime.label() } else { &self.settings.name }
    }

    /// Whether it is one of the two from the start.
    fn built_in(&self) -> bool {
        self.id == self.runtime.name()
    }

    /// Where the CLI keeps the sign-in, the settings and the conversations of this account.
    pub fn home(&self) -> Option<PathBuf> {
        self.settings.home.as_ref().map(PathBuf::from).or_else(|| self.runtime.default_home())
    }

    /// Where Claude keeps the servers of the user: in its config folder, but next to the one that nobody has named.
    pub fn claude_json(&self) -> Option<PathBuf> {
        let named = self.settings.home.is_some() || self.runtime.named_home().is_some();
        self.home().map(|home| if named { home.join(".claude.json") } else { home.with_file_name(".claude.json") })
    }

    fn secrets(&self) -> HashSet<String> {
        self.settings.env.iter().filter_map(|variable| match &variable.content {
            Content::Secret(id) => Some(id.clone()),
            Content::Value(_) => None,
        }).collect()
    }

    /// What the window gets: a name that is never empty, and no secret.
    fn view(&self) -> Value {
        let settings = &self.settings;
        let env: Vec<_> = settings.env.iter().map(|Variable { name, content }| match content {
            Content::Value(value) => json!({"name": name, "value": value, "secret": false}),
            Content::Secret(_) => json!({"name": name, "value": null, "secret": true}),
        }).collect();
        json!({
            "id": self.id, "engine": self.runtime.name(), "name": self.name(), "color": settings.color,
            "enabled": settings.enabled, "removed": self.removed, "binary": settings.binary, "home": settings.home,
            "args": settings.args, "env": env, "usage": settings.usage, "models": settings.models,
            "compact_idle": settings.compact_idle, "compact_ahead": settings.compact_ahead, "compact_at": settings.compact_at,
        })
    }
}

const SELECT: &str = "SELECT id, engine, settings, removed_at IS NOT NULL FROM providers";

fn row(r: &Row) -> rusqlite::Result<Provider> {
    let (engine, settings): (String, String) = (r.get(1)?, r.get(2)?);
    let unreadable = |error: serde_json::Error| rusqlite::Error::FromSqlConversionFailure(2, Type::Text, error.into());
    Ok(Provider {
        id: r.get(0)?,
        runtime: Runtime::of(&engine).ok_or(rusqlite::Error::InvalidQuery)?,
        // An account whose settings cannot be read must not run as the default one.
        settings: serde_json::from_str(&settings).map_err(unreadable)?,
        removed: r.get(3)?,
    })
}

/// Every provider, also the removed ones: Claude before Codex, then by age, so that the two from the start come first.
pub fn list(c: &Connection) -> AppResult<Vec<Provider>> {
    let mut query = c.prepare(&format!("{SELECT} ORDER BY engine, created_at, id"))?;
    let providers = query.query_map([], row)?.collect::<Result<_, _>>()?;
    Ok(providers)
}

pub fn get(c: &Connection, id: &str) -> AppResult<Provider> {
    c.query_row(&format!("{SELECT} WHERE id = ?1"), [id], row).optional()?
        .ok_or_else(|| AppError::new("provider_unknown", "Herdsman does not know this provider."))
}

/// A provider that agents can run with, also when it is off. The secrets of a removed one are gone.
fn active(c: &Connection, id: &str) -> AppResult<Provider> {
    let provider = get(c, id)?;
    if provider.removed {
        return Err(AppError::new("provider_removed", format!("{} was removed. Go on with a model of another provider.", provider.name())));
    }
    Ok(provider)
}

/// Whether no agent can start with it any more.
pub fn is_removed(c: &Connection, id: &str) -> AppResult<bool> {
    Ok(id != ECHO && get(c, id)?.removed)
}

/// The config folder of a provider, also of a removed one.
pub fn home_of(c: &Connection, id: &str) -> Option<PathBuf> {
    get(c, id).ok()?.home()
}

/// Where Claude keeps the servers of the user for this provider.
pub fn claude_json_of(c: &Connection, id: &str) -> Option<PathBuf> {
    get(c, id).ok()?.claude_json()
}

pub fn engine_of(c: &Connection, id: &str) -> AppResult<&'static str> {
    if id == ECHO {
        return Ok(ECHO);
    }
    Ok(get(c, id)?.runtime.name())
}

/// The one check for everything that starts with a provider for the first time. Sessions that have it go on without it.
/// Returns the engine.
pub fn usable(c: &Connection, id: &str) -> AppResult<&'static str> {
    // The fake engine is for development and tests: a release build knows no such provider.
    if id == ECHO && cfg!(debug_assertions) {
        return Ok(ECHO);
    }
    let provider = active(c, id)?;
    if !provider.settings.enabled {
        return Err(AppError::new("provider_off", format!("{} is turned off. Turn it on in Settings → Providers.", provider.name())));
    }
    Ok(provider.runtime.name())
}

/// The providers of an agent that are on, in their order.
fn on(c: &Connection, engine: &str) -> AppResult<Vec<Provider>> {
    Ok(list(c)?.into_iter().filter(|provider| provider.runtime.name() == engine && provider.settings.enabled && !provider.removed).collect())
}

/// The config folders of the providers of an agent that are on, each once, with the first provider that has it.
pub fn homes(c: &Connection, engine: &str) -> AppResult<Vec<(PathBuf, String)>> {
    let mut seen = HashSet::new();
    Ok(on(c, engine)?.into_iter()
        .filter_map(|provider| Some((provider.home()?, provider.id)))
        .filter(|(home, _)| seen.insert(canonical(home)))
        .collect())
}

/// The provider for work that only names an agent: `preferred` when it has this agent and is on, else the first one that is on.
pub fn for_task(c: &Connection, engine: &str, preferred: Option<&str>) -> AppResult<String> {
    let mut on: Vec<_> = on(c, engine)?.into_iter().map(|provider| provider.id).collect();
    if on.is_empty() {
        let label = Runtime::of(engine).map_or(engine, |runtime| runtime.label());
        return Err(AppError::new("provider_off", format!("{label} is turned off in Herdsman. No {label} provider is on.")));
    }
    let chosen = on.iter().position(|id| Some(id.as_str()) == preferred).unwrap_or(0);
    Ok(on.swap_remove(chosen))
}

fn invalid(message: impl Into<String>) -> AppError {
    AppError::new("invalid_provider", message)
}

/// `pattern` is a name, or a prefix when it ends in `*`.
fn matches(pattern: &str, name: &str) -> bool {
    pattern.strip_suffix('*').map_or(pattern == name, |prefix| name.starts_with(prefix))
}

/// `own` is the provider that gets the name.
fn valid_name(all: &[Provider], own: Option<&Provider>, name: &str) -> AppResult<String> {
    let name = name.trim();
    let shown = match own {
        Some(own) if name.is_empty() && own.built_in() => own.runtime.label(),
        _ => name,
    };
    if !(1..=40).contains(&shown.chars().count()) || shown.contains(char::is_control) {
        return Err(invalid("Enter a name of 1 to 40 characters on one line."));
    }
    let mut others = all.iter().filter(|other| !other.removed && own.is_none_or(|own| own.id != other.id));
    if others.any(|other| other.name().to_lowercase() == shown.to_lowercase()) {
        return Err(invalid(format!("Another provider has the name {shown}.")));
    }
    Ok(name.to_owned())
}

fn valid_color(color: Option<u8>) -> AppResult<Option<u8>> {
    if color.is_some_and(|color| !(1..=6).contains(&color)) {
        return Err(invalid("Choose one of the six colors."));
    }
    Ok(color)
}

fn user_home() -> PathBuf {
    std::env::var_os("HOME").unwrap_or_default().into()
}

fn expand(path: &str) -> PathBuf {
    match path.strip_prefix('~') {
        Some(rest) if rest.is_empty() || rest.starts_with('/') => user_home().join(rest.trim_start_matches('/')),
        _ => path.into(),
    }
}

fn valid_binary(runtime: Runtime, path: Option<String>) -> AppResult<Option<String>> {
    let Some(path) = path.as_deref().map(str::trim).filter(|path| !path.is_empty()).map(expand) else { return Ok(None) };
    if !path.is_absolute() {
        return Err(invalid("Enter the whole path of the program."));
    }
    let extension = path.extension().and_then(|extension| extension.to_str());
    if runtime == Runtime::Claude && matches!(extension, Some("js" | "mjs" | "cjs" | "ts" | "tsx" | "jsx")) {
        // The SDK starts such a file with Node, which then gets the arguments of the user.
        return Err(invalid("Enter the path of the claude command. A script of Node cannot be used."));
    }
    require_program(&path)?;
    Ok(Some(path.to_string_lossy().into_owned()))
}

fn require_program(path: &Path) -> AppResult<()> {
    if executable(path) {
        return Ok(());
    }
    Err(AppError::new("provider_program", format!("There is no program at {}.", path.display())))
}

/// The arguments of the app come after these and win. The refused ones win in every position, or get lost.
fn valid_args(runtime: Runtime, args: Vec<String>) -> AppResult<Vec<String>> {
    if runtime == Runtime::Claude {
        for arg in &args {
            match arg.split('=').next() {
                Some("--dangerously-skip-permissions") => return Err(invalid(
                    "--dangerously-skip-permissions turns off all questions in every mode. Choose Bypass in a thread instead.",
                )),
                Some("--settings") => return Err(invalid(
                    "--settings has no effect in some threads. Use variables, or the settings file in the config folder.",
                )),
                _ => {}
            }
        }
    }
    Ok(args)
}

fn valid_variable(provider: &Provider, name: &str) -> AppResult<()> {
    let starts_well = name.starts_with(|first: char| first.is_ascii_alphabetic() || first == '_');
    if !starts_well || !name.bytes().all(|byte| byte.is_ascii_alphanumeric() || byte == b'_') {
        return Err(invalid("The name of a variable has only letters, digits and _, and does not start with a digit."));
    }
    if FOLDERS.contains(&name) {
        return Err(invalid(format!("{name} cannot be set. The config folder of a provider is chosen when it is added.")));
    }
    if RESERVED.iter().any(|pattern| matches(pattern, name)) {
        return Err(invalid(format!("{name} cannot be set, because Herdsman needs it to run the agent.")));
    }
    if name == "CLAUDE_CODE_OAUTH_TOKEN" && provider.settings.home.is_none() {
        return Err(invalid(format!("{name} needs a provider with a config folder of its own. A key helper in the default folder goes before it.")));
    }
    Ok(())
}

fn valid_models(models: Models) -> AppResult<Models> {
    let ids = |ids: Vec<String>| {
        let mut seen = HashSet::new();
        ids.iter().map(|id| match id.trim() {
            "" => Err(invalid("Enter the ID of a model.")),
            id if !seen.insert(id) => Err(invalid(format!("{id} is in the list already."))),
            id => Ok(id.to_owned()),
        }).collect::<AppResult<Vec<_>>>()
    };
    Ok(Models { hidden: ids(models.hidden)?, favorites: ids(models.favorites)?, order: ids(models.order)?, custom: ids(models.custom)? })
}

/// Claude takes no other sizes.
fn valid_size(size: Option<u32>) -> AppResult<Option<u32>> {
    if size.is_some_and(|size| !(100_000..=1_000_000).contains(&size)) {
        return Err(invalid("Choose a size from 100,000 to 1,000,000 tokens."));
    }
    Ok(size)
}

/// The config folder in the text that the CLI gets from now on.
fn folder(input: &str) -> AppResult<PathBuf> {
    let path = user_home().join(expand(input));
    if path.components().any(|part| part == Component::ParentDir) {
        return Err(invalid("Enter the path of the folder without \"..\"."));
    }
    // This drops a slash at the end.
    Ok(path.components().collect())
}

/// The real path, also of a folder that does not exist yet.
fn canonical(path: &Path) -> PathBuf {
    path.ancestors()
        .find_map(|existing| Some(existing.canonicalize().ok()?.join(path.strip_prefix(existing).ok()?)))
        .unwrap_or_else(|| path.into())
}

/// Adds a provider, or brings back a removed one that has this folder. `home` is None for the default folder.
pub fn add(c: &Connection, engine: &str, name: &str, color: Option<u8>, home: Option<&str>) -> AppResult<Provider> {
    let runtime = Runtime::of(engine).ok_or_else(|| invalid("Choose Claude or Codex."))?;
    let tx = c.unchecked_transaction()?;
    let all = list(&tx)?;
    let mut settings = Settings { name: valid_name(&all, None, name)?, color: valid_color(color)?, ..Settings::default() };
    let mut id = store::new_id();
    if let Some(home) = home.map(str::trim).filter(|home| !home.is_empty()) {
        let mut home = folder(home)?;
        let real = canonical(&home);
        if real == canonical(&user_home()) {
            // Claude keeps the account of the default folder in a file there.
            return Err(invalid("Choose a folder of its own, not your home folder."));
        }
        let same = |other: &&Provider| other.home().is_some_and(|home| canonical(&home) == real);
        if let Some(owner) = all.iter().filter(|other| !other.removed).find(same) {
            return Err(invalid(format!("This folder belongs to {}.", owner.name())));
        }
        if let Some(removed) = all.iter().filter(|other| other.removed && other.runtime == runtime).find(same) {
            id = removed.id.clone();
            home = removed.home().unwrap_or(home);
        }
        std::fs::DirBuilder::new().recursive(true).mode(0o700).create(&home)
            .map_err(|error| invalid(format!("Could not create the folder {}. {error}", home.display())))?;
        settings.home = Some(home.to_string_lossy().into_owned());
    }
    tx.execute(
        "INSERT INTO providers (id, engine, settings, created_at) VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT (id) DO UPDATE SET settings = excluded.settings, removed_at = NULL",
        params![id, engine, serde_json::to_string(&settings)?, store::now_ms()],
    )?;
    tx.commit()?;
    get(c, &id)
}

#[derive(Deserialize)]
struct VariableInput {
    name: String,
    #[serde(default)]
    value: Option<String>,
    secret: bool,
}

fn parse<T: DeserializeOwned>(value: Value) -> AppResult<T> {
    // Without the error of serde, which can quote a secret.
    serde_json::from_value(value).map_err(|_| invalid("Could not read the new settings of the provider."))
}

/// Changes the settings that `change` names. Returns the provider as it was and as it is.
/// `env` has the variables in their new order. None as the content keeps the secret that is stored under that name.
fn save(c: &Connection, id: &str, change: Map<String, Value>, env: Option<Vec<(String, Option<Content>)>>) -> AppResult<(Provider, Provider)> {
    let tx = c.unchecked_transaction()?;
    let before = active(&tx, id)?;
    let runtime = before.runtime;
    let mut after = before.clone();
    let settings = &mut after.settings;
    for (key, value) in change {
        match key.as_str() {
            "name" => settings.name = valid_name(&list(&tx)?, Some(&before), &parse::<String>(value)?)?,
            "color" => settings.color = valid_color(parse(value)?)?,
            "enabled" => settings.enabled = parse(value)?,
            "binary" => settings.binary = valid_binary(runtime, parse(value)?)?,
            "args" => settings.args = valid_args(runtime, parse(value)?)?,
            "usage" => settings.usage = parse(value)?,
            "models" => settings.models = valid_models(parse(value)?)?,
            "compact_idle" => settings.compact_idle = parse(value)?,
            "compact_ahead" => settings.compact_ahead = parse(value)?,
            "compact_at" => settings.compact_at = valid_size(parse(value)?)?,
            _ => return Err(invalid(format!("{key} of a provider cannot be changed."))),
        }
    }
    if let Some(env) = env {
        let mut names = HashSet::new();
        settings.env = env.into_iter().map(|(name, content)| {
            valid_variable(&before, &name)?;
            if !names.insert(name.clone()) {
                return Err(invalid(format!("{name} is listed twice.")));
            }
            let stored = || before.settings.env.iter().find(|stored| stored.name == name && matches!(stored.content, Content::Secret(_)));
            let content = content.or_else(|| Some(stored()?.content.clone()))
                .ok_or_else(|| invalid(format!("Enter a value for {name}.")))?;
            Ok(Variable { name, content })
        }).collect::<AppResult<_>>()?;
    }
    tx.execute("UPDATE providers SET settings = ?2 WHERE id = ?1", params![id, serde_json::to_string(settings)?])?;
    tx.commit()?;
    Ok((before, after))
}

pub async fn change(st: &AppState, id: &str, mut change: Map<String, Value>) -> AppResult<Provider> {
    let mut values = Vec::new();
    let mut env = None;
    if let Some(input) = change.remove("env") {
        env = Some(parse::<Vec<VariableInput>>(input)?.into_iter().map(|VariableInput { name, value, secret }| {
            let content = match value {
                Some(value) if !secret => Some(Content::Value(value)),
                Some(value) if !value.is_empty() => {
                    let entry = store::new_id();
                    values.push((entry.clone(), value));
                    Some(Content::Secret(entry))
                }
                None if !secret => return Err(invalid(format!("Enter a value for {name}."))),
                _ => None,
            };
            Ok((name.trim().to_owned(), content))
        }).collect::<AppResult<_>>()?);
    }
    let entries: HashSet<_> = values.iter().map(|(entry, _)| entry.clone()).collect();
    // The new values come first and the old ones go last, so that the row never names an entry that does not exist.
    let saved = match store_secrets(st, values).await {
        Ok(()) => save(&st.db.lock(), id, change, env),
        Err(error) => Err(error),
    };
    let (unused, saved) = match saved {
        Ok((before, after)) => (&before.secrets() - &after.secrets(), Ok(after)),
        Err(error) => (entries, Err(error)),
    };
    delete_secrets(st, unused).await;
    let after = saved?;
    forget_refusals(st, &after);
    Ok(after)
}

/// The conversations and the sign-in stay in the config folder.
pub async fn remove(st: &AppState, id: &str) -> AppResult<()> {
    let provider = {
        let db = st.db.lock();
        let tx = db.unchecked_transaction()?;
        let provider = active(&tx, id)?;
        if provider.built_in() {
            return Err(invalid(format!("{} is there from the start and cannot be removed. Turn it off instead.", provider.name())));
        }
        let Settings { name, color, home, .. } = provider.settings.clone();
        let kept = Settings { name, color, home, enabled: false, ..Settings::default() };
        tx.execute(
            "UPDATE providers SET settings = ?2, removed_at = ?3 WHERE id = ?1",
            params![id, serde_json::to_string(&kept)?, store::now_ms()],
        )?;
        // Also what projects keep for it.
        tx.execute("DELETE FROM settings WHERE key GLOB ?1 || '_*_preference*'", [id])?;
        tx.commit()?;
        provider
    };
    delete_secrets(st, provider.secrets()).await;
    st.signed_out.lock().remove(id);
    Ok(())
}

fn changed(st: &AppState) {
    st.emit("providers:changed", json!({}));
}

#[tauri::command(async)]
pub fn provider_list(st: St<'_>) -> AppResult<Vec<Value>> {
    Ok(list(&st.db.lock())?.iter().map(Provider::view).collect())
}

#[tauri::command(async)]
pub fn provider_add(st: St<'_>, engine: String, name: String, color: Option<u8>, home: Option<String>) -> AppResult<Value> {
    let provider = add(&st.db.lock(), &engine, &name, color, home.as_deref())?;
    changed(&st);
    Ok(provider.view())
}

#[tauri::command]
pub async fn provider_change(st: St<'_>, id: String, change: Map<String, Value>) -> AppResult<Value> {
    let provider = self::change(&st, &id, change).await?;
    changed(&st);
    Ok(provider.view())
}

#[tauri::command]
pub async fn provider_remove(st: St<'_>, id: String) -> AppResult<()> {
    remove(&st, &id).await?;
    changed(&st);
    Ok(())
}

#[tauri::command]
pub async fn provider_status(st: St<'_>, id: String) -> AppResult<Status> {
    status(&st, &id).await
}

#[tauri::command]
pub async fn provider_sign_in(st: St<'_>, id: String) -> AppResult<Terminal> {
    sign_in(&st, &id).await
}

#[tauri::command]
pub async fn provider_update(st: St<'_>, id: String) -> AppResult<String> {
    update(&st, &id).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::secrets::{MemorySecrets, SecretStore};
    use std::os::unix::fs::{symlink, PermissionsExt};
    use std::sync::Arc;

    fn state(dir: &Path) -> (AppState, Arc<MemorySecrets>) {
        let db = store::open(&dir.join("herdsman.db")).unwrap();
        let mut st = AppState::new(Box::new(|_, _| {}), db, dir.into(), None, None, Default::default());
        let secrets = Arc::new(MemorySecrets::default());
        st.secrets = secrets.clone();
        (st, secrets)
    }

    async fn set(st: &AppState, id: &str, value: Value) -> AppResult<Provider> {
        change(st, id, value.as_object().unwrap().clone()).await
    }

    fn add_claude(st: &AppState, name: &str, home: Option<&Path>) -> AppResult<Provider> {
        add(&st.db.lock(), "claude", name, None, home.and_then(Path::to_str))
    }

    fn refused<T>(result: AppResult<T>, reason: &str) {
        let error = result.err().unwrap_or_else(|| panic!("not refused: {reason}"));
        assert_eq!(error.code, "invalid_provider");
        assert!(error.message.contains(reason), "{} does not say: {reason}", error.message);
    }

    fn mode(path: &Path) -> u32 {
        path.metadata().unwrap().permissions().mode() & 0o777
    }

    #[tokio::test]
    async fn a_name_belongs_to_one_provider_in_the_list() {
        let dir = tempfile::tempdir().unwrap();
        let (st, _) = state(dir.path());
        for (name, reason) in [
            (" claude ", "Another provider has the name claude."), ("", "1 to 40"), ("  ", "1 to 40"), (&"é".repeat(41), "1 to 40"), ("Two\nlines", "one line"),
        ] {
            refused(add_claude(&st, name, None), reason);
        }
        refused(add(&st.db.lock(), "claude", "Work", Some(7), None), "six colors");
        refused(add(&st.db.lock(), "echo", "Work", None, None), "Claude or Codex");
        let personal = add_claude(&st, &format!(" {} ", "é".repeat(40)), None).unwrap();
        assert_eq!(personal.name(), "é".repeat(40));
        refused(add(&st.db.lock(), "codex", &"É".repeat(40), None, None), "Another provider");

        // The two from the start go back to the name of their agent, unless someone else has it by then.
        assert_eq!(set(&st, "claude", json!({"name": "Work", "color": 6})).await.unwrap().name(), "Work");
        assert_eq!(set(&st, "claude", json!({"name": " "})).await.unwrap().view()["name"], "Claude");
        set(&st, "claude", json!({"name": "Work"})).await.unwrap();
        set(&st, &personal.id, json!({"name": "Claude"})).await.unwrap();
        refused(set(&st, "claude", json!({"name": ""})).await, "Another provider has the name Claude.");
        refused(set(&st, &personal.id, json!({"name": ""})).await, "1 to 40");
        set(&st, &personal.id, json!({"name": "CLAUDE"})).await.unwrap();
    }

    #[test]
    fn a_config_folder_belongs_to_one_provider() {
        let dir = tempfile::tempdir().unwrap();
        let dir = dir.path().canonicalize().unwrap();
        let (st, _) = state(&dir);
        for (runtime, owner) in [(Runtime::Claude, "Claude"), (Runtime::Codex, "Codex")] {
            let default = runtime.default_home().unwrap();
            let (parent, name) = (default.parent().unwrap().display(), default.file_name().unwrap().to_str().unwrap());
            let mut spellings = vec![format!("{parent}/{name}"), format!("{parent}/{name}/"), format!(" {parent}//./{name} ")];
            if default.parent() == Some(&user_home()) {
                spellings.extend([format!("~/{name}"), name.to_owned()]);
            }
            for spelling in &spellings {
                refused(add(&st.db.lock(), "claude", "Other", None, Some(spelling)), &format!("This folder belongs to {owner}."));
            }
        }
        refused(add(&st.db.lock(), "claude", "Other", None, Some("~")), "not your home folder");

        // The CLI gets the text without a slash, and only a new folder gets a mode.
        let home = dir.join("accounts/personal");
        let personal = add_claude(&st, "Personal", Some(&home.join(""))).unwrap();
        assert_eq!(personal.settings.home.as_deref(), home.to_str());
        assert_eq!(mode(&home), 0o700);
        let old = dir.join("old");
        std::fs::create_dir(&old).unwrap();
        std::fs::set_permissions(&old, std::fs::Permissions::from_mode(0o755)).unwrap();
        add(&st.db.lock(), "codex", "Old", None, old.to_str()).unwrap();
        assert_eq!(mode(&old), 0o755);

        let link = dir.join("link");
        symlink(dir.join("accounts"), &link).unwrap();
        let mut spellings = vec![home.join(""), dir.join("accounts/./personal"), link.join("personal")];
        if dir.join("ACCOUNTS").exists() {
            spellings.push(dir.join("accounts/PERSONAL"));
        }
        for spelling in &spellings {
            refused(add_claude(&st, "Other", Some(spelling)), "This folder belongs to Personal.");
        }
        refused(add(&st.db.lock(), "codex", "Other", None, home.to_str()), "This folder belongs to Personal.");
        refused(add_claude(&st, "Other", Some(&home.join("../personal"))), "..");
        refused(add_claude(&st, "Other", Some(&dir.join("herdsman.db"))), "Could not create the folder");
        // Nothing is made for a provider that is refused.
        refused(add_claude(&st, "Personal", Some(&dir.join("new"))), "Another provider");
        assert!(!dir.join("new").exists());

        // Without a folder the account of the CLI is shared.
        for (name, home) in [("Proxy", None), ("Second proxy", Some(Path::new(" ")))] {
            let shared = add_claude(&st, name, home).unwrap();
            assert_eq!((shared.settings.home.as_ref(), shared.home()), (None, Runtime::Claude.default_home()));
        }
    }

    #[tokio::test]
    async fn the_folder_of_a_removed_provider_brings_it_back() {
        let dir = tempfile::tempdir().unwrap();
        let dir = dir.path().canonicalize().unwrap();
        let (st, secrets) = state(&dir);
        let home = dir.join("personal");
        let personal = add(&st.db.lock(), "claude", "Personal", Some(2), home.to_str()).unwrap();
        set(&st, &personal.id, json!({
            "env": [{"name": "TOKEN", "value": "s3cr3t", "secret": true}], "args": ["--verbose"], "models": {"hidden": ["opus"]},
        })).await.unwrap();
        let project = store::project_add(&st.db.lock(), "demo", "/demo").unwrap().id;
        store::setting_set(&st.db.lock(), &format!("{}_permission_mode_preference", personal.id), "bypass").unwrap();
        store::project_preference_set(&st.db.lock(), &project, &personal.id, "model", Some("haiku")).unwrap();
        st.signed_out.lock().insert(personal.id.clone());

        remove(&st, &personal.id).await.unwrap();
        let removed = get(&st.db.lock(), &personal.id).unwrap();
        assert_eq!(removed.view(), json!({
            "id": personal.id, "engine": "claude", "name": "Personal", "color": 2, "enabled": false, "removed": true, "binary": null,
            "home": home, "args": [], "env": [], "usage": true, "models": {"hidden": [], "favorites": [], "order": [], "custom": []},
            "compact_idle": true, "compact_ahead": true, "compact_at": null,
        }));
        assert!(home.is_dir() && secrets.len() == 0 && st.signed_out.lock().is_empty());
        assert_eq!(store::setting_get(&st.db.lock(), &format!("{}_permission_mode_preference", personal.id)).unwrap(), None);
        assert_eq!(store::preference(&st.db.lock(), &project, &personal.id, "model").unwrap(), None);
        assert_eq!(set(&st, &personal.id, json!({"name": "Again"})).await.err().unwrap().code, "provider_removed");
        assert_eq!(remove(&st, &personal.id).await.unwrap_err().code, "provider_removed");
        assert_eq!(engine_of(&st.db.lock(), &personal.id).unwrap(), "claude");
        refused(remove(&st, "claude").await, "cannot be removed");

        // Its name is free, and its sign-in is stored under the first spelling of the folder.
        let codex = add(&st.db.lock(), "codex", "Personal", None, None).unwrap();
        symlink(&home, dir.join("link")).unwrap();
        let back = add_claude(&st, "Private", Some(&dir.join("link"))).unwrap();
        assert_eq!((back.id.as_str(), back.name(), back.settings.color, back.settings.enabled), (personal.id.as_str(), "Private", None, true));
        assert_eq!(back.settings.home.as_deref(), home.to_str());

        // The other agent does not go on in the threads of Claude.
        remove(&st, &back.id).await.unwrap();
        let other = add(&st.db.lock(), "codex", "Other", None, home.to_str()).unwrap();
        assert_ne!(other.id, back.id);
        let order: Vec<_> = list(&st.db.lock()).unwrap().into_iter().map(|provider| provider.id).collect();
        assert_eq!(order, ["claude", &back.id, "codex", &codex.id, &other.id]);
    }

    #[tokio::test]
    async fn work_goes_to_a_provider_that_is_on() {
        let dir = tempfile::tempdir().unwrap();
        let (st, _) = state(dir.path());
        let [first, second] = ["First", "Second"].map(|name| add_claude(&st, name, None).unwrap().id);
        let task = |engine: &str, preferred: Option<&str>| for_task(&st.db.lock(), engine, preferred);
        let usable = |id: &str| usable(&st.db.lock(), id).map_err(|error| error.code);
        assert_eq!(task("claude", None).unwrap(), "claude");
        assert_eq!(task("claude", Some(&second)).unwrap(), second);
        // The coordinator has the other agent.
        assert_eq!(task("codex", Some(&second)).unwrap(), "codex");
        assert_eq!((usable("claude"), usable(&second), usable("echo")), (Ok("claude"), Ok("claude"), Ok("echo")));
        assert_eq!(usable("unknown").unwrap_err(), "provider_unknown");

        for id in ["claude", "codex", &second] {
            set(&st, id, json!({"enabled": false})).await.unwrap();
        }
        assert_eq!(task("claude", Some(&second)).unwrap(), first);
        assert_eq!(usable(&second).unwrap_err(), "provider_off");
        let error = task("codex", None).unwrap_err();
        assert_eq!((error.code.as_str(), error.message.as_str()), ("provider_off", "Codex is turned off in Herdsman. No Codex provider is on."));
        remove(&st, &first).await.unwrap();
        assert_eq!(usable(&first).unwrap_err(), "provider_removed");
        assert_eq!(task("claude", Some(&first)).unwrap_err().code, "provider_off");
    }

    #[tokio::test]
    async fn settings_that_cannot_work_are_refused_with_a_reason() {
        let dir = tempfile::tempdir().unwrap();
        let (st, secrets) = state(dir.path());
        let own = add_claude(&st, "Own", Some(&dir.path().join("own"))).unwrap().id;
        let variable = |name: &str| json!({"env": [{"name": name, "value": "x", "secret": true}]});
        for (id, change, reason) in [
            ("claude", json!({"args": ["--verbose", "--dangerously-skip-permissions"]}), "Choose Bypass in a thread"),
            ("claude", json!({"args": ["--settings=/tmp/settings.json"]}), "Use variables"),
            ("claude", json!({"args": "--verbose"}), "Could not read"),
            ("claude", variable("PATH"), "Herdsman needs it"),
            ("claude", variable("HOME"), "Herdsman needs it"),
            ("claude", variable("NODE_OPTIONS"), "Herdsman needs it"),
            ("codex", variable("HC_SESSION"), "Herdsman needs it"),
            ("codex", variable("HERDSMAN_NODE"), "Herdsman needs it"),
            ("claude", variable("CLAUDE_CONFIG_DIR"), "config folder"),
            ("codex", variable("CODEX_HOME"), "config folder"),
            ("claude", variable("CLAUDE_SECURESTORAGE_CONFIG_DIR"), "config folder"),
            ("codex", variable("CODEX_SQLITE_HOME"), "config folder"),
            ("claude", variable("CLAUDE_CODE_OAUTH_TOKEN"), "config folder of its own"),
            ("claude", variable("1ST"), "letters, digits and _"),
            ("claude", variable("A-B"), "letters, digits and _"),
            ("claude", variable("KÉY"), "letters, digits and _"),
            ("claude", variable(""), "letters, digits and _"),
            ("claude", json!({"env": [{"name": "A", "value": "1", "secret": false}, {"name": " A", "value": "2", "secret": false}]}), "A is listed twice."),
            ("claude", json!({"env": [{"name": "A", "value": null, "secret": false}]}), "Enter a value for A."),
            ("claude", json!({"env": [{"name": "A", "value": "", "secret": true}]}), "Enter a value for A."),
            ("claude", json!({"color": 0}), "six colors"),
            ("claude", json!({"models": {"custom": ["opus", " opus "]}}), "opus is in the list already."),
            ("claude", json!({"models": {"favorites": [" "]}}), "Enter the ID"),
            ("claude", json!({"compact_at": 99_999}), "100,000 to 1,000,000"),
            ("claude", json!({"compact_at": 1_000_001}), "100,000 to 1,000,000"),
            ("claude", json!({"compact_at": -1}), "Could not read"),
            ("claude", json!({"home": "/tmp"}), "home of a provider cannot be changed."),
            ("claude", json!({"enabled": false, "engine": "codex"}), "engine of a provider cannot be changed."),
        ] {
            refused(set(&st, id, change).await, reason);
        }
        assert_eq!(secrets.len(), 0, "a refused change leaves no secret");
        assert!(get(&st.db.lock(), "claude").unwrap().settings.enabled, "a refused change changes nothing");

        // Names that only look like those.
        set(&st, "claude", json!({"env": [{"name": "MY_PATH", "value": "", "secret": false}], "args": ["--settings-help"]})).await.unwrap();
        set(&st, &own, variable("CLAUDE_CODE_OAUTH_TOKEN")).await.unwrap();
        set(&st, "codex", json!({"args": ["--settings", "x"], "models": {"custom": [" gpt "]}})).await.unwrap();
        assert_eq!(get(&st.db.lock(), "codex").unwrap().settings.models.custom, ["gpt"]);
    }

    #[tokio::test]
    async fn claude_compacts_where_it_wants_until_the_user_chooses() {
        let dir = tempfile::tempdir().unwrap();
        let (st, _) = state(dir.path());
        let compaction = |provider: Provider| {
            let view = provider.view();
            (view["compact_idle"].clone(), view["compact_ahead"].clone(), view["compact_at"].clone())
        };
        // This row has no settings at all, so it reads like one that an earlier version has saved.
        assert_eq!(compaction(get(&st.db.lock(), "claude").unwrap()), (json!(true), json!(true), json!(null)));
        for size in [json!(100_000), json!(1_000_000), json!(null)] {
            let saved = set(&st, "claude", json!({"compact_idle": false, "compact_ahead": false, "compact_at": size})).await.unwrap();
            assert_eq!(compaction(saved), (json!(false), json!(false), size));
        }
    }

    #[tokio::test]
    async fn a_program_has_to_be_there_when_it_is_chosen() {
        let dir = tempfile::tempdir().unwrap();
        let (st, _) = state(dir.path());
        let file = |name: &str, mode: u32| {
            let path = dir.path().join(name);
            std::fs::write(&path, "").unwrap();
            std::fs::set_permissions(&path, std::fs::Permissions::from_mode(mode)).unwrap();
            path
        };
        let (program, script, text) = (file("claude", 0o700), file("cli.mjs", 0o700), file("text", 0o600));
        for path in [&dir.path().join("missing"), &text, dir.path()] {
            let error = set(&st, "claude", json!({"binary": path})).await.err().unwrap();
            assert_eq!((error.code.as_str(), error.message), ("provider_program", format!("There is no program at {}.", path.display())));
        }
        refused(set(&st, "claude", json!({"binary": "claude"})).await, "the whole path");
        refused(set(&st, "claude", json!({"binary": script})).await, "A script of Node");
        set(&st, "codex", json!({"binary": script})).await.unwrap();
        let chosen = set(&st, "claude", json!({"binary": format!(" {} ", program.display())})).await.unwrap();
        assert_eq!(chosen.settings.binary.as_deref(), program.to_str());

        // Its absence must not keep the user from other settings.
        std::fs::remove_file(&program).unwrap();
        assert!(!set(&st, "claude", json!({"enabled": false})).await.unwrap().settings.enabled);
        assert_eq!(set(&st, "claude", json!({"binary": " "})).await.unwrap().settings.binary, None);
    }

    #[tokio::test]
    async fn a_secret_is_only_in_the_keychain() {
        let dir = tempfile::tempdir().unwrap();
        let (st, secrets) = state(dir.path());
        let entry = |provider: &Provider| {
            let ids = provider.secrets();
            assert_eq!(ids.len(), 1);
            format!("provider/{}", ids.into_iter().next().unwrap())
        };
        let env = |name: &str, value: Option<&str>, secret: bool| json!({"env": [
            {"name": name, "value": value, "secret": secret}, {"name": "REGION", "value": "eu", "secret": false},
        ]});
        let first = set(&st, "claude", env("TOKEN", Some("s3cr3t-1"), true)).await.unwrap();
        assert_eq!(secrets.get(&entry(&first)).unwrap().as_deref(), Some("s3cr3t-1"));
        assert_eq!(first.view()["env"], json!([{"name": "TOKEN", "value": null, "secret": true}, {"name": "REGION", "value": "eu", "secret": false}]));

        // Kept by another change, and by one that names it without a value.
        set(&st, "claude", json!({"args": ["--verbose"]})).await.unwrap();
        let kept = set(&st, "claude", env("TOKEN", None, true)).await.unwrap();
        assert_eq!(entry(&kept), entry(&first));

        // Another name and a plain variable need the value again.
        refused(set(&st, "claude", env("KEY", None, true)).await, "Enter a value for KEY.");
        refused(set(&st, "claude", env("TOKEN", None, false)).await, "Enter a value for TOKEN.");
        assert_eq!(secrets.get(&entry(&first)).unwrap().as_deref(), Some("s3cr3t-1"));

        // A new value takes the place of the old one.
        let renamed = set(&st, "claude", env("KEY", Some("s3cr3t-2"), true)).await.unwrap();
        assert_ne!(entry(&renamed), entry(&first));
        assert_eq!((secrets.len(), secrets.get(&entry(&renamed)).unwrap().as_deref()), (1, Some("s3cr3t-2")));
        for file in std::fs::read_dir(dir.path()).unwrap().flatten().filter(|file| file.path().is_file()) {
            let bytes = std::fs::read(file.path()).unwrap();
            assert!(!bytes.windows(6).any(|part| part == b"s3cr3t"), "{:?} has the secret", file.file_name());
        }

        let plain = set(&st, "claude", env("KEY", Some("public"), false)).await.unwrap();
        assert_eq!((secrets.len(), &plain.view()["env"][0]["value"]), (0, &json!("public")));
        // A plain value is not a stored secret.
        refused(set(&st, "claude", env("KEY", None, true)).await, "Enter a value for KEY.");
        set(&st, "claude", env("KEY", Some("s3cr3t-3"), true)).await.unwrap();
        set(&st, "claude", json!({"env": []})).await.unwrap();
        assert_eq!(secrets.len(), 0);
    }
}
