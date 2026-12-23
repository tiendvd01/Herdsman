# Proposal

## Why

Between a project and its conversations, Herdsman has a level that the user must create, name, archive and delete, although it only stands for "a folder with some tabs". The sidebar therefore lists branches, often without any conversation, while the sessions that work or wait hide behind tabs. With only projects and sessions, the user opens a project, sees its conversations, and starts a new one by writing.

## What Changes

Projects:

- **BREAKING** The title bar shows the open projects as tabs, like editor buffers. Selecting a tab shows the sessions of that project. "+" lists the closed projects and adds new ones.
- A project tab shows how many of its sessions wait for the user, or that one works or has news, because the sidebar no longer shows other projects.
- The actions of a project (rename, CodeGraph index, worktree postscript, close) move to the menu of its tab. Undo after closing stays.

Sessions:

- **BREAKING** The sidebar lists the sessions of the selected project, newest first, until the user closes them. A row shows the title, state and time, and below them the branch or "Project folder", the pull request number and the engine.
- A session is named after its first message, then by its agent, and can be renamed.
- Closing a session ends its agent and leaves it in History. Closing the last session of a worktree ends the terminals of the worktree and offers to delete it.
- Workers are listed under the session that started them.

New session:

- **BREAKING** "New session" opens an empty chat instead of a dialog, and the session starts with the first message. The chat lets the user choose where the agent runs: the project folder, a new worktree, or a worktree that exists already.
- What the user typed and chose is kept for each project until it is sent.

Session view:

- **BREAKING** The centre has no tabs. It shows one session with a title line. Files, changes, Neovim and the log open in a drawer over the conversation, one at a time. Terminals open in the side panel only.
- A menu beside the title takes over the useful actions of the workspace menu.

Around them:

- History and ⌘K search the selected project or all projects. A session opened from there is shown in its project, which is reopened when it was closed.
- ⌘1 to ⌘9 select projects. ⌘W closes the open file, or else the session. ⌘N starts a new session, and ⌘T becomes free.
- "Check with AI" always starts a new session and asks where to run instead of asking for a workspace.
- The tools that agents see speak of projects, sessions and worktrees. Their MCP server `herdsman-workspace` becomes `herdsman`.

Data:

- **BREAKING** The first start after the update deletes the stored sessions and workspaces and ends the agents and terminals that belong to them. Projects, settings, notes, worktrees on disk and the conversations that Claude Code and Codex store themselves are kept, and those conversations can still be continued from History. There is no way back to an older version with the same data folder.

Removed without replacement: renaming, archiving and moving a workspace, recent workspaces, terminals in the centre, and the workspace scope of ⌘K and History.

Not in this change:

- Issue numbers in the rows. They need a link between a session and an issue and are planned as a second phase.
- Project logos read from the repository, a machine name in the rows, and a list that mixes the sessions of several projects.
- Two files next to each other.
- Deleting a worktree that has no session from inside the app.

## Capabilities

### New Capabilities

- `project-bar`: the tabs of the open projects in the title bar: selecting, opening, ordering, and what they show about their sessions.
- `session-list`: the sessions of the selected project in the sidebar: rows, order, names, closing, and what happens to the worktree of a closed session.
- `session-creation`: the new session chat: when a session starts, what is kept until then, where the agent runs, engines and permission defaults.
- `session-view`: the centre of the Projects screen: one session, its menu, and the drawer for files, changes, Neovim and the log.

### Modified Capabilities

- `project-list`: projects are closed and reopened from the title bar instead of the sidebar.
- `session-history`: scopes without workspaces, opening a session in its project, continuing a session whose folder is gone, and the one-time removal of old sessions.
- `command-palette`: a limited search covers the selected project.
- `file-browser`: the header names the worktree of the session on view.
- `change-review`: review notes belong to a session.
- `keyboard-shortcuts`: projects, closing and starting a session get their shortcuts.
- `github-integration`: Check with AI always starts a new session and asks where to run.
- `worker-delegation`: two scenarios name the folder and the worktree of a session instead of its workspace.
- `workspace-creation`: retired. `session-creation` takes over its four requirements.
- `session-tabs`: retired. `session-list` takes over its requirement.

## Impact

- **Database:** migration `0019` rebuilds `sessions`, `worker_dispatches`, the search index and the postscript runs, and drops `workspaces`. Session folders and terminals of the old sessions are cleaned up at startup.
- **Backend:** `src-tauri/src/store.rs`, `agent.rs`, `orchestration.rs`, `workspace_mcp.rs`, `workspace_terminal.rs`, `process_manager.rs`, `project_codegraph.rs`, `worktree_postscript.rs`, `project_skills.rs`, `mcp.rs`, `lib.rs`, and `commands/{workspaces,sessions,files,git_index,git_remote,history}.rs`. Commands that took a workspace take a project and a session; their bindings in `src/lib/api.ts` change with them.
- **Sidecar:** `workspace-mcp.mjs`, `conductor.mjs`, `index.mjs` and `engines/{claude,codex,codex-skills}.mjs`, for the names and texts that agents see. `codex.mjs` also loads threads whose own folder no longer exists.
- **Frontend:** a new project bar, session list, new session chat and file drawer; `AppShell`, `Sidebar`, `WorkspaceView`, `SessionView`, `RightPanel`, `CommandDialog`, `HistoryPanel`, `Composer`, `CheckWithAiDialog`, `StatusBar`, the stores, queries, events and `devMock.ts`. The components under `src/components/workspace/` go away or move.
- **Repository:** `README.md` and its screenshot, an example in `AGENTS.md` and the description in `src-tauri/Cargo.toml` are reworded. The preview in `demos/` is deleted, because no check compiles it and the app now has the layout that it shows.
- **No new dependency.**
- **Shared behavior that changes, to confirm before editing as `AGENTS.md` asks:** every flow that used a workspace, for project folders and for worktrees; stored sessions are deleted on update; terminals in the side panel are shared by all sessions in the same folder, and those of a worktree end with its last listed session; saved permission rules of users that name the MCP server `herdsman-workspace` stop matching; the default of three shortcuts.
- **Tests:** 37 files in `tests/unit/`, 4 in `sidecar/test/` and the tests inside the Rust modules above mention workspaces. Those that assert removed behavior (centre tabs, the New workspace dialog, archive and move, the workspace scope) are rewritten or deleted with it.
- **Order:** `worker-visibility-and-control` is still open with one manual check. Archive it first, because its spec still speaks of workspaces.
