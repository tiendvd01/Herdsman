//! The memory of the agents: the files with instructions that they read in every thread, and what Claude noted about a project.
use crate::{
    agent_runtime::Runtime,
    claude_history,
    error::{AppError, AppResult},
    project_files,
    project_skills::{frontmatter, git_path, main_checkout},
    providers,
    state::AppState,
    store,
};
use serde::Serialize;
use std::{
    collections::HashSet,
    fs,
    io::Write,
    path::{Path, PathBuf},
    sync::Arc,
};

/// What Claude and Codex read from a folder that they work in.
const INSTRUCTIONS: [&str; 5] = ["CLAUDE.md", ".claude/CLAUDE.md", "CLAUDE.local.md", "AGENTS.override.md", "AGENTS.md"];
/// The list of the notes of Claude, which it reads at the start of a thread.
const INDEX: &str = "MEMORY.md";

#[derive(Serialize)]
pub struct Memory {
    path: PathBuf,
    name: String,
    description: String,
    /// Claude wrote it by itself, or the user in its place.
    auto: bool,
}

#[derive(Default)]
struct Found {
    /// The real paths, because one file can be a link to another one, such as CLAUDE.md to AGENTS.md.
    seen: HashSet<PathBuf>,
    memories: Vec<Memory>,
}

impl Found {
    /// The files that it takes in come right after it.
    fn file(&mut self, path: PathBuf, auto: bool) {
        let Some(real) = path.canonicalize().ok().filter(|real| real.is_file()) else { return };
        if !self.seen.insert(real) {
            return;
        }
        let name = path.file_name().unwrap_or_default().to_string_lossy().into_owned();
        let text = project_files::read_absolute(&path).map(|document| document.text).unwrap_or_default();
        let imports = if auto { Vec::new() } else { imports(&text, &path) };
        let description = if auto && name == INDEX { "The list that Claude reads at the start of a thread.".into() } else { describe(&path, &text) };
        self.memories.push(Memory { description, path, name, auto });
        for path in imports {
            self.file(path, false);
        }
    }

    /// The Markdown files of a folder and of the folders in it.
    fn folder(&mut self, folder: &Path, auto: bool) {
        if !folder.canonicalize().is_ok_and(|real| self.seen.insert(real)) {
            return;
        }
        let Ok(entries) = fs::read_dir(folder) else { return };
        let mut paths: Vec<_> = entries.flatten().map(|entry| entry.path()).collect();
        paths.sort_by_key(|path| (path.is_dir(), !path.ends_with(INDEX), path.clone()));
        for path in paths {
            if path.is_dir() {
                self.folder(&path, auto);
            } else if path.extension().is_some_and(|extension| extension == "md") {
                self.file(path, auto);
            }
        }
    }
}

/// The description in the head of the file, else its first line with text.
fn describe(path: &Path, text: &str) -> String {
    let (description, body) = match frontmatter(path) {
        Ok((fields, body)) => (fields.get("description").and_then(|value| value.as_str()).map(|value| value.trim().to_owned()), body),
        Err(_) => (None, text.to_owned()),
    };
    description.unwrap_or_else(|| {
        body.lines().map(|line| line.trim_start_matches('#').trim()).find(|line| !line.is_empty() && !line.starts_with("<!--")).unwrap_or_default().to_owned()
    })
}

/// The path that `@path` or a link names in the file `from`.
fn named(path: &str, from: &Path) -> Option<PathBuf> {
    match path.strip_prefix("~/") {
        Some(rest) => Some(PathBuf::from(std::env::var_os("HOME")?).join(rest)),
        None => Some(from.parent()?.join(path)),
    }
}

/// The files that Claude takes in where the text says `@path`, but not in a block of code.
fn imports(text: &str, from: &Path) -> Vec<PathBuf> {
    let mut code = false;
    let mut paths = Vec::new();
    for line in text.lines() {
        if line.trim_start().starts_with("```") {
            code = !code;
        } else if !code {
            paths.extend(line.split_whitespace().filter_map(|word| named(word.strip_prefix('@')?, from)));
        }
    }
    paths
}

/// Whether the line is there only for the file `real`: `@path` alone, or `- [Title](path)` with what comes after it.
fn only_names(line: &str, from: &Path, real: &Path) -> bool {
    let line = line.trim();
    let entry = line.strip_prefix("- ");
    let path = match entry.unwrap_or(line).strip_prefix('@') {
        Some(path) => Some(path),
        None => entry.and_then(|entry| Some(entry.strip_prefix('[')?.split_once("](")?.1.split_once(')')?.0)),
    };
    path.and_then(|path| named(path, from)?.canonicalize().ok()).is_some_and(|path| path == real)
}

/// Where Claude keeps its notes about a folder: those of a repository are together, also from its worktrees and the folders in it.
// shortcut: ignores the setting `autoMemoryDirectory` of Claude, read it when someone uses it
fn notes_folder(home: &Path, cwd: &Path) -> PathBuf {
    let root = main_checkout(cwd).or_else(|| git_path(cwd, "--show-toplevel")).unwrap_or_else(|| cwd.to_owned());
    let root = root.canonicalize().unwrap_or(root);
    home.join("projects").join(claude_history::directory_name(&root.to_string_lossy())).join("memory")
}

/// The folder and the name of the file behind the links, so that a change goes there and the links stay.
fn place(path: &Path) -> AppResult<(PathBuf, String)> {
    let real = path.canonicalize()?;
    let name = real.file_name().and_then(|name| name.to_str());
    let (Some(folder), Some(name)) = (real.parent(), name) else {
        return Err(AppError::new("invalid_path", "Choose a UTF-8 file path."));
    };
    Ok((folder.to_owned(), name.to_owned()))
}

fn save(path: &Path, baseline: &str, text: &str) -> AppResult<()> {
    let (folder, name) = place(path)?;
    project_files::save(&folder, &name, baseline, text)
}

/// Whose memory it is.
struct Scope {
    /// The folder of the project, None for what all projects share.
    cwd: Option<PathBuf>,
    /// The config folders of the providers that are on.
    claude: Vec<PathBuf>,
    codex: Vec<PathBuf>,
}

impl Scope {
    fn of(st: &AppState, project_id: Option<&str>) -> AppResult<Self> {
        let db = st.db.lock();
        let homes = |runtime: Runtime| Ok::<_, AppError>(providers::homes(&db, runtime.name())?.into_iter().map(|(home, _)| home).collect());
        Ok(Self {
            cwd: project_id.map(|id| store::project_get(&db, id)).transpose()?.map(|project| project.path.into()),
            claude: homes(Runtime::Claude)?,
            codex: homes(Runtime::Codex)?,
        })
    }

    fn list(&self) -> Vec<Memory> {
        let mut found = Found::default();
        let Some(cwd) = &self.cwd else {
            for home in &self.claude {
                found.file(home.join("CLAUDE.md"), false);
                found.folder(&home.join("rules"), false);
            }
            for home in &self.codex {
                found.file(home.join("AGENTS.override.md"), false);
                found.file(home.join("AGENTS.md"), false);
            }
            return found.memories;
        };
        let root = git_path(cwd, "--show-toplevel");
        for folder in cwd.ancestors() {
            for name in INSTRUCTIONS {
                found.file(folder.join(name), false);
            }
            found.folder(&folder.join(".claude/rules"), false);
            if root.as_deref().is_none_or(|root| root == folder) {
                break;
            }
        }
        for home in &self.claude {
            found.folder(&notes_folder(home, cwd), true);
        }
        found.memories
    }

    /// The window gets and changes no other files here.
    fn check(&self, path: &Path) -> AppResult<()> {
        if self.list().iter().any(|memory| memory.path == path) {
            return Ok(());
        }
        Err(AppError::new("memory_unavailable", "This file is no longer in the memory. Refresh the list."))
    }

    fn read(&self, path: &Path) -> AppResult<project_files::Document> {
        self.check(path)?;
        let (folder, name) = place(path)?;
        project_files::read(&folder, &name)
    }

    /// Takes the lines away that are there only for this file.
    fn delete(&self, path: &Path, remove: impl FnOnce(&Path) -> AppResult<()>) -> AppResult<()> {
        self.check(path)?;
        let real = path.canonicalize()?;
        let changes: Vec<_> = self.list().into_iter()
            .filter(|memory| memory.path != path)
            .filter_map(|memory| {
                let text = project_files::read_absolute(&memory.path).ok()?.text;
                let rest: String = text.split_inclusive('\n').filter(|line| !only_names(line, &memory.path, &real)).collect();
                (rest != text).then_some((memory.path, text, rest))
            })
            .collect();
        remove(path)?;
        for (path, text, rest) in changes {
            save(&path, &text, &rest)
                .map_err(|error| AppError::new("memory_named", format!("The file is deleted, but {} still names it: {}", path.display(), error.message)))?;
        }
        Ok(())
    }

    /// Adds a file, and the line with which Claude finds it.
    fn add(&self, title: &str, text: &str) -> AppResult<PathBuf> {
        // In one line, and without what would end the link in the list.
        let title = title.replace('[', "(").replace(']', ")").split_whitespace().collect::<Vec<_>>().join(" ");
        let text = text.trim();
        if title.is_empty() || text.is_empty() {
            return Err(AppError::new("invalid_memory", "Enter a title and what to remember."));
        }
        let Some(home) = self.claude.first() else {
            return Err(AppError::new("provider_off", "No Claude provider is on. Turn one on in Settings → Providers."));
        };
        let words = title.to_lowercase();
        let words: Vec<_> = words.split(|c: char| !c.is_alphanumeric()).filter(|word| !word.is_empty()).collect();
        let name: String = words.join("-").chars().take(60).collect();
        // On a Mac memory.md is the same file as the list.
        let name = if name.is_empty() || name == "memory" { "note".into() } else { name };

        let folder = match &self.cwd {
            Some(cwd) => notes_folder(home, cwd),
            None => home.join("memories"),
        };
        fs::create_dir_all(&folder)?;
        let mut number = 1;
        let (name, path, mut file) = loop {
            let name = if number == 1 { name.clone() } else { format!("{name}-{number}") };
            let path = folder.join(format!("{name}.md"));
            match fs::File::create_new(&path) {
                Ok(file) => break (name, path, file),
                Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => number += 1,
                Err(error) => return Err(error.into()),
            }
        };
        let (index, line, content) = if self.cwd.is_some() {
            let head = serde_yaml::to_string(&serde_json::json!({ "name": name, "description": title }))
                .map_err(|error| AppError::new("invalid_memory", error.to_string()))?;
            (folder.join(INDEX), format!("- [{title}]({name}.md)"), format!("---\n{head}---\n\n{text}\n"))
        } else {
            (home.join("CLAUDE.md"), format!("@memories/{name}.md"), format!("## {title}\n\n{text}\n"))
        };
        if let Err(error) = file.write_all(content.as_bytes()).and_then(|()| append(&index, &line)) {
            let _ = fs::remove_file(&path);
            return Err(error.into());
        }
        Ok(path)
    }
}

/// Adds a line at the end in one write, because an agent can change the file at the same time.
fn append(path: &Path, line: &str) -> std::io::Result<()> {
    let text = match fs::read(path) {
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Vec::new(),
        text => text?,
    };
    let start = if text.is_empty() || text.ends_with(b"\n") { "" } else { "\n" };
    fs::OpenOptions::new().create(true).append(true).open(path)?.write_all(format!("{start}{line}\n").as_bytes())
}

/// The user can put it back from there.
#[cfg(target_os = "macos")]
fn trash(path: &Path) -> AppResult<()> {
    use objc2_foundation::{NSFileManager, NSString, NSURL};
    let url = NSURL::fileURLWithPath(&NSString::from_str(&path.to_string_lossy()));
    NSFileManager::defaultManager()
        .trashItemAtURL_resultingItemURL_error(&url, None)
        .map_err(|error| AppError::new("trash", error.localizedDescription().to_string()))
}

#[cfg(not(target_os = "macos"))]
fn trash(path: &Path) -> AppResult<()> {
    Ok(fs::remove_file(path)?)
}

type St<'a> = tauri::State<'a, Arc<AppState>>;

async fn within<T: Send + 'static>(
    st: St<'_>,
    project_id: Option<String>,
    run: impl FnOnce(Scope) -> AppResult<T> + Send + 'static,
) -> AppResult<T> {
    let scope = Scope::of(&st, project_id.as_deref())?;
    tokio::task::spawn_blocking(move || run(scope)).await.map_err(|_| AppError::new("memory", "Could not read the memory."))?
}

#[tauri::command]
pub async fn memory_list(st: St<'_>, project_id: Option<String>) -> AppResult<Vec<Memory>> {
    within(st, project_id, |scope| Ok(scope.list())).await
}

#[tauri::command]
pub async fn memory_read(st: St<'_>, project_id: Option<String>, path: PathBuf) -> AppResult<project_files::Document> {
    within(st, project_id, move |scope| scope.read(&path)).await
}

#[tauri::command]
pub async fn memory_save(st: St<'_>, project_id: Option<String>, path: PathBuf, baseline: String, text: String) -> AppResult<()> {
    within(st, project_id, move |scope| {
        scope.check(&path)?;
        save(&path, &baseline, &text)
    }).await
}

#[tauri::command]
pub async fn memory_delete(st: St<'_>, project_id: Option<String>, path: PathBuf) -> AppResult<()> {
    within(st, project_id, move |scope| scope.delete(&path, trash)).await
}

#[tauri::command]
pub async fn memory_add(st: St<'_>, project_id: Option<String>, title: String, text: String) -> AppResult<PathBuf> {
    within(st, project_id, move |scope| scope.add(&title, &text)).await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn put(path: PathBuf, text: &str) -> PathBuf {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(&path, text).unwrap();
        path
    }

    fn names(scope: &Scope) -> Vec<(String, bool)> {
        scope.list().into_iter().map(|memory| (memory.name, memory.auto)).collect()
    }

    fn remove(path: &Path) -> AppResult<()> {
        Ok(fs::remove_file(path)?)
    }

    /// A config folder of Claude and one of Codex.
    fn global(root: &Path) -> Scope {
        Scope { cwd: None, claude: vec![root.join("claude")], codex: vec![root.join("codex")] }
    }

    #[test]
    fn global_memory_has_the_files_that_the_instructions_take_in() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().canonicalize().unwrap();
        let main = put(root.join("claude/CLAUDE.md"), "Rules:\n@memories/a.md\n```\n@memories/code.md\n```\nSee @missing.md\n");
        // Both take in each other.
        let a = put(root.join("claude/memories/a.md"), "## Use ripgrep\n@../CLAUDE.md @b.md\n");
        put(root.join("claude/memories/b.md"), "B");
        put(root.join("claude/memories/code.md"), "CODE");
        put(root.join("claude/rules/deep/style.md"), "---\npaths: [\"*.ts\"]\n---\n\n<!-- START -->\n# Style\n");
        put(root.join("codex/AGENTS.md"), "Codex");
        let secret = put(root.join("claude/settings.json"), "{}");
        let scope = global(&root);

        let list = scope.list();
        assert_eq!(list.iter().map(|memory| memory.name.as_str()).collect::<Vec<_>>(), ["CLAUDE.md", "a.md", "b.md", "style.md", "AGENTS.md"]);
        assert_eq!([&list[1].description, &list[3].description], ["Use ripgrep", "Style"]);

        assert_eq!(scope.read(&a).unwrap().text, "## Use ripgrep\n@../CLAUDE.md @b.md\n");
        assert!(scope.read(&secret).is_err());
        assert!(scope.delete(&secret, remove).is_err());

        scope.delete(&a, remove).unwrap();
        assert_eq!(fs::read_to_string(main).unwrap(), "Rules:\n```\n@memories/code.md\n```\nSee @missing.md\n");
    }

    #[test]
    fn a_link_to_the_instructions_is_one_memory_and_stays_a_link() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().canonicalize().unwrap();
        let agents = put(root.join("project/AGENTS.md"), "OLD");
        let link = root.join("project/CLAUDE.md");
        std::os::unix::fs::symlink("AGENTS.md", &link).unwrap();
        let scope = Scope { cwd: Some(root.join("project")), ..global(&root) };
        assert_eq!(names(&scope), [("CLAUDE.md".into(), false)]);
        assert!(scope.read(&link).unwrap().writable);
        save(&link, "OLD", "NEW").unwrap();
        assert_eq!(fs::read_to_string(agents).unwrap(), "NEW");
        assert!(link.is_symlink());
    }

    #[test]
    fn a_new_memory_is_in_the_list_of_claude_until_it_is_deleted() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().canonicalize().unwrap();
        let repo = root.join("repo");
        fs::create_dir_all(repo.join("sub")).unwrap();
        let git = |args: &[&str]| assert!(std::process::Command::new("git").args(args).current_dir(&repo).output().unwrap().status.success());
        git(&["init", "-q"]);
        put(repo.join("AGENTS.md"), "Repo");
        put(root.join("AGENTS.md"), "Outside of the repository");
        // The folder in the repository has the notes of the repository.
        let folder = notes_folder(&root.join("claude"), &repo);
        let index = put(folder.join(INDEX), "- [Old](old.md) — hook");
        put(folder.join("old.md"), "---\nname: old\ndescription: \"Old: one\"\n---\nText");
        let scope = Scope { cwd: Some(repo.join("sub")), ..global(&root) };

        let first = scope.add("Trả lời: [ngắn]\ngọn", " Luôn ngắn. ").unwrap();
        assert_eq!(first, folder.join("trả-lời-ngắn-gọn.md"));
        let second = scope.add("Trả lời ngắn gọn", "Khác").unwrap();
        assert_eq!(second, folder.join("trả-lời-ngắn-gọn-2.md"));
        assert_eq!(scope.add("Memory", "Text").unwrap(), folder.join("note.md"));
        assert_eq!(fs::read_to_string(&index).unwrap(),
            "- [Old](old.md) — hook\n- [Trả lời: (ngắn) gọn](trả-lời-ngắn-gọn.md)\n- [Trả lời ngắn gọn](trả-lời-ngắn-gọn-2.md)\n- [Memory](note.md)\n");
        assert!(fs::read_to_string(&first).unwrap().ends_with("---\n\nLuôn ngắn.\n"));
        let list = scope.list();
        assert_eq!(list.iter().map(|memory| (memory.description.as_str(), memory.auto)).collect::<Vec<_>>(), [
            ("Repo", false), ("The list that Claude reads at the start of a thread.", true), ("Memory", true), ("Old: one", true),
            ("Trả lời ngắn gọn", true), ("Trả lời: (ngắn) gọn", true),
        ]);

        scope.delete(&first, remove).unwrap();
        scope.delete(&folder.join("old.md"), remove).unwrap();
        assert_eq!(fs::read_to_string(&index).unwrap(), "- [Trả lời ngắn gọn](trả-lời-ngắn-gọn-2.md)\n- [Memory](note.md)\n");
        assert!(scope.add(" ", "Text").is_err());
    }

    #[test]
    fn a_new_global_memory_is_taken_in_by_the_instructions() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().canonicalize().unwrap();
        let scope = global(&root);
        let path = scope.add("No AI attribution", "Never sign.").unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), "## No AI attribution\n\nNever sign.\n");
        assert_eq!(fs::read_to_string(root.join("claude/CLAUDE.md")).unwrap(), "@memories/no-ai-attribution.md\n");
        assert_eq!(names(&scope), [("CLAUDE.md".into(), false), ("no-ai-attribution.md".into(), false)]);
        assert!(Scope { claude: Vec::new(), ..global(&root) }.add("Title", "Text").is_err());
    }
}
