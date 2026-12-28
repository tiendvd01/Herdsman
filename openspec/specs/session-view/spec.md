# session-view Specification

## Purpose

Defines the centre of the screen of a project, which shows one session with its title line and menu, and where its terminals are.

## Requirements

### Requirement: The centre shows one session
The screen of a project SHALL show one session at a time in its centre, without tabs. A title line SHALL show the title of the session and where it works: the branch of its worktree, or "Project folder".

#### Scenario: Another session selected
- **WHEN** the user selects another session in the list
- **THEN** the centre shows that session in place of the previous one

#### Scenario: Back to a session
- **WHEN** the user reads an earlier part of a session, opens another session of the project and returns
- **THEN** the same part of the conversation is on view

#### Scenario: Back from another project
- **WHEN** the user reads an earlier part of a session, selects another project and returns
- **THEN** the same part of the conversation is on view at once, without loading again

#### Scenario: Long conversation opened
- **WHEN** the user opens a session whose log takes a moment to read
- **THEN** the conversation shows once it is read to its end, and not its earlier states before

### Requirement: Terminals belong to a folder
Terminals SHALL open in the side panel only, and all sessions that work in the same folder SHALL share them. The terminals of a worktree SHALL end when the user closes the last session of the worktree, and the app SHALL say so before. Those of the project folder SHALL keep running when a session is closed.

#### Scenario: Two sessions in the project folder
- **WHEN** a server runs in a terminal and the user selects another session of the project folder
- **THEN** the side panel has a tab with the same terminal

#### Scenario: Last session of a worktree
- **WHEN** a terminal runs in a worktree and the user closes the only session of that worktree
- **THEN** the app says that the terminal ends, and ends it when the user confirms

#### Scenario: Session of the project folder closed
- **WHEN** a terminal runs in the project folder and the user closes the session on view
- **THEN** the terminal keeps running and is in the side panel of the new session chat

### Requirement: The actions of a session are in its menu
A menu beside the title SHALL offer to open the folder of the session in Zed and in a terminal, to view the log, to rename the session and to close it. The context menu of a row in the list SHALL offer the same actions. Both SHALL open with the keyboard.

#### Scenario: View the log
- **WHEN** the user chooses "View log" in the menu of a session
- **THEN** the side panel shows the log of that session

#### Scenario: Rename from the list
- **WHEN** the user opens the context menu of a row, chooses "Rename" and enters a name
- **THEN** the row and the title line show that name
