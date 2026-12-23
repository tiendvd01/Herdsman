# daily-notes Specification

## Purpose

Defines how the user deletes the note of a day without losing it by a single accidental click.

## Requirements

### Requirement: Deleting a note asks first
The system SHALL ask for confirmation before it deletes the note of a day, and SHALL say that the deletion cannot be undone.

#### Scenario: Delete confirmed
- **WHEN** the user chooses to delete the note of a day and confirms
- **THEN** the note of that day is deleted

#### Scenario: Delete cancelled
- **WHEN** the user chooses to delete the note of a day and cancels
- **THEN** the note stays unchanged
