# Spec Delta

## ADDED Requirements

### Requirement: Keys lead from session to session
The shortcuts "Next Thread or Tab" and "Previous Thread or Tab" SHALL show the session below or above the one on view, in the order of the sidebar and round its ends, with the focus in its message box. While the focus is in the side panel and a tab is open there, they SHALL show its next or previous tab instead, and the focus SHALL stay in the panel. They SHALL work while the sidebar is hidden. Their defaults SHALL be Cmd/Ctrl+Shift+] and Cmd/Ctrl+Shift+[.

#### Scenario: Next thread
- **WHEN** the first of three sessions is on view, the focus is in its message box and the user presses Cmd/Ctrl+Shift+]
- **THEN** the second session is on view, and its message box has the focus

#### Scenario: Round the end
- **WHEN** the last session is on view and the user presses Cmd/Ctrl+Shift+]
- **THEN** the first session is on view

#### Scenario: Collapsed workers
- **WHEN** a session with collapsed workers is on view and the user presses Cmd/Ctrl+Shift+]
- **THEN** the session after its workers is on view, and the workers stay collapsed

#### Scenario: Focus in the side panel
- **WHEN** a file and a terminal are open, the focus is in the text of the file and the user presses Cmd/Ctrl+Shift+]
- **THEN** the terminal is on view and has the focus, and the session stays the same

### Requirement: One shortcut leads to what waits for the user
The shortcut "Next Thread Waiting for You" SHALL show the next session or side chat that waits for an answer, in any project, and then those that have finished or failed since the user last viewed them. Pressed again and again, it SHALL reach each of them. When there is no other one, it SHALL say so and change nothing. Its default SHALL be Cmd/Ctrl+Shift+J.

#### Scenario: Another project
- **WHEN** a session of another project asks for approval and the user presses Cmd/Ctrl+Shift+J
- **THEN** that project is selected and the session is on view

#### Scenario: Three that wait
- **WHEN** three sessions wait and the user presses the keys three times without answering
- **THEN** each of the three was on view once

#### Scenario: Side chat
- **WHEN** only a side chat waits and the user presses the keys
- **THEN** its session is on view, with the side chat beside it

#### Scenario: Nothing waits
- **WHEN** no other session waits or has news and the user presses the keys
- **THEN** the app says so, and the same session stays on view

### Requirement: Keys move the focus between the areas of a project
The shortcuts "Focus Area on the Left" and "Focus Area on the Right" SHALL move the focus between the threads in the sidebar, the message box and the side panel, leaving out what is hidden. In the side panel the focus SHALL go to what takes keys there. The terminals that share a tab SHALL count as one area each. Their defaults SHALL be Cmd/Ctrl+Option+Left and Cmd/Ctrl+Option+Right.

#### Scenario: From a terminal to the message
- **WHEN** the focus is in a terminal of the side panel and the user presses Cmd+Option+Left
- **THEN** the message box has the focus, and the terminal stays on view

#### Scenario: Two terminals in one tab
- **WHEN** two terminals share a tab, the focus is in the first one and the user presses Cmd+Option+Right
- **THEN** the second terminal has the focus

#### Scenario: File that can only be read
- **WHEN** the side panel shows a read-only file, the focus is in the message box and the user presses Cmd+Option+Right and Page Down
- **THEN** the text of the file scrolls

#### Scenario: To the threads
- **WHEN** the focus is in the message box and the user presses Cmd+Option+Left
- **THEN** the row of the session on view has the focus

#### Scenario: Empty side panel
- **WHEN** nothing is open in the side panel and the user presses Cmd+Option+Right in the message box and then T
- **THEN** a terminal opens

### Requirement: Page keys scroll what the user reads
Page Up and Page Down SHALL scroll the conversation while the focus is in its message box, unless the message is longer than the box. While the focus is on the side panel itself or on its tabs, they SHALL scroll the changes or the log on view. The focus SHALL stay where it is.

#### Scenario: Reading from the message box
- **WHEN** a long conversation is on view, the focus is in the message box and the user presses Page Up
- **THEN** the conversation shows the part above, and the message box keeps the focus

#### Scenario: Agent goes on writing
- **WHEN** the user has scrolled up with Page Up and the agent writes more
- **THEN** the conversation stays where the user reads

#### Scenario: Changes
- **WHEN** the user opens the Diff with its shortcut and presses Page Down
- **THEN** the changes scroll

### Requirement: Keys open and arrange the side panel
Shortcuts SHALL open the files (Cmd/Ctrl+Shift+E), the Diff (Cmd/Ctrl+Shift+G) and a new terminal (Cmd/Ctrl+T) of the folder on view, with the focus there. While the focus is in the panel, Cmd/Ctrl+T SHALL offer everything that the panel can open instead. Cmd/Ctrl+Shift+Enter SHALL maximize and restore the panel, and SHALL open a closed one for it. While the focus is in a terminal of the panel, Cmd/Ctrl+D SHALL split it to the right and Cmd/Ctrl+Shift+D down.

#### Scenario: Files
- **WHEN** the side panel is closed and the user presses Cmd/Ctrl+Shift+E and then the down arrow and Enter
- **THEN** the panel shows the files, and the chosen one opens

#### Scenario: Split
- **WHEN** the focus is in a terminal and the user presses Cmd/Ctrl+D
- **THEN** the same tab shows a new shell on the right, which has the focus

#### Scenario: Maximize from the message box
- **WHEN** the Diff is on view beside the session, the focus is in the message box and the user presses Cmd/Ctrl+Shift+Enter
- **THEN** the Diff lies over the session and the panel has the focus
- **AND** the same keys show both again

#### Scenario: Another screen
- **WHEN** the Issues screen is on view and the user presses Cmd/Ctrl+T
- **THEN** no terminal starts

### Requirement: One shortcut opens the model picker
The shortcut "Choose Model and Permissions" SHALL open the model picker of the message box on view, also in a new session chat, with the focus in its search. When the picker closes, the focus SHALL be back where it was, or in the message box after the command palette. Its default SHALL be Cmd/Ctrl+Option+/.

#### Scenario: Another model without the mouse
- **WHEN** the user presses Cmd+Option+/ in the message box, types the name of a model, and presses Enter and Esc
- **THEN** the session has that model, and the message box has the focus

### Requirement: The shortcuts can be looked up at once
The shortcut "Keyboard Shortcuts" SHALL open Settings at the list of shortcuts, with the focus in its search. The list SHALL show them in groups. Its default SHALL be Cmd/Ctrl+/.

#### Scenario: Look up a key
- **WHEN** the user presses Cmd/Ctrl+/ in the message box
- **THEN** Settings shows the list of shortcuts in groups, and what the user types searches it
- **AND** the focus is back in the message box after Esc

### Requirement: Defaults keep clear of keys that have a use
A default SHALL NOT be a key combination that macOS uses in every app: its system shortcuts, the entries of the menu bar, those of its Services and the keys that edit text. Where the app has a use for such a combination already, that use SHALL win: in the text of a file its editing keys, and in a message box the keys that send.

#### Scenario: Editing a file
- **WHEN** the focus is in the text of a file and the user presses Cmd+D or Cmd+/
- **THEN** the editor selects the next occurrence or comments the line, and neither a terminal nor Settings opens

### Requirement: A new default leaves the keys of the user alone
When a shortcut that the user saved earlier uses the default keys of a shortcut that comes with an update, the saved one SHALL keep them, and the new one SHALL be unassigned.

#### Scenario: Keys are taken
- **WHEN** the user had given Cmd/Ctrl+T to "Toggle Theme" before the update
- **THEN** these keys still change the theme, every other saved shortcut stays, and Settings shows "New Terminal or Tab" as unassigned

### Requirement: Details beside a list do not switch the shortcuts off
While the details of a pull request or an issue are open beside their list, the shortcuts SHALL work as on every other screen.

#### Scenario: Command palette over a pull request
- **WHEN** the details of a pull request are open and the user presses Cmd/Ctrl+K
- **THEN** the command palette opens, and the details stay open below it

#### Scenario: Back to a project
- **WHEN** the details of an issue are open and the user presses Cmd/Ctrl+1
- **THEN** the first project is on view
