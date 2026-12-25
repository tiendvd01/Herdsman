## MODIFIED Requirements

### Requirement: Closing closes what the user works in
Cmd/Ctrl+W SHALL close the terminal that has the focus, or else what the drawer shows, or else settle the session on view. It SHALL ask what the close and settle controls ask. It MUST NOT close a project or the window.

#### Scenario: File open
- **WHEN** the drawer shows a file and the user presses Cmd/Ctrl+W
- **THEN** the drawer closes and the session stays open

#### Scenario: No file open
- **WHEN** nothing is open in the drawer and the user presses Cmd/Ctrl+W in a session whose agent works
- **THEN** the app asks before it settles the session

#### Scenario: Terminal has the focus
- **WHEN** the focus is in a terminal of the side panel and the user presses Cmd/Ctrl+W
- **THEN** that terminal closes, and the file and the session stay open

#### Scenario: New session chat on view
- **WHEN** nothing is open in the drawer, the new session chat is on view and the user presses Cmd/Ctrl+W
- **THEN** nothing closes, and the message of the new session is kept
