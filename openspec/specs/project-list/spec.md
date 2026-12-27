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

### Requirement: Closing a project stops its agents
Closing a project SHALL stop every agent that runs in it, also of its side chats and workers and also one that waits for the next message. Its sessions SHALL stay in the list, and its terminals SHALL keep running. When any agent runs, the app SHALL ask first and say how many there are, and when the user cancels, nothing SHALL change. No agent SHALL start in a closed project because one of its workers was stopped.

#### Scenario: Agents running
- **WHEN** the user closes the tab of a project in which one agent works and another one is idle
- **THEN** the app says that two agents still run and will be stopped, and asks whether to close the project
- **AND** both agents end and the project leaves the title bar when the user confirms

#### Scenario: Cancelled
- **WHEN** the user cancels that question
- **THEN** the agents keep running and the project stays in the title bar

#### Scenario: No agent runs
- **WHEN** the user closes the tab of a project in which every agent sleeps or has ended
- **THEN** the project closes without a question

#### Scenario: Sleeping coordinator
- **WHEN** the user closes a project in which a worker runs and its coordinator sleeps
- **THEN** the worker ends and the coordinator does not wake

### Requirement: Closing a project from the title bar can be undone
After a project is closed from the title bar, the app SHALL show a message that names the project and offers to undo the close. Undo SHALL NOT start the agents that were stopped. The message SHALL stay for 10 seconds, and SHALL NOT close while the pointer is over it or focus is in it.

#### Scenario: Project closed
- **WHEN** the user closes the tab of a project
- **THEN** the project leaves the title bar and is listed under Closed projects
- **AND** a message says that it is closed and offers Undo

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
The confirmation shown before closing a project from Settings SHALL say that the project can be reopened from Closed projects and, when agents run in it, how many there are and that they will be stopped.

#### Scenario: Agents running
- **WHEN** the user closes a project from Settings while one agent waits for approval in it
- **THEN** the confirmation says that one agent will be stopped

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
