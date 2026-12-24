# Design

## Context

`prepare_folder` makes the folder for each kind of `Place`, with steps for the chat, cancelling and cleaning up. The app reads pull requests through GitHub CLI, with an account for each repository that the frontend knows. Git itself uses the credentials of the user. "Publish branch" pushes to the upstream of a branch, else to `origin`.

## Goals / Non-Goals

**Goals:** one way to get the code of a pull request, which the chat and the dialog share; a push from the worktree reaches the pull request and never creates a branch in the base repository by accident.

**Non-Goals:** checking out in the project folder.

## Decisions

### A place, not a command of its own

`Place::PullRequest { number, account }` runs inside `prepare_folder`. So the steps, cancelling, the cleanup after a failure and the setup of a new worktree work without new code. T3 Code checks out first and shows a draft in the finished worktree. Here a session starts with its first message, so nothing has to be cleaned up when the user changes their mind.

### The head comes from its own branch first

The REST answer names the head branch, its commit and its repository. The app fetches the head branch from `origin` or from the remote of the fork, because only a remote branch can be an upstream. When that fails, it fetches `refs/pull/<number>/head` from `origin`, which exists for every pull request, and uses the commit that GitHub named.

The remote of a fork is any remote with the same repository, else a new one named after its owner. Its URL is that of `origin` with the other repository, so that Git uses the same protocol, SSH alias and account. Without a remote, a branch would have no upstream that the app can read, and "Publish branch" would create the branch in the base repository. When the fork cannot be reached, the branch gets `refs/pull/<number>/head` as its merge ref, as GitHub CLI does, and the app then offers no push. The upstream is set each time, because a branch that existed can follow another one, such as `origin/main`. When it cannot be set, the wrong one is removed.

Whether a pull request comes from a fork is read from its two repositories in the answer of GitHub, not from the URL of `origin`, which keeps the old name after a repository was renamed.

### An existing branch only moves forward

A local branch or worktree that exists is updated with `git merge --ff-only --no-overwrite-ignore`. Git refuses when it has commits of its own or files in the way, also ignored ones such as `.env`. After a force push, a branch whose head was fetched as the head of the remote branch, by the reflog of that branch, has nothing of its own and moves too, and the app names the commit where it was. A head that the user pushed does not count, because the local branch can be the last place that has it. Otherwise the session starts all the same, and the app says that the branch was not updated.

### Forks and names

A branch of a fork can have the name of a branch in the repository. Its local branch is therefore `pr-<number>-<head branch>`, which also finds it again. The details of a pull request now say whether it comes from a fork, so that the dialog does not preselect a worktree that only has the same name.

## Risks / Trade-offs

- [The setup runs code of someone else, for example install scripts] → The chat and the dialog say so before anything starts, as T3 Code does.
- [Git may not have access to a private fork that the GitHub account can read] → The head of the base repository is used, without an upstream.
- [A plain `git push` in the worktree of a fork is refused by Git, because the names of the branches differ] → It says how to push. The button of the app works. Another default needs `extensions.worktreeConfig`, which changes the repository of the user for every tool.
- [A remote for each fork stays in the repository] → As with GitHub CLI and T3 Code. Git can remove it.
