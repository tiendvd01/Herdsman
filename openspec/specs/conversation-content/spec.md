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

### Requirement: A subagent has one row
A subagent and the call that started it SHALL show as one row in the conversation, with its task, its kind, the number of its steps, its time and its own state. The row SHALL say when the subagent waits for the user, and choosing it SHALL show the subagent in the side panel. When the work of a turn is folded, the subagents that ended in the turn SHALL be folded with it, and those that still run or ended later SHALL stay in view.

#### Scenario: Subagent in the background
- **WHEN** a subagent goes on after the call that started it has returned
- **THEN** its row says that it is in progress

#### Scenario: Approval
- **WHEN** a command of a subagent waits for an approval
- **THEN** its row and its entry in the list of agents say that it waits

#### Scenario: Turn ends
- **WHEN** a turn ends in which one subagent has ended and another one goes on
- **THEN** the first one is folded with the work of the turn, and the second one stays in view, also once it ends

### Requirement: A command has one row
A command that the agent runs SHALL show as one row in the conversation, also while it runs in the background and once it ends there. The closed row SHALL show what the agent says about the command, if anything, and the command without the folder and the variables that it starts with. The two SHALL be on one line where the row is wide, and on two lines where it is narrow. Each SHALL be cut at the end of its line. The open row SHALL show the whole command and its output. Both SHALL show the command in the colors of its syntax, as SHALL the card that asks to run it. A command in the background whose call is not in the conversation SHALL have a row of its own, of two lines at most.

#### Scenario: Long command in the background
- **WHEN** a command of many lines moves to the background
- **THEN** the command stays on one line of its row, the row says that it runs in the background, and no second row shows

#### Scenario: Turn ends first
- **WHEN** the turn ends while a command still runs in the background
- **THEN** its row goes on to say so, until the command has ended

#### Scenario: With a description
- **WHEN** the agent runs `cd /work/app; pnpm test` and says "Run the tests" about it
- **THEN** the closed row shows "Run the tests" and `pnpm test`

#### Scenario: No description
- **WHEN** the agent runs `cd /work/app; S=/tmp/x; git status` and says nothing about it
- **THEN** the closed row shows `git status`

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
A picture that a reply names by the path of a file SHALL show in the reply, also when the file is outside the folder of the session. What an agent looked at SHALL show as thumbnails below its steps, without opening a step. Choosing a picture SHALL show it in full, no larger than its real size, and there the user SHALL be able to zoom and move it with the mouse, the trackpad and the keyboard, as in a diagram. When a file is gone, its place SHALL say so.

#### Scenario: Before and after
- **WHEN** a reply has a table with a picture in each cell
- **THEN** both pictures show side by side in the table

#### Scenario: Screenshots that the agent checked
- **WHEN** an agent has read three screenshots
- **THEN** three thumbnails show below its steps, until the work of the turn is folded

#### Scenario: Small text in a screenshot
- **WHEN** the user opens a screenshot and pinches over a part of it
- **THEN** that part grows under the pointer, and a drag moves the picture

### Requirement: Nothing loads from the web by itself
What an agent writes SHALL NOT make the app request something from the web without the user, because the address can carry what the agent has read. A picture of another host than GitHub SHALL show as a link with its name. A chart or a diagram SHALL NOT load data or pictures. The same SHALL hold for plans, questions, side chats, notes and the preview of Markdown files, and in development too.

#### Scenario: Picture on the web
- **WHEN** a reply has a picture of example.com
- **THEN** nothing is requested from example.com, and choosing the link opens the picture in the browser

#### Scenario: Chart with data on the web
- **WHEN** a reply has a chart whose data is at an address on the web
- **THEN** nothing is requested, and the chart stays empty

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

### Requirement: Agents know what the conversation can show
The instructions of every new session of Claude and Codex, workers included, SHALL say how to show pictures, links to files, diagrams, charts and collapsed blocks, and when to use the tools that show a message or a page. They SHALL come after the instructions of the user and SHALL NOT replace them.

#### Scenario: Own instructions of Codex
- **WHEN** the user has developer instructions in the configuration of Codex
- **THEN** a new session gets them first, and those of the app after them

### Requirement: An agent can show a message in the middle of its work
An agent SHALL have a tool that shows a Markdown message at once. The message SHALL look and act like a reply, and SHALL stay in view when the work of its turn is folded. The app SHALL NOT ask the user before it. An agent that takes over the session SHALL get the message with the rest of the conversation.

#### Scenario: Draft before the work goes on
- **WHEN** the agent shows a draft, goes on working and ends its turn
- **THEN** the work is folded, and the draft is in view above the answer

### Requirement: An agent can show a page that it made
An agent SHALL have a tool that shows an HTML page in the conversation, from the call or from a file, as it was at that time. The page SHALL run its own scripts, SHALL have the colors and fonts of the theme, and SHALL be as high as its content, up to a limit. The user SHALL be able to open it full screen. It SHALL stay in view when the work of its turn is folded.

A page SHALL NOT reach the app, the files or the network, and SHALL NOT leave its frame. A link in it SHALL open in the browser, only when the user chooses it. A page that did not finish loading before the app stopped SHALL wait until the user wants to load it.

#### Scenario: Two designs to compare
- **WHEN** an agent shows a page with two designs and buttons to choose one
- **THEN** the buttons work in the conversation, and the page follows when the user changes the theme

#### Scenario: Page that sends something away
- **WHEN** the scripts of a page call a server, submit a form, go to another address or call a command of the app
- **THEN** nothing leaves the page, and it stays in its frame

#### Scenario: Page that hangs
- **WHEN** the scripts of a page never end and the user starts the app again
- **THEN** the conversation opens without the page, and offers to load it
