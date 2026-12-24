# Design

## Context

Herdsman reaches GitHub through the GitHub CLI: every request runs `gh api`, with `GH_TOKEN` set to the token of one account (`src-tauri/src/pull_requests.rs`). The account comes from Settings, or is the default of the CLI. The pull requests are kept per account and repository in the settings table and refreshed every minute; details are read every 5 seconds while they are open. GitDeck, a sister app on the same stack, already has the actions, the sign-in and the changes tab, but uses one account for everything and another HTTP and database layer.

## Goals / Non-Goals

**Goals:**
- One rule for the account, applied in the backend, that every read and every action follows.
- No action under an account that the user does not see.

**Non-Goals:**
- A copy of all issues in the database. Lists are read from GitHub while they are on screen.
- Comments on single lines, project boards, issue status fields, snooze, pin and saved filters.

## Decisions

- **The backend chooses the account, the frontend carries it.** The pollers ask which account works on each repository and put it on every project, notification, mention and issue. Details and actions send that account back, so an action uses exactly the account on screen, even when the choice changes meanwhile. The alternative, letting each command choose again, could act under another account than the one shown.
- **Access decides.** One GraphQL request per account asks for `viewerPermission` of all repositories. The highest wins, and the active account of the CLI wins a tie, unless it opens nothing at all because its sign-in has ended. A failure other than missing access fails the whole refresh, so a slow answer never moves a repository to the other account. With one account nothing is asked.
- **The answer is kept for 5 minutes in memory**, because listing the accounts and their access takes about 2 seconds and three pollers need it. A new repository, opening Settings, and adding or removing an account ask again.
- **A token in the environment still goes first**, as in the CLI itself.
- **One command for all actions.** The action is a tagged value, and each one is a GraphQL mutation with variables, so text from the user is never part of a query. GitHub's own reason is passed on when it refuses. When there is no answer in time, the message says that the action may have gone through.
- **A second read for the actions.** What an account may do, the merge methods, labels and people come from one GraphQL query that pull requests and issues share. The existing detail reads stay as they are.
- **GitHub says what is allowed** (`viewerCanClose`, `viewerCanLabel`, `viewerCanAssign`, the permission on the repository), instead of rules of our own.
- **A merge names the commit** that the user saw (`expectedHeadOid`), and warns about failed checks and missing reviews, because GitHub merges for an administrator in spite of them.
- **The new state shows at once, and GitHub is read again a second later**, because the first read after a change can still give the old state.
- **Sign-in and removal go through `gh auth`**, so there is one place for tokens. `gh auth login` makes the new account the active one, so Herdsman switches back to the one before.
- **Issues get a list, not a store.** One request per repository reads all open issues, and "Assigned to Me" and "Created by Me" are filters of it. It runs only while the screen is open.
- **The changes of a pull request** use the diff view that the Git panel uses, and are read once per commit.

## Risks / Trade-offs

- [Someone mentions the work account in a personal repository] → It is not listed, as that repository is read as the personal account. Forcing the work account shows it.
- [A public repository that both accounts can only read] → The active account of the CLI is used. The details name it.
- [Removing an account affects the terminal and the agents] → The confirmation says so.
- [Permissions changed on GitHub] → The choice follows within 5 minutes, or after opening Settings.
- [More than 100 changed files] → The tab shows the first 100 and leads to GitHub.
