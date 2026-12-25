# conversation-content Specification

## Purpose

Defines how the conversation shows what the agent and the user write: collapsed blocks, tables, code, and what the user can do with them.

## Requirements

### Requirement: Collapsed blocks keep their title
A `<details>` block in Markdown SHALL show as a block with its title, closed unless it says that it is open, and SHALL hold the Markdown between its tags. An insight that Claude frames with lines SHALL show as an open block of the same kind. No other raw HTML SHALL be shown. Find SHALL open a closed block that holds the current match.

#### Scenario: Long log
- **WHEN** a reply has a `<details>` block with a summary and a list
- **THEN** only the title shows, and choosing it shows the list

#### Scenario: Still being written
- **WHEN** the end of the block has not arrived yet
- **THEN** what arrived is already in the block, and the text after its end is outside of it

### Requirement: A table can be copied
A table SHALL offer to copy it while the pointer or the focus is on it. The copy SHALL be a table where rich text can be pasted, and its Markdown elsewhere.

#### Scenario: Paste into an editor
- **WHEN** the user copies a table and pastes it into a text file
- **THEN** the file holds the Markdown of the table

### Requirement: Code blocks can be read, run and previewed
Long lines of a code block SHALL wrap until the user turns that off for the block. A shell block of a finished reply SHALL offer to run it, which opens a terminal in the folder of the session with that command. A Markdown block SHALL show what it makes, and its source on request. Copy SHALL always give the source.

#### Scenario: Run a command
- **WHEN** the user chooses "Run" on a shell block
- **THEN** the side panel shows a new terminal of the session's folder, named after the command, in which it runs once

#### Scenario: Folder is gone
- **WHEN** the folder of the session no longer exists
- **THEN** its shell blocks do not offer to run

### Requirement: A long message is cut off
A message of the user that is longer than about a dozen lines SHALL show its start, with a button that shows all of it. The choice SHALL last while the conversation is open. Find and a jump to a citation SHALL show all of a message that they lead to.

#### Scenario: Pasted log
- **WHEN** the user sends a log of 60 lines
- **THEN** the conversation shows its first lines and "Show full message"

### Requirement: A plan stays in the conversation
A plan that an agent proposes SHALL show as it reads, with a button to copy it. While the user is asked about it, the request SHALL show it. Afterwards it SHALL stay in the conversation when the work of its turn is folded, and a long one SHALL be cut off like a long message.

#### Scenario: Approved plan
- **WHEN** the user approves a plan and the agent finishes the work
- **THEN** the plan is still on view between the message of the user and the answer

### Requirement: Pictures show in the conversation
A picture that a reply names by the path of a file SHALL show in the reply, also when the file is outside the folder of the session. What an agent looked at SHALL show as thumbnails below its steps, without opening a step. Choosing a picture SHALL show it in full. When a file is gone, its place SHALL say so.

#### Scenario: Before and after
- **WHEN** a reply has a table with a picture in each cell
- **THEN** both pictures show side by side in the table

#### Scenario: Screenshots that the agent checked
- **WHEN** an agent has read three screenshots
- **THEN** three thumbnails show below its steps, until the work of the turn is folded

### Requirement: Links open where the user works
A link to a pull request or an issue SHALL show its kind, and the state of a pull request that the app knows. When the repository is one of a project, choosing the link SHALL open the item in the app, and with Cmd or Ctrl on GitHub. A link that points into an item, such as to a comment, SHALL open on GitHub. The menu of such a link SHALL offer both places and the address.

The menu of a file SHALL offer to open the file, to open its uncommitted changes when it is in the folder of the session, to copy its whole path, and on macOS to reveal it in Finder.

#### Scenario: Pull request of a project
- **WHEN** a reply links to a merged pull request of an open project and the user chooses it
- **THEN** the link reads "Merged" and the Pull Requests screen shows its details

#### Scenario: Another repository
- **WHEN** the repository of the link belongs to no project
- **THEN** the browser opens the link

#### Scenario: File without changes
- **WHEN** the user chooses "Open changes" for a file that has none
- **THEN** the app says so

### Requirement: A passage can be asked about aside
When the user selects a passage of a conversation with Claude, the app SHALL offer to ask about it aside, next to citing it. Asking aside SHALL open the panel of the side questions with the passage, SHALL leave the message box as it is, and SHALL add nothing to the conversation. The panel SHALL take further questions, and Claude SHALL get the last ones with their answers. A question that could not be asked SHALL come back to the panel with its passage.

#### Scenario: Question about a sentence
- **WHEN** the user selects a sentence, chooses "Ask aside" and asks "Which loop?"
- **THEN** the panel shows the answer below the passage, and the conversation has no new message

#### Scenario: Agent without side questions
- **WHEN** the agent of the session does not take side questions
- **THEN** the app only offers to cite the passage
