# Spec Delta

## ADDED Requirements

### Requirement: Review notes of a session are kept until they are sent
The system SHALL keep the review notes of each session, and those of the new session chat of each project, while the app runs, until the user adds them to a message. Closing the review dialog or showing another tab of the side panel SHALL NOT discard them.

#### Scenario: Side panel tab switched
- **WHEN** the user writes two notes, switches the side panel from Git to Files and back, and opens Review changes
- **THEN** both notes are still there

#### Scenario: Notes sent
- **WHEN** the user adds the notes to the message box
- **THEN** the next review of that session starts without notes

#### Scenario: Another session
- **WHEN** the user opens Review changes in another session
- **THEN** it shows only the notes of that session

#### Scenario: New session
- **WHEN** the user reviews the changes of the project folder while the new session chat is on view and adds the notes to the message box
- **THEN** the message for the new session holds the notes

## REMOVED Requirements

### Requirement: Review notes are kept until they are sent
**Reason**: It keeps the notes for each workspace, and there are no workspaces any more.
**Migration**: The new requirement "Review notes of a session are kept until they are sent" keeps the behavior for each session.
