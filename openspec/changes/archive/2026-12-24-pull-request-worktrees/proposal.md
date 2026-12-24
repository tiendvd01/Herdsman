# Proposal

## Why

Working on a pull request of someone else means fetching its branch, making a worktree and opening a session there by hand. "Check with AI" only offers the project folder or a worktree that exists, so an agent often checks a pull request in a folder that does not have its code. This is the last of three changes that bring the worktree flows of T3 Code to Herdsman.

## What Changes

- The details of an open pull request get "Open in worktree". It shows a new session chat whose place is that pull request. The first message starts the session in a worktree of its branch.
- The app fetches the head of the pull request, also from a fork, uses a worktree that already has the branch, brings an existing local branch up to date when it has no commits of its own, and sets the upstream so that a push goes to the pull request.
- **Changed**: "Check with AI" and "Rebase" also offer "New worktree" for a pull request, and preselect it when the branch has no worktree. Before, they preselected the project folder.

Not in this change, although T3 Code has it: checking out a pull request in the project folder, entering a pull request by its number or URL, and pull requests that are closed or merged.

## Capabilities

### Modified Capabilities

- `github-integration`: opening a pull request in a worktree, and where "Check with AI" runs.

## Impact

- Backend: a new place for `session_create`, reading the head of a pull request in `pull_requests/`, fetching it in `commands/git_remote.rs`.
- Frontend: the details of a pull request, the dialog of "Check with AI", the place picker and the new session chat.
- Repositories: a pull request from a fork adds the fork as a remote, as GitHub CLI and T3 Code do.
- Dependencies and database: no change.
