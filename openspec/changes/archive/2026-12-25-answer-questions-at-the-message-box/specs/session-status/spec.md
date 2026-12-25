# Spec Delta

## MODIFIED Requirements

### Requirement: The message box says when the agent waits for the user
While a session waits for the user to answer a request, its empty message box SHALL say that the agent is waiting for an answer and that a new message will be queued. While the message box takes the answer to a question itself, it SHALL invite the user to type an answer instead. While the agent works and nothing waits for the user, it SHALL say that the agent is working and that a new message will be queued.

#### Scenario: Waiting for approval
- **WHEN** the agent waits for the user to approve an action
- **THEN** the empty message box says that the agent is waiting for the user's answer and that a message will be queued
- **AND** it does not say that the agent is working

#### Scenario: Working
- **WHEN** the agent works and nothing waits for the user
- **THEN** the empty message box says that the agent is working and that a message will be queued

#### Scenario: Question at the message box
- **WHEN** a question of the agent is open at the message box
- **THEN** the empty message box invites the user to type an answer, and does not say that a message will be queued

## ADDED Requirements

### Requirement: A question is called a question
When the agent of a session that is not on view asks the user something, a notification SHALL say that the agent has a question, also when the agent goes on working. A label that covers questions and approvals SHALL NOT call a question an approval.

#### Scenario: Question
- **WHEN** the agent of a session that is not on view asks a question and waits
- **THEN** the notification says that the agent has a question

#### Scenario: Question of an agent that goes on
- **WHEN** Codex asks a question in a session that is not on view and goes on working
- **THEN** one notification says that the agent has a question

#### Scenario: Approval
- **WHEN** the agent of a session that is not on view asks to run a command
- **THEN** the notification says that the agent needs the user's input, and does not speak of a question

#### Scenario: Session list
- **WHEN** a screen reader reads the row of a session whose agent asks a question
- **THEN** it says that the session waits for the user, and does not speak of an approval
