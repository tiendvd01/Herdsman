//! The HTML pages that agents made with the show_page tool. Their scripts run, so they are kept apart from the app:
//! a scheme of their own, no origin, and a policy that lets nothing out.
use std::path::Path;
use tauri::http::{header, Response, StatusCode};

pub(crate) const SCHEME: &str = "herdsman-page";
const PRELUDE: &str = include_str!("page_prelude.html");
const POLICY: &str = "sandbox allow-scripts allow-forms; default-src 'none'; form-action 'none'; \
    script-src 'unsafe-inline' 'unsafe-eval'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:";

/// `path` names the session and the page, as the tool returned them: `/<session>.<page>`.
pub(crate) fn respond(data_dir: &Path, path: &str) -> Response<Vec<u8>> {
    let page = read(data_dir, path);
    let status = if page.is_some() { StatusCode::OK } else { StatusCode::NOT_FOUND };
    let body = [PRELUDE, page.as_deref().unwrap_or("This page is no longer available.")].concat();
    let mut response = Response::new(body.into_bytes());
    *response.status_mut() = status;
    let headers = response.headers_mut();
    headers.insert(header::CONTENT_TYPE, header::HeaderValue::from_static("text/html; charset=utf-8"));
    headers.insert(header::CONTENT_SECURITY_POLICY, header::HeaderValue::from_static(POLICY));
    response
}

/// The policy of a page cannot stop WebRTC, which reaches the network without asking. The app itself does not use it.
#[cfg(target_os = "macos")]
pub(crate) fn turn_off_webrtc(window: &tauri::WebviewWindow) -> tauri::Result<()> {
    use objc2::{msg_send, runtime::AnyObject, sel};
    window.with_webview(|webview| unsafe {
        let view = webview.inner().cast::<AnyObject>();
        let configuration: *mut AnyObject = msg_send![view, configuration];
        let preferences: *mut AnyObject = msg_send![configuration, preferences];
        // A private setting of WebKit, so ask first.
        let known: bool = msg_send![preferences, respondsToSelector: sel!(_setPeerConnectionEnabled:)];
        if known {
            let _: () = msg_send![preferences, _setPeerConnectionEnabled: false];
        }
    })
}

fn read(data_dir: &Path, path: &str) -> Option<String> {
    let (session, page) = path.strip_prefix('/')?.split_once('.')?;
    let is_id = |text: &str, length: usize| {
        text.len() == length && text.bytes().all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit())
    };
    if !is_id(session, 26) || !is_id(page, 32) {
        return None;
    }
    let pages = data_dir.join("sessions").join(session).join("pages");
    std::fs::read_to_string(pages.join(format!("{page}.html"))).ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn serves_only_saved_pages_and_lets_nothing_out_of_them() {
        let data = tempfile::tempdir().unwrap();
        let (session, page) = ("01jg0000000000000000000000", "0123456789abcdef0123456789abcdef");
        let pages = data.path().join("sessions").join(session).join("pages");
        std::fs::create_dir_all(&pages).unwrap();
        std::fs::write(pages.join(format!("{page}.html")), "<p>Hello</p>").unwrap();
        std::fs::write(data.path().join("secret.html"), "secret").unwrap();

        let found = respond(data.path(), &format!("/{session}.{page}"));
        assert_eq!(found.status(), StatusCode::OK);
        assert_eq!(found.headers()[header::CONTENT_TYPE], "text/html; charset=utf-8");
        let policy = found.headers()[header::CONTENT_SECURITY_POLICY].to_str().unwrap();
        assert!(policy.starts_with("sandbox allow-scripts allow-forms; default-src 'none'; form-action 'none';"));
        assert!(!policy.contains("http") && !policy.contains("allow-same-origin"));
        let body = String::from_utf8(found.into_body()).unwrap();
        assert!(body.starts_with("<!doctype html>") && body.ends_with("<p>Hello</p>"));

        for path in [
            format!("/{session}.{}", "f".repeat(32)),
            format!("/{session}.{page}.html"),
            format!("/{session}/{page}"),
            format!("/{session}.../../../../secret"),
            format!("/..%2F..%2Fsecret.{page}"),
            "/".into(),
            String::new(),
        ] {
            let missing = respond(data.path(), &path);
            assert_eq!(missing.status(), StatusCode::NOT_FOUND, "{path}");
            assert!(missing.headers().contains_key(header::CONTENT_SECURITY_POLICY));
            assert!(missing.body().ends_with(b"This page is no longer available."), "{path}");
        }
    }
}
