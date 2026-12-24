# Spec Delta

## MODIFIED Requirements

### Requirement: A new session starts with its first message
The sidebar SHALL offer "New session" above the list of sessions. Choosing it SHALL add a row at the top of the list and show an empty chat of the selected project, without a dialog and with the focus in the message box. The session SHALL come into being when the user sends the first message, and not before, and SHALL then take the place of the row.

#### Scenario: Start a session
- **WHEN** the user chooses "New session", writes a message and sends it
- **THEN** the session is on view and the first one in the list of the project, in the place of the row
- **AND** its agent works on the message

#### Scenario: Nothing sent
- **WHEN** the user chooses "New session" and opens another session without sending a message
- **THEN** no session, branch or worktree was created
- **AND** the row of the new session stays in the list

#### Scenario: User goes elsewhere while it starts
- **WHEN** the user sends the first message and opens another session before the agent has started
- **THEN** the new session appears in the list, and the session on view does not change

### Requirement: An unsent new session is kept for each project
The app SHALL keep the message, the attachments and the choices of each new session chat in its row while the app runs, until the message is sent or the row is closed. Choosing "New session" again SHALL open another empty chat with a row of its own. Closing the row of a chat that has a message SHALL offer Undo.

#### Scenario: Another session opened
- **WHEN** the user writes a message for a new session, opens another session and selects the row of the new session
- **THEN** the message, its attachments, the place to run and the engine are as the user left them

#### Scenario: New session again
- **WHEN** the user writes a message for a new session and chooses "New session" again
- **THEN** an empty chat is on view, with its row above the first one
- **AND** the first row keeps its message

#### Scenario: Another project
- **WHEN** the user selects a different project
- **THEN** its list shows its own new sessions, and none of the first project

#### Scenario: Row closed
- **WHEN** the user closes the row of a new session that has a message
- **THEN** the row is gone, and Undo brings it back with its message and choices

#### Scenario: Message sent
- **WHEN** the first message was sent and the user chooses "New session" again
- **THEN** the chat is empty
