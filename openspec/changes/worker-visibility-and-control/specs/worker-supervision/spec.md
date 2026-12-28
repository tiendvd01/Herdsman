# Spec Delta

## Purpose

Lets the user see and control the workers a session has delegated work to, without leaving that session. Covers status, approvals, stopping, follow-up messages and moving between a coordinator session and its workers.

## ADDED Requirements

### Requirement: The thread details list the active workers
The system SHALL list every active worker in the thread details of its coordinator session, and MUST NOT list them above the message box, also while the details are hidden. Each entry SHALL show the worker's title, engine, state, elapsed time and latest progress note, and the model it runs on once the system knows it.

#### Scenario: Two workers are running
- **WHEN** the user views the thread details of a coordinator session that has two running workers
- **THEN** both workers are listed with their title, engine, model, state and latest progress note
- **AND** the elapsed time of each one keeps counting while the user watches

#### Scenario: Model is not known yet
- **WHEN** a worker's agent has not reported which model it uses
- **THEN** the worker is listed without a model

#### Scenario: Worker is still being set up
- **WHEN** a worker's worktree is being prepared and it has not started
- **THEN** the worker is listed as setting up, without an elapsed time

#### Scenario: Worker finishes
- **WHEN** a worker reports its result, fails or is stopped
- **THEN** it leaves the list of active workers
- **AND** its outcome stays available in the task summary and in the conversation

#### Scenario: Session has no workers
- **WHEN** the user views a session that never started a worker
- **THEN** no worker list is shown

### Requirement: Workers that need the user stand out
The system SHALL visually distinguish an active worker that waits for the user or has lost its connection from one that is progressing on its own.

#### Scenario: Worker waits for approval
- **WHEN** a worker is blocked on an approval or a question
- **THEN** its entry is marked as needing attention, in text as well as color

#### Scenario: Worker is disconnected
- **WHEN** the system can no longer reach a worker's agent
- **THEN** its entry is marked as disconnected

#### Scenario: Worker stopped working without a report
- **WHEN** a worker ends its turn without reporting an outcome
- **THEN** its entry says that its report is still awaited

### Requirement: Worker requests are answered in the coordinator session
The system SHALL show each pending approval and question of an active worker in its coordinator session, with the same details as in the worker session, and SHALL let the user answer it there. Each request SHALL name the worker it belongs to.

#### Scenario: Request appears
- **WHEN** a worker asks for approval while the user views the coordinator session
- **THEN** the request appears there within 5 seconds with the worker's title and the command, diff or input to review

#### Scenario: User allows a request
- **WHEN** the user allows a worker's request in the coordinator session
- **THEN** that worker continues
- **AND** the request disappears from both the coordinator session and the worker session

#### Scenario: User answers a question
- **WHEN** a worker asks the user a question and the user submits answers in the coordinator session
- **THEN** the answers are delivered to that worker only

#### Scenario: Both workers ask at the same time
- **WHEN** two workers each have a pending request
- **THEN** both requests are shown and each answer reaches the worker that asked

#### Scenario: Request was already answered elsewhere
- **WHEN** the user answers a request that was already answered in the worker session
- **THEN** the system says that the request is no longer pending and changes nothing

### Requirement: Only the user can answer worker requests
The system MUST NOT disclose a worker's pending requests to the coordinator agent, and MUST NOT give any agent a way to answer them.

#### Scenario: Coordinator agent lists its workers
- **WHEN** the coordinator agent asks for the status of its workers while one is waiting for approval
- **THEN** it learns that the worker is blocked
- **AND** it does not receive the content of the request

### Requirement: User can stop a worker
The system SHALL let the user stop an active worker from the coordinator session after confirming. Stopping SHALL end the worker's agent and the background tasks it started, keep its worktree, branch and uncommitted files, and free its slot.

#### Scenario: Stop a running worker
- **WHEN** the user confirms stopping a running worker
- **THEN** the worker's agent ends and the worker is shown as stopped, not as failed
- **AND** the files in its worktree are unchanged

#### Scenario: Slot is freed
- **WHEN** a coordinator has two active workers and the user stops one
- **THEN** the coordinator can start another worker

#### Scenario: Stop a disconnected worker
- **WHEN** the user stops a disconnected worker whose agent is confirmed to be gone
- **THEN** the worker is shown as stopped and its slot is freed

#### Scenario: Stop cannot be confirmed
- **WHEN** the system cannot confirm that the worker's agent ended
- **THEN** it shows the reason and the worker is not shown as stopped

#### Scenario: Worker reports while being stopped
- **WHEN** a worker reports its outcome before the stop takes effect
- **THEN** the reported outcome is kept

#### Scenario: Coordinator agent checks a stopped worker
- **WHEN** the coordinator agent asks for the status of a worker that the user stopped
- **THEN** it learns that the user stopped the worker, and does not keep waiting for it

### Requirement: User can send a follow-up to a worker
The system SHALL let the user send a text message to an active worker from the coordinator session. A message sent while the worker is busy SHALL be delivered after its current turn.

#### Scenario: Worker is busy
- **WHEN** the user sends a message to a worker in the middle of a turn
- **THEN** the message is queued and the worker receives it when that turn ends

#### Scenario: Worker is waiting without a report
- **WHEN** the user sends a message to a worker whose report is still awaited
- **THEN** the worker receives the message right away and continues

#### Scenario: Message cannot be delivered
- **WHEN** sending fails
- **THEN** the system shows the reason and keeps the typed text
- **AND** sending again does not deliver the message twice

### Requirement: User can move between a worker and its coordinator
The system SHALL show the coordinator session of a worker before the title of the worker, where choosing it opens that session.

#### Scenario: Return to the coordinator
- **WHEN** the user opens a worker from the coordinator session and then chooses to go back
- **THEN** the coordinator session is shown, also when it works in another folder

#### Scenario: Worker opened from elsewhere
- **WHEN** the user opens a worker session from the sidebar, the history or a notification
- **THEN** the same way back to its coordinator is available

#### Scenario: Little room
- **WHEN** the title line has no room for both titles
- **THEN** the title of the coordinator gives way first

#### Scenario: Ordinary session
- **WHEN** the user views a session that is not a worker, or whose coordinator was deleted
- **THEN** no link to a coordinator is shown
