# keyboard-shortcuts Specification

## Purpose

Defines how the user edits and resets keyboard shortcuts, and where the app explains why a change was refused.

## Requirements

### Requirement: A refused binding is explained at its row
When a new binding, or the reset of one shortcut, is refused, the system SHALL show the reason in the row of that shortcut.

#### Scenario: Conflict on a row near the end of the list
- **WHEN** the user records, for a row near the end of the list, a binding that another shortcut already uses, and saves
- **THEN** the reason appears in that row

#### Scenario: Reset of one shortcut refused
- **WHEN** the user resets a shortcut whose default another shortcut now uses
- **THEN** the reason appears in the row of the shortcut being reset

### Requirement: Resetting all shortcuts asks first
The system SHALL ask for confirmation before it resets every shortcut to its default.

#### Scenario: Reset cancelled
- **WHEN** the user chooses "Reset all" and cancels
- **THEN** no shortcut changes

#### Scenario: Reset confirmed
- **WHEN** the user chooses "Reset all" and confirms
- **THEN** every shortcut uses its default binding
