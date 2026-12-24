# Tasks

## 1. Store the actions

- [x] 1.1 Add `0020_project_actions.sql`, which creates the table and drops the two old ones without copying data, and register it in `store.rs`; verify that the existing store tests pass and that a version 19 database opens with its projects and sessions
- [x] 1.2 Add `src-tauri/src/project_actions.rs` with list, save and delete, and register the commands in `lib.rs`; verify with a Rust test that an empty name or command is refused, an update keeps the order, and deleting the project deletes its actions

## 2. Run the actions

- [x] 2.1 Start an action in an `hc` terminal with the wrapper and the labels of design.md, and return the running terminal when the action still runs in that folder; verify with a contract test against `hc` that covers success, exit code 7, Ctrl+C, the shell afterwards, `HERDSMAN_PROJECT_ROOT`, a command with quotes and several lines, and a second folder
- [x] 2.2 Start all automatic actions in `create_session` for a new worktree, and remove the calls of the postscript and of CodeGraph there and in `close_session`; verify with a test that a new worktree runs both of two actions, and that an existing worktree and the project folder run none
- [x] 2.3 Let workers wait for the automatic actions instead of the postscript; verify with tests that the task arrives after success, and that a failed and a closed action each fail the worker with the name of the action
- [x] 2.4 Emit `setup:failed` from `watch_hc` once for each failed setup, and when a setup cannot start; verify with a test that a second label change does not emit it again and that an action started by hand emits nothing

## 3. Remove the old features

- [x] 3.1 Find the CLI in `commands/settings.rs` like the other tools, delete `project_codegraph.rs`, `worktree_postscript.rs`, their commands, the kind `codegraph` of the process list, and the tracked `.codegraph` folders in the tests of `orchestration.rs` and `herdsman_mcp.rs`; verify that `cargo check --tests` has no warnings about unused code and the tests of the changed modules pass

## 4. Frontend

- [x] 4.1 Replace the bindings in `api.ts` and `types.ts` and the commands in `devMock.ts`, and add the query key; verify with `pnpm typecheck`
- [x] 4.2 Add `ActionDialog` with the shell editor of the postscript dialog, and delete `WorktreePostscriptDialog` and `ProjectCodegraphDialog` with their tests; verify with a unit test for adding, editing, a missing command, a failed save, and deleting with Undo
- [x] 4.3 Add the button that fills in "CodeGraph index"; verify with a unit test that it fills in all three fields and is hidden when the project has that command
- [x] 4.4 Move the selected terminal to `useUiStore`, name tabs after their action, and mark running and failed ones, also in `CloseSessionDialog`; verify in `folderTerminal.test.tsx` and `sessionList.test.tsx`
- [x] 4.5 Add `ProjectActions` to the title line, which runs an action, opens the side panel and selects the terminal; verify with a unit test for no actions, first use, last used action, a missing folder and the new session chat
- [x] 4.6 Replace the two sections in the project settings with "Actions", and remove the items from the menus of project tabs and sessions; verify in `settingsView.test.tsx`, `projectBar.test.tsx` and `sessionList.test.tsx`
- [x] 4.7 Show the toast for `setup:failed` with "Show terminal"; verify in `completionNotification.test.tsx`

## 5. Check the whole flow

- [x] 5.1 Describe actions in the README beside worktrees; verify that the text matches the labels of the UI
- [x] 5.2 Open the web view with the mock in Playwright and take screenshots of the title line without and with actions, the menu, the dialog, a running and a failed tab, and the settings, in the light and the dark theme and with a narrow centre
- [x] 5.3 Through the Tauri commands, with a separate `hc` server and a real repository, add a failing setup action and "CodeGraph index" and create a session on a new branch; verify that both run in their terminals, the index is there and is refreshed by a second run, `git status` is clean, the failure is emitted once, and closing the session with its worktree ends the terminals
