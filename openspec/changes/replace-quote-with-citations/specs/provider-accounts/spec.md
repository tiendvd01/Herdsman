## MODIFIED Requirements

### Requirement: A provider has a name and a colour
The user SHALL be able to rename each provider and to give it one of a few colours. Wherever the app shows an agent for which there is more than one provider, it SHALL say which provider it is, by its name, and by its colour when it has one.

#### Scenario: Rename
- **WHEN** the user renames "Claude" to "Work"
- **THEN** the picker, the sessions, the status bar and earlier switches in conversations say "Work"

#### Scenario: Two accounts of one agent
- **WHEN** one session runs with "Claude" and another with "Personal", which is violet
- **THEN** the row of the second one has a violet mark, and its tooltip says "Personal"

#### Scenario: Name in a conversation
- **WHEN** the user cites an answer from a session of "Personal"
- **THEN** the message to the agent names the author "Claude", and not "Personal"
