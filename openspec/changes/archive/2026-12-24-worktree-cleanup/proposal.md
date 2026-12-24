# Proposal

## Why

Sessions in worktrees of their own leave many worktrees behind, each with its dependencies and build output. The only way to delete one is a checkbox when its last session is closed. A session that continues after that lands in the project folder, on another branch. This is the second of three changes that bring the worktree flows of T3 Code to Herdsman.

## What Changes

- Each project can let the app delete worktrees that are no longer needed: when the pull request of the branch is merged, and when no session used the worktree for a number of days. Both are off by default.
- The app only deletes worktrees that it made, that no agent, terminal or worker uses, and that have no uncommitted or untracked files. The branch and the conversations stay. A message says which worktree was deleted and why.
- Each project can preselect "Also delete the worktree" when its last session is closed.
- **Changed**: when the user continues a session whose worktree was deleted, the app makes the worktree again at the same path from its branch and prepares it with the actions of the project. It continues in the project folder only when that is not possible, for example because the branch is gone.

Not in this change, although T3 Code has it: rules for all projects at once, other definitions of local changes, deleting unchanged worktrees, a button to clean up at once, and a list of the last results.

## Capabilities

### New Capabilities

- `worktree-cleanup`: when the app deletes a worktree on its own, what keeps one, and what the user is told.

### Modified Capabilities

- `session-list`: whether deleting the worktree is preselected when its last session is closed.
- `session-history`: a session whose worktree was deleted continues in that worktree.

## Impact

- Backend: a new module for the cleanup, which runs each hour and after the pull requests were refreshed; `resume_session` and `close_session`; three fields in the project settings; the head commit in the list of pull requests.
- Frontend: the project settings, the dialog for closing a session, the notice in a session whose folder is gone, and a message.
- Dependencies and database: no change.
