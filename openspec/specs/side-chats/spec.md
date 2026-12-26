# side-chats Specification

## Purpose

Defines side chats: conversations of their own beside a session with Claude, where they open from, what they know, what goes back to the session, and how they end.

## Requirements

### Requirement: A side chat knows the conversation and adds nothing to it
A side chat SHALL start from a copy of what the session has said and done up to then, with the same account, model, effort, permission mode and folder. From there on both SHALL go on by themselves, also at the same time: opening a side chat SHALL work while Claude works or waits in the session, and nothing of the side chat SHALL reach the session on its own. The side chat SHALL show only its own messages. Its agent SHALL be told that it is in a side chat and SHALL NOT go on with the work of the session. It can run commands and change files like the agent of the session, but it SHALL NOT start workers or go on with another agent.

#### Scenario: Question while Claude works
- **WHEN** Claude runs the tests in the session and the user asks in a side chat what the last change was for
- **THEN** the side chat answers from the conversation before the tests have ended
- **AND** the session has no new message, and its agent goes on with the tests

#### Scenario: Session without a message
- **WHEN** nothing was sent in a session yet, or its agent is Codex
- **THEN** no side chat can be opened, and the side panel says that it needs a thread with Claude

### Requirement: Side chats open from where the question comes up
The user SHALL be able to open a side chat in the side panel, from a selected passage, which goes along as a citation, and with /side or /btw in the message box, which sends the question that follows. The message box SHALL keep what else was in it. While a new side chat is unused, another passage SHALL join it, unless the session has moved on since. A side chat that nobody used SHALL give way to the next one. When none can be opened, the app SHALL say why, and the question SHALL stay where the user wrote it.

#### Scenario: Passage
- **WHEN** the user selects a sentence of the conversation and chooses "Side chat"
- **THEN** a new side chat has the sentence as a citation in its message box, and the focus

#### Scenario: Command
- **WHEN** the user sends "/side since when is this so?" while Claude works
- **THEN** a new side chat asks "since when is this so?", and the message box of the session is empty again

#### Scenario: Question of Claude
- **WHEN** Claude asks a question in the session and the user sends "/btw what does the second option change?" from the message box
- **THEN** a side chat gets it, and the question of Claude stays open
- **AND** the message that the user was writing before is still there afterwards

#### Scenario: Claude cannot start
- **WHEN** the user sends "/side why?" and the conversation cannot be copied
- **THEN** the app says why, and the message box still has "/side why?"

### Requirement: An answer goes to the session when the user wants it
Each answer in a side chat SHALL have the button "Add to chat", which puts this answer as a citation into the message box of the session and shows that. Claude SHALL be told that the passage comes from a side chat.

#### Scenario: Answer for the session
- **WHEN** the user chooses "Add to chat" below an answer
- **THEN** the message box of the session has it as a citation of "Side chat" and the focus, and nothing is sent

### Requirement: Side chats have a tab each, named after their first question
Every side chat SHALL have its own tab in the side panel of its session, which comes back after a restart of the app. The tab SHALL have the first question as its name and SHALL tell the state of the side chat. Closing the tab SHALL end its agent. Undo SHALL bring the side chat back, where a message goes on with it, or a message that was not sent in a new one. The command palette SHALL find what was said in a side chat, and choosing it SHALL show it beside its session. The list of sessions and History SHALL NOT have side chats.

#### Scenario: Closed by mistake
- **WHEN** the user closes the tab of a side chat with two answers and chooses "Undo"
- **THEN** the tab is back with both answers, and the next message goes on with it

#### Scenario: Found again
- **WHEN** the user closed a side chat last week and searches for its words in the command palette
- **THEN** choosing it shows its session with the side chat in the side panel

### Requirement: A side chat that waits is noticed
While a side chat waits for the user, the row of its session SHALL be marked as waiting, and so SHALL the tab of its project. When the side chat is not on view, a button above the message box of the session SHALL say that it waits and SHALL show it. Notifications of a side chat SHALL lead to it.

#### Scenario: Panel closed
- **WHEN** the side panel is closed and a side chat asks for approval of a command
- **THEN** a button above the message box says so, and choosing it shows the request

### Requirement: Side chats end with their session
Closing a session SHALL end its side chats, and the app SHALL ask first when one of them works or waits for the user.

#### Scenario: Side chat works
- **WHEN** the user closes a session whose agent is idle while a side chat works
- **THEN** the app asks, and says that the side chat ends too
