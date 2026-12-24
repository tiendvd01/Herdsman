# Spec Delta

## MODIFIED Requirements

### Requirement: One shortcut starts a session
The shortcut "New Session" SHALL open another new session chat of the selected project with a row of its own, as "New session" in the sidebar does. Its default SHALL be Cmd/Ctrl+N. When a shortcut that the user saved earlier uses these keys, that one SHALL keep them, and "New Session" SHALL be unassigned.

#### Scenario: Default
- **WHEN** the user presses Cmd/Ctrl+N on the Pull Requests screen
- **THEN** an empty new session chat of the selected project is shown, with its row at the top of the list

#### Scenario: Saved shortcut uses the keys
- **WHEN** the user had given Cmd/Ctrl+N to another action before the update
- **THEN** that action and every other saved shortcut keep their keys
- **AND** Settings shows "New Session" as unassigned
