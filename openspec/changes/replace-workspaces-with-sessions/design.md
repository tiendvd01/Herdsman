# Design

## Context

See proposal.md for the motivation. What shapes the approach today:

- A row in `workspaces` holds the folder, the branch and a name, and a session only points to it. 52 files in `src/`, 23 in `src-tauri/src/` and 6 in `sidecar/src/` mention workspaces.
- A session can start in two ways. `workspace_create` makes the worktree, the rows and the agent, and undoes them when the agent cannot be launched. `session_create` returns at once and starts the agent in the background, so every command first waits on `st.starting`. Only the second one applies the saved reasoning effort.
- Agents and terminals run in terminals of hc. They outlive the app and are found again by their labels. One hc service serves every data folder of a user, and all of them use the label `herdsman.app=1`.
- Migrations are SQL files that run when the database is opened, before the app can reach hc. An older app fails on a newer database.
- Sessions can only be listed for one workspace. The project tabs, the status bar and the sidebar need them for a project or for all projects.
- A conversation belongs to a folder: Claude Code resumes only transcripts that are stored for the folder in which it runs, and the sidecar refuses a Codex thread that was held in another folder.

## Goals / Non-Goals

**Goals:**

- One record for each conversation that says where it works, and one way to create it.
- One list of sessions behind the rows, the project tabs and the status bar.
- Git as the only source for worktrees and for the branch that the app shows.
- Reuse of what exists: the launch mode of the composer, the branch picker, the tab markup, the saved order and the close dialogs.

**Non-Goals:**

- Converting stored sessions.
- Changing how an agent runs, or the protocol between the app and the sidecar.
- Tabs or a second file inside the drawer.

## Assumptions

The user confirmed the outline: only projects and sessions, projects as tabs in the title bar, a chat instead of a dialog, the layout of the rows, no tabs in a session, a list that shows the selected project only, and deleting the old data. The details below were not confirmed one by one. To change one, correct the spec named in brackets before its tasks start.

Told to the user:

- "+" opens the popover that lists the closed projects and adds a folder. A tab shows a letter tile and no logo. Its indicator is the number of waiting sessions, else a spinner, else a dot. (`project-bar`)
- Selecting a project returns to the session last on view there, or to the unsent new session. Closing the selected project selects the one beside it. (`project-bar`, `project-list`)
- A new session belongs to the selected project; the chat has no project menu. The agent runs in the project folder unless the user picks a new or an existing worktree. (`session-creation`)
- A row has two lines: title, state and time, then branch or "Project folder", pull request number and engine. On hover, the close control takes the place of the time. (`session-list`)
- Closing a session ends its agent and asks first while the agent works or waits. A session leaves the list only when the user closes it. (`session-list`)
- Closing the last session of a worktree offers to delete the worktree. Worktrees without a session can only be reached from "where to run". (`session-list`)
- Workers are listed under their coordinator. (`session-list`)
- Files, changes, Neovim and the log share one drawer, so two files cannot be open at once. Terminals are in the side panel only. (`session-view`)
- A menu beside the title has the log and the useful actions of the workspace menu. (`session-view`)
- A session from History or ⌘K is shown in the centre, in its project, which is reopened when it was closed. (`session-history`)
- ⌘1 to ⌘9 select projects, ⌘W closes the file or the session, ⌘N starts a session. (`keyboard-shortcuts`)
- Check with AI always starts a new session. (`github-integration`)
- Renaming, archiving and moving workspaces, recent workspaces and the workspace scope have no successor. (proposal.md)
- Only sessions and workspaces are deleted. Projects, settings, notes and the worktrees on disk stay. (`session-history`)

Added while the specs were written:

- The terminals of a worktree end with its last listed session. Those of the project folder keep running. (`session-view`)
- "/clear" waits until the new agent runs before it closes the old session. (`session-creation`)
- The first message names a session until its agent provides a title. (`session-list`)
- Rows and the title line show the branch that Git has checked out now, not the one with which the session started. (`session-list`)
- A closed session from History is listed again only when its agent runs. A conversation of the Codex CLI is listed as soon as it is opened, because its agent has to run to load it. (`session-history`)
- The MCP server `herdsman-workspace` becomes `herdsman`. (proposal.md)
- The preview in `demos/` is deleted. (proposal.md)

## Decisions

### 1. A session stores where it works

`sessions` loses `workspace_id` and takes over what a workspace held:

| Column | Meaning |
|---|---|
| `project_id` | the project, which deletes its sessions with it |
| `work_dir` | canonical path of the folder, so that equal text means the same folder |
| `worktree` | 1 for a linked worktree, 0 for the project folder |
| `branch` | the branch at the start, shown only when the folder is gone |
| `title_from_prompt` | 1 while the title is the first message (decision 4) |
| `listed` | 1 while the session is in the list, 0 once the user closed it; replaces `pinned_tab` |

There is no table for worktrees. The repository of a worktree is always that of the project, because nothing moves between projects any more, so `worktree_repo` and `base_branch` have no successor. `worker_dispatches` and `message_fts` lose their `workspace_id`, and the runs of the worktree postscript are keyed by the path of the worktree.

*Alternatives:* a hidden workspace behind every session keeps two names for one thing in every layer. A `worktrees` table repeats what Git knows and drifts from it, which is why `import_startup_worktrees` has to repair it at every start today.

### 2. The migration deletes, a clean-up after the start ends the agents

Migration `0019` drops `message_fts`, `worker_dispatches`, `workspace_postscripts`, `sessions` and `workspaces` and creates the new tables, in one transaction. It writes the IDs of the deleted sessions and workspaces into a table `retired`.

A task that runs after the start works through `retired`. For each ID it stops and removes the hc terminals that have the ID in the label `herdsman.session` or `herdsman.workspace`, together with their child processes. Then it deletes the session's folder and lock file, and the row last. When hc is missing or a terminal does not stop, the row stays for the next start. Agents whose `--data-dir` is another folder are left alone, and so are floating terminals.

*Alternatives:* ending everything with `herdsman.app=1` would also end the agents of another data folder. Converting the rows needs a rule for every workspace that has several sessions, or none, for data that the user wants to delete.

### 3. One way to start a session

`session_create(project_id, place, engine, permission_mode, title)` replaces both commands. `place` is the project folder, a new worktree for a new branch (from a branch, a remote branch or a commit), a new worktree for an existing branch, or an existing worktree. The path of an existing worktree must be in `git worktree list` of the project.

The Git part comes first. Then, under the lifecycle lock that resuming uses too, the command checks that the folder still exists, stores the row, starts the agent, waits until its sidecar answers and applies the saved reasoning effort. A new worktree also gets its postscript and its CodeGraph index. When a step fails, the command removes what it made: the terminal, the row, the session's folder and the worktree. A new branch stays in Git, so the chat loads the branches again and a second try uses it as an existing branch.

The new session chat, "/clear", Check with AI, the agent tool `create_worktree` and workers all start sessions this way. `st.starting`, `wait_for_start` and `command_while_starting` go away.

*Alternative:* showing the session before its agent runs, as a new tab does today. A start that fails would leave a session behind, which the spec rules out, and every command would still have to wait.

### 4. The backend sets the titles

`record_prompt_activity` runs after every message that a session took. It now gets the text and names a session without a title after it: white space collapsed, cut after about 80 characters, or "Attachment" when there is no text. It also sets `title_from_prompt`, which allows the title watcher (`refresh_session_titles`) to replace that title later. Renaming clears the mark. Titles that are given at the start, by Check with AI, "/clear <name>", an agent tool or the task of a worker, never have it.

A session without a title therefore never had a message. It is shown as "New session" and is deleted when it is closed, as today.

*Alternative:* deriving the title in the UI. The first message can come from the new session chat, from the message box after "/clear" or from the queue, so the rule would be needed in several places.

### 5. One list for all projects

`session_list()` returns every listed session. The rows, the project tabs, the status bar, the counts of running agents and the palette filter it by project. `Session` gets three computed fields:

- `completed_at`, the end of the last finished turn, read from the end of the log as History does today
- `coordinator_id` from `worker_dispatches`, which replaces the query `orchestration_workspace_links`
- `folder_missing`, like `Project.missing`

The list is sorted by `completed_at`, or by `created_at` when there is none. Workers follow their coordinator, whose time counts for the group. A session enters the list when it is created, when it takes a message and when its agent is resumed, but not when it is only opened from History.

The event `workspace:changed` becomes `sessions:changed`. Status events carry the project, and terminal events the folder.

*Alternative:* one query for each project. The tabs need the sessions of all open projects at any time, so it would only multiply the refreshes.

### 6. Commands take a project and, when it matters, a session

Files, Git, terminals, Zed, Rex and Neovim work in a folder. One helper, grown out of `file_root` in `commands/files.rs`, turns a project and an optional session into that folder and checks that the session belongs to the project. Without a session it is the project folder, which is what the new session chat needs. The frontend never sends a folder that the backend has not checked.

| Today | Then |
|---|---|
| `workspace_create`, `session_create` | `session_create` |
| `workspace_list`, `session_history` | `session_list`, `worktree_list` |
| `session_close`, `session_close_tab`, `session_set_pinned`, `workspace_archive`, `workspace_delete` | `session_close` |
| `workspace_rename` | `session_rename` |
| `workspace_dirty_check` | `worktree_dirty_files` |
| `workspace_checkout_peers` | `session_checkout_peers`, returns sessions |
| `workspace_model_catalog` | `model_catalog` |
| `workspace_terminal_*` | `folder_terminal_*` |
| `workspace_codegraph_*`, `workspace_open_in_zed`, `workspace_open_neovim_in_rex` | the same actions for a session |
| `session_rehome` | part of `session_resume` |
| `workspace_move`, `workspace_unarchive`, `workspace_postscript_get`, `workspace_terminal_create_tab`, `codex_threads`, `codex_open` | removed; the code of `codex_open` stays behind `codex_history_open` |

Pushing stays limited to linked worktrees, as it is now.

### 7. Worktrees and branches come from Git

`worktree_list(project_id)` returns the path and the current branch of each linked worktree from one `git worktree list`. It feeds the rows, the title line, "where to run", the choice that Check with AI preselects, and the pull request of a row, whose head branch must be the branch of the worktree. A worktree without a branch shows the name of its folder, and a folder that is gone shows `sessions.branch`.

The UI asks only for the selected project, and again after a finished turn, a branch switch, a new or deleted worktree, and when the window gets the focus. The sessions are read again at the same time, because a worktree can be deleted outside the app and its sessions then have to say that their folder is gone.

*Alternative:* keeping the branch in the session up to date. Agents and users switch branches outside the app, so the stored value would be wrong until something compares it with Git.

### 8. Closing a session is one call, also when its worktree goes

`session_close(id, keep_children, delete_worktree, confirm_dirty)` runs under the lifecycle lock. When the worktree goes too, it first checks everything that can refuse, before it stops anything: the postscript still runs, another listed session has the same folder, or there are uncommitted changes that the user has not confirmed. Then it ends the agent and the terminals of the folder, removes the worktree and takes the session out of the list. When Git cannot remove the worktree, the session is closed all the same, and the answer says that the worktree stays.

The last session of a worktree always gets a dialog. It names the terminals that end and has an unchecked box for deleting the worktree. Any other session asks only while its agent works or waits. Unsaved edits and Neovim in the drawer are asked about first.

"/clear" creates the new session before it closes the old one, so the folder keeps a listed session and its terminals. It passes `keep_children`, because commands that the agent started survive "/clear" today.

### 9. Terminals belong to a folder

The terminals of the side panel carry `herdsman.folder=<work_dir>` instead of `herdsman.workspace`. Labels of hc are free text, and `herdsman.checkout` holds a path already. All sessions of a folder then see the same terminals without a record in the database. The terminals of a worktree end when its last listed session is closed.

There is one Neovim for each folder, which the drawer uses again, as each workspace does today. When that Neovim ends, the drawer closes.

*Alternative:* terminals for each session. A server that the user started in the project folder would disappear from view with every new session.

### 10. What is on view is kept for each project

`sessionByProject` replaces `workspaceId`, `sessionByWorkspace`, `tempTabs`, `historyTabs` and the other workspace fields of `useUiStore`:

| Entry of a project | On view |
|---|---|
| missing | the first session of the list, or the new session chat when the list is empty |
| `null` | the new session chat |
| ID of a session | that session, listed or opened from History |

Closing the session on view sets `null`. Closing one that was last on view in another project removes the entry there.

Drafts, review notes and the drawer are keyed by what is on view: the ID of the session, or `new-session:<project ID>`. Queries for files, Git and terminals are keyed by folder, because sessions share folders. Sessions that were on view in the selected project stay mounted and hidden, so that they keep their scroll position, as tabs do now.

### 11. One strip across the window holds the project tabs

The three title strips of the sidebar, the centre and the side panel (`SidebarLayout.tsx`, `AppShell.tsx`, `RightPanel.tsx`) become one. It keeps the app icon, the space for the window buttons, and a free part with which the window can be moved.

The tabs reuse the markup of `WorkspaceTab`, the popover `RecentProjects`, the close mutation with its Undo from `Sidebar.tsx`, and `useNavigationOrder` with its saved key for projects, so that the order from the sidebar is kept. This order forgets a closed project, so Undo puts the project at the end.

### 12. The new session chat is the composer in launch mode

`CreateWorkspaceDialog` already shows the composer with `launch`, a branch popover, and controls for engine, model, effort and permissions. The chat moves these parts below an empty conversation. The branch popover becomes "where to run" and also lists the project folder and the worktrees that exist.

Sending runs outside the component: create the session, set the model and the effort that were chosen, queue the message. Leaving the chat does not interrupt it, and the new session is selected only when the chat is still on view in its project. One start runs at a time in each project, and the chat is locked meanwhile. When the session exists but did not take the message, `moveComposerDraft` moves the draft to the session, which is shown with the reason.

*Alternative:* creating the session when the user chooses "New session". Every look at an empty chat would then start an agent and leave a row.

### 13. The drawer is a section of the page, not a dialog

The user can write in the message box while a file is open. A Radix dialog would also take Esc before CodeMirror can close its search field, and `isDialogOpen()` would switch off ⌘W, ⌘P, ⌘F and the number keys. So the drawer is a labelled section, and Esc closes it only when nothing inside has used the key.

Width and resizing come from `GitHubDetailDrawer` through a small shared hook. The drawer holds one item for each view, and `useFileClose` asks about unsaved edits. When it closes, the focus returns to the control that opened it, or to the message box. `findInView.ts` and `runTabShortcut` find their target through `[data-workspace-tabs]` today; they look for the focused terminal, then the drawer, then the conversation instead.

*Alternative:* a split view. At the smallest window the conversation and the editor would both be too narrow.

### 14. History finds the project by folder

A conversation belongs to the project whose folder, stored session or linked worktree has the folder in which it was held. A folder below `.herdsman-worktrees/<name of the project folder>/` beside the project counts too, also when it is deleted. `claude_history::browse` reads the folder from the first message of a transcript, because the name of the directory of a transcript does not say where a deleted worktree was. On 1,500 transcripts that takes about 0.3 seconds.

For Codex, History asks for the threads with the sources `cli`, `exec`, `vscode` and `appServer`. Codex stores `vscode` for every thread that was started through its app server, which is how Herdsman starts its threads. Without that source, the Codex conversations of the removed sessions could not be found again. The threads of other apps that use the app server are listed too.

When the folder is gone, `resume_session` moves the session to the project folder and copies the Claude transcript there, as `rehome_session_in` does now. Codex can resume a thread in another folder, which was tried with version 0.178. Only the check in `readThread` of `codex.mjs` prevents it. That check stays, but it is skipped when the thread's own folder no longer exists.

The first message to a Codex conversation from History uses the default effort, while the thread may have another one saved. The sidecar therefore resumes the thread in a fresh Codex server, as it does when the user goes back to the default effort or to the permissions of the folder. Codex 0.178 lets only one server at a time write to a thread, so the sidecar now ends the old server before the new one resumes the thread. A thread without a turn is not saved yet and stays with the server that started it.

*Alternative:* offering such conversations for reading only. The first start deletes all stored sessions, so History would lose the way to continue them.

### 15. Agents see projects, sessions and worktrees

The MCP server `herdsman-workspace` becomes `herdsman`, and its tool `workspace_context` becomes `project_context`. `create_worktree` returns a session with its branch and path, and `worker_list` has no `workspace_id`. The texts in `conductor.mjs`, the names that the sidecar allows without asking, the modules, the socket and the sidecar flag change with them. No running agent needs the old names, because the clean-up ends them all.

*Alternative:* keeping the name of the server, so that saved permission rules still match. Agents would then read a word that nothing in the app explains, for a rule that the user confirms once.

### 16. Shortcuts keep their IDs

`new-session` takes ⌘N from `new-workspace`, which goes away. `tab-1` to `tab-9` select projects and work on every screen. `close-tab` closes the focused terminal, else the drawer, else the session. Because the IDs stay, the keys that a user has set stay too. When one of them is ⌘N, "New Session" is unassigned, by the rule that `effectiveShortcut` and `validate` already have for `open-in-neovim`.

### 17. The code leaves workspaces before the table goes

First `Session` gets its project, folder, branch and `listed` through a join with `workspaces`, and the store makes the workspace row of a new session itself. Every module can then move from `Workspace` to `Session` one by one, and each step compiles and passes its tests. Migration `0019` is the last step of the data model. It changes SQL in `store.rs`, `orchestration.rs` and `worktree_postscript.rs`, and the join and the extra row disappear with it. They never reach a release.

*Alternative:* changing the tables first. The crate would not compile until the last of its 23 files is converted, and no test could run before that.

## Risks / Trade-offs

- [The first start deletes the stored sessions, and `pnpm tauri dev` uses the data of the installed app] → Develop with an empty `HERDSMAN_DATA_DIR`. Copy the data folder before the first start with real data when the old sessions may still be needed.
- [A copy of a data folder has the same IDs, so the clean-up on a copy could end terminals of the original] → Agents of another data folder are skipped. Side panel terminals do not say where they come from, so start the app on a copy with `HERDSMAN_HC` set to a file that does not exist.
- [The commands change before the screens that call them, so the app is not usable half way] → Every group of tasks.md compiles and passes its tests. The app can be tried out again from group 10 on and is complete after group 12.
- [Terminals of the project folder, and those opened beside a closed session, end only by hand] → They are in the side panel of the folder and in Process Manager.
- [A worktree without a session cannot be deleted in the app] → Start a session in it and close it, or use Git.
- [Every refresh of the list reads the end of each session's log] → History does the same for far more sessions. If a long list gets slow, keep the time for each log size.
- ["/clear" and a new session wait for the agent, while a new tab opens at once today] → The chat shows that the session starts, and keeps the message.
- [The drawer covers the conversation and holds one file] → It can be resized, and each session keeps its own.
- [Saved permission rules that name `herdsman-workspace` stop matching] → The agent asks again, and the user can allow it again.
- [The folder check for Codex threads is weaker] → Only for threads whose folder no longer exists.

## Migration Plan

1. Archive `worker-visibility-and-control` first, because its spec still speaks of workspaces.
2. To keep the old sessions, quit Herdsman and copy its data folder (`~/Library/Application Support/app.herdsman`).
3. The first start runs migration `0019`, shows the projects without sessions and cleans up in the background. The saved UI state (`herdsman-ui`) goes to version 6 and keeps the layout, the theme and the fonts. Saved shortcuts and the order of the projects have their own keys and stay as they are.
4. The only way back is the older app with the copied data folder. The agents of the old sessions have ended by then. Their conversations are still stored by Claude Code and Codex.
