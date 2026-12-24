# Design

## Context

See proposal.md for the motivation. What shapes the approach today:

- `worktree_postscript.rs` runs one command per project with `/bin/sh -c`, as a child of the app and without a terminal. It stores status and output in `worktree_postscripts`. When the app quits, the run is lost.
- `project_codegraph.rs` runs the CLI in an `hc` terminal of its own and reads the result from the exit code of that terminal. It indexes each new worktree of every project, without a setting.
- `create_session` starts both after it has made a worktree. `orchestration::launch` waits for the postscript, not for the index.
- Terminals of a folder are `hc` terminals with labels. The side panel lists only live ones, because `hc attach` refuses a finished terminal.
- `watch_hc` keeps `AppState.terminals` up to date and emits `terminals:changed` when the labels of a terminal change.

## Goals / Non-Goals

**Goals:**

- One way to store and run a command of a project, on demand and in a new worktree.
- The state of a setup can be read per worktree and action, so that later worktree flows can show the progress of a setup or wait for it.

**Non-Goals:**

- The worktree flows themselves (a choice for a new worktree, names for branches, fetch, cleanup).
- Progress of a setup inside the chat.

## Decisions

### Actions are rows of one table

`project_actions(id, project_id, name, command, on_worktree_create, created_at)`, deleted with the project and listed in the order in which they were added. Commands of the API: `project_action_list`, `project_action_save` (adds without an ID, else updates), `project_action_delete`, and `project_action_run`, which takes the project, the session if there is one, and the action, and returns the terminal.

T3 Code keeps its scripts as JSON in the project settings. A table fits the store here, and `ON DELETE CASCADE` cleans up.

### An action is a terminal of the folder that ends in a shell

`project_action_run` starts an `hc` terminal with the labels of a folder terminal, so that the side panel, closing a session, the process list and Neovim's exclusion work without changes. Its extra labels are `herdsman.action` (ID), `herdsman.action_name`, and `herdsman.setup=1` when it runs for a new worktree. The program is a small fixed wrapper, which gets the command as an argument and never as part of its own text:

```sh
trap : INT
/bin/sh -c "$2"
code=$?
"$1" label "$HC_TERMINAL_ID" "herdsman.exit=$code" >/dev/null 2>&1
exec "${SHELL:-/bin/sh}" -l
```

- The shell at the end keeps the output on screen and the terminal usable, like T3 Code, which types the command into a shell. A terminal that ends with its command could not be shown, because `hc attach` refuses it.
- `trap` keeps the wrapper alive when the user stops a server with Ctrl+C.
- `/bin/sh` runs the command, as it ran the postscript, so that a command does not depend on the shell of the user.
- `hc` starts programs with the environment of its server, so `PATH` and `HERDSMAN_PROJECT_ROOT` are passed with `/usr/bin/env`, as for Neovim.

This was tried with the installed `hc`: the label arrives for exit code 7 and for Ctrl+C (130), as an event of the type `labels`, and the shell takes over in both cases.

Typing the command into an interactive shell was the alternative. It needs markers in the output to find the end of the command, and it depends on the shell of the user.

### The result lives in the terminal, not in the database

The state of a run follows from its terminal: live without `herdsman.exit` is running, `0` is success, and any other value, or a terminal that is gone without a value, is a failure. So a setup survives a restart of the app, and `worktree_postscripts` and `interrupt_unfinished` go away. "Is running already" and the marks on the tabs use the same rule, in the backend and in one helper of the frontend.

A finished run keeps its tab until the user closes it, also when the action runs again. Its shell could be in use by then.

### Every automatic action runs, at the same time

`create_session` starts all actions with `on_worktree_create` where it starts the postscript and the index today, under the same lifecycle lock. T3 Code allows one such script per project. Here the setup of a project and the index already run beside each other today, and separate actions keep that. Commands that depend on each other belong in one action.

### Workers wait for all automatic actions, sessions of the user for none

`wait_ready` keeps its place in `orchestration::launch`. It lists the terminals of the worktree each second and compares them with the automatic actions of the project. The first failed or missing one fails the worker with the name of the action.

Compared with today, a worker in a project with the CodeGraph action waits for the index too, and fails when it fails. In return the index is complete when the worker starts. An option per action would avoid this, but adds a choice to the dialog that only matters for workers. The user can turn off the automatic run instead.

### The CodeGraph index is a plain command

The action runs `codegraph init --yes --local-only && codegraph sync`. With CLI 1.6.4, `init` builds a missing index and succeeds without work on an existing one, `sync` refreshes it, and `--local-only` makes the index ignore itself in Git. That replaces the app's own handling of `.git/info/exclude`. The statistics of the old dialog are what `codegraph status` prints.

"Add action" has a button that fills in the name, this command and the automatic run. It needs no backend: the button is hidden when an action of the project has the same command, and a missing CLI shows in the terminal. Adding the action to projects without being asked was the alternative. It needs checks of the CLI and the repository, and a step for the projects that exist.

`project_codegraph.rs` is deleted. The list of integrations in the settings finds the CLI like the other tools.

### Failures come from the event loop

When `watch_hc` sees a terminal with `herdsman.setup` get an exit code for the first time that is neither 0 nor 130 (Ctrl+C), it emits `setup:failed` with the project, the folder, the name and the code. A setup that cannot start emits the same event with the reason. The frontend finds the session by its folder, names its branch, and offers "Show terminal".

### The UI follows T3 Code with the parts of this app

- `ProjectActions` in the title line of `SessionPane`: a split button, or "Add action" when there is none. Automatic actions have a wrench, the others a play mark, instead of an icon that the user picks.
- `ActionDialog` for adding and editing: name, the shell editor of the postscript dialog, a checkbox "Run automatically in new worktrees", and "Delete" when editing.
- The project settings replace the sections "CodeGraph Index" and "Worktree Postscript" with "Actions", using the same dialog.
- The selected terminal of each folder moves from the terminal panel to `useUiStore`, so that running an action and "Show terminal" can select a tab. The store also keeps the last used action of each project.
- One helper names a terminal: the name that the user gave it, else the name of its action, else "Terminal N". The panel and the dialog for closing a session use it.

## Risks / Trade-offs

- [A worker starts later in a large repository, because it waits for the index] → Only in projects with the CodeGraph action. The user can turn off its automatic run.
- [New worktrees have no index until the user has added the action to the project] → "Add action" fills it in with one click.
- [The label with the exit code is lost, for example when `hc` restarts at that moment] → The action looks as if it were running. Closing its tab ends that, and a worker that waits for it then fails with a reason.
- [A command that asks a question waits in its terminal, where the postscript had no input] → The tab shows that it is running, and the user can answer there.
- [Closing the last session of a worktree ends a setup that ran on before] → The dialog already lists the terminals that end.
- [An older CodeGraph CLI does not know `--local-only`] → The action fails with the message of the CLI in its terminal, and the user can edit the command.
- [Change `worker-visibility-and-control` also touches `orchestration.rs`] → This change replaces one call there, so the conflict is small.

## Migration Plan

`0020_project_actions.sql` creates the new table and drops the two old ones. No data is carried over: saved postscripts and the output of old runs are deleted. An older version of the app cannot use the database afterwards.
