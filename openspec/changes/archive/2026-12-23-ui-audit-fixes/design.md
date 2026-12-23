# Design

## Context

See proposal.md for the findings. What shapes the fixes:

- `SessionView` renders a session's own request cards straight into its flex column (`SessionView.tsx:199-200`), so they push the message box out. Worker cards and the worker strip already sit in a `min-h-0 shrink overflow-y-auto` area (`:201-209`). The conversation scroller is `flex-1 min-h-0`, and the tab frame clips its content (`WorkspaceView.tsx:139`).
- The task list of `SessionTasks` is an absolute overlay that opens upwards from the summary button (`SessionTasks.tsx:175-177`), so it covers whatever is above it.
- `ActivityGroup` passes `working && !blocked` as a step's `active` flag (`MessageList.tsx:726`), so a step without a result reads "Status unknown" while the session is blocked. `ItemView` forwards only the `unknown` and `running` step statuses to `ToolCard` (`MessageList.tsx:952`). A pending request carries the `tool_use_id` of its step (`useSessionStore.ts:324`). A Claude subagent's request carries the child's tool ID, and `childTools` maps child tools to the step that started the subagent (`useSessionStore.ts:135`).
- In `Composer`, Stop replaces Send whenever the agent works (`showStop`, `Composer.tsx:767`), so "Queue message" (`:1104`) never shows while working. Esc stops the agent (`:1012-1019`); `interrupt()` does not return focus. `pickSlash` sets the text to the command alone (`:755`). Text after `/clear` becomes the new session's name (`:341-343`).
- Session drafts live in the in-memory store `useDrafts`. The launch composer of the New workspace dialog, its only user, keeps its draft in local state (`Composer.tsx:285-304`), which is gone when the dialog unmounts. `submit` swallows errors, so only the dialog knows whether the first prompt was queued.
- New sessions take the setting `{engine}_permission_mode_preference`, which every mode choice writes, Bypass included, with `DEFAULT_MODE = "auto"` as fallback (`store.rs:7`, `:420-429`, `:535-547`). `settings_get` reads any setting.
- Live session states are in `useUiStore.statuses`. The backend emits a status only when it changes, so after an app restart a running agent can be missing there; the sidebar falls back to the stored `session.status` (`WorkspaceTreeItem.tsx:54-75`).
- Closing a project only sets `removed_at`; its agents keep running. Commit `faa73c4` made the sidebar close instant on purpose. Settings closes through `DeleteProjectDialog`, which already confirms.
- GitHub projects carry a lowercase `repository`, closed projects included. `CheckWithAiDialog` falls back to the current project, then to the only project (`CheckWithAiDialog.tsx:44-46`).
- Dismissing a pull request notification is permanent by design (`pull_requests.rs:840-843`).
- `GitReview` keeps notes in component state (`GitReview.tsx:50`); the right panel unmounts it on a tab switch.
- `FileTree` polls `project_files_changed` every 5 seconds but fetches listings only on mount and window focus (`FileTree.tsx:63-77`). `BranchPicker` invalidates `['files']` after a switch but not the listings (`BranchPicker.tsx:45`).
- History orders stored sessions by `completed_at ?? 0` (`HistoryPanel.tsx:55`). Commit `29f75ba` moved off `updated_at` on purpose, because every status change, closing included, bumps it.
- `ConfirmDialog` has no trigger, so focus falls to the page after it closes unless `onCloseAutoFocus` returns it, as `WorkspaceView.tsx:203-212` does. While it is open, the rest of the page, the toaster included, is hidden from assistive technology.

## Goals / Non-Goals

**Goals:**

- Frontend fixes that reuse existing stores, dialogs, labels and actions, plus one read-only Tauri command where only Git has the answer.
- Keep the keyboard behavior of the message box: Enter queues or sends, Cmd/Ctrl+Enter steers, Esc stops.

**Non-Goals:**

- Undo for deleted notes or notifications. It needs new backend commands; a confirmation covers the accident.
- Keeping drafts or review notes across app restarts. Message drafts are not kept either.
- Changing how permission defaults are saved or applied.

## Decisions

### 1. Own requests get their own scroll area

`SessionView` wraps its own request cards in a `min-h-0 shrink overflow-y-auto` area marked `data-slot="session-requests"`, with today's gate (`!view.closed && !view.error`). The worker area stays as the worker supervision design made it, strip included, so the strip keeps its place next to the message box. Both areas shrink in proportion to their content, and `PermissionCard` keeps Allow and Deny sticky at the bottom of its area.

*Alternative:* one area for own and worker cards lets own cards push the worker strip out of view at 960×600, which the open worker supervision spec forbids.

### 2. The task list opens within the layout

The task list of `SessionTasks` is rendered in the flow above the summary button, with the same width and maximum height, instead of as an absolute overlay. Opening it takes height from the conversation and the request areas, which can scroll, and covers nothing. The summary keeps its place above the message box, and its Escape and focus handling do not change.

*Alternative:* moving the summary above the request area keeps the overlay, but when requests take all the height the overlay opens above the chat and the tab frame clips it.

### 3. Mark a step as waiting by its pending request

While the session is working (which excludes closed, failed and history views), `ActivityGroup` builds a set of the `tool_use_id`s of its pending requests, adding for each one the step that started its subagent through `childTools`. `stepStatus` returns `blocked` for a tool step in that set before the `unresolved` fallback, and `ItemView` forwards `blocked` to `ToolCard`, which then reads "Waiting for input". Shell steps keep "Awaiting approval". Interrupted and ended turns still read "Status unknown". The devMock request `perm_7` gets `tool_use_id: 'u2'`, so `?mock` shows it.

*Alternative:* treating every unresolved step as active while blocked shows them as "In progress", which is just as wrong.

### 4. Message box buttons while the agent works

- `showStop` becomes `working && !text.trim()`, so Stop is the main button only for an empty box.
- The secondary Stop button, today shown only for session commands, shows whenever the agent works and the box has text, between Steer and the main button. The main button then submits as "Queue message".
- Both Stop buttons use the shared `Tooltip` with "Stop (Esc)" and `aria-keyshortcuts="Escape"`. After the secondary Stop interrupts, focus returns to the message box, since that button unmounts.
- While `status === 'blocked'`, the placeholder reads "{agent} is waiting for your answer — your message will be queued…".

*Alternative:* dropping Esc-to-stop changes a shortcut people use; naming it is enough.

### 5. Commands from the button keep the draft

When the menu was opened by the button and the user is not typing a command, `pickSlash` returns `${cmd} ${text}` and places the caret after the command with `requestAnimationFrame` and `setSelectionRange`, as `pickMention` does. `/clear` and `/fork` keep today's replacement, because text after them means something else. Typed completion does not change.

### 6. One place for mode labels

The menu of `ModeSwitcher` becomes a `DropdownMenuRadioGroup` with radio items, as `ModelSwitcher` and `ReasoningSwitcher` already do, so the current mode is exposed as checked. `CODEX_MODES` gains `ask: { label: 'Read-only', … }`, and an exported `modeLabel(engine, mode)` keeps a generic fallback. `CreateWorkspaceDialog` uses `modeLabel` for its items and for "Default ({label})", reading `{engine}_permission_mode_preference` with `api.settingsGet` under a per-engine key with `staleTime: 0`. It falls back to `auto` only when the read resolves `null`, with a comment naming `DEFAULT_MODE`, and shows the plain "Default permissions" while loading or after an error.

*Alternative:* adding the saved mode to `workspace_model_catalog` changes a Tauri command for a value the frontend can already read.

### 7. New workspace drafts in the draft store

The launch prop of `Composer` gains a required `draftKey`, and the composer keys its draft by `session?.id ?? launch.draftKey`. That removes `useId`, the local launch draft and the two code paths. `CreateWorkspaceDialog` passes `new-workspace:{projectId}` and calls a new exported `clearComposerDraft(key)` once the first prompt is queued. When the dialog closes after the workspace was created but its prompt was not queued, it moves the draft to the created session with a new `moveComposerDraft(from, to)` before opening that session, as `CheckWithAiDialog` seeds the draft of a session it creates.

*Alternatives:* asking before closing adds a step to every close. A draft left on the project key would start a second workspace if reused.

### 8. Count running agents from sessions, live status first

A helper in `src/lib/actions.ts`, `activeAgentCount(qc, workspaceIds)`, fetches the sessions of each workspace through the `qk.sessions` query and counts those whose `statuses[id]?.state ?? session.status` is `working` or `blocked`, plus live entries for those workspaces that the session list does not have yet. It reads the store with `getState()`, so pickers do not re-render on every status.

- `BranchPicker` gets `workDir={ws.work_dir}` and, at pick time, counts the agents of the workspaces returned by a new command, `workspace_checkout_peers(work_dir)`. The command reads every workspace, archived and closed-project ones included, because a moved workspace keeps its folder, then releases the database lock and keeps those whose folder is the same, or lies inside the checkout and has the same `git rev-parse --show-toplevel`, running git once per distinct folder. So another project added on a subfolder or a sibling folder counts, while a nested repository or a linked worktree, which have their own top level, do not. The confirmation says the agents work "in this Git checkout". With a count above zero it opens a `ConfirmDialog` beside the menu, as `ModeSwitcher` does. On success it also invalidates `['projectFiles', projectId]`, so the tree shows the new branch.
- The sidebar's "Close project" stays instant. On success it shows `Closed “{name}”.`, adds "{n} agents keep running." when the count is above zero, and offers Undo, which calls `reopenSavedProject`. A failure shows `toast(errMsg(error), 'error')` instead of `console.error`.
- `DeleteProjectDialog`, used by Settings, says "You can reopen it from Closed projects." and the same agent sentence.

### 9. Confirmations reuse ConfirmDialog

Note delete, pull request notification delete and "Reset all" shortcuts use `ConfirmDialog`, destructive for the deletes. Each one closes before it runs its action, so an error toast is announced, and returns focus to the button that opened it through `onCloseAutoFocus`. `PullRequestsView` keeps one dialog and records the items, and whether they came from the selection, when a Delete button is clicked. Closed-project texts become "Closed projects" in `Sidebar` (`:154`, `:206`, `:210`, `:216-220`), `AddProjectDialog`, `DeleteProjectDialog` and `ProjectsSettingsSection` (`:47`, `:129`). The "+" button becomes "Add or reopen a project".

### 10. Preselect Check with AI by repository

When no `projectId` is passed, the projects whose `repository` equals the issue's repository, ignoring letter case, are the candidates for preselection; the Project select still lists every GitHub project. The dialog preselects the current project if it is a candidate, else the only candidate, else nothing. The two old fallbacks go away, and a project the user picks still wins. The pull request flow passes `projectId` and does not change.

### 11. Review notes in a module store

Notes move to a small zustand store keyed by workspace ID next to `GitReview`, with a stable empty map as the selector fallback, the pattern of `useDrafts`. Adding them to the draft clears the workspace's entry. The store exports a reset for tests.

### 12. Refresh listings when Git reports a different set of changes

`FileTree` derives a key from the sorted `status + path` pairs, so a modified file that is then deleted changes the key. The first key seen, from cache or fetch, is recorded without refreshing. When the key changes later, the tree invalidates `['projectFiles', project.id, workspaceId]`, written out with `workspaceId` even when it is undefined, so only this tree's mounted listings refetch: the root and the expanded folders. Edits to files that are already changed keep the key, so a long agent edit does not refetch every 5 seconds.

*Alternative:* polling listings every 5 seconds lists every expanded folder all the time, and recent commits removed polling of that kind.

### 13. Small changes

- File tree header: when the tree lists a worktree, show "{project} · {branch}", or the folder name when there is no branch or the worktree was removed. Both parts truncate, and the full path goes in the title of the `<h2>`, because `TruncatedText` drops a `title`.
- Palette: `NavigationRail` exports its screen list, and the palette adds "Open {name}" for every screen except Notes and Settings, which keep their own commands. When the category is All, the query is not empty, the scope is a workspace or project, and the session search finished without error and without hits, a footer line outside the listbox reads "No sessions in this {workspace|project}." with a "Search all sessions" button. The button sets the scope to `all` and focuses the search box again. The in-list "No results" stays for lists with no entry at all, but is not a live region while the footer shows, so the empty search is announced once.
- Usage: `limitView` also returns `pct`. `AccountUsage` shows the window with the higher `pct` as "{text} 5h" or "{text} 7d", counts a missing `pct` as lower than 0, prefers 7d on a tie, and keeps "— 7d" when neither has one.
- Shortcuts: the error state keeps the ID of the row whose save or reset failed. The message renders in that row with `role="alert"` and is linked to the recorder with `aria-describedby`. The top line shows only a failed "Reset all". The "Reset all" confirmation uses `busy={pending}` and closes after the save.
- History: stored rows use `completed_at ?? session.created_at`.
- Question card: "Skip all" when there is more than one question. On a multiple-choice question, ticking keeps the text, typing keeps the ticks, and the answer is `[...selected, text]`. Both engines take a list: Claude joins it with commas and Codex passes it through.
- Status bar: "{n} running" and "{m} waiting", each shown when not zero, from the same `statuses` as today.
- Inbox titles: the title button becomes `inline-flex`, the truncation moves to a span around the text, and an `ExternalLink` icon follows it, hidden from screen readers because the label already says "Open on GitHub".
- Echo: the engine item renders only when `import.meta.env.DEV`, read inline.
- New workspace modes: `ModeSwitcher` exports `modesFor`, and the dialog builds its items from its keys without Bypass, so Codex lists Read-only, Ask, Auto, Custom as the session menu does.
- `?mock` returns Claude's account usage and seeds it into the session store, because the status bar asks for it only in the desktop app.
- Tab close: the label of the close button becomes `Close tab {title}`, matching the "Close Tab" shortcut.

### 14. The message box yields last in a short window

The collapsed root of a session's message box gets `shrink-[0.0001]` instead of `shrink-0`, far below the request areas (`shrink`) and the task roster (`shrink-[0.01]`). The conversation is `flex-1`, so the shrink factors in the column never sum below one, and the space is taken from the requests first, then from the task list down to its summary, then from the message box. The "/" and "@" menus get `shrink-[100]` and a minimum of their header plus up to two rows, so they give their room first and scroll; only then does the draft area shrink, down to 40px, so the toolbar never leaves the box. The loading text of a session gets `min-h-0`, so it does not stop the column from shrinking. When a menu opens or changes while the box has focus with the caret at the end, the box scrolls to its end, because shrinking it would hide the line being typed. The expanded editor keeps `shrink`, and the New workspace dialog keeps `shrink-0`.

*Alternative:* capping the box at the window height minus a constant fits one layout only; the coordinator bar, notices and the task summary change what is left.

### 15. Toasts with an action stay longer and wait for the user

A toast with an action stays 10 seconds; errors keep 7 and others 3.5. Every toast pauses while the pointer is over it or focus is inside it, and starts its full time again when both leave, so the user can read it and reach Undo or View.

*Alternative:* resuming the remaining time needs more state, and a user who just moved away gets less time to come back.

## Risks / Trade-offs

- [Someone clicks where Stop used to be after typing, and queues instead of stopping] → Harmless: the message waits in the queue and can be removed.
- [At 960×600 the request areas can take all the height of the conversation] → The conversation returns once the requests are answered; the message box and Stop stay in view.
- [Choosing Read-only in a Codex session makes it the default for new Codex sessions, as every mode choice already does] → The New workspace dialog now names that default.
- [The default mode fallback copies `DEFAULT_MODE` from Rust] → A comment names the Rust constant, and a test covers the label.
- [Drafts and review notes are kept in memory only] → Same as message drafts today.
- [A file that Git ignores does not refresh the tree] → Window focus still refreshes it, as today.
- [Matching repositories by name misses a fork with another name] → The user picks the project, as when nothing matches.
- [A branch switch runs git once per distinct folder inside the checkout] → Usually one or two folders; exact matches need no git.
- [In a short window the draft area shrinks while a menu is open] → The end of the draft stays in view; a caret in the middle of the draft can hide until the next key, noted as a shortcut in the code.
- [The status bar still counts only live statuses, which can miss agents that kept running through an app restart] → Same as today; the branch and close counts use the stored status as fallback.
