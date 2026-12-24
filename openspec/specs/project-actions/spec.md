# project-actions Specification

## Purpose

Defines the actions of a project: the shell commands that the user saves for it, how they run in the folder of a session, how they prepare a new worktree, and the CodeGraph action that the app can fill in.

## Requirements

### Requirement: The user manages the actions of a project
The app SHALL let the user add, edit and delete actions of a project. An action SHALL have a name, a shell command of one or more lines, and the choice to run automatically when a worktree is created. The app MUST NOT save an action without a name or without a command. Deleting an action SHALL offer Undo. The settings of a project SHALL list its actions and offer the same, also for a closed project.

#### Scenario: Add an action
- **WHEN** the user chooses "Add action", enters the name "Dev server" and a command, and saves
- **THEN** the actions of the project hold "Dev server"
- **AND** the actions of other projects do not change

#### Scenario: Command is missing
- **WHEN** the user enters a name and no command
- **THEN** the action cannot be saved

#### Scenario: Action deleted
- **WHEN** the user deletes an action and chooses Undo
- **THEN** the action is back with its name, its command and its choice for new worktrees

#### Scenario: Saving fails
- **WHEN** an action cannot be saved
- **THEN** the app shows the reason and keeps what the user entered

### Requirement: The title line offers the actions
The title line above the centre SHALL offer the actions of the selected project: a button that runs one action, and a menu that lists all actions with a way to run and to edit each, and "Add action". The button SHALL run the action that the user last ran in the project, else the first one that does not run automatically in new worktrees, else the first one. A project without actions SHALL have only "Add action" there. The actions SHALL be usable with the keyboard.

#### Scenario: No actions
- **WHEN** the selected project has no actions
- **THEN** the title line offers "Add action"

#### Scenario: First use
- **WHEN** a project has the action "Worktree setup", which runs automatically, and the action "Dev server", and the user has not run any
- **THEN** the button runs "Dev server"

#### Scenario: Last used action
- **WHEN** the user runs "Tests" from the menu
- **THEN** the button runs "Tests" from then on

#### Scenario: Folder is missing
- **WHEN** the folder in which the action would run no longer exists
- **THEN** the actions cannot be run

### Requirement: An action runs in a terminal of the folder on view
Running an action SHALL start its command in a new terminal of the folder on view: the worktree of the session, else the project folder. The app SHALL show that terminal, and its tab SHALL have the name of the action. The command SHALL find the programs that the user's login shell finds, and the path of the project folder in `HERDSMAN_PROJECT_ROOT`. After the command has ended, its output SHALL stay visible and the terminal SHALL offer a shell in the same folder until the user closes it.

#### Scenario: Session in a worktree
- **WHEN** the session on view works in a worktree and the user runs "Dev server"
- **THEN** the side panel opens and shows a terminal named "Dev server" that runs in that worktree

#### Scenario: New session chat
- **WHEN** no session is on view and the user runs an action
- **THEN** it runs in the project folder

#### Scenario: Command ends
- **WHEN** the command of an action ends or the user stops it with Ctrl+C
- **THEN** its output is still there, and the user can type another command in the same terminal

#### Scenario: Action is running already
- **WHEN** the user runs an action whose command still runs in the folder on view
- **THEN** the app shows that terminal and does not start the command a second time

#### Scenario: Same action in two worktrees
- **WHEN** "Dev server" runs in one worktree and the user runs it in a session of another worktree
- **THEN** it starts in the second worktree, and the first one keeps running

#### Scenario: Action cannot start
- **WHEN** the terminal cannot be started
- **THEN** the app shows the reason

### Requirement: The tab of an action tells its result
The tab of an action's terminal SHALL tell, also to assistive technology, whether the command is running or has failed. A command that the user stopped with Ctrl+C has not failed. The app SHALL know this again after a restart.

#### Scenario: Running
- **WHEN** the command of an action is running
- **THEN** its tab says so

#### Scenario: Failed
- **WHEN** the command of an action ends with an error
- **THEN** its tab says that it failed

#### Scenario: Stopped by the user
- **WHEN** the user stops "Dev server" with Ctrl+C
- **THEN** its tab says neither that it is running nor that it failed

#### Scenario: App restarted
- **WHEN** the app was closed while a command was running, and the command failed in the meantime
- **THEN** its tab says that it failed after the next start

### Requirement: Actions prepare a new worktree
When the app creates a worktree, for the user, for an agent or for a worker, it SHALL run every action of the project that is set to run automatically, each in its own terminal of that worktree. A session that starts in an existing worktree or in the project folder SHALL NOT run them. They MUST NOT delay the first message of a session that the user or an agent starts.

#### Scenario: New worktree
- **WHEN** a project has two actions that run automatically, and the user starts a session on a new branch
- **THEN** both run in the new worktree at the same time, each in its own terminal
- **AND** the agent works on the message without waiting for them

#### Scenario: Existing branch
- **WHEN** the user starts a session on a branch that exists and has no worktree
- **THEN** the actions run in the worktree that the app creates for it

#### Scenario: Existing worktree
- **WHEN** the user starts a session in a worktree that exists
- **THEN** no action runs

#### Scenario: Last session closed during the setup
- **WHEN** an automatic action is still running and the user closes the last session of the worktree
- **THEN** the app names its terminal among those that end, and ends it when the user confirms, also when the worktree is deleted

### Requirement: A failed setup is reported
When an action that ran automatically fails or cannot start, the app SHALL say which action failed in which branch, and SHALL offer to show its terminal when there is one. The session and the worktree SHALL stay.

#### Scenario: Command fails
- **WHEN** "Worktree setup" ends with exit code 7 in the worktree of feature/login
- **THEN** the app says that "Worktree setup" failed in feature/login with exit code 7
- **AND** choosing to show it opens a session of that worktree with the terminal of the action

#### Scenario: Setup stopped by the user
- **WHEN** the user stops an automatic action with Ctrl+C
- **THEN** the app does not report a failure

#### Scenario: Action started by hand
- **WHEN** an action that the user ran by hand fails
- **THEN** only its tab says so

### Requirement: Workers wait for the setup
A worker SHALL get its task only after every automatic action of its worktree has ended successfully. When one fails, cannot start or is closed before its end, the worker SHALL fail, and its coordinator SHALL learn which action was the reason.

#### Scenario: Setup succeeds
- **WHEN** an agent starts a worker in a project with automatic actions
- **THEN** the worker gets its task after all of them have ended

#### Scenario: Setup fails
- **WHEN** "Worktree setup" fails in the worktree of a worker
- **THEN** the worker is reported as failed, and the reason names "Worktree setup"

#### Scenario: No automatic actions
- **WHEN** the project has no action that runs automatically
- **THEN** the worker gets its task as soon as its agent has started

#### Scenario: User closes the worker during the setup
- **WHEN** the user closes the session of a worker while an automatic action is running
- **THEN** the worker does not get its task

### Requirement: The app can fill in an action for the CodeGraph index
While the user adds an action, the app SHALL offer to fill in the action "CodeGraph index", which is set to run automatically in new worktrees, unless the project has an action with that command. The user SHALL be able to change it before saving. The app MUST NOT add this action or build an index on its own.

#### Scenario: Fill in the action
- **WHEN** the user chooses "Add action", lets the app fill in "CodeGraph index" and saves
- **THEN** the project has the action, and it runs in the next new worktree

#### Scenario: Action exists
- **WHEN** the project has the action and the user chooses "Add action"
- **THEN** the app does not offer to fill it in

#### Scenario: Project without the action
- **WHEN** a project does not have the action and the user starts a session on a new branch
- **THEN** no index is built in the new worktree

### Requirement: The CodeGraph action builds or refreshes the index
The action "CodeGraph index" SHALL build the index of a folder that has none and refresh the index of a folder that has one. It MUST NOT add files of the index to the Git status.

#### Scenario: New worktree
- **WHEN** a project has the action and the user starts a session on a new branch
- **THEN** the index of the new worktree is built, and Git reports no change because of it

#### Scenario: Index exists
- **WHEN** the user runs the action in a folder that has an index
- **THEN** the index is refreshed

#### Scenario: CLI is not installed
- **WHEN** the CodeGraph CLI is not installed and the action runs
- **THEN** the action fails, and its terminal shows the reason
