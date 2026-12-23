# Proposal

## Why

A UI audit of the `?mock` web view (light, dark and the minimum window of 960×600) found places where the app hides controls the user needs, loses text the user typed, deletes without asking, starts work in the wrong repository, or shows states that contradict each other. The worst case pushes the message box and the Stop button out of the window as soon as an agent asks for approval.

## What Changes

Agent requests and session status:

- A session's own approval and question cards scroll in an area of their own, so the message box and Stop stay in the window.
- The list of background tasks and subagents opens within the layout, so it no longer covers request cards.
- On a set of several questions, "Skip" reads "Skip all". On a multiple-choice question, a custom answer is sent together with the ticked options instead of replacing them.
- While the agent waits for the user, the message box says so, the waiting step reads "Waiting for input" instead of "Status unknown", and the status bar counts waiting sessions apart from running ones.
- The close button of a session tab is announced as "Close tab", because it ends the session's agent.

Message box:

- With text typed while the agent works, the main button queues the message and Stop sits next to it. Stop names its Esc shortcut.
- Picking a command from the "/" button keeps the draft.
- A Codex session in read-only mode finds "Read-only" in its mode menu.
- Switching the branch asks first when an agent is running in that Git checkout, also in another project added on one of its folders.
- In a short window, an open "/" or "@" menu and a long draft no longer push the toolbar of the message box out of the window.

Workspaces and projects:

- The New workspace dialog keeps the draft prompt of each project until a workspace starts with it.
- "Default permissions" names the saved mode, so a saved Bypass is visible before creating. The modes keep the order of the session's mode menu.
- The test engine "Echo" is offered only in development builds.
- "Close project" in the sidebar stays a single click, then says how many agents keep running and offers Undo. The confirmation in Settings says the same. A failed close is shown. Closed projects have one name everywhere: "Closed projects". Messages that offer an action, such as Undo, stay 10 seconds and wait while the pointer or focus is on them.

GitHub:

- "Check with AI" from Issue Mentions preselects the project of the issue's repository, or no project.
- Deleting pull request notifications asks first.
- Inbox titles show that they open GitHub.

Other screens:

- Deleting a note asks first.
- Review notes in "Review changes" survive switching the side panel tab.
- The file tree shows files that appear or disappear while it is open, and the files of a newly checked-out branch. Its header names the worktree it lists.
- ⌘K offers "Search all sessions" when a narrowed scope finds no session, announced once, and has a command for every screen in the navigation rail.
- The status bar shows the usage window that is closest to its limit.
- A refused shortcut change shows at its row, and "Reset all" asks first.
- History shows a time for sessions that have not finished a turn: when they started.

Not in this change:

- Marking an issue read when it is previewed in the app. Previews are deliberately kept unread, and `tests/unit/issueMentions.test.tsx` asserts it.
- A sound for "Agent needs your input". The setting is explicitly a completion sound.
- A confirmation before closing a project from the sidebar. Commit `faa73c4` removed it on purpose, and its test asserts that no dialog opens; Undo covers the accident instead.
- Renaming Codex's "Ask" and "Auto", which map to other approval policies than Claude's modes of the same name. Renaming them changes labels that Codex users already know; it is left for a separate change.
- Small or cosmetic points: opening an issue at the mentioning comment, the theme toggle from "system", keeping the place in Settings and Pull Requests, visible menu buttons in the sidebar, the size of the context indicator, Refresh button placement, HC Terminals, the Agents panel layout and the toast position.

## Capabilities

### New Capabilities

- `agent-requests`: how a session shows and answers the approvals and questions of its agent.
- `session-status`: how the app reports that a session is working or waiting for the user.
- `session-tabs`: how the controls of workspace tabs are named.
- `message-composer`: sending, queueing, stopping and command picking in the message box, and its permission mode menu.
- `branch-switching`: switching the branch of a project folder from a session.
- `workspace-creation`: the New workspace dialog: draft prompt, engines and permission defaults.
- `project-list`: closing and reopening projects.
- `github-integration`: triaging pull request notifications and issue mentions, and starting agent work on them.
- `daily-notes`: deleting daily notes.
- `change-review`: line notes written in "Review changes".
- `file-browser`: the file tree of the side panel.
- `command-palette`: searching sessions and navigating from ⌘K.
- `account-usage`: the usage limits shown in the status bar.
- `keyboard-shortcuts`: editing and resetting keyboard shortcuts.
- `session-history`: the order and times of the History list.

### Modified Capabilities

None. The only main spec, `worker-delegation`, is not affected.

## Impact

- One new read-only Tauri command, `workspace_checkout_peers`, with its binding in `src/lib/api.ts`, because only Git knows which folders share a checkout. No database, sidecar or dependency change. The saved permission default is read with the existing `settings_get` command, and Undo reuses the existing project restore.
- Components: `SessionView`, `SessionTasks`, `MessageList`, `ActivityTrace`, `QuestionCard`, `WorkspaceView`, `Composer`, `ModeSwitcher`, `BranchPicker`, `CreateWorkspaceDialog`, `Sidebar`, `AddProjectDialog`, `DeleteProjectDialog`, `ProjectsSettingsSection`, `CheckWithAiDialog`, `PullRequests`, `NotesView`, `GitReview`, `FileTree`, `RightPanel`, `CommandDialog`, `NavigationRail`, `AccountUsage`, `StatusBar`, `KeyboardShortcutsSection`, `HistoryPanel`, plus `src/components/ui/toast.tsx`, `src/lib/usageFormat.ts`, a helper that counts running agents in `src/lib/actions.ts`, `src-tauri/src/git.rs` and `src-tauri/src/commands/workspaces.rs`, and fixtures in `src/lib/devMock.ts` (a request step, Claude account usage and the new command).
- Shared behavior that changes, to confirm before editing as `AGENTS.md` asks: the message box buttons while an agent works, a confirmation before switching a branch under a running agent anywhere in the same Git checkout, the height of the message box in short windows, and the time every toast with an action stays (Undo and the pull request "View"), with every toast pausing while hovered or focused.
- Tests that assert the old behavior and are updated: the two-question "Skip" case in `questionCard.test.tsx`, "replaces Send with Stop" in `composerExpand.test.tsx`, the Codex and later Claude usage labels in `usageIndicators.test.tsx`, the "Recent projects" lookups and the "No results" text in `commandDialog.test.tsx`, "No removed projects." and "Add or restore project" in `settingsView.test.tsx`, "Hide tab" in `lastSessionClose.test.tsx`, the bulk delete in `pullRequests.test.tsx`, and the branch switch text and the `workspaceList` lookup in `gitFiles.test.tsx`.
