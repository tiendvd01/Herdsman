# project-list Specification

## Purpose

Defines how the user closes and reopens projects, what the app says about agents in a project being closed, and how the list of closed projects is named.

## Requirements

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
