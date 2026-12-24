# Proposal

## Why

Worktree Postscript and CodeGraph Index are two special features for the same need: run a command in the folder of a project. Each has its own dialog, storage and way to run, the postscript runs where nobody can see it, and neither can hold another command such as a dev server. T3 Code has one concept for all of this, a project action. The planned worktree flows need that concept first, because they prepare each new worktree with the commands of the project.

## What Changes

- A project has **actions**: a name and a shell command. The user adds, edits, runs and deletes them.
- The title line of a session offers the actions as in T3 Code: a button that runs the last used action, a menu with all actions, and "Add action". The project settings list them too.
- An action runs in a terminal of the folder on view: the worktree of the session, else the project folder. The terminal has the name of the action and stays open with a shell after the command ends.
- An action can **run automatically when a worktree is created**. Several actions can do so, each in its own terminal.
- A worker waits for these actions before it gets its task. Sessions of the user start at once, as today.
- **BREAKING**: "Worktree Postscript" is gone. Saved postscripts are deleted and not carried over. The user adds an action instead.
- **BREAKING**: "CodeGraph Index" is gone, with its dialog, its statistics and "Add to local Git exclude", and the app no longer indexes new worktrees on its own. "Add action" can fill in an action that builds or refreshes the index.

Not in this change, although T3 Code has it: icons and shortcuts per action, a preview URL, actions that run or stop when a thread settles, import from a file in the repository, actions for all projects, and an option to hold the agent of a user's session until the setup is done.

## Capabilities

### New Capabilities

- `project-actions`: the commands of a project: how the user manages and runs them, which ones prepare a new worktree, what happens when one fails, and the one for CodeGraph that the app can fill in.

### Modified Capabilities

- `project-bar`: the menu of a project tab no longer offers the CodeGraph index and the worktree postscript.
- `session-view`: the menu of a session no longer offers the CodeGraph index of its worktree.

## Impact

- Database: `project_actions` is added, `project_postscripts` and `worktree_postscripts` are dropped with their content.
- Backend: `worktree_postscript.rs` and most of `project_codegraph.rs` are replaced by one module for actions. Session creation, closing a session, worker launch, the `hc` event loop and the process list change where they used them.
- API: six commands for postscripts and CodeGraph are replaced by four for actions.
- Frontend: the title line, the terminal panel, the project settings, the menus of project tabs and sessions, and the browser mock.
- Dependencies: none added. The sidecar does not change.
