# Spec Delta

## ADDED Requirements

### Requirement: The palette has the commands for a thread and its side panel
The palette SHALL offer to go to the next thread that waits, to choose the model, to open the files, the diff and a new terminal, to maximize the side panel while it shows, and to show the shortcuts, each with its keys. What needs a folder on view SHALL be offered only while there is one.

#### Scenario: Diff
- **WHEN** a session is on view and the user types "diff" in the palette and presses Enter
- **THEN** the side panel shows the Diff

#### Scenario: Key of a command
- **WHEN** the user has moved "New Terminal" to other keys and types "terminal" in the palette
- **THEN** the command shows these keys

#### Scenario: Another screen
- **WHEN** the Dashboard is on view and the user types "terminal" in the palette
- **THEN** "New terminal" is not offered
