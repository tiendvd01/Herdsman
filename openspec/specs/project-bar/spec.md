# project-bar Specification

## Purpose

Defines the tabs of the open projects in the title bar: which project the app shows, how the user opens, orders and switches projects, and how a project says that its sessions need attention.

## Requirements

### Requirement: Open projects are tabs in the title bar
The title bar SHALL show each open project as a tab with its name, on every screen of the app, and SHALL mark the selected one for sighted users and for assistive technology. Selecting a tab SHALL show the sessions of that project.

#### Scenario: Switch projects
- **WHEN** three projects are open and the user selects the tab of another one
- **THEN** that tab is marked as the selected one
- **AND** the sidebar lists the sessions of that project

#### Scenario: From another screen
- **WHEN** the Pull Requests screen is shown and the user selects a project tab
- **THEN** the app leaves that screen and shows the sessions of that project

#### Scenario: Project folder is missing
- **WHEN** the folder of an open project no longer exists
- **THEN** its tab says so

### Requirement: The selected tab stays in view
When the tabs do not fit in the title bar, they SHALL shrink and then scroll. The selected tab and the "+" button SHALL stay in view, and the title bar SHALL keep a free part with which the user can move the window.

#### Scenario: Ten projects in a small window
- **WHEN** ten projects are open in a window of 960×600
- **THEN** the selected tab and the "+" button are in view
- **AND** every other tab can be reached by scrolling and with the keyboard

### Requirement: The user orders the project tabs
The user SHALL be able to change the order of the tabs by dragging them and with the keyboard. The app SHALL keep the order when it restarts.

#### Scenario: Tab moved
- **WHEN** the user drags the third tab to the first place and restarts the app
- **THEN** that project still has the first tab

### Requirement: A project tab shows that its sessions need attention
The tab of a project SHALL show how many of its sessions wait for the user. When none waits, it SHALL show that a session is working, when none works, that one waits for a background task, and when none does that either, that a session has finished or failed since the user last viewed it. The result of a worker SHALL NOT mark the tab while the session that started it is in the list, because it goes to that session. The tab SHALL say the same in text for assistive technology.

#### Scenario: Session of another project waits
- **WHEN** a session of a project that is not selected asks for approval
- **THEN** the tab of that project shows the number 1
- **AND** assistive technology reads that one session waits for an answer

#### Scenario: One waits and one works
- **WHEN** one session of a project waits for the user and another one works
- **THEN** its tab shows the number of waiting sessions

#### Scenario: Result not seen yet
- **WHEN** a session of another project finishes its turn and no session there works or waits
- **THEN** the tab of that project is marked until the user has viewed the session

#### Scenario: Worker has finished
- **WHEN** the user has viewed the result of a session, and a worker that it started has a result that the user has not viewed
- **THEN** the tab of that project is not marked

### Requirement: A project opens where the user left it
Selecting a project SHALL show the session that was last on view in it, or the new session chat when that was on view. When there is neither, it SHALL show the first session of the list, and the new session chat when the list is empty.

#### Scenario: Back to a project
- **WHEN** the user views the second session of a project, selects another project and then returns
- **THEN** the second session is on view again

#### Scenario: Unsent new session
- **WHEN** the user writes a message for a new session, selects another project before sending it and then returns
- **THEN** the new session chat is on view with that message

#### Scenario: Last session is gone
- **WHEN** the session that was last on view was closed in the meantime
- **THEN** the first session of the list is shown, or the new session chat when the list is empty

### Requirement: Projects are opened from the title bar
A "+" button after the tabs SHALL list the closed projects, let the user search them, and offer to add a folder as a new project. Opening a project there SHALL add its tab and select it.

#### Scenario: Reopen a closed project
- **WHEN** the user chooses "+" and picks a closed project
- **THEN** the project has a tab again and is the selected project

#### Scenario: Add a folder
- **WHEN** the user chooses "+", then "Add project", and picks a folder
- **THEN** the new project has a tab and is the selected project

### Requirement: Project actions are in the menu of its tab
The context menu of a project tab SHALL show the path of the project and offer to rename it and to close it. The menu SHALL also open with the keyboard.

#### Scenario: Rename a project
- **WHEN** the user opens the menu of a tab, chooses "Rename" and enters a new name
- **THEN** the tab shows the new name

### Requirement: Without an open project the app says how to open one
When no project is open, the app SHALL say how to open one and SHALL NOT offer to start a session.

#### Scenario: Last project closed
- **WHEN** the user closes the only open project
- **THEN** the centre says that "+" in the title bar opens a project
- **AND** there is no message box and no "New session" button
