## MODIFIED Requirements

### Requirement: A project opens where the user left it
Selecting a project SHALL show the session that was last on view in it, or the new session chat when that was on view. When there is neither, it SHALL show the first session of the list, and the new session chat when the list is empty.

#### Scenario: Back to a project
- **WHEN** the user views the second session of a project, selects another project and then returns
- **THEN** the second session is on view again

#### Scenario: Unsent new session
- **WHEN** the user writes a message for a new session, selects another project before sending it and then returns
- **THEN** the new session chat is on view with that message

#### Scenario: Last session is gone
- **WHEN** the session that was last on view was settled in the meantime
- **THEN** the first session of the list is shown, or the new session chat when the list is empty
