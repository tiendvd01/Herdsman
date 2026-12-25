## MODIFIED Requirements

### Requirement: Unsaved edits are not lost
The app SHALL ask whether to save or discard unsaved edits before their file leaves the drawer, before its session is settled and before the app quits. When the user cancels, nothing SHALL change.

#### Scenario: Another file opened
- **WHEN** the file in the drawer has unsaved edits and the user opens another file
- **THEN** the app asks first, and after "Cancel" the first file is still open with its edits

#### Scenario: Session closed
- **WHEN** the user settles a session whose open file has unsaved edits
- **THEN** the app asks about the edits before it settles the session

### Requirement: Terminals belong to a folder
Terminals SHALL open in the side panel only, and all sessions that work in the same folder SHALL share them. The terminals of a worktree SHALL end when the user settles the last session of the worktree, and the app SHALL say so before. Those of the project folder SHALL keep running when a session is settled. A session going to sleep SHALL NOT end the terminals of its folder.

#### Scenario: Two sessions in the project folder
- **WHEN** a server runs in a terminal and the user selects another session of the project folder
- **THEN** the side panel shows the same terminal

#### Scenario: Last session of a worktree
- **WHEN** a terminal runs in a worktree and the user settles the only session of that worktree
- **THEN** the app says that the terminal ends, and ends it when the user confirms

#### Scenario: Session of the project folder closed
- **WHEN** a terminal runs in the project folder and the user settles the session on view
- **THEN** the terminal keeps running and is in the side panel of the new session chat

#### Scenario: Session asleep
- **WHEN** a terminal runs in a worktree and the only session of that worktree goes to sleep
- **THEN** the terminal keeps running and is in the side panel of that session

### Requirement: The actions of a session are in its menu
A menu beside the title SHALL offer to open the folder of the session in Zed, in Neovim and in a terminal, to view the log, to rename the session and to settle it. The context menu of a row in the list SHALL offer the same actions. Both SHALL open with the keyboard.

#### Scenario: View the log
- **WHEN** the user chooses "View log" in the menu of a session
- **THEN** the drawer shows the log of that session

#### Scenario: Rename from the list
- **WHEN** the user opens the context menu of a row, chooses "Rename" and enters a name
- **THEN** the row and the title line show that name

#### Scenario: Settle from the list
- **WHEN** the user opens the context menu of a row and chooses "Settle session"
- **THEN** the session is settled as with the settle control of the row
