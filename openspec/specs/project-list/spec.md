# project-list Specification

## Purpose

Defines the list of saved projects and how a project is opened from it, how the user closes and reopens projects, what the app says about agents in a project being closed, and how the list of closed projects is named.

## Requirements

### Requirement: Projects lists every saved project
Choosing "Projects" in the navigation rail SHALL list the open and the closed projects with their names and folders, the open ones first and in the order of their tabs. The user SHALL be able to search the list by name and folder and to add a project from it. The list SHALL say when the folder of a project no longer exists, and SHALL work without a network.

#### Scenario: While a session is on view
- **WHEN** a session is on view and the user chooses "Projects"
- **THEN** the list takes its place and no project is opened or closed

#### Scenario: Search by folder
- **WHEN** the user searches for a part of the path of one project
- **THEN** only that project is listed

### Requirement: A project opens from the list as a tab
Choosing a project in the list SHALL show that project, and SHALL give it a tab in the title bar when it has none.

#### Scenario: Closed project
- **WHEN** the user chooses a closed project in the list
- **THEN** it has a tab again, which is the selected one
- **AND** the app shows what was last on view in that project

#### Scenario: Open project
- **WHEN** the user chooses a project that has a tab
- **THEN** that tab is the selected one and no other tab is added

#### Scenario: Opening fails
- **WHEN** the project cannot be opened
- **THEN** a message with the reason is shown and the list stays on view

### Requirement: The list shows the picture of each project
The list SHALL show the favicon or logo in the folder of a project: a file with a usual name, or else the icon that its HTML page or root route links to. A project that has none SHALL show the letter of its tab. Only picture files inside that folder SHALL be shown.

#### Scenario: Logo that the page links to
- **WHEN** `frontend/index.html` of a project names `/logo.png` as its icon and `frontend/public/logo.png` exists
- **THEN** the list shows that logo for the project

#### Scenario: No picture
- **WHEN** the folder of a project has no favicon or logo
- **THEN** the list shows the first letter of its name in the color of the project

### Requirement: Closing a project from the title bar can be undone
Closing a project from the title bar SHALL take effect at once and SHALL then show a message that names the project, says how many of its agents keep running when any do, and offers to undo the close. The message SHALL stay for 10 seconds, and SHALL NOT close while the pointer is over it or focus is in it.

#### Scenario: Agents running
- **WHEN** the user closes the tab of a project while two agents are working in that project
- **THEN** the project leaves the title bar and is listed under Closed projects
- **AND** a message says that two agents keep running and offers Undo

#### Scenario: Selected project closed
- **WHEN** the user closes the project that is selected and other projects are open
- **THEN** the project beside it is selected

#### Scenario: Undo
- **WHEN** the user chooses Undo in that message
- **THEN** the project is back in the title bar

#### Scenario: Reaching Undo
- **WHEN** the user moves the pointer or focus onto the message
- **THEN** it stays until they leave it, and then for another 10 seconds

### Requirement: Closing a project from Settings says what happens to its agents
The confirmation shown before closing a project from Settings SHALL say that the project can be reopened from Closed projects and, when agents are working or waiting in it, how many there are and that they keep running.

#### Scenario: Agents running
- **WHEN** the user closes a project from Settings while one agent waits for approval in it
- **THEN** the confirmation says that one agent keeps running

### Requirement: A failed close is reported
The system SHALL show the reason when a project cannot be closed.

#### Scenario: Close fails
- **WHEN** closing the project fails
- **THEN** a message with the reason is shown and the project stays in the title bar

### Requirement: Closed projects have one name
Every place that lists or mentions the projects the user closed SHALL call them "Closed projects".

#### Scenario: Reopen a project
- **WHEN** the user opens the list of projects to reopen, from the title bar or from the Projects dialog
- **THEN** the list is titled "Closed projects"
