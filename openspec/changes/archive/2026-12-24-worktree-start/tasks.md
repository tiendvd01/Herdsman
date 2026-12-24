# Tasks

## 1. Backend

- [x] 1.1 Add the project settings with their commands and defaults; verify with a Rust test for the default, saving, empty instructions and purging
- [x] 1.2 Add `branch_name.rs`: call, cleaning of the answer, free name and fallback; verify with Rust tests that use a fake CLI for an answer, a sentence, an error and a timeout, and a repository with taken names
- [x] 1.3 Add `Local` starts, the fetch with its fallback, and `default_base`; verify with a Rust test against a local remote that is ahead, unreachable, and without the branch
- [x] 1.4 Add the place for a named worktree, the progress events, cancelling, the cleanup of the branch and the check of stored folders to `create_session`; verify with Rust tests for the steps, for cancelling in each step and for a failed start

## 2. Frontend

- [x] 2.1 Add the bindings, the project settings query, the events and the mock; verify with `pnpm typecheck`
- [x] 2.2 Add "New worktree" and the project's default to the place picker, and a picker for the start of the branch; verify in `newSessionChat.test.tsx`
- [x] 2.3 Show the steps and Cancel in the new session chat; verify in `newSessionChat.test.tsx`
- [x] 2.4 Add the strip for the setup to the session view; verify with a unit test for running, failed and succeeded actions
- [x] 2.5 Add "Worktrees" to the project settings; verify in `settingsView.test.tsx`

## 3. Check the whole flow

- [x] 3.1 Create a session through the Tauri commands with a real remote and the real Haiku, cancel one, and verify the branch, the commit and that nothing is left behind
- [x] 3.2 Take screenshots of the picker, the steps, the strip and the settings in the light and dark theme and in a narrow window
