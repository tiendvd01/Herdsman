# Spec Delta

## MODIFIED Requirements

### Requirement: A new session starts with its first message
The sidebar SHALL offer "New session" above the list of sessions. Choosing it SHALL show an empty chat of the selected project, without a dialog and with the focus in the message box. The session SHALL come into being when the user sends the first message, and not before.

#### Scenario: Start a session
- **WHEN** the user chooses "New session", writes a message and sends it
- **THEN** the session is on view and the first one in the list of the project
- **AND** its agent works on the message

#### Scenario: Nothing sent
- **WHEN** the user chooses "New session" and opens another session without writing a message
- **THEN** no session, branch or worktree was created
- **AND** the list has no row for the chat

#### Scenario: User goes elsewhere while it starts
- **WHEN** the user sends the first message and opens another session before the agent has started
- **THEN** the new session appears in the list, and the session on view does not change

### Requirement: An unsent new session is kept for each project
The app SHALL keep a new session chat that has a message as a draft, with its attachments and choices, while the app runs, until the message is sent or the draft is discarded. Choosing "New session" SHALL show an empty chat, and a chat without a message SHALL NOT be kept. Discarding a draft SHALL offer Undo.

#### Scenario: New session again
- **WHEN** the user writes a message for a new session and chooses "New session" again
- **THEN** an empty chat is on view
- **AND** the first chat is a draft in the list, with its message

#### Scenario: Another session opened
- **WHEN** the user writes a message for a new session, opens another session and then selects the draft
- **THEN** the message, its attachments, the place to run and the engine are as the user left them

#### Scenario: Empty chat left
- **WHEN** the user chooses "New session" twice without writing a message
- **THEN** the list has no draft

#### Scenario: Another project
- **WHEN** the user selects a different project
- **THEN** its list shows its own drafts, and none of the first project

#### Scenario: Row closed
- **WHEN** the user discards a draft from its row
- **THEN** the draft is gone, and Undo brings it back with its message and choices

#### Scenario: Message sent
- **WHEN** the first message was sent and the user chooses "New session" again
- **THEN** the chat is empty
