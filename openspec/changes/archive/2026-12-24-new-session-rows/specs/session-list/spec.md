# Spec Delta

## MODIFIED Requirements

### Requirement: The sidebar lists the sessions of the selected project
The sidebar SHALL list the sessions of the selected project and of no other project. It SHALL mark the session on view, or the row of the new session chat on view, also for assistive technology. While the new session chat on view has no row, as in a project without sessions, it SHALL mark "New session". A session SHALL stay in the list until the user closes it, whether or not its agent runs, also after the app restarts.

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
- **WHEN** the selected project has no session and no new session in its list
- **THEN** the sidebar says that there are no sessions yet

## ADDED Requirements

### Requirement: The row of a new session says what it will be
The row of a new session chat SHALL be named after its message, or "New session" while there is none, and SHALL show the place to run and the engine. It SHALL show while the session starts, and when the session could not start.

#### Scenario: Message written
- **WHEN** the user writes "Fix the login" in a new session chat
- **THEN** its row is named "Fix the login"

#### Scenario: Start failed
- **WHEN** the session of a new session chat could not start
- **THEN** its row is marked as failed, and its chat shows the reason
