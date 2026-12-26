//! The picture of a project: the one that the user chose, else the favicon or logo that its folder has.
use crate::commands::St;
use crate::error::{AppError, AppResult};
use crate::project_files;
use crate::store::{self, Project};
use std::fs::File;
use std::io::Read;
use std::path::Path;
use tauri::ipc::Response;

/// Where projects have their picture, best first: the places where T3 Code looks, and `frontend`.
const FILES: &[&str] = &[
    "favicon.svg",
    "favicon.ico",
    "favicon.png",
    "public/favicon.svg",
    "public/favicon.ico",
    "public/favicon.png",
    "web/public/favicon.svg",
    "web/public/favicon.ico",
    "web/public/favicon.png",
    "frontend/public/favicon.svg",
    "frontend/public/favicon.ico",
    "frontend/public/favicon.png",
    "app/favicon.ico",
    "app/favicon.png",
    "app/icon.svg",
    "app/icon.png",
    "app/icon.ico",
    "src/favicon.ico",
    "src/favicon.svg",
    "src/app/favicon.ico",
    "src/app/icon.svg",
    "src/app/icon.png",
    "assets/icon.svg",
    "assets/icon.png",
    "assets/logo.svg",
    "assets/logo.png",
    ".idea/icon.svg",
];

/// The pages that name a picture kept elsewhere.
const PAGES: &[&str] = &[
    "index.html",
    "public/index.html",
    "app/routes/__root.tsx",
    "src/routes/__root.tsx",
    "app/root.tsx",
    "src/root.tsx",
    "src/index.html",
    "web/index.html",
    "frontend/index.html",
];

pub(crate) const TYPES: [&str; 8] = ["svg", "png", "ico", "jpg", "jpeg", "webp", "gif", "avif"];
const MAX_BYTES: u64 = 2 * 1024 * 1024;
/// The icon of a page is in its head.
const PAGE_BYTES: u64 = 128 * 1024;

fn read(path: &Path, limit: u64) -> Option<Vec<u8>> {
    if !path.is_file() {
        return None;
    }
    let mut bytes = Vec::new();
    File::open(path).ok()?.take(limit).read_to_end(&mut bytes).ok()?;
    (!bytes.is_empty()).then_some(bytes)
}

/// None when the file is no picture or too large for an icon.
fn load(path: &Path) -> Option<Vec<u8>> {
    let extension = path.extension()?.to_str()?.to_ascii_lowercase();
    if !TYPES.contains(&extension.as_str()) {
        return None;
    }
    read(path, MAX_BYTES + 1).filter(|bytes| bytes.len() as u64 <= MAX_BYTES)
}

/// A page can name any file, so nothing but pictures in the folder is read.
fn picture(root: &Path, file: &Path) -> Option<Vec<u8>> {
    let (path, _) = project_files::resolve_inside(root, file).ok()?;
    load(&path)
}

/// The value of `name` in a tag (`rel="icon"`) or an object (`rel: 'icon'`).
fn value<'a>(part: &'a str, name: &str) -> Option<&'a str> {
    part.match_indices(name).find_map(|(start, _)| {
        if part[..start].ends_with(|before: char| before.is_alphanumeric() || before == '-') {
            return None;
        }
        let rest = part[start + name.len()..].trim_start_matches(['"', '\'']).trim_start();
        let rest = rest.strip_prefix(['=', ':'])?.trim_start();
        match rest.chars().next()? {
            quote @ ('"' | '\'') => rest[1..].split_once(quote).map(|(value, _)| value),
            _ => rest.split_whitespace().next(),
        }
    })
}

/// The picture that a page links to as its icon.
// shortcut: reads a link in a comment of a route too, skip those comments if an old icon ever shows.
fn linked(root: &Path, page: &Path) -> Option<Vec<u8>> {
    let (path, _) = project_files::resolve_inside(root, page).ok()?;
    let text = read(&path, PAGE_BYTES)?;
    let folder = page.parent()?;
    let text = String::from_utf8_lossy(&text);
    // What a page has commented out does not count.
    let mut pieces = text.split("<!--");
    let start = pieces.next().into_iter();
    start
        .chain(pieces.filter_map(|piece| Some(piece.split_once("-->")?.1)))
        .flat_map(|piece| piece.split(['<', '>', '{', '}']))
        .filter(|part| value(part, "rel").is_some_and(|rel| rel.split_whitespace().any(|word| word.eq_ignore_ascii_case("icon"))))
        .filter_map(|part| value(part, "href"))
        .find_map(|href| {
            // A leading slash is the root of the site, which is `public` or the folder of the page.
            let file = href.split(['?', '#']).next()?.trim_start_matches('/');
            [&folder.join("public"), folder, Path::new("public"), Path::new("")]
                .into_iter()
                .find_map(|base| picture(root, &base.join(file)))
        })
}

fn find(root: &Path) -> Option<Vec<u8>> {
    let mut files = FILES.iter().map(Path::new);
    let mut pages = PAGES.iter().map(Path::new);
    files.find_map(|file| picture(root, file)).or_else(|| pages.find_map(|page| linked(root, page)))
}

/// The bytes of the picture, none when the user chose none and the folder has none.
#[tauri::command]
pub async fn project_icon(st: St<'_>, project_id: String) -> AppResult<Response> {
    let (project, chosen) = {
        let db = st.db.lock();
        (store::project_get(&db, &project_id)?, store::project_picture(&db, &project_id)?)
    };
    tokio::task::spawn_blocking(move || chosen.or_else(|| find(Path::new(&project.path))).unwrap_or_default())
        .await
        .map(Response::new)
        .map_err(|error| AppError::new("file_task", error.to_string()))
}

/// Shows the letter of the project in this color. Without one, its picture shows again.
#[tauri::command(async)]
pub fn project_color_set(st: St<'_>, project_id: String, color: Option<u8>) -> AppResult<Project> {
    store::project_set_color(&st.db.lock(), &project_id, color)
}

/// Shows a copy of the picture in this file. Without one, the project looks as at the start.
#[tauri::command(async)]
pub fn project_picture_set(st: St<'_>, project_id: String, file: Option<String>) -> AppResult<Project> {
    let picture = file.map(|file| {
        load(Path::new(&file)).ok_or_else(|| AppError::new("invalid_picture", "Choose an SVG, PNG, ICO, JPG, WebP, GIF or AVIF file of at most 2 MB."))
    }).transpose()?;
    store::project_set_picture(&st.db.lock(), &project_id, picture.as_deref())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    /// What is found in a folder with these files.
    fn found(files: &[(&str, &str)]) -> Option<String> {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("project");
        fs::create_dir(&root).unwrap();
        fs::write(dir.path().join("outside.png"), "outside").unwrap();
        for (file, text) in files {
            let path = root.join(file);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, text).unwrap();
        }
        find(&root).map(|bytes| String::from_utf8(bytes).unwrap())
    }

    #[test]
    fn a_favicon_comes_before_the_icon_of_a_page_and_no_picture_is_none() {
        let page = ("index.html", r#"<link rel="icon" href="/logo.png">"#);
        let logo = ("public/logo.png", "logo");
        assert_eq!(found(&[page, logo, ("frontend/public/favicon.svg", "<svg/>")]).as_deref(), Some("<svg/>"));
        assert_eq!(found(&[page, logo]).as_deref(), Some("logo"));
        assert_eq!(found(&[page, logo, ("favicon.svg", "")]).as_deref(), Some("logo"), "an empty file is no picture");
        assert_eq!(found(&[("README.md", "text")]), None);
        assert_eq!(find(Path::new("/no/such/folder")), None);
    }

    #[test]
    fn finds_the_icon_that_a_page_or_a_route_links_to() {
        for (page, link, picture) in [
            ("index.html", r#"<link rel="icon" type="image/png" href="/src/assets/mark.png" />"#, "src/assets/mark.png"),
            ("index.html", "<link\n  href='./mark.svg?v=2'\n  rel='Shortcut Icon'>", "mark.svg"),
            ("frontend/index.html", r#"<link rel="icon" href="/mark.png">"#, "frontend/public/mark.png"),
            ("web/index.html", r#"<link rel="icon" href="mark.png">"#, "web/mark.png"),
            ("app/root.tsx", r#"<link rel="icon" href="/mark.ico" />"#, "public/mark.ico"),
            ("src/routes/__root.tsx", "links: [{ rel: 'icon', type: 'image/svg+xml', href: '/mark.svg' }]", "public/mark.svg"),
            ("src/routes/__root.tsx", r#"[{ "href": "/mark.svg", "rel": "icon" }]"#, "public/mark.svg"),
            ("index.html", "<link rel=icon type=image/png href=/mark.png>", "mark.png"),
            ("index.html", "<!-- <link rel='icon' href='/old.svg'> --><link rel='icon' href='/mark.svg'>", "mark.svg"),
            // The first one is not in the folder.
            ("index.html", r#"<link rel="icon" href="https://cdn.test/a.png"><link rel="icon" href="/mark.PNG">"#, "mark.PNG"),
        ] {
            assert_eq!(found(&[(page, link), (picture, "mark")]).as_deref(), Some("mark"), "{page}: {link}");
        }
    }

    #[test]
    fn a_page_cannot_name_another_file() {
        for link in [
            r#"<link rel="icon" href="/.env">"#,
            r#"<link rel="icon" href="../outside.png">"#,
            r#"<link rel="icon" href="//outside.png">"#,
            r#"<link rel="stylesheet" href="/mark.png">"#,
            r#"<link rel="apple-touch-icon" href="/mark.png">"#,
            r#"<link data-rel="icon" href="/mark.png">"#,
            r#"<!-- <link rel="icon" href="/mark.png"> -->"#,
            "<link rel=\"icon\" href={mark} />",
            "<link rel=\"icon\" href=\"data:image/svg+xml,<svg></svg>\">",
        ] {
            assert_eq!(found(&[("index.html", link), (".env", "secret"), ("mark.png", "mark")]), None, "{link}");
        }
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("favicon.png"), vec![1; MAX_BYTES as usize + 1]).unwrap();
        assert_eq!(find(dir.path()), None, "a picture of this size is not an icon");
    }

    #[test]
    fn only_a_picture_of_the_right_size_can_be_chosen() {
        let dir = tempfile::tempdir().unwrap();
        let load = |name: &str, bytes: &[u8]| {
            fs::write(dir.path().join(name), bytes).unwrap();
            load(&dir.path().join(name))
        };
        assert_eq!(load("Logo.PNG", b"logo").as_deref(), Some(&b"logo"[..]));
        assert_eq!(load("full.png", &vec![1; MAX_BYTES as usize]).unwrap().len() as u64, MAX_BYTES);
        for (name, bytes) in [("notes.txt", &b"secret"[..]), ("id_rsa", b"secret"), ("empty.png", b""), ("large.png", &vec![1; MAX_BYTES as usize + 1])] {
            assert_eq!(load(name, bytes), None, "{name}");
        }
        assert_eq!(super::load(&dir.path().join("missing.png")), None);
    }
}
