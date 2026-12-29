# side-panel Specification

## Purpose

Defines the panel beside a session: the tabs that the user opens in it for files, changes, side chats, workers, subagents, background commands, terminals and the log, how they close, and when the panel lies over the session.

## Requirements

### Requirement: The panel has only the tabs that the user opened
The side panel SHALL have no fixed tabs. While nothing is open, it SHALL list what it offers: the files, the changes and the terminals of the folder on view, and side chats. While what is on view cannot have a side chat, that entry SHALL say what it needs and SHALL open nothing. The button "+" after the tabs SHALL offer the same in a menu, and so SHALL Cmd/Ctrl+T while the focus is in a panel with something on view. When the menu closes without a choice, the focus SHALL be back where it was. While the list or this menu shows, the first letter of an entry SHALL open it too, unless the user types elsewhere. Files, the Diff and the log of a session SHALL have one tab each, and so SHALL every open file, every side chat, every worker, every subagent, every command in the background and every terminal that the user did not put beside another one.

#### Scenario: Nothing open
- **WHEN** nothing is open and the user presses D with the focus in the panel
- **THEN** the panel shows the Diff tab

#### Scenario: Another tab by keys
- **WHEN** the focus is in a terminal of the panel and the user presses Cmd/Ctrl+T and then F
- **THEN** the panel shows the files with the focus there, and no terminal starts

#### Scenario: The user writes a message
- **WHEN** nothing is open and the user types "f" in the message box
- **THEN** the message has that letter, and the panel stays as it is

#### Scenario: File from the conversation
- **WHEN** the user chooses a file that the agent named in the conversation
- **THEN** the side panel shows that file beside the conversation, and has the focus

#### Scenario: File without a project
- **WHEN** no project is open and the user opens a file by its path
- **THEN** the side panel shows that file

### Requirement: A worker can be beside the session that started it
Choosing a worker in its session SHALL show its conversation in a tab beside that session, where the user can read it, write to it and stop it. The tab SHALL show the state of the worker, and closing it SHALL leave the worker as it is. The panel SHALL offer to show the worker in place of the session. What the worker asks SHALL show in the session beside it, and in the tab only while the panel lies over that session. A file that the worker names SHALL open from the folder of the worker, in a tab that says so.

#### Scenario: Follow a worker
- **WHEN** the user chooses a running worker in the session that started it
- **THEN** the panel shows what the worker does, and the session stays on view

#### Scenario: Worker asks for an approval
- **WHEN** a worker whose tab is on view asks for an approval
- **THEN** the session beside it shows the request, and the tab says that the worker waits

#### Scenario: Panel over the session
- **WHEN** the panel lies over the session and the worker in it asks for an approval
- **THEN** the tab shows the request

#### Scenario: In place of the session
- **WHEN** the user chooses to show the worker as a thread and it has no tabs of its own
- **THEN** the worker takes the place of the session, and the panel closes

#### Scenario: Same file in both folders
- **WHEN** a file of the session is open and the user chooses the file with the same path in the conversation of the worker
- **THEN** each has a tab, with the text from its own folder

### Requirement: A subagent or a background command can be beside its session
Choosing a subagent, or a command that runs in the background, SHALL show it in a tab beside its session: the conversation of the subagent, to which the user can write while it runs, or the output of the command. The tab SHALL show its state and SHALL let the user stop it. Closing the tab SHALL leave it as it is. Closing the tab of a worker or a side chat SHALL also close the tabs of its subagents and commands.

#### Scenario: Two subagents
- **WHEN** the user chooses one subagent and then another one
- **THEN** each has a tab, and the session stays on view beside them

#### Scenario: Command ends
- **WHEN** a command ends while its tab is on view
- **THEN** the tab keeps its output and says how it ended

#### Scenario: Subagent of a worker
- **WHEN** the user chooses a subagent in the conversation of a worker beside the session
- **THEN** it shows in a tab of the same panel and goes on to follow the subagent

### Requirement: Terminals are tabs that can be split
"Terminal" SHALL start a shell in the folder on view, in a new tab. The tabs of the terminals SHALL come after the others and SHALL show in every session of the folder, but what is on view SHALL be up to each session. The user SHALL be able to split a terminal to the right or down, which starts another shell in the same tab. The terminals of one tab SHALL all lie the way that was chosen last, and SHALL do so again after a restart of the app. Closing one of them SHALL end that one, and closing the tab SHALL end all of them. A terminal that ends by itself SHALL go too. When the last terminal is gone, the panel SHALL show what was on view before the terminals.

#### Scenario: Split
- **WHEN** "Dev server" is on view and the user chooses "Split down"
- **THEN** the same tab shows a new shell below it, which has the focus

#### Scenario: One of two closes
- **WHEN** two terminals share a tab and the user closes one of them
- **THEN** the other one has the whole tab and the focus, and goes on

#### Scenario: Last other tab closes
- **WHEN** a terminal runs, the Diff is the only other tab, and the user closes it with Cmd/Ctrl+W and presses these keys again
- **THEN** the terminal keeps running

#### Scenario: Session comes on view
- **WHEN** the user selects a session whose panel shows a terminal
- **THEN** the terminal is on view, and the message box has the focus

### Requirement: Links in terminals open in the browser
A web address in the output of a terminal, and a link that a program writes there with a text of its own, SHALL be underlined while the mouse is over it, with a hint of how to open it. Cmd+click, or Ctrl+click outside macOS, SHALL open it in the browser. A click without this key SHALL open nothing. The same SHALL hold for floating terminals and terminal windows.

#### Scenario: Dev server
- **WHEN** a dev server prints http://localhost:3000/ and the user chooses it with Cmd+click
- **THEN** the browser opens this address

#### Scenario: Selecting an address
- **WHEN** the user drags over an address to select it
- **THEN** it is selected and the browser does not open

### Requirement: Tabs belong to their session
Each session SHALL have its own tabs, and so SHALL the new session chats of a project together. Selecting another session or project SHALL keep them, with unsaved edits, until the user returns. Tabs SHALL come back after a restart of the app, and SHALL go when their session is closed.

#### Scenario: Two sessions
- **WHEN** the user edits a file in one session and selects another session
- **THEN** the panel shows the tabs of the other session, and nothing is asked
- **AND** the file is on view again with its edits when the user returns

#### Scenario: Restart
- **WHEN** the user opens two files and the Diff in a session and restarts the app
- **THEN** the session has the same tabs

### Requirement: A file that was only looked at gives way to the next one
A file SHALL open in a temporary tab, whose name is in italics. The next file SHALL take its place, until the user double-clicks the tab, presses Enter on it or changes the file.

#### Scenario: Browsing
- **WHEN** the user clicks one file after the other in the tree
- **THEN** one tab shows the last of them

#### Scenario: Edited file
- **WHEN** the user types in a file and opens another one
- **THEN** both have a tab, and nothing is asked

### Requirement: The tab of a file has a menu
The context menu of the tab of a file SHALL offer to copy its whole path, on macOS to reveal it in Finder, to close it and to close the other files. For a file in the folder on view, or in that of the worker it belongs to, it SHALL also offer to copy its path in that folder and to open its uncommitted changes. Closing the other files SHALL ask about unsaved edits, and SHALL leave the tabs that are no files, because closing a terminal or a side chat ends it. The menu SHALL also open with the keyboard.

#### Scenario: Copy the path
- **WHEN** the user chooses "Copy path" on the tab of a file in a worktree
- **THEN** the clipboard has the absolute path of the file in that worktree

#### Scenario: File outside the folder
- **WHEN** the user opens the menu of a file that is outside the folder
- **THEN** it offers neither a relative path nor changes

#### Scenario: Close the other files
- **WHEN** three files and a terminal are open, one of the files has unsaved edits, and the user closes the others from the menu of another file and cancels the question
- **THEN** the file with the edits stays open, and so does the terminal

### Requirement: A file is beside its tree and keeps the place of the reader
Beside a file the panel SHALL show the tree with the file selected, unless the user hid the tree or the panel is narrow. A file whose tab comes on view again SHALL be where the reader left it. While a file without edits is on view, what an agent changes in it SHALL show within 10 seconds, and the reader SHALL keep their place.

#### Scenario: Back to a file
- **WHEN** the user reads the end of a file, looks at another tab and returns
- **THEN** the end of the file is on view

#### Scenario: Agent changes the file
- **WHEN** an agent adds lines at the start of the file on view
- **THEN** the file has them within 10 seconds, and the lines that the user reads stay on view

### Requirement: Unsaved edits are not lost
The app SHALL ask whether to save or discard unsaved edits before the tab of their file closes, before its session is closed and before the app quits. When the user cancels, nothing SHALL change.

#### Scenario: Tab closed
- **WHEN** a file has unsaved edits and the user closes its tab
- **THEN** the app asks first, and after "Cancel" the tab is still open with the edits

#### Scenario: Session closed
- **WHEN** the user closes a session in which two files have unsaved edits
- **THEN** the app asks about each of them before it ends the session

### Requirement: The Diff tab shows all changes of one kind
The Diff tab SHALL show the files that are not committed, those that the branch changed since it left another one, or those of one commit, as the user chooses. The branch SHALL be compared with the default branch as the remote has it, until the user chooses another one. The files SHALL follow each other with their diffs in the order of the tree, and a tree of them SHALL bring one into view. The tab SHALL say how many files and lines changed, and SHALL offer to push the branch and to open its pull request.

#### Scenario: Agent works
- **WHEN** the Diff tab shows the uncommitted changes and an agent changes a file
- **THEN** its new diff shows within 10 seconds, and what the user reads stays in place

#### Scenario: Everything committed
- **WHEN** nothing is uncommitted
- **THEN** the tab says so and offers to compare the branch with the default one

#### Scenario: Large file
- **WHEN** a lock file has thousands of changed lines
- **THEN** it is folded until the user opens it

### Requirement: The panel can lie over the session
The user SHALL be able to maximize the panel over the session. Cmd/Ctrl+Enter SHALL maximize an open panel and restore it, except in a message box or a comment, where it sends. Its button and Esc SHALL restore it too, and so SHALL another session that comes on view. While the focus is in the message box, in a terminal or in a file with Vim keys, Esc SHALL keep the meaning that it has there, and what Esc can close inside the panel SHALL close first. In a window without room for both, what the user opens in the panel SHALL lie over the session.

#### Scenario: Smallest window
- **WHEN** the window is 960×600, Vim keys are off and the user opens a file from the conversation
- **THEN** the file lies over the session, and the button that closes its tab is in view
- **AND** Esc shows the conversation again, where it was

#### Scenario: Cmd+Enter
- **WHEN** the focus is in a file or a terminal of the panel and the user presses Cmd/Ctrl+Enter twice
- **THEN** the panel lies over the session and then beside it again
- **AND** neither the file nor the shell gets the key

#### Scenario: Search inside a file
- **WHEN** the panel is maximized, the search field of the file is open and the user presses Esc in it
- **THEN** the search field closes and the panel stays maximized

#### Scenario: Vim keys
- **WHEN** the panel is maximized and the user presses Esc twice in insert mode of a file with Vim keys
- **THEN** the file is in normal mode and the panel stays maximized
