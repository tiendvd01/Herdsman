## ADDED Requirements

### Requirement: The palette finds conversations held outside Herdsman
The palette SHALL list and find the conversations that Claude Code and Codex hold outside Herdsman, in the selected project or in all projects, each kind in a group of its own. A conversation that a session of Herdsman holds SHALL be listed as that session only. Choosing a conversation SHALL show it in its project so that the user can continue it.

#### Scenario: Claude Code conversation
- **WHEN** the user talked to Claude Code in a terminal of the project folder and opens the palette
- **THEN** the conversation is listed under "Claude conversations"
- **AND** choosing it shows the conversation, and a message continues it

#### Scenario: Codex conversation
- **WHEN** the user talked to Codex in a terminal of the project folder and types a word of its title in the palette
- **THEN** the conversation is listed under "Codex conversations"
- **AND** choosing it shows the conversation in its project, and the user can continue it

#### Scenario: Conversation held by a session
- **WHEN** a session of Herdsman continues a Codex thread that was started outside Herdsman
- **THEN** the palette lists the session, and not the thread a second time

#### Scenario: Folder is gone
- **WHEN** the user chooses a Codex conversation whose folder no longer exists
- **THEN** the app says that it continues in the project folder
