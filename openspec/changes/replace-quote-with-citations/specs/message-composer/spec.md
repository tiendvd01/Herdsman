## MODIFIED Requirements

### Requirement: Queueing is a visible action while the agent works
While the agent works, the message box SHALL offer a "Queue message" button whenever it holds text or citations, with Stop as a separate button beside it. With neither, the main button SHALL be Stop. Enter SHALL keep queueing the message and Cmd/Ctrl+Enter SHALL keep steering the running turn. While the message box takes the answer to a question, its main button SHALL lead through the questions instead, Enter and Cmd/Ctrl+Enter SHALL do the same as that button, and Stop SHALL stay beside it.

#### Scenario: Text typed while working
- **WHEN** the agent works and the user has typed a message
- **THEN** a "Queue message" button takes the place of Send and a separate Stop button is shown next to it
- **AND** choosing "Queue message" queues the message and the agent keeps working

#### Scenario: Citations without text while working
- **WHEN** the agent works and the message box holds a citation and no text
- **THEN** a "Queue message" button takes the place of Send and a separate Stop button is shown next to it

#### Scenario: Empty box while working
- **WHEN** the agent works and the message box is empty
- **THEN** the main button is Stop

#### Scenario: Question at the message box
- **WHEN** the agent waits for the answers to two questions
- **THEN** the main button reads "Next" on the first question and "Send answers" on the second, with Stop beside it
- **AND** nothing in the message box offers to queue or to steer
