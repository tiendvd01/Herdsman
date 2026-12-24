# Tasks

## 1. Backend

- [x] 1.1 Add the three settings; verify that older values read as off and that days outside 1 to 3650 are refused
- [x] 1.2 Add `worktree_cleanup.rs` with the rules, the guards and the procedure; verify with a contract test against `hc` for each rule and each guard
- [x] 1.3 Run it each hour and after a refresh of the pull requests, with their head commits; verify that older snapshots still load
- [x] 1.4 Restore the worktree in `resume_session`, say so in a command, and store the branch before a worktree is deleted; verify in `tests/flow.rs` and with a test for each fallback

## 2. Frontend

- [x] 2.1 Add the settings to "Worktrees" in the project settings; verify in `settingsView.test.tsx`
- [x] 2.2 Preselect deleting in the dialog for closing a session; verify in `sessionList.test.tsx`
- [x] 2.3 Say that the worktree is made again in the notice of a session, and show the message after a cleanup; verify in `sessionPane.test.tsx` and `completionNotification.test.tsx`

## 3. Check the whole flow

- [x] 3.1 Take screenshots of the settings, the dialog and the notice in the light and dark theme
