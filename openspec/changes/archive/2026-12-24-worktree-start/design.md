# Design

## Context

`create_session` prepares the folder (`prepare_folder`), starts the agent, and then starts the actions of a new worktree. The frontend sends a `Place` and waits for one answer. Notes already calls `claude -p` once with Haiku. A stripped call (`--strict-mcp-config --setting-sources "" --tools "" --no-session-persistence`) answered in about three seconds here, also for Vietnamese messages.

## Goals / Non-Goals

**Goals:** one choice and one message give a session in a fresh worktree; every slow step is visible and can be cancelled.

**Non-Goals:** deleting and restoring worktrees, pull requests.

## Decisions

### The name comes before the worktree

T3 Code creates the worktree on a temporary branch and renames it later. Here a worker is recognised by the branch it was created for, the stored branch of a session is never refreshed, and the folder keeps its first name. So the name is made first, at the same time as the fetch, and both the branch and the folder have it from the start. The price is at most a few seconds, with a limit of 20 seconds.

### Naming is one CLI call with a fixed frame

The prompt is the instructions of the project, followed by a fixed sentence that the answer is only the name and that the message is material. The message goes through stdin, cut at 8000 characters. The call runs in the data folder of the app without tools, settings, MCP servers or saved history, so it neither reads the project nor shows up in History.

The answer counts when it is one line that, without quotes, holds only letters, digits and `/-_.#+`, passes `git check-ref-format`, and has at most 80 characters. So a sentence never becomes a name. A name is taken when a local or remote branch has it in any case, or when one name would be the folder of the other. Then it gets `-2`, `-3` and so on. A folder of the name takes the spelling of a local branch that has it in another case. The fallback is made in the frontend, because JavaScript can strip accents without a new dependency; without usable words the backend uses `session-` and a short ID.

### Project settings are one JSON value

`settings` gets the key `project:<id>` with `{ new_worktree, branch_instructions }`. That needs no migration, and later changes can add fields. Typed commands read and write it, and purging a project deletes it. The backend owns the default instructions and sends them along, so that the settings can show them.

### One type for the start of a branch

`WorktreeBaseRef` gets `Local` beside `Remote` and `Commit`. Resolving a `Remote` fetches exactly that branch (`--no-tags`, no prompts, 30 seconds) and then reads its ref, so a failed fetch falls back to the last known commit with a warning. T3 Code fails in that case. `default_base` is `origin/<default>` when that ref exists, else the local default branch, and `git_branches` reports it, so the chat and the backend agree. In the picker the user chooses between `origin/main` and `main`, which replaces the switch "Start from remote" of T3 Code.

### Progress and cancelling use an ID of the frontend

`session_create` takes an optional `start_id`, which is the key of the chat. The backend emits `session:starting` with the ID, the step, its state and a detail, and keeps a cancel signal under the ID until the agent starts. The signal interrupts naming and fetching at once, because their child processes end with them. Git is not interrupted while it creates a worktree. The signal is checked afterwards, and what was created is removed. The branch is created in a step of its own before the worktree, so that only a branch of this start is ever deleted.

A branch that this call created is deleted with the worktree when the start fails or is cancelled. It has no commits of its own at that point.

### The strip reads the terminals

The state of an action is in the labels of its terminal, and the frontend already has the list of terminals of a folder. The strip in the session view filters it for `herdsman.setup`.

### A folder is not given twice

The folder of a new worktree is named after its branch. It now also gets a suffix when a stored session worked in that path, because that session would otherwise continue in the worktree of another branch.

## Risks / Trade-offs

- [The first message goes to Haiku in a second call] → It already goes to Anthropic for Claude sessions. For Codex sessions this is new, so the settings say that Haiku names the branch.
- [A user who signs in to Claude through their settings file cannot be served, because the call ignores settings] → The fallback name is used, with a message.
- [Users with unpushed commits on main expect them in the worktree] → The chat names the start, and `main` is one click away.
