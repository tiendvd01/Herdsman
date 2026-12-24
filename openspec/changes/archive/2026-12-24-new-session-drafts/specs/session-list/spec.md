# Spec Delta

## MODIFIED Requirements

### Requirement: The sidebar lists the sessions of the selected project
The sidebar SHALL list the sessions of the selected project and of no other project, with the drafts of the project above them. It SHALL mark the session or the draft on view, also for assistive technology, and "New session" while an empty chat is on view. A session SHALL stay in the list until the user closes it, whether or not its agent runs, also after the app restarts.

#### Scenario: Two projects with sessions
- **WHEN** two projects are open and each has sessions
- **THEN** the sidebar lists only those of the selected project

#### Scenario: Another session selected
- **WHEN** the user selects another session in the list
- **THEN** its row, and no other, is marked as the session on view

#### Scenario: App restarted
- **WHEN** the user restarts the app without closing a session
- **THEN** the session is still in the list of its project

#### Scenario: Agent ended
- **WHEN** the agent of a session ends and the user has not closed the session
- **THEN** the session stays in the list and can be continued

#### Scenario: No sessions
- **WHEN** the selected project has no session and no draft
- **THEN** the sidebar says that there are no sessions yet

### Requirement: The row of a new session says what it will be
Only a draft SHALL have a row: a new session chat with a message. The row SHALL show the place to run and the engine above the first line of the message, with the mark of a draft. It SHALL show while the session starts, and when the session could not start. The chat on view SHALL have a row only when it had a message when it came on view.

#### Scenario: Message written
- **WHEN** the user writes "Fix the login" in a new session chat
- **THEN** no row appears while the chat is on view
- **AND** once the user opens another session, a draft named "Fix the login" is above the sessions

#### Scenario: Start failed
- **WHEN** the session of a draft could not start
- **THEN** its row is marked as failed, and its chat shows the reason
