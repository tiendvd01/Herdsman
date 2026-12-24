# session-creation Specification

## Purpose

Defines how a session starts: the new session chat, what the app keeps until the first message is sent, where the agent can run, and how engines and permission modes are offered.

## Requirements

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

### Requirement: A session that cannot start keeps the message
When a session cannot start, the app SHALL show the reason, keep the message, its attachments and the choices in the new session chat, and leave no session and no worktree behind. When the session has started but did not take the message, the message SHALL be in the message box of that session.

#### Scenario: Agent cannot start in a new worktree
- **WHEN** the user sends the first message for a new branch and the agent cannot start
- **THEN** the chat shows the reason and still holds the message
- **AND** there is no session and no worktree for that branch, and sending again tries again

#### Scenario: Message not taken
- **WHEN** the session has started but its first message could not be delivered
- **THEN** the session is on view, and its message box holds the message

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

### Requirement: The user chooses where the agent runs
The new session chat SHALL let the user run the agent in the project folder, which is the default, in a new worktree for a new or an existing branch, or in a worktree that already exists. A branch that is checked out in a worktree SHALL lead to that worktree.

#### Scenario: No choice made
- **WHEN** the user sends the first message without choosing a place
- **THEN** the agent runs in the project folder

#### Scenario: New branch
- **WHEN** the user enters the name of a branch that does not exist and sends the message
- **THEN** the agent runs in a new worktree of that new branch

#### Scenario: Existing worktree
- **WHEN** the user picks a branch that is checked out in a worktree
- **THEN** the agent runs in that worktree, and no other worktree is created

#### Scenario: Branch of the project folder
- **WHEN** the user picks the branch that is checked out in the project folder
- **THEN** the chat says so, and the user can choose the project folder instead

#### Scenario: Not a Git repository
- **WHEN** the project is not a Git repository
- **THEN** the chat says so and offers only the project folder

#### Scenario: Project folder is missing
- **WHEN** the folder of the project no longer exists
- **THEN** the chat says so and the message cannot be sent

### Requirement: The chat says where a new branch starts
A new branch SHALL start from the default branch of the project unless the user names a remote branch or a full commit SHA. The chat SHALL say from where the branch starts, and MUST NOT send the message while that place is unknown.

#### Scenario: Default branch
- **WHEN** the user enters a new branch in a project whose default branch is main
- **THEN** the chat says that the branch starts from main

#### Scenario: Remote branch
- **WHEN** the user names origin/release as the start of the new branch
- **THEN** the worktree starts from the commit of origin/release

#### Scenario: Unknown start
- **WHEN** the user names a start that is neither a remote branch nor a full commit SHA
- **THEN** the chat says so and the message cannot be sent

### Requirement: Saved choices apply to a new session
Every new session SHALL take the model, the reasoning effort and the permission mode that the user last chose for its engine, unless the user chooses others before the first message.

#### Scenario: Saved reasoning effort
- **WHEN** the user last chose high reasoning effort for Codex and starts a Codex session without changing it
- **THEN** the session runs with high reasoning effort

#### Scenario: Chosen for this session
- **WHEN** the user picks another model in the new session chat and sends the message
- **THEN** the first turn already uses that model

### Requirement: The default permission mode is named
The permission control of the new session chat SHALL name the mode that "Default permissions" applies for the chosen engine, including Bypass.

#### Scenario: Saved Bypass
- **WHEN** the last mode chosen in a Claude session was Bypass
- **THEN** the chat shows "Default (Bypass)" while Claude is selected

#### Scenario: Nothing saved
- **WHEN** no mode was ever chosen for the engine
- **THEN** the chat names the mode that a new session of that engine starts in

### Requirement: Permission modes keep the session menu's order
The permission control of the new session chat SHALL list the modes in the order of the session's mode menu for the chosen engine, without Bypass.

#### Scenario: Codex
- **WHEN** Codex is selected
- **THEN** the modes after the default read Read-only, Ask, Auto, Custom

### Requirement: Test engines are hidden from users
The engine menu of the new session chat SHALL offer only Claude and Codex in release builds. The test engine "Echo" SHALL stay available in development builds.

#### Scenario: Release build
- **WHEN** a user opens the engine menu in a release build
- **THEN** it lists Claude and Codex only

#### Scenario: Development build
- **WHEN** a developer opens the engine menu in a development build
- **THEN** it also lists Echo

### Requirement: "/clear" starts over in the same folder
"/clear" SHALL start a new session with the same engine in the same folder, show it, and close the session in which it was sent. When the new session cannot start, the old one SHALL stay open.

#### Scenario: Start over in a worktree
- **WHEN** the user sends "/clear" in a session of a worktree
- **THEN** an empty session in the same worktree is on view
- **AND** the old session is in History and no longer in the list

#### Scenario: New session cannot start
- **WHEN** the user sends "/clear" and the new session cannot start
- **THEN** the old session stays on view with its agent running, and the app shows the reason
