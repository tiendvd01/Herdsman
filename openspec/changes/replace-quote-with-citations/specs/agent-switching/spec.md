## MODIFIED Requirements

### Requirement: The conversation shows the change of agent
The conversation SHALL show where the provider changed, from which one to which one, by their present names. Earlier answers SHALL keep the name of the agent that wrote them. The session row, the message box and the picker SHALL name the provider that runs now.

#### Scenario: After a switch
- **WHEN** the session went from Claude to Codex
- **THEN** a line between the messages says so, and the row shows the mark of Codex

#### Scenario: After a switch between accounts
- **WHEN** the session went from "Claude" to the Claude provider "Personal"
- **THEN** a line between the messages says that it switched from Claude to Personal

#### Scenario: Quote an earlier answer
- **WHEN** the user cites a passage of an answer that Claude wrote before the switch to Codex
- **THEN** the chip, the card and the message to Codex name Claude as its author
