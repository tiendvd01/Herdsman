# session-status Specification

## Purpose

Defines how the app tells the user whether the agent of a session is working or waiting for them, so that the message box, the conversation and the status bar agree.

## Requirements

### Requirement: The message box says when the agent waits for the user
While a session waits for the user to answer a request, its empty message box SHALL say that the agent is waiting for an answer and that a new message will be queued. While the agent works and nothing waits for the user, it SHALL say that the agent is working and that a new message will be queued.

#### Scenario: Waiting for approval
- **WHEN** the agent waits for the user to approve an action
- **THEN** the empty message box says that the agent is waiting for the user's answer and that a message will be queued
- **AND** it does not say that the agent is working

#### Scenario: Working
- **WHEN** the agent works and nothing waits for the user
- **THEN** the empty message box says that the agent is working and that a message will be queued

### Requirement: A step that waits for approval says so
The system SHALL label a conversation step whose action waits for the user's approval as waiting for input. It MUST NOT label that step as having an unknown status while the session is connected.

#### Scenario: File edit waits for approval
- **WHEN** the agent asks to edit a file and the request is pending
- **THEN** the edit step reads "Waiting for input"

#### Scenario: Request answered
- **WHEN** the user allows the request and the edit finishes
- **THEN** the step shows the result of the edit

### Requirement: The status bar counts running and waiting sessions apart
The status bar SHALL count the sessions whose agent is working apart from the sessions that wait for the user.

#### Scenario: One working, one waiting
- **WHEN** one session is working and another waits for approval
- **THEN** the status bar says that one session is running and one is waiting

#### Scenario: Only waiting
- **WHEN** one session waits for approval and no session is working
- **THEN** the status bar says that one session is waiting and does not say that a session is running
