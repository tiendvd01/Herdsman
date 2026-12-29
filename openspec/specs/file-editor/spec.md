# file-editor Specification

## Purpose

Defines how the user edits the text of a file in the side panel and of a skill: the keys of Vim that they can turn on, how these save and close a file, and which part of the typing reaches the text.

## Requirements

### Requirement: Skills are edited where they are listed
The Skills screen SHALL open the text of a skill for editing when the user presses its row, also of a skill of Claude and of a global one, which all projects share. The editor SHALL be the one of files, with the focus in the text, and SHALL wrap long lines. When the skill has other files, the editor SHALL list them. It SHALL hold one file at a time, and SHALL ask about unsaved edits before another one takes its place. After a save the list SHALL show the name and the description that the file has now. The app SHALL NOT change files outside of the skills in the list.

#### Scenario: Edit a global skill
- **WHEN** the user presses a global skill, changes its description and saves
- **THEN** the file in the config folder of Claude has the change, and the list shows the new description

#### Scenario: Go to another skill with unsaved edits
- **WHEN** a skill has unsaved edits and the user presses another one
- **THEN** the app asks whether to save or discard them, and after "Cancel" the first skill stays open with its edits

#### Scenario: Skill that is a link
- **WHEN** the folder of a skill is a link to a folder elsewhere and the user saves the skill
- **THEN** the file in that folder has the change, and the link stays

#### Scenario: Name that Herdsman would not accept
- **WHEN** the user gives a skill of Claude a name with a colon and saves
- **THEN** the skill stays in the list

### Requirement: Files outside the project can be edited
A file that the user opens by its absolute path, or from a link in a conversation, SHALL be editable also when it is outside the folder of the project or the thread. Only a file that the user may not write SHALL show as read-only. A save SHALL NOT replace a change that was made on disk after the file was read, and SHALL keep a link to the file a link.

#### Scenario: Edit a file in the home folder
- **WHEN** the user opens a file outside the project with Quick Open, changes it and saves
- **THEN** the file on disk has the change

#### Scenario: File without write permission
- **WHEN** the user opens a file outside the project that they may not write
- **THEN** the editor says that it is read-only and offers no save

#### Scenario: Changed on disk meanwhile
- **WHEN** a file outside the project changed on disk after the user edited it, and they save
- **THEN** the app says why it cannot save, and the edits stay

### Requirement: Vim keys are a choice of the user
Settings SHALL offer Vim keys for the editor of files, off until the user turns them on. The choice SHALL apply at once, also to a file that is open, and SHALL last after a restart. Unsaved edits SHALL stay.

#### Scenario: Never turned on
- **WHEN** the user has not turned on Vim keys and types "dd" in a file
- **THEN** the text has these two letters

#### Scenario: Turned on while a file is open
- **WHEN** a file with unsaved edits is open and the user turns on Vim keys
- **THEN** the file is in normal mode and still has its unsaved edits

### Requirement: The editor has the modes of Vim
With Vim keys on, a file SHALL open in normal mode, and the editor SHALL name the mode. In normal and visual mode a key SHALL be a command, and one without a meaning in Vim SHALL NOT change the text. Esc and "jk" SHALL lead from insert mode to normal mode. A file that cannot be changed SHALL take motions and searches, and its text SHALL stay as it is.

#### Scenario: Change a word
- **WHEN** the user presses "cw" on a word, types another one and then "jk"
- **THEN** the new word stands in place of the old one, without "jk", and the editor names normal mode

#### Scenario: Undo a change
- **WHEN** the user changes a word with "ciw", types two lines with a pause between them, leaves insert mode and presses "u" once
- **THEN** the text is as it was before "ciw"

#### Scenario: Key that Vim does not use
- **WHEN** the user presses Ctrl+K in normal mode
- **THEN** the text does not change

#### Scenario: Read-only file
- **WHEN** a file is read-only and the user presses "w", "dd" and "i"
- **THEN** the cursor moves for "w", the text stays as it is, and the editor stays in normal mode

#### Scenario: Whole lines of a wide file
- **WHEN** a line is wider than the editor and the user selects it with "V"
- **THEN** the start of the lines stays in view

### Requirement: Commands save and close a file
With Vim keys on, ":w" SHALL save the file, ":q" SHALL close its tab and ask about unsaved edits as the button of the tab does, ":q!" SHALL close it without its unsaved edits, and ":wq" and ":x" SHALL save and then close it. A file that could not be saved SHALL stay open with its edits.

#### Scenario: Close with unsaved edits
- **WHEN** a file has unsaved edits and the user enters ":q"
- **THEN** the app asks whether to save or discard them, and after "Cancel" the editor has the focus again

#### Scenario: Close without the edits
- **WHEN** a file has unsaved edits and the user enters ":q!"
- **THEN** the tab closes without a question, and the file on disk is as it was

#### Scenario: Save fails
- **WHEN** the file changed on disk after the user edited it, and they enter ":wq"
- **THEN** the app says why it cannot save, and the tab stays open with the edits

### Requirement: What Vim takes is on the clipboard
With Vim keys on, text that the user yanks, deletes or changes without naming a register SHALL be on the clipboard too.

#### Scenario: Yank into a message
- **WHEN** the user presses "yy" on a line and then Cmd+V in the message box
- **THEN** the message has that line

#### Scenario: Named register
- **WHEN** the user presses the keys for yanking a line into register a
- **THEN** the clipboard has what it had before

### Requirement: A file that the user opens takes the keys
With Vim keys on, the text of a file SHALL have the focus once the user opens the file or presses its tab, and when the tab before it closes. A file that the user chooses in the tree SHALL leave the focus there. When a session comes on view, its message box SHALL have the focus.

#### Scenario: Quick Open
- **WHEN** the user opens a file with Quick Open and presses "j"
- **THEN** the cursor is on the second line

#### Scenario: From file to file
- **WHEN** two files are open and the user enters ":q" in one of them
- **THEN** the other file is on view, and its text has the focus

#### Scenario: Session comes on view
- **WHEN** the user selects a session whose panel shows a file
- **THEN** the message box has the focus

### Requirement: Letters are composed only in insert mode
On macOS, while the text of a file is in normal or visual mode and has the focus, a program that composes letters out of several keys MUST NOT get the keys of the user. In insert mode, elsewhere in the app and in all other apps it SHALL get them as before.

#### Scenario: Telex in normal mode
- **WHEN** such a program is on for Vietnamese and the user presses "w" and "dd" in normal mode
- **THEN** the cursor goes to the next word, and the line is deleted

#### Scenario: Telex in insert mode
- **WHEN** such a program is on for Vietnamese and the user types "dd" in insert mode
- **THEN** the text has "đ"

#### Scenario: Another app
- **WHEN** a file is in normal mode with the focus and the user goes to another app
- **THEN** Vietnamese is composed there

#### Scenario: Search
- **WHEN** the user presses "/" in normal mode and types a Vietnamese word
- **THEN** its letters are composed
