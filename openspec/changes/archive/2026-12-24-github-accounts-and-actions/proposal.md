# Proposal

## Why

Herdsman only reads pull requests and issues: to merge, review or answer, the user has to go to GitHub. It also uses one GitHub account for every repository. A user with a work account and a personal account has no single choice that fits: one of them cannot open the work repositories, and the other can only read the personal one and would comment there under the work identity.

## What Changes

- Herdsman picks the GitHub account for each repository: the signed-in account with the most access to it. Pull requests, notifications and issues of all accounts show together, and "me" is the account of the repository. Settings can still force one account for everything.
- Settings → GitHub lists the signed-in accounts with the repositories each one is used for, adds an account with a sign-in code, and removes one after a confirmation.
- The details of a pull request can merge it, approve it, request changes, mark a draft ready, close or reopen it, comment on it, and change its labels and reviewers. A Code tab shows its changes, and the Timeline shows its comments.
- The details of an issue can comment, close or reopen it, and change its labels and assignees.
- The details say which account acts.
- The Issue Mentions screen becomes Issues. It lists all open issues of the projects, those assigned to the user and those the user created, and keeps the mentions with their read state.

## Capabilities

### New Capabilities

- `github-accounts`: which GitHub account works on which repository, and how the user adds and removes accounts.

### Modified Capabilities

- `github-integration`: acting on pull requests and issues from their details, the changes of a pull request, and the lists of open issues.

## Impact

- Backend: `src-tauri/src/pull_requests/` (account choice, actions, issue lists). The commands that took the account chosen in Settings now also take the account of a repository, and the pull request snapshot names an account per project.
- Frontend: Pull Requests, Issue Mentions, their details, and Settings → GitHub.
- Accounts stay in GitHub CLI, which the terminal, the agents and other apps share. No new dependency and no database change.
