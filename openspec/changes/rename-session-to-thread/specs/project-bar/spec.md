# Spec Delta

## MODIFIED Requirements

### Requirement: Without an open project the app says how to open one
When no project is open, the app SHALL say how to open one and SHALL NOT offer to start a session.

#### Scenario: Last project closed
- **WHEN** the user closes the only open project
- **THEN** the centre says that "+" in the title bar opens a project
- **AND** there is no message box and no "New thread" button
