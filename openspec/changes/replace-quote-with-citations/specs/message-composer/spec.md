## MODIFIED Requirements

### Requirement: A message sent while the agent works steers it
While a turn that can take a message runs, the main button SHALL be "Steer" whenever the message box holds text or citations, Enter SHALL do the same, and the running turn SHALL get the message. A "Queue" button and Cmd/Ctrl+Enter SHALL send the message after the turn instead. A command, a skill of Codex, and a message for a turn that cannot take one SHALL join the queue, and the main button SHALL then read "Queue message". Stop SHALL be a separate button beside them. With neither, the main button SHALL be Stop. While the message box takes the answer to a question, its main button SHALL lead through the questions instead, Enter and Cmd/Ctrl+Enter SHALL do the same as that button, and Stop SHALL stay beside it.

#### Scenario: Text typed while working
- **WHEN** the agent works and the user sends a message with Enter
- **THEN** the running turn gets the message, and the message box is empty at once

#### Scenario: Queue instead
- **WHEN** the agent works and the user presses Cmd/Ctrl+Enter or "Queue"
- **THEN** the message waits in the queue and the agent keeps working

#### Scenario: Turn that cannot take it
- **WHEN** the turn ends before it takes the message, or Claude compacts the conversation
- **THEN** the message joins the queue

#### Scenario: Subagent runs
- **WHEN** Claude waits for a subagent or a command and the user steers
- **THEN** the subagent or the command goes on in the background, and Claude reads the message

#### Scenario: Citations without text while working
- **WHEN** the agent works and the message box holds a citation and no text
- **THEN** a "Steer" button takes the place of Send and a separate Stop button is shown next to it

#### Scenario: Empty box while working
- **WHEN** the agent works and the message box is empty
- **THEN** the main button is Stop

#### Scenario: Question at the message box
- **WHEN** the agent waits for the answers to two questions
- **THEN** the main button reads "Next" on the first question and "Send answers" on the second, with Stop beside it
- **AND** nothing in the message box offers to queue or to steer
