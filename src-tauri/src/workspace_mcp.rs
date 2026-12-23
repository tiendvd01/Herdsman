//! Private bridge from the bundled workspace MCP to Herdsman's workspace commands.
use crate::commands::workspaces::{create_workspace, project_branches, DirChoice};
use crate::error::{AppError, AppResult};
use crate::state::AppState;
use crate::store;
use serde::Deserialize;
use serde_json::{json, Value};
use std::os::unix::fs::FileTypeExt;
use std::sync::Arc;
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::net::{UnixListener, UnixStream};

const SOCKET: &str = "workspace-mcp.sock";
const KEY_FILE: &str = "workspace-mcp-key";

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Request {
    session: String,
    key: String,
    method: String,
    arguments: Value,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct CreateInput {
    branch: String,
    base_branch: Option<String>,
    name: Option<String>,
    #[serde(default)]
    existing: bool,
}

pub(crate) fn prepare_session(st: &AppState, session: &str) -> AppResult<()> {
    let dir = st.session_dir(session);
    std::fs::create_dir_all(&dir)?;
    crate::mcp::write_private(&dir.join(KEY_FILE), &store::new_id())
}

pub(crate) async fn start(st: Arc<AppState>) -> AppResult<()> {
    let path = st.data_dir.join("sock").join(SOCKET);
    let listener = match UnixListener::bind(&path) {
        Ok(listener) => listener,
        Err(error) if error.kind() == std::io::ErrorKind::AddrInUse => {
            if !std::fs::symlink_metadata(&path)?.file_type().is_socket()
                || !UnixStream::connect(&path)
                    .await
                    .is_err_and(|e| e.kind() == std::io::ErrorKind::ConnectionRefused)
            {
                return Err(error.into());
            }
            std::fs::remove_file(&path)?;
            UnixListener::bind(&path)?
        }
        Err(error) => return Err(error.into()),
    };
    if let Err(error) = crate::orchestration::recover(&st) {
        eprintln!("Could not recover orchestration workers: {error}");
    }
    tokio::spawn(async move {
        while let Ok((socket, _)) = listener.accept().await {
            let st = st.clone();
            tokio::spawn(async move {
                let _ = serve(&st, socket).await;
            });
        }
    });
    Ok(())
}

async fn serve(st: &Arc<AppState>, mut socket: UnixStream) -> AppResult<()> {
    let mut frame = Vec::new();
    let mut reader = BufReader::new(&mut socket).take(8193);
    let count = tokio::time::timeout(Duration::from_secs(5), reader.read_until(b'\n', &mut frame))
        .await
        .map_err(|_| AppError::new("timeout", "Workspace MCP request timed out"))??;
    if count == 0 || count > 8192 || frame.last() != Some(&b'\n') {
        return Ok(());
    }
    let result = match serde_json::from_slice::<Request>(&frame) {
        Ok(request) => dispatch(st, request).await,
        Err(error) => Err(error.into()),
    };
    let mut reply = serde_json::to_vec(&match result {
        Ok(value) => json!({ "result": value }),
        Err(error) => json!({ "error": error }),
    })?;
    reply.push(b'\n');
    socket.write_all(&reply).await?;
    Ok(())
}

async fn dispatch(st: &Arc<AppState>, request: Request) -> AppResult<Value> {
    let unauthorized = || {
        AppError::new(
            "unauthorized",
            "Workspace MCP credentials are invalid. Resume this session in Herdsman.",
        )
    };
    if request.session.len() != 26
        || !request
            .session
            .bytes()
            .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit())
        || std::fs::read_to_string(st.session_dir(&request.session).join(KEY_FILE))
            .ok()
            .filter(|key| key == &request.key)
            .is_none()
    {
        return Err(unauthorized());
    }
    let (session, workspace, project) = {
        let db = st.db.lock();
        let session = store::session_get(&db, &request.session).map_err(|_| unauthorized())?;
        let workspace = store::workspace_get(&db, &session.workspace_id)?;
        let project = store::project_get(&db, &workspace.project_id)?;
        (session, workspace, project)
    };
    if workspace.archived_at.is_some() || workspace.deleted_at.is_some() || project.missing {
        return Err(AppError::new(
            "workspace_unavailable",
            "The current workspace is no longer active.",
        ));
    }

    match request.method.as_str() {
        "worker_start" | "worker_list" | "worker_progress" | "worker_done" => {
            crate::orchestration::call(st, session, workspace, &request.method, request.arguments).await
        }
        "workspace_context" => Ok(json!({
            "project": { "id": project.id, "name": project.name, "path": project.path },
            "workspace": { "id": workspace.id, "path": workspace.work_dir, "branch": workspace.branch },
            "git": project_branches(&project).await?,
        })),
        "create_worktree" => {
            if session.engine == "codex" && session.permission_mode == "ask" {
                return Err(AppError::new(
                    "read_only",
                    "Choose a writable permission mode in Herdsman to create a worktree.",
                ));
            }
            let input: CreateInput = serde_json::from_value(request.arguments)?;
            let branch = input.branch.trim().to_owned();
            let base = input.base_branch.map(|value| value.trim().to_owned());
            if branch.is_empty()
                || base.as_deref() == Some("")
                || (input.existing && base.is_some())
            {
                return Err(AppError::new(
                    "invalid_branch",
                    "Specify a branch, and use base_branch only for a new branch.",
                ));
            }
            let dir = if input.existing {
                DirChoice::ExistingWorktree { branch }
            } else {
                DirChoice::Worktree {
                    branch: Some(branch),
                    base_branch: base,
                }
            };
            let created = create_workspace(
                st,
                project.id.clone(),
                input.name,
                dir,
                Some(session.engine),
                None,
                None,
            )
            .await?;
            st.emit(
                "workspace:changed",
                json!({ "project_id": project.id, "workspace_id": created.workspace.id }),
            );
            Ok(json!({
                "workspace_id": created.workspace.id,
                "session_id": created.session.id,
                "branch": created.workspace.branch,
                "base_branch": created.workspace.base_branch,
                "path": created.workspace.work_dir,
            }))
        }
        _ => Err(AppError::new(
            "unknown_tool",
            "Unknown Herdsman workspace tool.",
        )),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::process::Command;

    #[tokio::test]
    async fn stdio_mcp_creates_a_workspace_in_the_calling_project() {
        let Some(node) = crate::hc::which_in_login_shell("node") else {
            return;
        };
        let Some(hc_bin) = crate::hc::find_hc() else {
            return;
        };
        let root = tempfile::Builder::new()
            .prefix("hsmcp-")
            .tempdir_in("/tmp")
            .unwrap();
        let data_dir = root.path().join("data");
        std::fs::create_dir_all(data_dir.join("sock")).unwrap();
        let repo = root.path().join("repo");
        std::fs::create_dir(&repo).unwrap();
        // CodeGraph would index each worktree in a terminal that nobody removes, unless Git tracks one.
        std::fs::create_dir(repo.join(".codegraph")).unwrap();
        std::fs::write(repo.join(".codegraph/tracked"), "").unwrap();
        for args in [
            &["init", "-b", "main"][..],
            &["add", "-f", ".codegraph"],
            &[
                "-c",
                "user.name=Test",
                "-c",
                "user.email=test@example.com",
                "commit",
                "--allow-empty",
                "-m",
                "Initial",
            ],
        ] {
            assert!(Command::new("git")
                .args(args)
                .current_dir(&repo)
                .output()
                .await
                .unwrap()
                .status
                .success());
        }
        let sidecar = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../sidecar");
        let db = store::open(&data_dir.join("herdsman.db")).unwrap();
        let project = store::project_add(&db, "Demo", repo.to_str().unwrap()).unwrap();
        let workspace = store::workspace_insert(
            &db,
            &store::new_id(),
            &project.id,
            None,
            "project",
            repo.to_str().unwrap(),
            None,
            None,
        )
        .unwrap();
        let session = store::session_insert(&db, &workspace.id, "echo", "auto", None).unwrap();
        let st = Arc::new(AppState::new(
            Box::new(|_, _| {}),
            db,
            data_dir.clone(),
            Some(crate::hc::Hc { bin: hc_bin }),
            Some(node.clone()),
            sidecar.join("src/index.mjs").canonicalize().unwrap(),
        ));
        prepare_session(&st, &session.id).unwrap();
        let denied = dispatch(
            &st,
            Request {
                session: session.id.clone(),
                key: "bad key".into(),
                method: "workspace_context".into(),
                arguments: json!({}),
            },
        )
        .await
        .unwrap_err();
        assert_eq!(denied.code, "unauthorized");
        start(st.clone()).await.unwrap();

        let output = Command::new(&node).current_dir(&sidecar).arg("--input-type=module").arg("-e").arg(r#"
          import assert from 'node:assert/strict';
          import { Client } from '@modelcontextprotocol/sdk/client/index.js';
          import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
          const client = new Client({ name: 'workspace-test', version: '1.0.0' });
          await client.connect(new StdioClientTransport({
            command: process.execPath, args: ['src/workspace-mcp.mjs', ...process.argv.slice(1)],
          }));
          try {
            const { tools } = await client.listTools();
            assert.deepEqual(tools.map(({ name }) => name), ['workspace_context', 'create_worktree', 'worker_start', 'worker_list', 'worker_progress', 'worker_done']);
            for (const { name, annotations } of tools.filter(({ name }) => name.startsWith('worker_'))) {
              assert.deepEqual(annotations, { readOnlyHint: name === 'worker_list', destructiveHint: false, openWorldHint: false }, name);
            }
            const context = await client.callTool({ name: 'workspace_context' });
            assert.equal(context.structuredContent.git.default_branch, 'main');
            const workers = await client.callTool({ name: 'worker_list' });
            assert.deepEqual(workers.structuredContent, { workers: [] });
            const invalidWorker = await client.callTool({
              name: 'worker_start', arguments: { request_id: 'invalid', title: 'Invalid engine', spec: 'Check', engine: 'echo' },
            });
            assert.equal(invalidWorker.isError, true);
            const wrongProject = await client.callTool({
              name: 'create_worktree', arguments: { branch: 'must-not-exist', project_id: 'another-project' },
            });
            assert.equal(wrongProject.isError, true);
            const worktree = await client.callTool({
              name: 'create_worktree', arguments: { branch: 'feature/mcp', name: 'From MCP' },
            });
            assert.equal(worktree.isError, undefined, JSON.stringify(worktree));
            console.log(JSON.stringify(worktree.structuredContent));
          } finally {
            await client.close();
          }
        "#).arg(&data_dir).arg(&session.id).output().await.unwrap();
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
        let result: Value = serde_json::from_slice(&output.stdout).unwrap();
        let created =
            store::workspace_get(&st.db.lock(), result["workspace_id"].as_str().unwrap()).unwrap();
        let created_session =
            store::session_get(&st.db.lock(), result["session_id"].as_str().unwrap()).unwrap();
        if let Some(terminal) = created_session.hc_terminal {
            let hc = st.hc().unwrap();
            let _ = hc.kill(&terminal).await;
            let _ = hc.rm(&terminal).await;
        }
        assert_eq!(created.project_id, project.id);
        assert_eq!(created.name.as_deref(), Some("From MCP"));
        assert_eq!(created.branch.as_deref(), Some("feature/mcp"));
        assert_eq!(created.base_branch.as_deref(), Some("main"));
        assert_eq!(created.work_dir, result["path"].as_str().unwrap());
        assert_eq!(created_session.workspace_id, created.id);
        assert_eq!(
            crate::git::current_branch(std::path::Path::new(&created.work_dir))
                .await
                .as_deref(),
            Some("feature/mcp")
        );
        assert_eq!(
            crate::git::current_branch(&repo).await.as_deref(),
            Some("main")
        );
    }
}
