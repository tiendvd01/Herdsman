pub mod agent;
mod agent_runtime;
mod branch_name;
pub mod commands;
mod project_files;
mod project_actions;
mod project_icon;
mod project_settings;
pub mod providers;
mod worktree_cleanup;
mod project_skills;
mod memory;
mod mcp;
mod notes;
mod orchestration;
mod pages;
mod diagnostics;
pub mod secrets;
mod secure_input;
mod editor_lsp;
mod folder_terminal;
#[cfg(target_os = "macos")]
mod glass;
mod process_manager;
mod retired;
mod hc_output;
pub mod error;
pub mod git;
mod pull_requests;
pub mod claude_history;
pub mod hc;
mod herdsman_mcp;
mod shell_env;
mod session_metadata;
pub mod session_sleep;
pub mod state;
pub mod store;
mod usage;

use parking_lot::Mutex;
use state::AppState;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;
use std::sync::Arc;
use tauri::{Emitter, Manager};

/// Đường dẫn sidecar: biến môi trường → resource đóng gói → mã nguồn trong repo.
fn sidecar_entry(app: &tauri::AppHandle) -> PathBuf {
    if let Ok(p) = std::env::var("HERDSMAN_SIDECAR") {
        return PathBuf::from(p);
    }
    let dev = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../sidecar/src/index.mjs");
    if let Ok(resources) = app.path().resource_dir() {
        let bundled = resources.join("sidecar/src/index.mjs");
        if bundled.is_file() && resources.join("sidecar/node_modules").is_dir() {
            return bundled;
        }
    }
    dev.canonicalize().unwrap_or(dev)
}

fn data_dir(identifier: &str) -> Option<PathBuf> {
    std::env::var_os("HERDSMAN_DATA_DIR").map(PathBuf::from).or_else(|| Some(dirs::data_dir()?.join(identifier)))
}

/// The Node.js and the hc that scripts/install.sh adds when the user has none, below the data folder.
const OWN_NODE: &str = "runtimes/node/bin/node";
const OWN_HC: &str = "runtimes/hc/hc";

fn find_node(data_dir: &Path) -> Option<PathBuf> {
    if let Ok(p) = std::env::var("HERDSMAN_NODE") {
        return Some(PathBuf::from(p));
    }
    // It is there only when the user had none or an old one.
    let own = data_dir.join(OWN_NODE);
    if own.is_file() {
        return Some(own);
    }
    if let Some(p) = &shell_env::probe().node {
        return Some(PathBuf::from(p));
    }
    ["/opt/homebrew/bin/node", "/usr/local/bin/node"].iter().map(PathBuf::from).find(|p| p.exists())
}

const ZOOM_MENU_IDS: [&str; 3] = ["zoom_in", "zoom_out", "zoom_reset"];
const CLOSE_TAB_MENU_ID: &str = "close_tab";

fn install_shortcut_menu(app: &tauri::App) -> tauri::Result<()> {
    use tauri::menu::{Menu, MenuItem, PredefinedMenuItem, Submenu};
    let handle = app.handle();
    let menu = Menu::default(handle)?;
    let items = [
        MenuItem::with_id(handle, ZOOM_MENU_IDS[0], "Zoom In", true, Some("CmdOrCtrl+="))?,
        MenuItem::with_id(handle, ZOOM_MENU_IDS[1], "Zoom Out", true, Some("CmdOrCtrl+-"))?,
        MenuItem::with_id(handle, ZOOM_MENU_IDS[2], "Actual Size", true, Some("CmdOrCtrl+0"))?,
    ];
    // The webview handles the key, so that holding it cannot close one thing after the other.
    let close_tab = MenuItem::with_id(handle, CLOSE_TAB_MENU_ID, "Close", true, None::<&str>)?;
    // The default native Close Window accelerator consumes Cmd+W before the webview sees it.
    for item in menu.items()? {
        let Some(submenu) = item.as_submenu() else { continue };
        let title = submenu.text()?;
        if title != "Window" && title != "File" {
            continue;
        }
        #[cfg(target_os = "macos")]
        for item in submenu.items()? {
            if let Some(predefined) = item.as_predefined_menuitem() {
                let text = predefined.text()?;
                if text == "Close" || text == "Close Window" {
                    submenu.remove(predefined)?;
                }
            }
        }
        let close_menu = if cfg!(target_os = "macos") { "File" } else { "Window" };
        if title == close_menu {
            submenu.append(&close_tab)?;
        }
    }

    let view = menu
        .items()?
        .into_iter()
        .filter_map(|k| k.as_submenu().cloned())
        .find(|m| m.text().map(|t| t == "View").unwrap_or(false));
    match view {
        Some(view) => {
            view.append(&PredefinedMenuItem::separator(handle)?)?;
            for it in &items {
                view.append(it)?;
            }
        }
        None => {
            let view = Submenu::with_items(handle, "View", true, &[&items[0], &items[1], &items[2]])?;
            menu.append(&view)?;
        }
    }
    app.set_menu(menu)?;
    app.on_menu_event(|app, ev| {
        let dir = match ev.id().as_ref() {
            "zoom_in" => "in",
            "zoom_out" => "out",
            "zoom_reset" => "reset",
            CLOSE_TAB_MENU_ID => "close-tab",
            _ => return,
        };
        let _ = app.emit_to("main", "ui-shortcut", dir);
    });
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
#[cfg(target_os = "macos")]
fn set_dock_icon() {
    use objc2::{AnyThread, MainThreadMarker};
    use objc2_app_kit::{NSApplication, NSImage};
    use objc2_foundation::NSData;
    let Some(mtm) = MainThreadMarker::new() else { return };
    let data = NSData::with_bytes(include_bytes!("../icons/icon.png"));
    if let Some(img) = NSImage::initWithData(NSImage::alloc(), &data) {
        unsafe { NSApplication::sharedApplication(mtm).setApplicationIconImage(Some(&img)) };
    }
}

/// The `.app` that this process runs from.
#[cfg(target_os = "macos")]
fn app_bundle() -> Option<PathBuf> {
    let executable = std::env::current_exe().ok()?;
    let bundle = executable.ancestors().nth(3)?;
    (bundle.extension()? == "app").then(|| bundle.to_path_buf())
}

/// An unbundled tauri dev binary has no notification identity of its own, and
/// `UNUserNotificationCenter` raises an exception without one.
#[cfg(target_os = "macos")]
fn running_from_app_bundle() -> bool {
    app_bundle().is_some()
}

#[cfg(target_os = "macos")]
mod mac_notifications {
    use objc2::rc::Retained;
    use objc2::runtime::{NSObject, NSObjectProtocol, ProtocolObject};
    use objc2::{define_class, msg_send, AllocAnyThread};
    use objc2_user_notifications::{
        UNNotification, UNNotificationPresentationOptions, UNNotificationResponse, UNUserNotificationCenter,
        UNUserNotificationCenterDelegate,
    };
    use std::sync::OnceLock;
    use tauri::{Emitter, Manager};

    /// What a click on a notification opens: a session, or an issue or a pull request by the ID of its GitHub notification.
    #[derive(Clone, Copy, Debug, PartialEq)]
    pub enum Target<'a> {
        Session(&'a str),
        Issue(&'a str),
        Pull(&'a str),
    }

    static APP: OnceLock<tauri::AppHandle> = OnceLock::new();

    pub fn set_app(app: tauri::AppHandle) {
        let _ = APP.set(app);
    }

    /// Request identifiers carry the target, such as `session:<id>:<unique>`.
    pub fn request_id(target: Option<Target>, unique: &str) -> String {
        match target {
            Some(Target::Session(id) | Target::Issue(id) | Target::Pull(id)) if id.is_empty() || id.contains(':') => unique.to_string(),
            Some(Target::Session(id)) => format!("session:{id}:{unique}"),
            Some(Target::Issue(id)) => format!("issue:{id}:{unique}"),
            Some(Target::Pull(id)) => format!("pull:{id}:{unique}"),
            None => unique.to_string(),
        }
    }

    pub fn target_from_request_id(request: &str) -> Option<Target<'_>> {
        let mut parts = request.split(':');
        let (kind, id) = (parts.next()?, parts.next().filter(|id| !id.is_empty())?);
        match kind {
            "session" => Some(Target::Session(id)),
            "issue" => Some(Target::Issue(id)),
            "pull" => Some(Target::Pull(id)),
            _ => None,
        }
    }

    fn open(target: Option<Target>) {
        let Some(app) = APP.get() else { return };
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.unminimize();
            let _ = window.show();
            let _ = window.set_focus();
            if let Some(target) = target {
                let payload = match target {
                    Target::Session(id) => serde_json::json!({ "session_id": id }),
                    Target::Issue(id) => serde_json::json!({ "issue_thread": id }),
                    Target::Pull(id) => serde_json::json!({ "pull_thread": id }),
                };
                let _ = window.emit("notification:open", payload);
            }
        }
    }

    define_class!(
        // Without a delegate macOS drops notifications while the app is frontmost.
        #[unsafe(super(NSObject))]
        #[name = "HerdsmanNotificationDelegate"]
        struct Delegate;

        unsafe impl NSObjectProtocol for Delegate {}

        unsafe impl UNUserNotificationCenterDelegate for Delegate {
            #[unsafe(method(userNotificationCenter:willPresentNotification:withCompletionHandler:))]
            fn will_present(
                &self,
                _center: &UNUserNotificationCenter,
                _notification: &UNNotification,
                handler: &block2::DynBlock<dyn Fn(UNNotificationPresentationOptions)>,
            ) {
                handler.call((UNNotificationPresentationOptions::Banner
                    | UNNotificationPresentationOptions::List
                    | UNNotificationPresentationOptions::Sound,));
            }

            #[unsafe(method(userNotificationCenter:didReceiveNotificationResponse:withCompletionHandler:))]
            fn did_receive(
                &self,
                _center: &UNUserNotificationCenter,
                response: &UNNotificationResponse,
                handler: &block2::DynBlock<dyn Fn()>,
            ) {
                let id = response.notification().request().identifier().to_string();
                open(target_from_request_id(&id));
                handler.call(());
            }
        }
    );

    struct Held(Retained<Delegate>);
    // The delegate holds no state; it only has to outlive the center's weak reference.
    unsafe impl Send for Held {}
    unsafe impl Sync for Held {}
    static DELEGATE: OnceLock<Held> = OnceLock::new();

    pub fn install_delegate(center: &UNUserNotificationCenter) {
        let held = DELEGATE.get_or_init(|| Held(unsafe { msg_send![Delegate::alloc(), init] }));
        center.setDelegate(Some(ProtocolObject::from_ref(&*held.0)));
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn request_id_round_trips_the_target() {
            for target in [Target::Session("abc"), Target::Issue("123"), Target::Pull("456")] {
                assert_eq!(target_from_request_id(&request_id(Some(target), "u1")), Some(target));
            }
            assert_eq!(request_id(None, "u1"), "u1");
            assert_eq!(request_id(Some(Target::Session("a:b")), "u1"), "u1");
            assert_eq!(target_from_request_id("u1"), None);
        }
    }
}

/// Shows a notification through `UNUserNotificationCenter`. Returns false when the app is not
/// bundled, so the caller can fall back to the notification plugin.
#[tauri::command]
fn notify(title: String, body: String, sound: bool, session_id: Option<String>, issue_thread: Option<String>, pull_thread: Option<String>) -> bool {
    #[cfg(target_os = "macos")]
    {
        use block2::RcBlock;
        use objc2_foundation::{NSError, NSString};
        use objc2_user_notifications::{
            UNMutableNotificationContent, UNNotificationRequest, UNNotificationSound, UNUserNotificationCenter,
        };

        if !running_from_app_bundle() {
            return false;
        }
        let center = UNUserNotificationCenter::currentNotificationCenter();
        mac_notifications::install_delegate(&center);
        let content = UNMutableNotificationContent::new();
        content.setTitle(&NSString::from_str(&title));
        content.setBody(&NSString::from_str(&body));
        if sound {
            content.setSound(Some(&UNNotificationSound::defaultSound()));
        }
        use mac_notifications::Target;
        let target = session_id.as_deref().map(Target::Session)
            .or(issue_thread.as_deref().map(Target::Issue))
            .or(pull_thread.as_deref().map(Target::Pull));
        let id = NSString::from_str(&mac_notifications::request_id(target, &store::new_id()));
        let request = UNNotificationRequest::requestWithIdentifier_content_trigger(&id, &content, None);
        let on_result = RcBlock::new(|error: *mut NSError| {
            if !error.is_null() {
                eprintln!("[herdsman] could not deliver macOS notification: {:?}", unsafe { &*error });
            }
        });
        center.addNotificationRequest_withCompletionHandler(&request, Some(&on_result));
        true
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (title, body, sound, session_id, issue_thread, pull_thread);
        false
    }
}

#[cfg(target_os = "macos")]
fn request_notification_permission() {
    use block2::RcBlock;
    use objc2_foundation::NSError;
    use objc2_user_notifications::{UNAuthorizationOptions, UNUserNotificationCenter};

    if !running_from_app_bundle() {
        return;
    }

    let on_result = RcBlock::new(|_, error: *mut NSError| {
        if !error.is_null() {
            eprintln!("[herdsman] macOS notification authorization request failed");
        }
    });
    UNUserNotificationCenter::currentNotificationCenter()
        .requestAuthorizationWithOptions_completionHandler(
            UNAuthorizationOptions::Alert | UNAuthorizationOptions::Sound | UNAuthorizationOptions::Badge,
            &on_result,
        );
}

#[tauri::command]
fn notifications_request_permission() {
    #[cfg(target_os = "macos")]
    request_notification_permission();
}

#[tauri::command]
fn set_shortcut_accelerators(
    app: tauri::AppHandle,
    accelerators: [Option<String>; 3],
    close_tab_label: String,
) -> Result<(), String> {
    let menu = app.menu().ok_or_else(|| "Application menu is unavailable".to_owned())?;
    let mut updated = 0;
    for item in menu.items().map_err(|error| error.to_string())? {
        let Some(submenu) = item.as_submenu() else { continue };
        for item in submenu.items().map_err(|error| error.to_string())? {
            let Some(item) = item.as_menuitem() else { continue };
            if item.id().as_ref() == CLOSE_TAB_MENU_ID {
                item.set_text(format!("Close ({close_tab_label})")).map_err(|error| error.to_string())?;
                updated += 1;
            } else if let Some(index) = ZOOM_MENU_IDS.iter().position(|id| *id == item.id().as_ref()) {
                item.set_accelerator(accelerators[index].as_deref()).map_err(|error| error.to_string())?;
                updated += 1;
            }
        }
    }
    if updated != accelerators.len() + 1 {
        return Err("Keyboard shortcut menu items are unavailable".into());
    }
    Ok(())
}

/// Runs a program as soon as the process `pid` has ended.
#[cfg(target_os = "macos")]
fn run_after_exit(pid: u32, program: &[&std::ffi::OsStr]) -> std::io::Result<std::process::Child> {
    use std::os::unix::process::CommandExt;
    use std::process::{Command, Stdio};
    Command::new("/bin/sh")
        .args(["-c", r#"while kill -0 "$0" 2>/dev/null; do sleep 0.1; done; exec "$@""#])
        .arg(pid.to_string())
        .args(program)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        // launchd ends what is left in the process group of an app that quits.
        .process_group(0)
        .spawn()
}

#[tauri::command]
fn exit_after_file_review(app: tauri::AppHandle, restart: Option<bool>) {
    if restart != Some(true) {
        return app.exit(0);
    }
    // Tauri opens the new app while this one still runs, and the Dock then shows both.
    #[cfg(target_os = "macos")]
    if let Some(bundle) = app_bundle() {
        match run_after_exit(std::process::id(), &["/usr/bin/open".as_ref(), "-n".as_ref(), bundle.as_os_str()]) {
            Ok(_) => return app.exit(0),
            Err(error) => eprintln!("[herdsman] could not wait for the app to quit: {error}"),
        }
    }
    app.request_restart();
}

fn allows_webview_command(label: &str, command: &str) -> bool {
    label == "main"
        || (label.starts_with("terminal-")
            && matches!(
                command,
                "floating_terminal_attach"
                    | "folder_terminal_detach"
                    | "folder_terminal_input"
                    | "folder_terminal_resize"
                    | "open_web_url"
                    | "terminal_font_data"
                    | "window_blur"
            ))
}

fn restrict_webview_commands<R: tauri::Runtime>(
    dispatch: impl Fn(tauri::ipc::Invoke<R>) -> bool,
) -> impl Fn(tauri::ipc::Invoke<R>) -> bool {
    move |invoke| {
        if allows_webview_command(invoke.message.webview().label(), invoke.message.command()) {
            dispatch(invoke)
        } else {
            invoke.resolver.reject(error::AppError::new(
                "permission_denied",
                "This window cannot call this command.",
            ));
            true
        }
    }
}

#[cfg(test)]
#[test]
fn the_node_of_the_data_folder_wins() {
    let folder = tempfile::tempdir().unwrap();
    let own = folder.path().join(OWN_NODE);
    assert_ne!(find_node(folder.path()).as_ref(), Some(&own));
    std::fs::create_dir_all(own.parent().unwrap()).unwrap();
    std::fs::write(&own, "").unwrap();
    assert_eq!(find_node(folder.path()), Some(own));
}

#[cfg(all(test, target_os = "macos"))]
#[test]
fn a_program_runs_only_after_the_process_has_ended() {
    let folder = tempfile::tempdir().unwrap();
    let opened = folder.path().join("opened");
    let mut old = std::process::Command::new("/bin/sleep").arg("60").spawn().unwrap();
    let mut new = run_after_exit(old.id(), &["/usr/bin/touch".as_ref(), opened.as_os_str()]).unwrap();
    std::thread::sleep(std::time::Duration::from_millis(400));
    let too_early = opened.exists();
    old.kill().unwrap();
    old.wait().unwrap();
    assert!(new.wait().unwrap().success());
    assert!(!too_early && opened.exists());
}

#[cfg(test)]
#[test]
fn terminal_webviews_only_have_terminal_commands() {
    assert!(allows_webview_command("main", "absolute_file_read"));
    for command in [
        "floating_terminal_attach",
        "folder_terminal_detach",
        "folder_terminal_input",
        "folder_terminal_resize",
        "open_web_url",
        "terminal_font_data",
        "window_blur",
    ] {
        assert!(allows_webview_command("terminal-window", command));
        assert!(!allows_webview_command("unregistered", command));
    }
    for command in ["absolute_file_read", "absolute_file_save", "session_file_read", "open_terminal_window"] {
        assert!(!allows_webview_command("terminal-window", command));
    }
}

pub fn run() {
    // Before any thread starts: every program Herdsman spawns inherits the login shell PATH.
    let context = tauri::generate_context!();
    let data_dir = data_dir(&context.config().identifier);
    let own_tools = [OWN_NODE, OWN_HC].iter().filter_map(|tool| Some(data_dir.as_ref()?.join(tool).parent()?.to_owned()));
    shell_env::apply_to_process(own_tools.collect());
    let builder = tauri::Builder::default();
    #[cfg(target_os = "macos")]
    let builder = builder.plugin(tauri_plugin_updater::Builder::new().build());
    builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .register_uri_scheme_protocol(pages::SCHEME, |context, request| {
            pages::respond(&context.app_handle().state::<Arc<AppState>>().data_dir, request.uri().path())
        })
        .setup(move |app| {
            #[cfg(target_os = "macos")]
            set_dock_icon();
            #[cfg(target_os = "macos")]
            if let Some(window) = app.get_webview_window("main") {
                glass::install(&window)?;
                pages::turn_off_webrtc(&window)?;
            }
            let handle = app.handle().clone();
            #[cfg(target_os = "macos")]
            {
                mac_notifications::set_app(handle.clone());
                // Installed at launch so clicks on notifications from a previous run still open their session.
                if running_from_app_bundle() {
                    mac_notifications::install_delegate(
                        &objc2_user_notifications::UNUserNotificationCenter::currentNotificationCenter(),
                    );
                }
            }
            let data_dir = data_dir.ok_or(tauri::Error::UnknownPath)?;
            let sock_dir = data_dir.join("sock");
            let mut data_dirs = std::fs::DirBuilder::new();
            data_dirs.recursive(true);
            #[cfg(unix)]
            {
                use std::os::unix::fs::DirBuilderExt;
                data_dirs.mode(0o700);
            }
            data_dirs.create(&sock_dir)?;
            if !std::fs::symlink_metadata(&sock_dir)?.is_dir() {
                return Err("Invalid session socket directory".into());
            }
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                std::fs::set_permissions(&sock_dir, std::fs::Permissions::from_mode(0o700))?;
            }
            mcp::clean_expired_launch_files(&data_dir);
            let db = store::open(&data_dir.join("herdsman.db")).map_err(|e| e.message)?;
            let st = Arc::new(AppState {
                emitter: {
                    let h = handle.clone();
                    Box::new(move |ev: &str, payload: serde_json::Value| {
                        let _ = h.emit(ev, payload);
                    })
                },
                db: Mutex::new(db),
                hc: hc::find_hc()
                    .or_else(|| Some(data_dir.join(OWN_HC)).filter(|hc| hc.is_file()))
                    .map(|bin| hc::Hc { bin }),
                node: find_node(&data_dir),
                sidecar: sidecar_entry(&handle),
                data_dir,
                views: Mutex::new(HashMap::new()),
                deliveries: Mutex::new(HashMap::new()),
                terminals: Mutex::new(HashMap::new()),
                hc_connected: AtomicBool::new(false),
                hc_version: Mutex::new(None),
                secrets: Arc::new(secrets::Keychain),
                wake: tokio::sync::Notify::new(),
                starts: Mutex::new(HashMap::new()),
                provider_secrets: Default::default(),
                signed_out: Default::default(),
            });
            install_shortcut_menu(app)?;
            #[cfg(target_os = "macos")]
            request_notification_permission();
            if let Err(error) = tauri::async_runtime::block_on(herdsman_mcp::start(st.clone())) {
                eprintln!("Could not start the Herdsman MCP bridge: {error}");
            }
            app.manage(st.clone());
            let st_watch = st.clone();
            tauri::async_runtime::spawn(async move { agent::watch_hc(st_watch).await });
            tauri::async_runtime::spawn(orchestration::watch_outcomes(st.clone()));
            tauri::async_runtime::spawn(worktree_cleanup::watch(st.clone()));
            tauri::async_runtime::spawn(session_sleep::watch(st.clone()));
            let st_retired = st.clone();
            tauri::async_runtime::spawn(async move {
                if let Err(error) = retired::clean_up(&st_retired).await {
                    eprintln!("Could not clean up after the deleted sessions: {error}");
                }
            });
            let st_index = st.clone();
            tauri::async_runtime::spawn_blocking(move || agent::backfill_index(&st_index));
            tauri::async_runtime::spawn(agent::watch_session_titles(st));
            Ok(())
        })
        .manage(folder_terminal::Viewers::default())
        .manage(editor_lsp::EditorLsp::default())
        .manage(pull_requests::PullRequests::default())
        .manage(pull_requests::accounts::Accounts::default())
        .invoke_handler(restrict_webview_commands(tauri::generate_handler![
            commands::browser::open_web_url,
            pull_requests::accounts::github_accounts,
            pull_requests::accounts::github_sign_in,
            pull_requests::accounts::github_sign_in_cancel,
            pull_requests::accounts::github_sign_out,
            pull_requests::attachments::github_attachment,
            pull_requests::mentions::issue_mentions,
            pull_requests::mentions::pull_request_inbox,
            pull_requests::mentions::issue_mention_open,
            pull_requests::mentions::issue_mention_mark_read,
            pull_requests::mentions::issue_mention_context,
            pull_requests::github_projects,
            pull_requests::pull_requests_refresh,
            pull_requests::pull_request_open,
            pull_requests::detail::pull_request_detail,
            pull_requests::items::github_item,
            pull_requests::items::github_events,
            pull_requests::items::github_item_options,
            pull_requests::items::github_item_action,
            pull_requests::items::pull_request_files,
            pull_requests::items::issue_list,
            folder_terminal::open_terminal_window,
            folder_terminal::open_in_rex,
            folder_terminal::floating_terminal_create,
            folder_terminal::floating_terminal_list,
            folder_terminal::floating_terminal_attach,
            folder_terminal::floating_terminal_stop,
            folder_terminal::folder_terminal_create,
            process_manager::managed_process_list,
            process_manager::managed_process_stop,
            process_manager::system_usage,
            process_manager::hc_terminal_list,
            folder_terminal::folder_terminal_list,
            folder_terminal::folder_terminal_stop,
            folder_terminal::folder_terminal_attach,
            folder_terminal::folder_terminal_input,
            folder_terminal::folder_terminal_resize,
            folder_terminal::folder_terminal_detach,
            commands::settings::app_info,
            commands::settings::binary_integrations,
            commands::settings::font_families,
            commands::settings::terminal_font_data,
            commands::settings::theme_files,
            commands::settings::settings_get,
            commands::settings::settings_set,
            commands::projects::project_list,
            project_skills::project_skill_catalog,
            project_skills::project_skill_change,
            project_skills::skill_files,
            project_skills::skill_file_read,
            project_skills::skill_file_save,
            memory::memory_list,
            memory::memory_read,
            memory::memory_save,
            memory::memory_delete,
            memory::memory_add,
            mcp::mcp_catalog,
            notes::notes_list,
            notes::note_remove,
            notes::note_write,
            notes::note_save,
            mcp::mcp_tools,
            mcp::mcp_server_save,
            mcp::mcp_server_remove,
            mcp::mcp_project_toggle,
            mcp::mcp_native_toggle,
            commands::projects::project_add,
            commands::projects::project_restore,
            commands::projects::project_rename,
            commands::projects::project_delete,
            project_icon::project_icon,
            project_icon::project_color_set,
            project_icon::project_picture_set,
            commands::projects::worktree_list,
            commands::projects::model_catalog,
            project_settings::project_settings_get,
            project_settings::project_settings_set,
            project_actions::project_action_list,
            project_actions::project_action_save,
            project_actions::project_action_delete,
            project_actions::project_action_run,
            project_actions::folder_command_run,
            providers::provider_list,
            providers::provider_add,
            providers::provider_change,
            providers::provider_remove,
            providers::provider_status,
            providers::provider_sign_in,
            providers::provider_update,
            orchestration::orchestration_workers,
            orchestration::orchestration_open_worker,
            orchestration::orchestration_stop_worker,
            orchestration::orchestration_coordinator,
            commands::projects::open_in_zed,
            commands::projects::git_branches,
            commands::projects::project_switch_branch,
            commands::sessions::session_list,
            commands::sessions::session_rename,
            commands::sessions::session_checkout_peers,
            commands::sessions::session_create,
            commands::sessions::session_create_cancel,
            commands::sessions::session_restores_worktree,
            commands::sessions::side_chat_open,
            commands::sessions::side_chat_list,
            commands::sessions::session_fork,
            commands::sessions::session_edit_prompt,
            commands::sessions::session_open,
            commands::sessions::session_close_view,
            commands::sessions::session_ack_events,
            commands::sessions::session_prompt,
            commands::sessions::session_prompt_queue,
            commands::sessions::session_image,
            commands::sessions::session_attachment_available,
            commands::sessions::session_tool_content,
            commands::sessions::session_interrupt,
            commands::sessions::session_permission,
            commands::sessions::session_set_permission_mode,
            commands::sessions::session_list_models,
            commands::sessions::session_list_commands,
            commands::sessions::account_usage,
            usage::usage_report,
            commands::sessions::session_set_model,
            commands::sessions::session_set_fast_mode,
            commands::sessions::session_switch_agent,
            commands::sessions::session_set_reasoning_effort,
            commands::sessions::session_resume,
            commands::sessions::session_kill,
            commands::sessions::session_close,
            commands::sessions::worktree_dirty_files,
            commands::sessions::worker_branch_end,
            commands::sessions::session_get,
            diagnostics::session_export_diagnostics,
            commands::history::search,
            commands::history::claude_search,
            commands::history::history_stored,
            commands::history::history_codex,
            commands::history::claude_open,
            commands::history::codex_history_open,
            commands::agent_output::terminal_read,
            hc_output::hc_output_target,
            hc_output::hc_subagent_launch,
            hc_output::hc_output_read,
            commands::agent_output::agent_tree,
            commands::agent_output::subagent_send,
            commands::agent_output::session_stop_task,
            commands::agent_output::session_background_tasks,
            commands::agent_output::subagent_output,
            commands::files::git_history,
            commands::git_index::git_index_status,
            commands::git_index::git_index_diff,
            commands::git_remote::git_remote_status,
            commands::git_remote::git_push_branch,
            commands::git_remote::git_remote_branches,
            commands::files::git_commit_changes,
            commands::files::git_commit_file_diff,
            commands::files::git_branch_changes,
            commands::files::git_branch_file_diff,
            commands::files::project_files_changed,
            commands::files::project_files_list,
            commands::files::project_files_search,
            commands::files::project_file_read,
            commands::files::editor_lsp_open,
            commands::files::editor_lsp_hover,
            commands::files::editor_lsp_close,
            commands::files::session_file_read,
            commands::files::session_file_exists,
            commands::files::session_file_image,
            commands::files::session_file_reveal,
            commands::files::absolute_file_read,
            commands::files::absolute_file_reveal,
            commands::files::absolute_file_save,
            commands::files::absolute_files_search,
            commands::files::project_file_save,
            notifications_request_permission,
            notify,
            exit_after_file_review,
            set_shortcut_accelerators,
            secure_input::secure_input,
            #[cfg(target_os = "macos")]
            glass::window_blur,
        ]))
        // The page that turned it on is gone.
        .on_page_load(|webview, page| {
            if webview.label() == "main" && page.event() == tauri::webview::PageLoadEvent::Started {
                secure_input::secure_input(false);
            }
        })
        .on_window_event(|window, event| {
            if window.label() == "main" && matches!(event, tauri::WindowEvent::Focused(false)) {
                secure_input::secure_input(false);
            }
            if cfg!(target_os = "macos") && window.label() == "main" {
                if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .build(context)
        .expect("failed to start Herdsman")
        .run(|app, event| {
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen { has_visible_windows: false, .. } = event {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.show();
                    let _ = window.set_focus();
                }
            }

            if let tauri::RunEvent::ExitRequested { code: None, api, .. } = event {
                if let Some(window) = app.get_webview_window("main") {
                    if window.emit("review-files-before-quit", ()).is_ok() {
                        api.prevent_exit();
                        if matches!(window.is_visible(), Ok(false)) {
                            let _ = window.show();
                            let _ = window.set_focus();
                        }
                    }
                }
            }
        });
}
