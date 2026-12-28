# Spec Delta

## MODIFIED Requirements

### Requirement: A new session starts with its first message
The sidebar SHALL offer "New thread" above the list of sessions. Choosing it SHALL show an empty chat of the selected project, without a dialog and with the focus in the message box. The session SHALL come into being when the user sends the first message, and not before.

#### Scenario: Start a session
- **WHEN** the user chooses "New thread", writes a message and sends it
- **THEN** the session is on view and the first one in the list of the project
- **AND** its agent works on the message

#### Scenario: Nothing sent
- **WHEN** the user chooses "New thread" and opens another session without writing a message
- **THEN** no session, branch or worktree was created
- **AND** the list has no row for the chat

#### Scenario: User goes elsewhere while it starts
- **WHEN** the user sends the first message and opens another session before the agent has started
- **THEN** the new session appears in the list, and the session on view does not change

### Requirement: The first message is written as in a session
The message box of the new session chat SHALL offer the larger editor, the commands of the chosen provider after "/" and from the commands button, the skills of Codex after "$", and files after "@". The commands SHALL include the skills that are enabled for the project. The files SHALL be those of the folder where the agent will work, or of the project folder when that is a worktree that does not exist yet. The chat SHALL NOT offer commands that need a conversation, and SHALL keep the message instead of starting a session when the user sends one.

#### Scenario: Command for the first message
- **WHEN** the user chooses "New thread", types "/deliv" and picks "/delivery"
- **THEN** the message box holds the command, and no session was created
- **AND** sending it starts a session whose agent runs the command

#### Scenario: Commands not known yet
- **WHEN** the user types "/" before the CLI of the provider has answered
- **THEN** the chat says that the commands are loading, and lists them when they are there

#### Scenario: Files of a worktree
- **WHEN** the user picks a worktree and types "@" with the name of a file that only this worktree has
- **THEN** the file is offered

#### Scenario: Command that needs a conversation
- **WHEN** the user sends "/compact" as the first message
- **THEN** the app says that it needs a conversation, the message stays, and no session was created

### Requirement: An unsent new session is kept for each project
The app SHALL keep a new session chat that has a message as a draft, with its attachments and choices, while the app runs, until the message is sent or the draft is discarded. Choosing "New thread" SHALL show an empty chat, and a chat without a message SHALL NOT be kept. Discarding a draft SHALL offer Undo.

#### Scenario: New session again
- **WHEN** the user writes a message for a new session and chooses "New thread" again
- **THEN** an empty chat is on view
- **AND** the first chat is a draft in the list, with its message

#### Scenario: Another session opened
- **WHEN** the user writes a message for a new session, opens another session and then selects the draft
- **THEN** the message, its attachments, the place to run and the engine are as the user left them

#### Scenario: Empty chat left
- **WHEN** the user chooses "New thread" twice without writing a message
- **THEN** the list has no draft

#### Scenario: Another project
- **WHEN** the user selects a different project
- **THEN** its list shows its own drafts, and none of the first project

#### Scenario: Row closed
- **WHEN** the user discards a draft from its row
- **THEN** the draft is gone, and Undo brings it back with its message and choices

#### Scenario: Message sent
- **WHEN** the first message was sent and the user chooses "New thread" again
- **THEN** the chat is empty

### Requirement: A new session starts with a provider that is on
The new session chat SHALL start with the provider with which the user last started a session in the project, or to which they moved one since. When there is none or it is not on, the chat SHALL start with Claude, or with the first provider that is on when Claude is off, the other Claude providers before Codex. Every other place that starts a session with an agent of the user's choice SHALL offer the same providers. When the provider of a draft is turned off or removed, the chat SHALL say so and SHALL NOT send the message to another one.

#### Scenario: Provider of the last session
- **WHEN** the user starts a session with Codex in a project and then chooses "New thread" there
- **THEN** the chat starts with Codex, and that of a project without a session starts with Claude

#### Scenario: Claude is off
- **WHEN** Claude is off, "Personal" and Codex are on, and the user chooses "New thread" in a project where they have started none
- **THEN** the chat starts with "Personal"

#### Scenario: Claude is turned off while a draft waits
- **WHEN** the user has written a message for Claude without choosing anything, and turns Claude off
- **THEN** the draft is still meant for Claude and says that Claude is off

#### Scenario: Provider of a draft was turned off
- **WHEN** a draft is meant for "Personal" and the user turns "Personal" off
- **THEN** the draft says so, and it can be sent after the user has picked another provider
