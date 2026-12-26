# change-review Specification

## Purpose

Defines how the notes that a user writes on lines in the Diff tab are kept until the user sends them to the agent of the session.

## Requirements

### Requirement: Review notes of a session are kept until they are sent
The system SHALL keep the review notes of each session, and those of the new session chat of each project, while the app runs, until the user adds them to a message. A note SHALL name its file, its line and what was compared. Closing the Diff tab, comparing something else or showing another tab of the side panel SHALL NOT discard the notes.

#### Scenario: Side panel tab switched
- **WHEN** the user writes two notes, looks at a file in another tab and returns to the Diff tab
- **THEN** both notes are still there

#### Scenario: Notes on a commit
- **WHEN** the user writes a note on an uncommitted change and another one on a commit, and adds them to the message box
- **THEN** the message has both notes, and says of each where its line is

#### Scenario: Notes sent
- **WHEN** the user adds the notes to the message box
- **THEN** the next review of that session starts without notes

#### Scenario: Another session
- **WHEN** the user opens the Diff tab in another session
- **THEN** it shows only the notes of that session

#### Scenario: New session
- **WHEN** the user reviews the changes of the project folder while the new session chat is on view and adds the notes to the message box
- **THEN** the message for the new session holds the notes
