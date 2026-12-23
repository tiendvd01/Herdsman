# session-view Specification

## Purpose

Defines the centre of the Projects screen, which shows one session with its title line and menu, and the drawer over the conversation in which the files, changes, Neovim and log of that session open.

## Requirements

### Requirement: The centre shows one session
The Projects screen SHALL show one session at a time in its centre, without tabs. A title line SHALL show the title of the session and where it works: the branch of its worktree, or "Project folder".

#### Scenario: Another session selected
- **WHEN** the user selects another session in the list
- **THEN** the centre shows that session in place of the previous one

#### Scenario: Back to a session
- **WHEN** the user reads an earlier part of a session, opens another session of the project and returns
- **THEN** the same part of the conversation is on view

### Requirement: Files open in a drawer over the conversation
A file, the changes of a file, Neovim and the log of a session SHALL open in a drawer at the right side of the centre, over the conversation and one at a time. When the drawer closes, the conversation SHALL be where it was, and the focus SHALL return to the control that opened the drawer.

#### Scenario: File from the conversation
- **WHEN** the user chooses a file that the agent named in the conversation
- **THEN** the drawer shows that file

#### Scenario: Another file
- **WHEN** the drawer shows a file and the user opens the changes of another one
- **THEN** the drawer shows those changes in place of the file

#### Scenario: Smallest window
- **WHEN** the window is 960×600 and the user opens a file
- **THEN** the file can be read and edited, and the close button of the drawer is in view

#### Scenario: File without a project
- **WHEN** no project is open and the user opens a file by its path
- **THEN** the drawer shows that file

### Requirement: Esc closes the drawer
Esc SHALL close the drawer, like its close button. While the focus is in the message box, in a terminal or in Neovim, Esc SHALL keep the meaning that it has there. When something inside the drawer can be closed with Esc, Esc SHALL close that first.

#### Scenario: Reading a file
- **WHEN** the drawer shows a file with the focus in it and the user presses Esc
- **THEN** the drawer closes

#### Scenario: Focus in the message box
- **WHEN** the drawer is open, the agent works and the user presses Esc in the message box
- **THEN** the agent stops and the drawer stays open

#### Scenario: Search inside a file
- **WHEN** the search field of the file is open and the user presses Esc in it
- **THEN** the search field closes and the drawer stays open

### Requirement: Unsaved edits are not lost
The app SHALL ask whether to save or discard unsaved edits before their file leaves the drawer, before its session is closed and before the app quits. When the user cancels, nothing SHALL change.

#### Scenario: Another file opened
- **WHEN** the file in the drawer has unsaved edits and the user opens another file
- **THEN** the app asks first, and after "Cancel" the first file is still open with its edits

#### Scenario: Session closed
- **WHEN** the user closes a session whose open file has unsaved edits
- **THEN** the app asks about the edits before it ends the session

### Requirement: An open file belongs to its session
What the drawer shows SHALL belong to the session in which it was opened. Selecting another session or project SHALL keep it, with its unsaved edits, until the user returns.

#### Scenario: Two sessions
- **WHEN** the user edits a file in one session and selects another session
- **THEN** the drawer of the first session is not shown, and nothing is asked
- **AND** the file is on view again with its edits when the user returns

### Requirement: Neovim keeps its unsaved buffers
The drawer SHALL NOT close Neovim, or replace it with something else, while Neovim has unsaved buffers. It SHALL stay open and say why.

#### Scenario: Unsaved buffer
- **WHEN** Neovim has an unsaved buffer and the user chooses the close button of the drawer
- **THEN** Neovim stays open and the app says that there are unsaved changes

### Requirement: Terminals belong to a folder
Terminals SHALL open in the side panel only, and all sessions that work in the same folder SHALL share them. The terminals of a worktree SHALL end when the user closes the last session of the worktree, and the app SHALL say so before. Those of the project folder SHALL keep running when a session is closed.

#### Scenario: Two sessions in the project folder
- **WHEN** a server runs in a terminal and the user selects another session of the project folder
- **THEN** the side panel shows the same terminal

#### Scenario: Last session of a worktree
- **WHEN** a terminal runs in a worktree and the user closes the only session of that worktree
- **THEN** the app says that the terminal ends, and ends it when the user confirms

#### Scenario: Session of the project folder closed
- **WHEN** a terminal runs in the project folder and the user closes the session on view
- **THEN** the terminal keeps running and is in the side panel of the new session chat

### Requirement: The actions of a session are in its menu
A menu beside the title SHALL offer to open the folder of the session in Zed, in Neovim and in a terminal, to view the log, to rename the session and to close it, and for a worktree to manage its CodeGraph index. The context menu of a row in the list SHALL offer the same actions. Both SHALL open with the keyboard.

#### Scenario: View the log
- **WHEN** the user chooses "View log" in the menu of a session
- **THEN** the drawer shows the log of that session

#### Scenario: Rename from the list
- **WHEN** the user opens the context menu of a row, chooses "Rename" and enters a name
- **THEN** the row and the title line show that name
