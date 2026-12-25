use super::St;
use crate::error::{AppError, AppResult};
use serde_json::json;
use crate::hc::Terminal;
use crate::store;
use serde::Serialize;
use std::path::Path;

#[tauri::command]
pub async fn terminal_read(st: St<'_>, terminal: String, lines: Option<u32>) -> AppResult<String> {
    st.hc()?.read(&terminal, lines.unwrap_or(2000)).await
}

#[derive(Serialize)]
#[derive(Debug)]
pub struct AgentNode {
    pub terminal: String,
    pub title: String,
    pub state: String,
    pub status: Option<String>,
    pub kind: Option<String>,
    pub progress: Option<u8>,
    pub exit_code: Option<i32>,
    pub reason: Option<String>,
    pub children: Vec<AgentNode>,
}

pub fn build_tree(addr: &str, all: &[Terminal], depth: u8) -> Option<AgentNode> {
    let t = all.iter().find(|t| t.address == addr)?;
    let children = if depth > 6 {
        vec![]
    } else {
        all.iter()
            .filter(|c| c.parent.as_deref() == Some(addr))
            .filter_map(|c| build_tree(&c.address, all, depth + 1).map(|node| (c, node)))
            .flat_map(|(c, node)| if c.is_agent() { vec![node] } else { node.children })
            .collect()
    };
    let title = t
        .name
        .clone()
        .or_else(|| t.title.clone().filter(|s| !s.is_empty()))
        .unwrap_or_else(|| t.argv.iter().map(|a| Path::new(a).file_name().map(|f| f.to_string_lossy().to_string()).unwrap_or_default()).take(3).collect::<Vec<_>>().join(" "));
    Some(AgentNode {
        terminal: t.address.clone(),
        title,
        state: t.state.clone(),
        status: t.status.as_ref().map(|s| s.state.clone()),
        kind: t.status.as_ref().and_then(|s| s.kind.clone()),
        progress: t.status.as_ref().and_then(|s| s.progress),
        exit_code: t.exit_code,
        reason: t.reason.clone(),
        children,
    })
}

/// cây agent cha → con dựng từ `parent` của terminal hc.
#[tauri::command]
pub async fn agent_tree(st: St<'_>, session_id: String) -> AppResult<Option<AgentNode>> {
    let s = store::session_get(&st.db.lock(), &session_id)?;
    let Some(root) = s.hc_terminal else { return Ok(None) };
    let all = st.hc()?.list(&[], true).await?;
    Ok(build_tree(&root, &all, 0))
}

#[tauri::command]
pub async fn subagent_send(
    st: St<'_>,
    session_id: String,
    target: String,
    message: String,
    terminal: bool,
) -> AppResult<()> {
    if target.is_empty() || message.trim().is_empty() {
        return Err(AppError::new("invalid_input", "Choose a subagent and enter a message."));
    }
    if terminal {
        let hc = child_terminal(&st, &session_id, &target).await?;
        return hc.send(&target, &message).await;
    }
    crate::agent::command(&st, &session_id, json!({
        "cmd": "send_subagent_message", "target": target, "message": message,
    })).await.map(|_| ())
}

#[tauri::command]
pub async fn subagent_output(st: St<'_>, session_id: String, target: String) -> AppResult<serde_json::Value> {
    crate::agent::command(&st, &session_id, json!({
        "cmd": "read_subagent_output", "target": target, "rich": true,
    })).await
}

async fn child_terminal<'a>(st: &'a St<'_>, session_id: &str, target: &str) -> AppResult<&'a crate::hc::Hc> {
    let session = store::session_get(&st.db.lock(), session_id)?;
    let hc = st.hc()?;
    let all = hc.list(&[], true).await?;
    let mut parent = all.iter().find(|node| node.address == target && node.state == "live")
        .and_then(|node| node.parent.as_deref());
    for _ in 0..=6 {
        let Some(address) = parent else { break };
        if session.hc_terminal.as_deref() == Some(address) && target != address {
            return Ok(hc);
        }
        parent = all.iter().find(|node| node.address == address).and_then(|node| node.parent.as_deref());
    }
    Err(AppError::new("subagent_unavailable", "This subagent terminal is unavailable."))
}

#[tauri::command]
pub async fn session_stop_task(
    st: St<'_>,
    session_id: String,
    target: String,
    terminal: bool,
    background: bool,
    expected_turn_id: Option<String>,
) -> AppResult<()> {
    if terminal {
        let hc = child_terminal(&st, &session_id, &target).await?;
        return hc.kill(&target).await;
    }
    let mut command = json!({
        "cmd": "stop_task", "target": target, "background": background,
    });
    if let Some(turn_id) = expected_turn_id {
        command["expected_turn_id"] = json!(turn_id);
    }
    crate::agent::command(&st, &session_id, command).await.map(|_| ())
}

#[tauri::command]
pub async fn session_background_tasks(st: St<'_>, session_id: String) -> AppResult<serde_json::Value> {
    match crate::agent::command(&st, &session_id, json!({ "cmd": "list_background_tasks" })).await {
        Ok(reply) => Ok(reply["tasks"].clone()),
        // A sleeping agent runs nothing.
        Err(error) if error.code == "agent_asleep" => Ok(json!([])),
        Err(error) => Err(error),
    }
}
