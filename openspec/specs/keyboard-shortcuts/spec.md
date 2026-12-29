# keyboard-shortcuts Specification

## Purpose

Defines what the shortcuts for projects, for closing and for a new session do, how the user edits and resets keyboard shortcuts, and where the app explains why a change was refused.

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

### Requirement: Number keys select projects
On every screen, Cmd/Ctrl+1 to Cmd/Ctrl+9 SHALL select the project at that place in the title bar, as if the user had selected its tab. When no project has that place, nothing SHALL change.

#### Scenario: Second project
- **WHEN** three projects are open and the user presses Cmd/Ctrl+2
- **THEN** the project with the second tab is selected

#### Scenario: No such project
- **WHEN** three projects are open and the user presses Cmd/Ctrl+5
- **THEN** the selected project and the screen do not change

### Requirement: Closing closes what the user works in
Cmd/Ctrl+W SHALL close the terminal or the tab of the side panel in which the focus is, or else the session on view. Of the terminals that share a tab it SHALL close only the one with the focus. While the panel shows no tab, it SHALL close nothing from there. It SHALL ask what the close controls ask. It MUST NOT close a project or the window.

#### Scenario: Focus in a file
- **WHEN** the focus is in a file of the side panel and the user presses Cmd/Ctrl+W
- **THEN** the tab of the file closes and the session stays open

#### Scenario: Focus in the message box
- **WHEN** a file is open in the side panel, the focus is in the message box and the user presses Cmd/Ctrl+W in a session whose agent works
- **THEN** the app asks before it closes the session

#### Scenario: Terminal has the focus
- **WHEN** the focus is in a terminal of the side panel and the user presses Cmd/Ctrl+W
- **THEN** that terminal closes, and the file and the session stay open

#### Scenario: New session chat on view
- **WHEN** the new session chat is on view with the focus in its message box and the user presses Cmd/Ctrl+W
- **THEN** nothing closes, and the message of the new session is kept

### Requirement: One shortcut shows a terminal and puts it away
The shortcut "Toggle Terminal" SHALL show the terminal of the folder on view that the user was in last, or start one when there is none, and give it the focus. While a terminal is on view, it SHALL bring back what the side panel showed before, or close the panel when that was closed, and give the focus to the message box. Its default SHALL be Cmd+J.

#### Scenario: Panel was closed
- **WHEN** the side panel is closed and the user presses Cmd+J twice
- **THEN** the panel opens with the terminal, and is closed again after the second press

#### Scenario: Diff was on view
- **WHEN** the side panel shows the Diff and the user presses Cmd+J twice
- **THEN** the panel shows the terminal, and then the Diff again

### Requirement: One shortcut starts a session
The shortcut "New Session" SHALL show an empty new session chat of the selected project, as "New session" in the sidebar does. Its default SHALL be Cmd/Ctrl+N. When a shortcut that the user saved earlier uses these keys, that one SHALL keep them, and "New Session" SHALL be unassigned.

#### Scenario: Default
- **WHEN** the user presses Cmd/Ctrl+N on the Pull Requests screen
- **THEN** an empty new session chat of the selected project is shown

#### Scenario: Saved shortcut uses the keys
- **WHEN** the user had given Cmd/Ctrl+N to another action before the update
- **THEN** that action and every other saved shortcut keep their keys
- **AND** Settings shows "New Session" as unassigned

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

### Requirement: Drawers close and expand in the same way
The details of a pull request and of an issue, the editor of a skill and of a memory, and the tools of an MCP server open in a drawer over their list. Esc and a press outside SHALL close the drawer, also when it is expanded, and a press on another row SHALL show that row in it. What Esc can end inside the drawer SHALL come first, and unsaved edits SHALL be asked about. Cmd/Ctrl+Enter SHALL expand the drawer over the list and restore it, except in a comment, where it sends. A drawer that was closed while expanded SHALL open beside the list again.

#### Scenario: Expanded editor
- **WHEN** the editor of a skill is open and the user presses Cmd/Ctrl+Enter and then Esc
- **THEN** the editor covers the list, then closes, and the text of the skill is unchanged

#### Scenario: Vim keys
- **WHEN** the user presses Esc twice in insert mode of a skill with Vim keys
- **THEN** the first Esc goes to normal mode and the second closes the drawer

#### Scenario: Unsaved edits
- **WHEN** a skill has unsaved edits and the user presses outside of the drawer
- **THEN** the app asks what to do with them before the drawer closes
