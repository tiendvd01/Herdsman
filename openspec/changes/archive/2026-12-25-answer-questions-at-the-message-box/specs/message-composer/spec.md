# Spec Delta

## MODIFIED Requirements

### Requirement: Queueing is a visible action while the agent works
While the agent works, the message box SHALL offer a "Queue message" button whenever it holds text, with Stop as a separate button beside it. With no text, the main button SHALL be Stop. Enter SHALL keep queueing the message and Cmd/Ctrl+Enter SHALL keep steering the running turn. While the message box takes the answer to a question, its main button SHALL lead through the questions instead, Enter and Cmd/Ctrl+Enter SHALL do the same as that button, and Stop SHALL stay beside it.

#### Scenario: Text typed while working
- **WHEN** the agent works and the user has typed a message
- **THEN** a "Queue message" button takes the place of Send and a separate Stop button is shown next to it
- **AND** choosing "Queue message" queues the message and the agent keeps working

#### Scenario: Empty box while working
- **WHEN** the agent works and the message box is empty
- **THEN** the main button is Stop

#### Scenario: Question at the message box
- **WHEN** the agent waits for the answers to two questions
- **THEN** the main button reads "Next" on the first question and "Send answers" on the second, with Stop beside it
- **AND** nothing in the message box offers to queue or to steer

### Requirement: Stop names its keyboard shortcut
The Stop button SHALL tell the user that Esc in the message box also stops the agent. While the message box takes the answer to a question, Esc SHALL NOT stop the agent, and the button SHALL NOT name it.

#### Scenario: Hover Stop
- **WHEN** the user hovers or focuses Stop
- **THEN** its tooltip names Esc

#### Scenario: Esc while a question is open
- **WHEN** the agent asks three questions, the user has picked an option for two of them and presses Esc in the message box
- **THEN** the agent goes on waiting and the picks stay
- **AND** the Stop button stops the agent
