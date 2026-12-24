//! The images that people upload to the texts of pull requests and issues.
use super::{accounts::signed_in_as, command, error, failure, GitHubCli};
use crate::error::AppResult;
use tauri::{ipc::Response, Url};
use tokio::sync::Semaphore;

/// One text can hold dozens of images, and each read takes several processes.
static READS: Semaphore = Semaphore::const_new(4);

/// Whether this is exactly the address of an upload. Strangers write the texts, and the request
/// carries the token of the user.
fn is_attachment(url: &str) -> bool {
    let name = |text: &str| {
        !text.is_empty()
            && text
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || b"-_.".contains(&byte))
    };
    let number = |text: &str| !text.is_empty() && text.bytes().all(|byte| byte.is_ascii_digit());
    let uuid = |text: &str| {
        text.split('-').map(str::len).eq([8, 4, 4, 4, 12])
            && text
                .bytes()
                .all(|byte| byte == b'-' || byte.is_ascii_hexdigit())
    };
    // The parser resolves dot segments and the like, so an address that it changes is not a plain one.
    if !Url::parse(url).is_ok_and(|parsed| parsed.as_str() == url) {
        return false;
    }
    let Some(path) = url.strip_prefix("https://github.com/") else {
        return false;
    };
    match path.split('/').collect::<Vec<_>>()[..] {
        ["user-attachments", "assets", id] => uuid(id),
        ["user-attachments", "files", id, file] => number(id) && name(file),
        [owner, repo, "assets", id, file] => name(owner) && name(repo) && number(id) && uuid(file),
        _ => false,
    }
}

async fn read(gh: &GitHubCli, url: &str) -> AppResult<Vec<u8>> {
    let mut cmd = gh.command();
    cmd.args(["api", url]);
    let output = command(cmd).await?;
    if !output.status.success() {
        return Err(failure(&output.stderr));
    }
    Ok(output.stdout)
}

/// The bytes of an upload that the account can open.
#[tauri::command]
pub async fn github_attachment(account: String, url: String) -> AppResult<Response> {
    if !is_attachment(&url) {
        return Err(error("attachment", "This is not an image on GitHub."));
    }
    let _turn = READS.acquire().await;
    Ok(Response::new(
        read(&signed_in_as(&account).await?, &url).await?,
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{fs, os::unix::fs::PermissionsExt};

    const ID: &str = "0b9c1f3e-52a7-4c1d-9e00-7f6a5b4c3d2e";

    #[test]
    fn only_the_addresses_of_uploads_get_the_token() {
        for url in [
            format!("https://github.com/user-attachments/assets/{ID}"),
            "https://github.com/user-attachments/files/123/screen-shot_1.png".into(),
            format!("https://github.com/acme/api.js/assets/123/{ID}"),
        ] {
            assert!(is_attachment(&url), "{url}");
        }

        let asset = format!("user-attachments/assets/{ID}");
        for url in [
            // Other hosts, also those that look alike.
            format!("https://github.com.evil.test/{asset}"),
            format!("https://evil.test/github.com/{asset}"),
            format!("https://evil.test/https://github.com/{asset}"),
            format!("https://api.github.com/{asset}"),
            format!("https://githubXcom/{asset}"),
            format!("https://g\u{456}thub.com/{asset}"),
            format!("https://github.com@evil.test/{asset}"),
            format!("https://github.com\\@evil.test/{asset}"),
            format!("https://github.com./{asset}"),
            // Other ways to write the address.
            format!("http://github.com/{asset}"),
            format!("HTTPS://GITHUB.COM/{asset}"),
            format!("//github.com/{asset}"),
            format!("https:github.com/{asset}"),
            format!("https:\\\\github.com\\{asset}"),
            format!("https://me@github.com/{asset}"),
            format!("https://me:secret@github.com/{asset}"),
            format!("https://github.com:443/{asset}"),
            format!("https://github.com:8443/{asset}"),
            format!("https://github.com//{asset}"),
            format!(" https://github.com/{asset}"),
            format!("https://github.com/{asset}\n"),
            format!("--input=https://github.com/{asset}"),
            // More than the address.
            format!("https://github.com/{asset}/"),
            format!("https://github.com/{asset}?raw=1"),
            format!("https://github.com/{asset}?"),
            format!("https://github.com/{asset}#top"),
            format!("https://github.com/{asset}/../../../settings"),
            format!("https://github.com/{asset}%2f..%2f..%2fsettings"),
            // Other paths.
            "https://github.com/".into(),
            "https://github.com/acme/api".into(),
            "https://github.com/acme/api/raw/main/logo.png".into(),
            format!("https://github.com/x/../{asset}"),
            format!("https://github.com/./{asset}"),
            format!("https://github.com/%2e%2e/{asset}"),
            format!("https://github.com/user-attachments%2Fassets/{ID}"),
            "https://github.com/user-attachments/assets/".into(),
            "https://github.com/user-attachments/assets/123".into(),
            format!("https://github.com/user-attachments/assets/{ID}0"),
            format!(
                "https://github.com/user-attachments/assets/{}",
                ID.replace('-', "")
            ),
            format!(
                "https://github.com/user-attachments/assets/{}",
                ID.replace('b', "g")
            ),
            "https://github.com/user-attachments/files/123".into(),
            "https://github.com/user-attachments/files/123/".into(),
            "https://github.com/user-attachments/files/123/..".into(),
            "https://github.com/user-attachments/files/12a/a.png".into(),
            "https://github.com/user-attachments/files/123/a%20b.png".into(),
            "https://github.com/user-attachments/files/123/{owner}".into(),
            "https://github.com/user-attachments/files/123/:owner".into(),
            "https://github.com/user-attachments/files/123/a/b.png".into(),
            format!("https://github.com/acme/api/assets/x/{ID}"),
            format!("https://github.com/acme/../assets/123/{ID}"),
            format!("https://github.com/acme//assets/123/{ID}"),
            String::new(),
        ] {
            assert!(!is_attachment(&url), "{url}");
        }
    }

    #[tokio::test]
    async fn an_upload_comes_as_the_bytes_that_github_sends() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("gh");
        let script = r#"#!/bin/sh
[ "$GH_TOKEN $*" = "secret api https://github.com/ok" ] || { echo "gh: Not Found (HTTP 404)" >&2; exit 1; }
printf '\211PNG\r\n\000\377'
"#;
        fs::write(&path, script).unwrap();
        fs::set_permissions(&path, fs::Permissions::from_mode(0o700)).unwrap();
        let gh = GitHubCli {
            path,
            token: Some("secret".into()),
        };

        assert_eq!(
            read(&gh, "https://github.com/ok").await.unwrap(),
            b"\x89PNG\r\n\0\xff"
        );
        assert_eq!(
            read(&gh, "https://github.com/gone").await.unwrap_err().code,
            "access"
        );
    }
}
