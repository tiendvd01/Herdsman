# Spec Delta

## ADDED Requirements

### Requirement: Number keys select projects
On every screen, Cmd/Ctrl+1 to Cmd/Ctrl+9 SHALL select the project at that place in the title bar, as if the user had selected its tab. When no project has that place, nothing SHALL change.

#### Scenario: Second project
- **WHEN** three projects are open and the user presses Cmd/Ctrl+2
- **THEN** the project with the second tab is selected

#### Scenario: No such project
- **WHEN** three projects are open and the user presses Cmd/Ctrl+5
- **THEN** the selected project and the screen do not change

### Requirement: Closing closes what the user works in
Cmd/Ctrl+W SHALL close the terminal that has the focus, or else what the drawer shows, or else the session on view. It SHALL ask what the close controls ask. It MUST NOT close a project or the window.

#### Scenario: File open
- **WHEN** the drawer shows a file and the user presses Cmd/Ctrl+W
- **THEN** the drawer closes and the session stays open

#### Scenario: No file open
- **WHEN** nothing is open in the drawer and the user presses Cmd/Ctrl+W in a session whose agent works
- **THEN** the app asks before it closes the session

#### Scenario: Terminal has the focus
- **WHEN** the focus is in a terminal of the side panel and the user presses Cmd/Ctrl+W
- **THEN** that terminal closes, and the file and the session stay open

#### Scenario: New session chat on view
- **WHEN** nothing is open in the drawer, the new session chat is on view and the user presses Cmd/Ctrl+W
- **THEN** nothing closes, and the message of the new session is kept

### Requirement: One shortcut starts a session
The shortcut "New Session" SHALL show the new session chat of the selected project. Its default SHALL be Cmd/Ctrl+N. When a shortcut that the user saved earlier uses these keys, that one SHALL keep them, and "New Session" SHALL be unassigned.

#### Scenario: Default
- **WHEN** the user presses Cmd/Ctrl+N on the Pull Requests screen
- **THEN** the new session chat of the selected project is shown

#### Scenario: Saved shortcut uses the keys
- **WHEN** the user had given Cmd/Ctrl+N to another action before the update
- **THEN** that action and every other saved shortcut keep their keys
- **AND** Settings shows "New Session" as unassigned
