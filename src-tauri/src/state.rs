//! Trạng thái dùng chung của backend.
use crate::hc::{Hc, Terminal};
use parking_lot::Mutex;
use rusqlite::Connection;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::AtomicBool;
use std::sync::Arc;

/// Result of a background sidecar start: None while starting, then Ok or (code, message).
pub type StartResult = Option<Result<(), (String, String)>>;

type PendingAcks = HashMap<String, (String, tokio::sync::oneshot::Sender<u64>)>;

pub struct AppState {
    /// Phát event lên UI (Tauri) — tách ra để test được không cần cửa sổ.
    pub emitter: Box<dyn Fn(&str, serde_json::Value) + Send + Sync>,
    pub db: Mutex<Connection>,
    pub data_dir: PathBuf,
    pub hc: Option<Hc>,
    pub node: Option<PathBuf>,
    pub sidecar: PathBuf,
    /// Kết nối socket đang hiển thị trong UI, theo session id.
    pub views: Mutex<HashMap<String, tokio::task::AbortHandle>>,
    pub deliveries: Mutex<PendingAcks>,
    /// Ảnh chụp terminal hc có label herdsman.app=1, theo địa chỉ.
    pub terminals: Mutex<HashMap<String, Terminal>>,
    pub hc_connected: AtomicBool,
    pub hc_version: Mutex<Option<String>>,
    /// Keychain in the app; in-memory for tests.
    pub secrets: Arc<dyn crate::secrets::SecretStore>,
    /// Sessions whose sidecar is starting in the background (or failed to start).
    pub starting: Mutex<HashMap<String, tokio::sync::watch::Receiver<StartResult>>>,
    /// Notified when a coordinator may have to be told that a worker has ended.
    pub wake: tokio::sync::Notify,
}

impl AppState {
    pub fn new(
        emitter: Box<dyn Fn(&str, serde_json::Value) + Send + Sync>,
        db: Connection,
        data_dir: PathBuf,
        hc: Option<Hc>,
        node: Option<PathBuf>,
        sidecar: PathBuf,
    ) -> Self {
        Self {
            emitter,
            db: Mutex::new(db),
            data_dir,
            hc,
            node,
            sidecar,
            views: Mutex::new(HashMap::new()),
            deliveries: Mutex::new(HashMap::new()),
            terminals: Mutex::new(HashMap::new()),
            hc_connected: AtomicBool::new(false),
            hc_version: Mutex::new(None),
            secrets: Arc::new(crate::secrets::MemorySecrets::default()),
            starting: Mutex::new(HashMap::new()),
            wake: tokio::sync::Notify::new(),
        }
    }

    pub fn emit(&self, event: &str, payload: serde_json::Value) {
        (self.emitter)(event, payload);
    }

    pub fn hc(&self) -> crate::error::AppResult<&Hc> {
        self.hc.as_ref().ok_or_else(|| crate::error::AppError::new("hc_missing", "hc (herdr-core) is not installed. Install hc, then reopen the app."))
    }

    pub fn session_dir(&self, sid: &str) -> PathBuf {
        self.data_dir.join("sessions").join(sid)
    }

    pub fn sock_path(&self, sid: &str) -> PathBuf {
        self.data_dir.join("sock").join(format!("{sid}.sock"))
    }
}
