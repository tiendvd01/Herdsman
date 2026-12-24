# Design

## Context

Only `close_session` deletes a worktree today, forced, after the user confirmed. `folder_missing` is computed on each read, and `resume_session` moves such a session to the project folder. Transcripts of Claude and Codex are found by the path of the folder. GitHub is polled each minute by the webview through `pull_requests_refresh`, with the account that the user chose there; no backend task polls it. The stored branch of a session is the one at its start.

## Goals / Non-Goals

**Goals:** nothing that is not saved is lost, and a deleted worktree costs the user nothing but the time of a setup.

**Non-Goals:** cleaning up worktrees without sessions, branches, or worktrees that the user made.

## Decisions

### Two triggers, one procedure

An hourly task checks the rule for unused worktrees. The rule for merged pull requests runs right after `pull_requests_refresh` got a fresh answer, because only there the account and the state are known. Both use the same procedure and never run at the same time.

### Merged means that the commits are in the pull request

A squash merge leaves no trace of the commits on the default branch, so ancestry of that branch is not enough, and a branch name alone can be reused. The list of pull requests therefore keeps the head commit, and the HEAD of the worktree must be that commit or an ancestor of it. When the commit is not in the repository, for example after "Update branch" on GitHub, the worktree stays.

### Last activity is the event log

The log of a session is written on every event of its agent, also for turns that were interrupted. Its time, the start and the end of the session give the last activity. `updated_at` also changes when `hc` reconnects, so it would keep worktrees forever.

### The order right before deleting

Under `LIFECYCLE` and the file lock of every session of the folder, the procedure reads everything again: activity, state of the agents, dispatches, live terminals and programs that are inside now, projects and worktrees inside, branch, HEAD and `git status` with untracked files. An idle agent is asked for its background commands and those of its subagents, because they go on after a turn; without an answer the worktree stays. Every other process whose current folder is inside keeps the worktree too, because terminals can be in Rex and a server can leave the agent that started it. Only the index server of CodeGraph does not count, since it stays for as long as the agent is there. What `git worktree remove` always refuses (locked, submodules) is known before anything is ended. Then the procedure stores the current branch in the sessions, ends the idle agents and the finished actions, and calls `git worktree remove` without `--force`, so Git refuses once more when something has changed. A message that arrives meanwhile stops it. `hc` must be reachable, because without it nobody knows what runs.

When Git lets go of a worktree but cannot delete every file, the rest is moved aside, so that it does not pass for the worktree.

Ignored files such as `.env` are deleted, as in the default of T3 Code. The settings say so.

### Restoring keeps the path

`resume_session` first tries `git worktree add` with the stored branch at the stored path. The same path means that the transcript, the terminals and other sessions of the folder fit again, and nothing has to be copied. It only does so below the folders where the app makes worktrees. The branch is the one that Git still knows for the path, else the stored one. A command tells the frontend beforehand whether that is possible; if not, the session goes on in the project folder, as before. When it was possible and Git fails all the same, continuing fails with the reason, because an agent must not start in another folder than the user was told. What still runs in the deleted folder is ended first, and the worktree is prepared right after it was made, so also when the agent then does not start. `/clear` makes the worktree again too, since the new session starts in the same folder.

Closing a session with its worktree now also stores the current branch, so that it can be restored after the agent has switched branches.

### Settings

`ProjectSettings` gets `delete_on_close`, `delete_merged` and `delete_after_days`. Older values read as off.

## Risks / Trade-offs

- [An edit that is not saved in the drawer is not seen by the backend] → It stays in the drawer. The file can be saved again after the session was continued.
- [An editor that has the worktree open, but does not run in it, is not seen] → Only worktrees without activity in the last hour are considered, and committed work stays.
- [Other session and terminal actions wait some seconds while a large worktree is deleted or made again] → Nothing can start in a folder that is going away.
- [Pull requests that were merged long ago are not among the last 50] → The rule for unused worktrees covers them.
- [The setup runs again after restoring] → It is the price for the space, and the agent starts without waiting for it.
