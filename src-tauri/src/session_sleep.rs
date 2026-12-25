//! Puts idle agents to sleep: their terminal ends, and a message starts them again with their conversation.
use crate::commands::sessions::stop_runtime_with;
use crate::error::AppResult;
use crate::state::AppState;
use crate::{agent, orchestration, store};
use std::sync::Arc;
use std::time::Duration;

/// How long an agent stays idle before it goes to sleep.
pub(crate) const IDLE: Duration = Duration::from_secs(120);

/// Runs while the app runs, so agents do not sleep while it is closed.
pub async fn watch(st: Arc<AppState>) {
    // Give the startup reconciliation a moment, so that it has read the state of every terminal.
    tokio::time::sleep(Duration::from_secs(10)).await;
    loop {
        if let Err(error) = sleep_idle(&st, IDLE).await {
            eprintln!("Could not put idle sessions to sleep: {error}");
        }
        tokio::time::sleep(Duration::from_secs(30)).await;
    }
}

/// Ends the agents that have been idle for `idle` and have nothing left to do. Returns the sessions that went to sleep.
pub async fn sleep_idle(st: &AppState, idle: Duration) -> AppResult<Vec<String>> {
    let Some(hc) = st.hc.clone() else { return Ok(Vec::new()) };
    let candidates: Vec<_> = store::session_all(&st.db.lock())?.into_iter()
        .filter(|session| session.status == "idle" && session.hc_terminal.is_some() && quiet_for(st, &session.id, idle))
        .collect();
    if candidates.is_empty() {
        return Ok(Vec::new());
    }
    let live = hc.list(&[], false).await?;
    let mut slept = Vec::new();
    for candidate in candidates {
        let address = candidate.hc_terminal.as_deref().unwrap_or_default();
        // Terminals that the agent started end with its terminal.
        if !live.iter().any(|terminal| terminal.address == address)
            || live.iter().any(|terminal| terminal.parent.as_deref() == Some(address))
        {
            continue;
        }
        let _lifecycle = crate::folder_terminal::LIFECYCLE.lock().await;
        // The session can have moved on while the lock was taken.
        let session = store::session_get(&st.db.lock(), &candidate.id)?;
        if session.status != "idle" || session.hc_terminal != candidate.hc_terminal || !quiet_for(st, &session.id, idle)
            || orchestration::active_dispatch(&st.db.lock(), &session.id)?.is_some()
        {
            continue;
        }
        let Ok(_session_lock) = agent::lock_session_lifecycle(st, &session) else { continue };
        match stop_runtime_with(st, &session, None, false, "sleep_if_idle").await {
            Ok(Some(_)) => slept.push(session.id),
            Ok(None) => {}
            // The sidecar knows of work that the app cannot see, such as a message in its queue.
            Err(error) if matches!(error.code.as_str(), "agent_busy" | "background_tasks") => {}
            Err(error) => eprintln!("Could not put session {} to sleep: {error}", session.id),
        }
    }
    Ok(slept)
}

/// Nothing was written to the log of the session for `idle`.
fn quiet_for(st: &AppState, id: &str, idle: Duration) -> bool {
    std::fs::metadata(st.session_dir(id).join("events.ndjson"))
        .and_then(|metadata| metadata.modified())
        .is_ok_and(|modified| modified.elapsed().is_ok_and(|age| age >= idle))
}
