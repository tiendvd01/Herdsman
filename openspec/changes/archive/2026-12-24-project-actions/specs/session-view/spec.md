# Spec Delta

## MODIFIED Requirements

### Requirement: The actions of a session are in its menu
A menu beside the title SHALL offer to open the folder of the session in Zed, in Neovim and in a terminal, to view the log, to rename the session and to close it. The context menu of a row in the list SHALL offer the same actions. Both SHALL open with the keyboard.

#### Scenario: View the log
- **WHEN** the user chooses "View log" in the menu of a session
- **THEN** the drawer shows the log of that session

#### Scenario: Rename from the list
- **WHEN** the user opens the context menu of a row, chooses "Rename" and enters a name
- **THEN** the row and the title line show that name
