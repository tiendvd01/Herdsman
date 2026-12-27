# Spec Delta

## MODIFIED Requirements

### Requirement: The title line offers the actions
Unless the details have them, the title line above the centre SHALL offer the actions of the selected project: a button that runs one action, and a menu that lists all actions with a way to run and to edit each, and "Add action". The button SHALL run the action that the user last ran in the project, else the first one that does not run automatically in new worktrees, else the first one. For a project without actions, the title line SHALL offer nothing: the thread details offer to add the first one. The actions SHALL be usable with the keyboard.

#### Scenario: No actions
- **WHEN** the selected project has no actions
- **THEN** the title line has no button for actions, and "+" beside "Actions" in the thread details adds one

#### Scenario: First use
- **WHEN** a project has the action "Worktree setup", which runs automatically, and the action "Dev server", and the user has not run any
- **THEN** the button runs "Dev server"

#### Scenario: Last used action
- **WHEN** the user runs "Tests" from the menu
- **THEN** the button runs "Tests" from then on

#### Scenario: Folder is missing
- **WHEN** the folder in which the action would run no longer exists
- **THEN** the actions cannot be run

#### Scenario: Details beside the session
- **WHEN** the details lie beside the session, and the user runs "Tests" there and then hides the details
- **THEN** the title line, which had no button for actions until then, has one that runs "Tests"
