//! Tìm trong transcript của Claude Code (`<config>/projects/*/<session>.jsonl`), không phải session hc của app.
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::HashSet;
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::time::SystemTime;

const TASK_NOTIFICATION_PREFIX: &str = "<task-notification>";

#[derive(Debug, Clone, Serialize)]
pub struct ClaudeHit {
    /// Id conversation của Claude (tên file .jsonl), dùng để resume.
    pub claude_session_id: String,
    /// The provider in whose folder the file lies.
    pub provider_id: String,
    pub cwd: Option<String>,
    pub title: Option<String>,
    pub snippet: String,
    pub updated_at: i64,
}

/// Where Claude Code keeps the transcripts of a provider.
pub(crate) fn projects_of(db: &rusqlite::Connection, provider: &str) -> Option<PathBuf> {
    Some(crate::providers::home_of(db, provider)?.join("projects"))
}

/// Hạ chữ thường + bỏ dấu tiếng Việt, 1 ký tự → 1 ký tự (giữ nguyên vị trí để cắt snippet).
fn fold_char(c: char) -> char {
    if c.is_ascii() {
        return c.to_ascii_lowercase();
    }
    let c = c.to_lowercase().next().unwrap_or(c);
    const TABLE: [(&str, char); 7] = [
        ("àáạảãâầấậẩẫăằắặẳẵ", 'a'),
        ("èéẹẻẽêềếệểễ", 'e'),
        ("ìíịỉĩ", 'i'),
        ("òóọỏõôồốộổỗơờớợởỡ", 'o'),
        ("ùúụủũưừứựửữ", 'u'),
        ("ỳýỵỷỹ", 'y'),
        ("đ", 'd'),
    ];
    for (set, plain) in TABLE {
        if set.contains(c) {
            return plain;
        }
    }
    c
}

fn fold(s: &str) -> Vec<char> {
    s.chars().map(fold_char).collect()
}

fn find_sub(hay: &[char], needle: &[char]) -> Option<usize> {
    if needle.is_empty() || hay.len() < needle.len() {
        return None;
    }
    (0..=hay.len() - needle.len()).find(|&i| hay[i..i + needle.len()] == *needle)
}

/// Văn bản người dùng/assistant thực sự gõ; bỏ tool_result, meta, sidechain.
/// What the agent was told in front of a message is not a part of it.
fn without_reminders(mut text: String) -> String {
    while let Some((_, rest)) = text.trim_start().strip_prefix("<system-reminder>").and_then(|text| text.split_once("</system-reminder>")) {
        text = rest.trim_start().to_owned();
    }
    text
}

fn message_text(v: &Value) -> Option<String> {
    if v.get("isMeta").and_then(Value::as_bool).unwrap_or(false) || v.get("isSidechain").and_then(Value::as_bool).unwrap_or(false) {
        return None;
    }
    let content = v.get("message")?.get("content")?;
    let text = match content {
        Value::String(s) => s.clone(),
        Value::Array(a) => a
            .iter()
            .filter(|b| b.get("type").and_then(Value::as_str) == Some("text"))
            .filter_map(|b| b.get("text").and_then(Value::as_str))
            .collect::<Vec<_>>()
            .join("\n"),
        _ => return None,
    };
    let text = without_reminders(text);
    let t = text.trim();
    if t.is_empty()
        || t.starts_with("<command-")
        || t.starts_with("<local-command")
        || t.starts_with("<system-reminder")
        || (v["type"].as_str() == Some("user")
            && t.starts_with(TASK_NOTIFICATION_PREFIX)
            && t.ends_with("</task-notification>"))
    {
        None
    } else {
        Some(text)
    }
}

fn snippet(text: &str, at: usize, len: usize) -> String {
    let chars: Vec<char> = text.chars().collect();
    let start = at.saturating_sub(40);
    let end = (at + len + 80).min(chars.len());
    let body: String = chars[start..end].iter().map(|c| if c.is_whitespace() { ' ' } else { *c }).collect();
    format!("{}{}{}", if start > 0 { "…" } else { "" }, body.trim(), if end < chars.len() { "…" } else { "" })
}

#[derive(Default)]
struct TranscriptTitle {
    custom: Option<String>,
    generated: Option<String>,
}

impl TranscriptTitle {
    fn record(&mut self, entry: &Value) {
        let (slot, field) = match entry["type"].as_str() {
            Some("custom-title") => (&mut self.custom, "customTitle"),
            Some("ai-title") => (&mut self.generated, "aiTitle"),
            _ => return,
        };
        *slot = entry[field].as_str().map(str::trim).filter(|title| {
            !title.is_empty() && (field == "customTitle" || !title.starts_with(TASK_NOTIFICATION_PREFIX))
        }).map(str::to_owned);
    }

    fn preferred(self) -> Option<String> {
        self.custom.or(self.generated)
    }
}

fn is_title_record(line: &str) -> bool {
    line.contains("\"custom-title\"") || line.contains("\"ai-title\"")
}

pub fn session_path(projects: &Path, id: &str) -> Option<PathBuf> {
    if !valid_session_id(id) {
        return None;
    }
    let filename = format!("{id}.jsonl");
    std::fs::read_dir(projects).ok()?.flatten()
        .map(|entry| entry.path().join(&filename))
        .find(|path| path.is_file())
}

/// The folder under `projects` where Claude Code keeps the transcripts of `cwd`. Different paths can share one.
pub fn directory_name(cwd: &str) -> String {
    cwd.chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '-' }).collect()
}

/// Claude Code resumes only transcripts that are stored for the folder in which it runs.
pub fn copy_to_folder(projects: &Path, id: &str, cwd: &str) -> std::io::Result<()> {
    let Some(source) = session_path(projects, id) else { return Ok(()) };
    let dir = projects.join(directory_name(cwd));
    let target = dir.join(format!("{id}.jsonl"));
    if !target.exists() {
        std::fs::create_dir_all(&dir)?;
        std::fs::copy(source, target)?;
    }
    Ok(())
}

fn valid_session_id(id: &str) -> bool {
    id.len() == 36 && id.bytes().all(|c| c.is_ascii_hexdigit() || c == b'-')
}

pub fn session_title(path: &Path) -> Option<String> {
    read_title(path, false).0
}

fn read_title(path: &Path, use_first_prompt: bool) -> (Option<String>, bool) {
    let Ok(file) = std::fs::File::open(path) else { return (None, true) };
    let mut reader = BufReader::new(file);
    let mut title = TranscriptTitle::default();
    let mut first_prompt = None;
    let mut line = String::new();
    let failed = loop {
        match reader.read_line(&mut line) {
            Ok(0) => break false,
            Err(_) => break true,
            Ok(_) => {}
        }
        if is_title_record(&line) || (use_first_prompt && first_prompt.is_none() && line.contains("\"user\"")) {
            if let Ok(entry) = serde_json::from_str::<Value>(&line) {
                title.record(&entry);
                if use_first_prompt && first_prompt.is_none() && entry["type"] == "user" {
                    first_prompt = message_text(&entry).map(|text| prompt_title(&text)).filter(|title| !title.is_empty());
                }
            }
        }
        line.clear();
    };
    (title.preferred().or(first_prompt), failed)
}

/// Leaves out `[Image #1]`, which has the place of an image in the text.
fn without_image_marks(text: &str) -> String {
    let mut parts = text.split("[Image #");
    let mut kept = parts.next().unwrap_or_default().to_string();
    for part in parts {
        match part.split_once(']') {
            Some((number, rest)) if !number.is_empty() && number.bytes().all(|b| b.is_ascii_digit()) => kept.push_str(rest),
            _ => { kept.push_str("[Image #"); kept.push_str(part); }
        }
    }
    kept
}

pub fn prompt_title(text: &str) -> String {
    // The passages that a message cites come after its text.
    let text = text.split("<citations>\n").next().unwrap_or_default();
    without_image_marks(text).split_whitespace().collect::<Vec<_>>().join(" ").chars().take(80).collect()
}

fn scan_file(path: &Path, terms: &[Vec<char>], mtime: i64) -> Option<ClaudeHit> {
    read_transcript(path, terms, mtime).ok().and_then(|(hit, _)| hit)
}

fn read_transcript(path: &Path, terms: &[Vec<char>], mtime: i64) -> std::io::Result<(Option<ClaudeHit>, bool)> {
    let Some(stem) = path.file_stem() else { return Ok((None, false)) };
    let id = stem.to_string_lossy().into_owned();
    let mut cwd = None;
    let mut title = TranscriptTitle::default();
    let mut snip = None;
    let mut first_prompt = None;
    let mut has_message = false;
    let mut malformed = false;
    for line in BufReader::new(std::fs::File::open(path)?).lines() {
        let line = line?;
        let is_msg = line.contains("\"user\"") || line.contains("\"assistant\"");
        let is_title = is_title_record(&line);
        if !is_msg && !is_title {
            let trimmed = line.trim();
            malformed |= !trimmed.is_empty() && !(trimmed.starts_with('{') && trimmed.ends_with('}'));
            continue;
        }
        let Ok(v) = serde_json::from_str::<Value>(&line) else {
            malformed = true;
            continue;
        };
        if is_title {
            title.record(&v);
        }
        if !matches!(v["type"].as_str(), Some("user" | "assistant")) {
            continue;
        }
        if cwd.is_none() {
            cwd = v.get("cwd").and_then(Value::as_str).map(str::to_string);
        }
        let Some(text) = message_text(&v) else { continue };
        has_message = true;
        if first_prompt.is_none() && v["type"] == "user" {
            first_prompt = Some(prompt_title(&text)).filter(|title| !title.is_empty());
        }
        if !terms.is_empty() && snip.is_none() {
            let folded = fold(&text);
            let pos: Option<Vec<usize>> = terms.iter().map(|t| find_sub(&folded, t)).collect();
            if let Some(pos) = pos {
                let at = *pos.iter().min().unwrap_or(&0);
                snip = Some(snippet(&text, at, terms[0].len()));
            }
        }
    }
    let title = title.preferred().or(first_prompt);
    if !has_message && title.is_none() {
        return Ok((None, malformed));
    }
    if !terms.is_empty() && snip.is_none() && !title.as_deref().is_some_and(|title| {
        let folded = fold(title);
        terms.iter().all(|term| find_sub(&folded, term).is_some())
    }) {
        return Ok((None, malformed));
    }
    Ok((Some(ClaudeHit {
        claude_session_id: id,
        provider_id: String::new(),
        cwd,
        title,
        snippet: snip.unwrap_or_default(),
        updated_at: mtime,
    }), malformed))
}

pub fn details(path: &Path) -> Option<ClaudeHit> {
    let mtime = std::fs::metadata(path).and_then(|meta| meta.modified()).ok().map_or(0, timestamp_ms);
    scan_file(path, &[], mtime)
}

fn timestamp_ms(time: SystemTime) -> i64 {
    time.duration_since(SystemTime::UNIX_EPOCH).map(|elapsed| elapsed.as_millis() as i64).unwrap_or(0)
}

pub fn import_messages(path: &Path, mut out: impl Write) -> std::io::Result<()> {
    let mut seq = 0;
    for line in BufReader::new(std::fs::File::open(path)?).lines() {
        let Ok(entry) = serde_json::from_str::<Value>(&line?) else { continue };
        let Some(text) = message_text(&entry) else { continue };
        let mut event = match entry["type"].as_str() {
            Some("user") => json!({"type": "user_message", "text": text, "source": "app"}),
            Some("assistant") => json!({"type": "assistant_message", "message_id": entry["message"]["id"],
                "blocks": [{"kind": "text", "text": text}]}),
            _ => continue,
        };
        seq += 1;
        if let Some(uuid) = entry["uuid"].as_str() {
            event["transcript_uuid"] = json!(uuid);
        }
        event["seq"] = json!(seq);
        event["ts"] = json!(entry["timestamp"].as_str()
            .and_then(|ts| chrono::DateTime::parse_from_rfc3339(ts).ok())
            .map(|ts| ts.timestamp_millis()).unwrap_or_default());
        serde_json::to_writer(&mut out, &event)?;
        writeln!(out)?;
    }
    Ok(())
}

/// `roots` are the `projects` folders of Claude Code, each with the provider whose conversations it holds.
pub fn search(roots: &[(PathBuf, String)], query: &str, limit: usize, include: impl Fn(&ClaudeHit) -> bool) -> (Vec<ClaudeHit>, bool) {
    let terms: Vec<Vec<char>> = query.split_whitespace().map(fold).collect();
    collect_hits(roots, limit, include, |path, mtime| read_transcript(path, &terms, mtime))
}

/// The folder in which a conversation was held, without reading all of it.
fn conversation_folder(path: &Path) -> Option<String> {
    BufReader::new(std::fs::File::open(path).ok()?).lines().map_while(Result::ok)
        .filter(|line| line.contains("\"cwd\""))
        .filter_map(|line| serde_json::from_str::<Value>(&line).ok())
        .find(|entry| matches!(entry["type"].as_str(), Some("user" | "assistant")))
        .and_then(|entry| entry["cwd"].as_str().map(str::to_owned))
}

pub fn browse(roots: &[(PathBuf, String)], include: impl Fn(&ClaudeHit) -> bool) -> (Vec<ClaudeHit>, bool) {
    collect_hits(roots, usize::MAX, |_| true, |path, mtime| {
        let Some(id) = path.file_stem().and_then(|stem| stem.to_str()).filter(|id| valid_session_id(id)) else {
            return Ok((None, false));
        };
        let mut hit = ClaudeHit {
            claude_session_id: id.to_owned(),
            provider_id: String::new(),
            cwd: conversation_folder(path),
            title: None,
            snippet: String::new(),
            updated_at: mtime,
        };
        if !include(&hit) {
            return Ok((None, false));
        }
        let (title, failed) = read_title(path, true);
        hit.title = title;
        Ok((Some(hit), failed))
    })
}

/// Reads the files of all roots newest first, so that the limit holds over all of them.
fn collect_hits(
    roots: &[(PathBuf, String)], limit: usize, include: impl Fn(&ClaudeHit) -> bool,
    read_hit: impl Fn(&Path, i64) -> std::io::Result<(Option<ClaudeHit>, bool)>,
) -> (Vec<ClaudeHit>, bool) {
    let mut failed = false;
    let mut files = Vec::new();
    for (root, provider) in roots {
        let dirs = match std::fs::read_dir(root) {
            Ok(dirs) => dirs,
            Err(error) => {
                failed |= error.kind() != std::io::ErrorKind::NotFound;
                continue;
            }
        };
        for dir in dirs {
            let entries = dir.and_then(|dir| {
                if dir.file_type()?.is_dir() {
                    std::fs::read_dir(dir.path()).map(Some)
                } else {
                    Ok(None)
                }
            });
            match entries {
                Ok(Some(entries)) => {
                    for file in entries {
                        let Ok(file) = file else { failed = true; continue };
                        let path = file.path();
                        if path.extension().and_then(|ext| ext.to_str()) != Some("jsonl") {
                            continue;
                        }
                        let modified = file.metadata().and_then(|meta| meta.modified());
                        if modified.is_err() {
                            failed = true;
                        }
                        let mtime = modified.ok().map_or(0, timestamp_ms);
                        files.push((path, mtime, provider));
                    }
                }
                Ok(None) => {}
                Err(_) => failed = true,
            }
        }
    }
    files.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
    let mut seen = HashSet::new();
    let mut hits = Vec::new();
    for (path, mtime, provider) in files {
        // A conversation can lie in two folders. The newer file counts.
        if !seen.insert(path.file_stem().map(ToOwned::to_owned)) {
            continue;
        }
        match read_hit(&path, mtime) {
            Ok((hit, malformed)) => {
                failed |= malformed;
                if let Some(mut hit) = hit.filter(&include) {
                    hit.provider_id = provider.clone();
                    hits.push(hit);
                    if hits.len() >= limit {
                        break;
                    }
                }
            }
            Err(_) => failed = true,
        }
    }
    (hits, failed)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn one(root: &Path) -> Vec<(PathBuf, String)> {
        vec![(root.into(), "claude".into())]
    }

    #[test]
    fn the_folders_of_several_providers_are_read_newest_first_with_one_limit() {
        let root = tempfile::tempdir().unwrap();
        let roots: Vec<_> = ["claude", "personal"].iter().map(|provider| (root.path().join(provider), provider.to_string())).collect();
        let id = |n: u8| format!("0000000{n}-89ab-cdef-0123-456789abcdef");
        let write = |(folder, _): &(PathBuf, String), n: u8, text: &str, age: u64| {
            let path = folder.join("-project").join(format!("{}.jsonl", id(n)));
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(&path, format!(r#"{{"type":"user","cwd":"/project","message":{{"content":"{text}"}}}}"#)).unwrap();
            let time = SystemTime::now() - std::time::Duration::from_secs(age);
            std::fs::File::options().write(true).open(&path).unwrap().set_modified(time).unwrap();
        };
        write(&roots[0], 1, "Fix the login", 40);
        write(&roots[1], 2, "Fix the logout", 30);
        write(&roots[0], 3, "Fix the build", 20);
        // A copy of the folder of Claude, in which the conversation went on.
        write(&roots[0], 4, "Fix the cache", 50);
        write(&roots[1], 4, "Clear the cache", 10);

        let found = |(hits, partial): (Vec<ClaudeHit>, bool)| {
            assert!(!partial);
            hits.into_iter().map(|hit| (hit.claude_session_id[7..8].to_owned(), hit.provider_id, hit.title.unwrap())).collect::<Vec<_>>()
        };
        let hit = |n: &str, provider: &str, title: &str| (n.to_owned(), provider.to_owned(), title.to_owned());
        assert_eq!(found(browse(&roots, |_| true)), [
            hit("4", "personal", "Clear the cache"), hit("3", "claude", "Fix the build"),
            hit("2", "personal", "Fix the logout"), hit("1", "claude", "Fix the login"),
        ]);
        assert_eq!(found(search(&roots, "fix", 2, |_| true)), [hit("3", "claude", "Fix the build"), hit("2", "personal", "Fix the logout")]);
        // The older copy does not count.
        assert!(found(search(&roots, "fix the cache", usize::MAX, |_| true)).is_empty());
        let missing = (root.path().join("missing"), "gone".to_owned());
        assert_eq!(found(search(&[roots[0].clone(), missing], "cache", 1, |_| true)), [hit("4", "claude", "Fix the cache")]);
    }

    #[test]
    fn folds_vietnamese_and_finds_in_transcript() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("abc-123.jsonl");
        std::fs::write(
            &p,
            concat!(
                "{\"type\":\"ai-title\",\"aiTitle\":\"Tiêu đề\"}\n",
                "{\"type\":\"user\",\"cwd\":\"/x\",\"message\":{\"role\":\"user\",\"content\":\"Sửa lỗi đăng nhập OAuth\"}}\n",
                "{\"type\":\"user\",\"isMeta\":true,\"message\":{\"role\":\"user\",\"content\":\"dang nhap meta\"}}\n",
            ),
        )
        .unwrap();
        let terms: Vec<Vec<char>> = ["dang", "nhap"].iter().map(|t| fold(t)).collect();
        let h = scan_file(&p, &terms, 1).unwrap();
        assert_eq!(h.claude_session_id, "abc-123");
        assert_eq!(h.cwd.as_deref(), Some("/x"));
        assert_eq!(h.title.as_deref(), Some("Tiêu đề"));
        assert!(h.snippet.contains("đăng nhập"));
        assert!(scan_file(&p, &[fold("zzz")], 1).is_none());
    }
    #[test]
    fn searching_keeps_readable_results_alongside_a_broken_transcript() {
        let root = tempfile::tempdir().unwrap();
        let project = root.path().join("project");
        std::fs::create_dir(&project).unwrap();
        std::fs::write(project.join("broken.jsonl"), b"truncated transcript").unwrap();
        std::fs::write(project.join("readable.jsonl"), br#"{"type": "assistant","message":{"content":"A saved reply"}}"#).unwrap();
        let (hits, partial) = search(&one(root.path()), "saved reply", usize::MAX, |_| true);
        assert!(partial);
        assert_eq!(hits.len(), 1);
        assert!(hits[0].snippet.contains("A saved reply"));
        assert_eq!(hits[0].cwd, None);
    }

    #[test]
    fn a_message_is_what_the_user_wrote() {
        let text = |content: Value| message_text(&json!({"type": "user", "message": {"content": content}}));
        let note = "<system-reminder>\nYou are in a side chat.\n</system-reminder>";
        assert_eq!(text(json!(format!("{note}\n\nWhich config?"))).as_deref(), Some("Which config?"));
        assert_eq!(text(json!([{"type": "text", "text": note}, {"type": "text", "text": note}, {"type": "text", "text": "Why?"}])).as_deref(), Some("Why?"));
        assert_eq!(text(json!("Why <system-reminder>?")).as_deref(), Some("Why <system-reminder>?"));
        for only in [note, "<system-reminder>\nIt has no end."] {
            assert_eq!(text(json!(only)), None);
        }
        assert_eq!(prompt_title("Which config\n is it?\n\n<citations>\nThe user cited these passages.\n[]\n</citations>"), "Which config is it?");
        assert_eq!(prompt_title("[Image #1] Fix this [Image #12]\nnot [Image #x] or [Image #"), "Fix this not [Image #x] or [Image #");
    }

    #[test]
    fn browsing_prefers_saved_titles_then_the_first_prompt() {
        let root = tempfile::tempdir().unwrap();
        let project = root.path().join("-fixture");
        std::fs::create_dir(&project).unwrap();
        let prompt = r#"{"type":"user","cwd":"/fixture","message":{"content":"Fix the login"}}"#;
        let generated = r#"{"type":"ai-title","aiTitle":"Login investigation"}"#;
        let custom = r#"{"type":"custom-title","customTitle":"OAuth fix"}"#;
        for (prefix, contents) in [
            (1, format!("{prompt}\n{custom}\n{generated}")),
            (2, format!("{prompt}\n{generated}")),
            (3, prompt.to_owned()),
        ] {
            std::fs::write(project.join(format!("{prefix:08}-89ab-cdef-0123-456789abcdef.jsonl")), contents).unwrap();
        }
        let broken = "00000004-89ab-cdef-0123-456789abcdef";
        std::fs::write(project.join(format!("{broken}.jsonl")), [0xff]).unwrap();

        assert_eq!(browse(&one(root.path()), |hit| hit.cwd.as_deref() == Some("/other")).0.len(), 0);
        let (hits, partial) = browse(&one(root.path()), |hit| hit.cwd.as_deref() == Some("/fixture"));
        assert_eq!((hits.len(), partial), (3, false));
        let (mut hits, partial) = browse(&one(root.path()), |_| true);
        assert!(partial);
        hits.sort_by(|a, b| a.claude_session_id.cmp(&b.claude_session_id));
        let titles: Vec<_> = hits.iter().map(|hit| hit.title.as_deref()).collect();
        assert_eq!(titles, [Some("OAuth fix"), Some("Login investigation"), Some("Fix the login"), None]);
        assert_eq!(hits[3].claude_session_id, broken);
        assert!(hits.iter().all(|hit| hit.snippet.is_empty()));
    }

    #[test]
    fn untitled_cli_session_can_be_browsed_and_replayed() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("session.jsonl");
        std::fs::write(&path, concat!(
            "{\"type\":\"user\",\"cwd\":\"/project\",\"isMeta\":true,\"message\":{\"content\":\"Internal message\"}}\n",
            "{\"type\":\"user\",\"message\":{\"role\":\"user\",\"content\":\"<task-notification>\\n<task-id>bleu3005v</task-id>\\n<status>completed</status>\\n</task-notification>\"}}\n",
            "{\"type\":\"user\",\"cwd\":\"/project\",\"timestamp\":\"2026-11-25T12:00:00Z\",\"message\":{\"content\":\"Fix the login\"}}\n",
            "{\"type\":\"assistant\",\"message\":{\"id\":\"msg_1\",\"content\":[{\"type\":\"text\",\"text\":\"Fixed\"}]}}\n",
        )).unwrap();
        let hit = details(&path).unwrap();
        assert_eq!(hit.cwd.as_deref(), Some("/project"));
        assert_eq!(hit.title.as_deref(), Some("Fix the login"));

        let mut output = Vec::new();
        import_messages(&path, &mut output).unwrap();
        let events: Vec<Value> = std::str::from_utf8(&output).unwrap().lines()
            .map(|line| serde_json::from_str(line).unwrap()).collect();
        assert_eq!(events.len(), 2);
        assert_eq!(events[0]["text"], "Fix the login");
        assert_eq!(events[0]["ts"], 1795608000000_i64);
        assert_eq!(events[1]["blocks"][0]["text"], "Fixed");
        assert_eq!(events[1]["seq"], 2);
    }

}
