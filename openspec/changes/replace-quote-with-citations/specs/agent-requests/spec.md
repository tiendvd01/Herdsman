## MODIFIED Requirements

### Requirement: A question does not take the text of the user
The message that the user was writing SHALL stay as it is, with its attachments and its citations, while the message box takes an answer, and SHALL be back afterwards. A question that arrives while the user types SHALL open only after a pause. Text that was typed as an answer and not sent SHALL be added to that message, when a pick replaces it, when the user skips the question, or when it ends by itself. An Enter that was meant for the answer SHALL NOT send the message that has just come back.

#### Scenario: Question arrives while the user types
- **WHEN** the user types a message without a pause and the agent asks a question
- **THEN** the message box keeps the message, and Enter queues it
- **AND** the question opens after the user has stopped typing for about a second and a half

#### Scenario: Message with an attachment
- **WHEN** the message box holds a message with a file and the agent asks a question
- **THEN** the message box is empty for the answer, and the message and the file are back after the answers were sent

#### Scenario: Message with citations
- **WHEN** the message box holds a message with two citations and the agent asks a question
- **THEN** the chips are hidden while the message box takes the answer, and both citations are back with their comments after the answers were sent

#### Scenario: Pick after typing
- **WHEN** the user has typed an answer to a question that takes one option and then picks an option
- **THEN** the agent receives the option
- **AND** the app says that the typed text was set aside, and the message box holds it afterwards

#### Scenario: Agent stopped
- **WHEN** the user has typed half an answer and stops the agent
- **THEN** the question closes and the message box holds the text

#### Scenario: Skip after typing
- **WHEN** the user has typed text into the answer and then skips the question
- **THEN** the message box holds the text

#### Scenario: Enter after a pick
- **WHEN** the message box held half a message, the user picks the last option and then presses Enter as well
- **THEN** the agent receives the option, and the half message stays in the message box
