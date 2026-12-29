# session-status Specification

## Purpose

Defines how the app tells the user whether the agent of a session is working or waiting for them, so that the message box, the conversation and the status bar agree.

## Requirements

### Requirement: Waiting for a background task is not working
When the turn of an agent is over and only commands that it started in the background go on, the app SHALL say that the session waits, and not that it works: in the conversation, in the session list, in the message box, in the status bar and on the tab of the project. It SHALL count the time of the wait from the end of the turn, and the time of the next turn from the start of that turn. A command that runs within a turn is part of the work. After these words the conversation SHALL name each command that runs in the background, and choosing one SHALL show it in the side panel. When the app does not say that the session waits, but such a command goes on, the conversation SHALL name it on a line of its own.

#### Scenario: Build in the background
- **WHEN** the agent starts a build in the background and ends its turn
- **THEN** the conversation says "Waiting" with the time since the end of the turn, and does not say "Working"

#### Scenario: Two commands
- **WHEN** the agent has ended its turn while `pnpm dev` and `pnpm build` go on
- **THEN** both names stand after "Waiting", and each goes when its command ends

#### Scenario: Command that Codex leaves behind
- **WHEN** Codex has ended its turn and a command that it started goes on
- **THEN** the conversation says "In background" with the name of the command

#### Scenario: Command ends
- **WHEN** the command ends and the agent goes on by itself
- **THEN** the conversation says "Working" and counts from the start of this turn

#### Scenario: Message during the wait
- **WHEN** the user sends a message while the agent only waits for a background command
- **THEN** the message starts a turn right away, as the empty message box says

### Requirement: The message box says when the agent waits for the user
While a session waits for the user to answer a request, its empty message box SHALL say that the agent is waiting for an answer and that a new message will be queued. While the message box takes the answer to a question itself, it SHALL invite the user to type an answer instead. While the agent works and nothing waits for the user, it SHALL say that the agent is working and that a new message will steer it, or be queued when the turn cannot take one.

#### Scenario: Waiting for approval
- **WHEN** the agent waits for the user to approve an action
- **THEN** the empty message box says that the agent is waiting for the user's answer and that a message will be queued
- **AND** it does not say that the agent is working

#### Scenario: Request of a subagent after the turn
- **WHEN** the turn is over, a subagent in the background asks for approval, and the user answers
- **THEN** the app does not say that the agent works, and a new message starts a turn right away

#### Scenario: Working
- **WHEN** the agent works and nothing waits for the user
- **THEN** the empty message box says that the agent is working and that a message will steer it

#### Scenario: Question at the message box
- **WHEN** a question of the agent is open at the message box
- **THEN** the empty message box invites the user to type an answer, and does not say that a message will be queued

### Requirement: A step that waits for approval says so
The system SHALL label a conversation step whose action waits for the user's approval as waiting for input. It MUST NOT label that step as having an unknown status while the session is connected.

#### Scenario: File edit waits for approval
- **WHEN** the agent asks to edit a file and the request is pending
- **THEN** the edit step reads "Waiting for input"

#### Scenario: Request answered
- **WHEN** the user allows the request and the edit finishes
- **THEN** the step shows the result of the edit

### Requirement: The status bar counts running and waiting sessions apart
The status bar SHALL count the sessions whose agent is working apart from the sessions that wait for the user and from those that only wait for a background task.

#### Scenario: One working, one waiting
- **WHEN** one session is working and another waits for approval
- **THEN** the status bar says that one session is running and one is waiting

#### Scenario: Only waiting
- **WHEN** one session waits for approval and no session is working
- **THEN** the status bar says that one session is waiting and does not say that a session is running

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

### Requirement: The app icon counts what waits for the user
The icon of the app in the Dock SHALL show how many sessions and side chats of all projects wait for the user, how many sessions have finished or failed since the user last viewed them, without workers whose coordinator session is in the list, and how many pull requests and issues are unread, as one number. It SHALL show no number when there is none of these.

#### Scenario: Agents need the user
- **WHEN** one session waits for approval, another one has a result that the user has not seen, and one pull request is unread
- **THEN** the icon shows the number 3

#### Scenario: Everything seen
- **WHEN** the user has answered the request, viewed the result and read the pull request
- **THEN** the icon shows no number
