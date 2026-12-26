# Proposal

## Why

Herdsman uses one word for two things. "Settle session" is about a conversation, "Stop agent session?" is about a running process of Claude or Codex, and "Restart this session" means the second while it reads like the first. T3 Code, which the app follows in other places, keeps them apart: a thread is the conversation, a session is a run of the agent.

## What Changes

- Every text of the app calls a conversation a thread: "New thread", "Settle thread", "Threads" in the command palette and on the dashboard, and the same in settings, shortcuts, notifications and errors.
- "Session" stays for a run of an agent and for what Claude and Codex call so themselves: "Stop agent session?", "Agent sessions" in Resources, "Resuming the Claude session", the limit "Session (5h)". Errors that ask to start the agent again say "Restart the agent session". "Resuming the Codex thread" becomes "Resuming the Codex session", so that "thread" has one meaning.
- Agents read the same words: in their standing instructions, in the note of a side chat, in the record that a new agent gets, and in the tools of Herdsman. In their results, `project_context` names the `thread` instead of the `session`, and `create_worktree` returns `thread_id` instead of `session_id`.
- A branch for which the message gives no name is called `thread-…` instead of `session-…`, and the suggested file of a diagnostics export `herdsman-thread-diagnostics.json`.
- The README with its screenshot and the design notes use the new word. `AGENTS.md` says which word belongs where.

Not in this change: names in the code, the database, folders on disk, commands, events, the protocol between the app and its agents, stored settings, and the IDs of saved shortcuts. They keep "session", for the reasons in design.md. The specs also go on calling a conversation a session, except where they quote a label.

## Capabilities

### New Capabilities

- `vocabulary`: the word that the app uses for a conversation and the one for a run of an agent, toward the user and toward agents, and what keeps its name when a word changes.

### Modified Capabilities

Only the labels that these requirements quote change.

- `command-palette`: "Search all threads" and "No threads in this project." in a search that is limited to a project.
- `keyboard-shortcuts`: the shortcut is called "New Thread".
- `project-bar`: without an open project there is no "New thread" button.
- `session-creation`: a chat for a new conversation starts with "New thread".
- `worktree-creation`: the same button, in a project whose conversations start in a new worktree.

`session-list` and `session-view` quote such labels too. The open change `sleep-and-settle-sessions` already replaces those requirements, so the labels are corrected there.

## Impact

- Frontend: about 100 texts in 33 files under `src/`, the messages of the browser mock included. No component, store, query or binding changes.
- Backend: about 55 messages in 13 files under `src-tauri/src/`, the results of two tools in `herdsman_mcp.rs`, the name of a branch in `branch_name.rs`. No migration.
- Sidecar: `conductor.mjs`, `handoff.mjs`, `herdsman-mcp.mjs`, and the error messages in `index.mjs`, `eventlog.mjs` and the engines. The runtime contract stays as it is, so agents that an earlier Herdsman started keep working.
- Tests: those that look for one of these texts.
- Documentation: `README.md`, `docs/images/herdsman-session.png`, `.stitch/DESIGN.md`, `AGENTS.md`, the description in `src-tauri/Cargo.toml`.
- No new dependencies.
