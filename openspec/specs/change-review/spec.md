# change-review Specification

## Purpose

Defines how the line notes a user writes in "Review changes" are kept until the user sends them to the agent of the workspace.

## Requirements

### Requirement: Review notes are kept until they are sent
The system SHALL keep the review notes of each workspace while the app runs, until the user adds them to a message. Closing the review dialog or showing another tab of the side panel SHALL NOT discard them.

#### Scenario: Side panel tab switched
- **WHEN** the user writes two notes, switches the side panel from Git to Files and back, and opens Review changes
- **THEN** both notes are still there

#### Scenario: Notes sent
- **WHEN** the user adds the notes to the message box
- **THEN** the next review of that workspace starts without notes

#### Scenario: Another workspace
- **WHEN** the user opens Review changes in another workspace
- **THEN** it shows only the notes of that workspace
