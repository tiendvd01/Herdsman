# Proposal

## Why

A session in a worktree of its own takes too many steps: the user opens a popover, invents a branch name and types it, and the branch starts from the local default branch, which is often behind the remote. T3 Code needs one choice for this. This is the first of three changes that bring its worktree flows to Herdsman; cleanup and pull requests follow.

## What Changes

- "New worktree" is a place to run like "Project folder". The user picks it and sends the message, without naming anything.
- Haiku names the branch after the first message. The instructions that it follows can be edited for each project in the project settings.
- A new branch starts from the latest commit of the remote default branch, which the app fetches first. A button beside the place says so ("From origin/main") and offers every other local or remote branch, or a commit.
- Each project can start its new sessions in a new worktree by default.
- While a session starts, the chat shows each step (name, fetch, worktree, agent) and offers Cancel. In the session, a strip shows the actions that still prepare the worktree, and those that failed.
- **Changed**: a new branch without a named start, also one that an agent creates with `create_worktree`, starts from `origin/<default>` instead of the local default branch when that remote branch exists. Workers keep starting from the branch of their coordinator.
- **Changed**: a start that fails or is cancelled also removes the branch that it created.

Not in this change, although T3 Code has it: a prefix setting and a model setting for branch names, submodules and sparse checkouts, "Previous worktree", "Work locally", and an option to hold the agent until the setup is done.

## Capabilities

### New Capabilities

- `worktree-creation`: how the app makes a worktree for a session: the name of its branch and the instructions for it, the commit it starts from, the project's default place, and what the user sees and can cancel meanwhile.

### Modified Capabilities

- `session-creation`: the places to run include a new worktree, and a new branch starts from the remote default branch.

## Impact

- Backend: a new module for branch names (`claude -p` with Haiku), fetching in `commands/git_remote.rs`, `Place` and `create_session` in `commands/sessions.rs`, project settings in the `settings` table.
- API: `session_create` takes a new place and an ID for its progress; new commands to cancel a start and to read and write the settings of a project; `git_branches` also returns the start of a new branch.
- Frontend: the place picker, the new session chat, the session view, the project settings and the browser mock.
- Dependencies: none added. In the sidecar only a tool description changes.
