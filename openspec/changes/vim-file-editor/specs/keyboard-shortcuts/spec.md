# Spec Delta

## ADDED Requirements

### Requirement: Ctrl belongs to Vim and to the shell
On macOS some shortcuts also answer to Ctrl in place of Cmd. They SHALL NOT do so while the focus is in a terminal or in a file with Vim keys. A shortcut that the user set to such keys SHALL work there too.

#### Scenario: Earlier command in a shell
- **WHEN** the focus is in a terminal and the user presses Ctrl+P
- **THEN** the shell gets the key, and Quick Open stays closed

#### Scenario: Back to an earlier place
- **WHEN** the user has gone to the end of a file with Vim keys and presses Ctrl+O
- **THEN** the cursor is back where it was, and no dialog opens

#### Scenario: Elsewhere
- **WHEN** the focus is in the message box and the user presses Ctrl+P
- **THEN** Quick Open opens

#### Scenario: Keys that the user chose
- **WHEN** the user has set "Toggle Terminal" to Ctrl+` and presses it in a terminal
- **THEN** the terminal is put away
