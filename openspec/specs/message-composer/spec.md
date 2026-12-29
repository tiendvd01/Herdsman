# message-composer Specification

## Purpose

Defines how the user sends, queues and stops work from the message box, picks commands without losing a draft, and sees the permission mode of the session.

## Requirements

### Requirement: A message sent while the agent works steers it
While a turn that can take a message runs, the main button SHALL be "Steer" whenever the message box holds text, Enter SHALL do the same, and the running turn SHALL get the message. A "Queue" button and Cmd/Ctrl+Enter SHALL send the message after the turn instead. A command, a skill of Codex, and a message for a turn that cannot take one SHALL join the queue, and the main button SHALL then read "Queue message". Stop SHALL be a separate button beside them. With no text, the main button SHALL be Stop. While the message box takes the answer to a question, its main button SHALL lead through the questions instead, Enter and Cmd/Ctrl+Enter SHALL do the same as that button, and Stop SHALL stay beside it.

#### Scenario: Text typed while working
- **WHEN** the agent works and the user sends a message with Enter
- **THEN** the running turn gets the message, and the message box is empty at once

#### Scenario: Queue instead
- **WHEN** the agent works and the user presses Cmd/Ctrl+Enter or "Queue"
- **THEN** the message waits in the queue and the agent keeps working

#### Scenario: Turn that cannot take it
- **WHEN** the turn ends before it takes the message, or Claude compacts the conversation
- **THEN** the message joins the queue

#### Scenario: Subagent runs
- **WHEN** Claude waits for a subagent or a command and the user steers
- **THEN** the subagent or the command goes on in the background, and Claude reads the message

#### Scenario: Turn that Claude started by itself
- **WHEN** Claude works on the result of a background command after its turn had ended, and the user sends a message with Enter
- **THEN** that turn gets the message

#### Scenario: Message as Claude starts by itself
- **WHEN** the user sends a message just as Claude starts a turn by itself, and Claude answers it in that turn
- **THEN** the agent is ready for the next message once that turn ends

#### Scenario: Scheduled task of a resumed thread
- **WHEN** Claude starts a scheduled task in a resumed thread before the user has sent anything
- **THEN** the app says that the agent works, and a message steers that turn

#### Scenario: Empty box while working
- **WHEN** the agent works and the message box is empty
- **THEN** the main button is Stop

#### Scenario: Question at the message box
- **WHEN** the agent waits for the answers to two questions
- **THEN** the main button reads "Next" on the first question and "Send answers" on the second, with Stop beside it
- **AND** nothing in the message box offers to queue or to steer

### Requirement: A steered message says so
A message SHALL say "Steering…" above its text and have a dashed outline until the agent has it, and say "Steered" from then on. Until Claude has read it, a cross under the message SHALL cancel it, and Claude SHALL go on with the turn as if it had not been sent. When its delivery cannot be confirmed, the message SHALL go back into the message box, before what the user has written since.

#### Scenario: Message on its way
- **WHEN** the user steers and the agent has not taken the message yet
- **THEN** the conversation shows the message with "Steering…" above its text, and the user can write the next one

#### Scenario: Message cancelled
- **WHEN** the user presses the cross under a message that Claude has not read
- **THEN** the message is gone, and Claude finishes the turn, also when the message had cut off a step already

#### Scenario: Cancelled too late
- **WHEN** the user presses the cross at the moment Claude reads the message
- **THEN** the message stays in the conversation, and the app says that the agent has it already

### Requirement: Stop names its keyboard shortcut
The Stop button SHALL tell the user that Esc in the message box also stops the agent. While the message box takes the answer to a question, Esc SHALL NOT stop the agent, and the button SHALL NOT name it.

#### Scenario: Hover Stop
- **WHEN** the user hovers or focuses Stop
- **THEN** its tooltip names Esc

#### Scenario: Esc while a question is open
- **WHEN** the agent asks three questions, the user has picked an option for two of them and presses Esc in the message box
- **THEN** the agent goes on waiting and the picks stay
- **AND** the Stop button stops the agent

### Requirement: Picking a command keeps the draft
Picking a command that takes a prompt from the commands button SHALL put the command at the start of the message and keep the text already typed. Completing a command that the user is typing SHALL replace only the typed command.

#### Scenario: Draft exists
- **WHEN** the message box holds "fix the login bug" and the user picks "/review" from the commands button
- **THEN** the message box holds "/review fix the login bug"

#### Scenario: Typing a command
- **WHEN** the user types "/rev" and picks "/review" from the suggestions
- **THEN** the message box holds "/review" followed by a space

### Requirement: The model picker shows and changes the permission mode
The button of the model picker SHALL show the permission mode of the session, with Bypass marked as a warning. The picker SHALL offer the modes of the engine, name each one and say what it allows, and mark the mode the session is in, for every engine, so that the user can return to it. Bypass SHALL be turned on only after a confirmation.

#### Scenario: Codex session in read-only mode
- **WHEN** a Codex session runs in read-only mode
- **THEN** the button of the model picker names "Read-only" and the picker marks it as the current mode
- **AND** the user can switch to another mode and back to "Read-only"

#### Scenario: Bypass chosen
- **WHEN** the user picks Bypass
- **THEN** the app asks for a confirmation, and the mode stays as it is until the user gives it

### Requirement: The toolbar stays in a short window
In a window of the minimum size, an open command or file menu and a long draft SHALL NOT push the toolbar of the message box out of the window. The menu and the draft area SHALL shrink and scroll instead, after the request cards and the task list have given up their room, and the end of a draft being typed SHALL stay in view.

#### Scenario: File menu over a long draft
- **WHEN** the window is 960×600 and the user types "@" and a letter at the end of a six-line draft
- **THEN** the send button and the model picker stay in the window
- **AND** the line being typed stays in view

#### Scenario: Large window
- **WHEN** the window is 1440×900
- **THEN** the menu and the draft keep their full height

### Requirement: The box suggests the next message
After a turn, the empty message box SHALL show in place of its hint what Claude expects the user to write next, and right after its last word a button that names the Tab key. Tab, the right arrow key and the button SHALL put the suggestion into the box, where the user can edit it, and SHALL NOT send it. Typing SHALL hide the suggestion, and an emptied box SHALL show it again until a new turn starts or the conversation is rewound. There SHALL be no suggestion while the agent works, while a message waits in the queue, and for a question. Without a suggestion, and with text in the box, Tab and the right arrow key SHALL keep their usual effect.

#### Scenario: Suggestion taken
- **WHEN** a turn has ended, the empty box shows "run the tests" and the user presses Tab or the right arrow key
- **THEN** the box holds "run the tests" with the caret at its end, and nothing is sent

#### Scenario: Own message
- **WHEN** the box shows a suggestion and the user types a message of their own
- **THEN** the suggestion is gone, and Tab moves the focus as usual

#### Scenario: Agent without suggestions
- **WHEN** a turn of Codex ends, or suggestions are turned off in the settings of Claude Code
- **THEN** the box shows its usual hint

### Requirement: The box shows the format of Markdown
The message box SHALL hold Markdown and show its format while the user types: headings, bold, italic, struck out text, code, links, quotes, and code blocks with the colours of their language. The signs of a format SHALL show only while the caret is at it. The agent SHALL get the text as it was typed. Shift+Enter in a list SHALL start its next item, and in an empty item SHALL end the list.

#### Scenario: Bold text
- **WHEN** the user types "keep **this** part"
- **THEN** the box shows "keep this part" with "this" in bold, and the agent gets "keep **this** part"

### Requirement: The text has the place of an image
An image that is pasted, dropped or picked SHALL be among the attachments above the text, and its name SHALL stand in the text at the caret, or where it was dropped. The agent SHALL get `[Image #1]`, `[Image #2]` and so on at these places, and the images in the order of the text. Images of one message SHALL have different names. An image whose name the user deletes from the text SHALL stay attached, and removing an attachment SHALL take its name out of the text. A sent message SHALL show its images above it and their names at their places in the text.

#### Scenario: Two pictures from the clipboard
- **WHEN** the user types "Move", pastes a picture, types "below" and pastes another one
- **THEN** the box shows "Move image.png below image-2.png" with both pictures above it
- **AND** the agent gets "Move [Image #1] below [Image #2]" and the two pictures in this order

#### Scenario: Image added before another one
- **WHEN** the user puts the caret before the name of an image and pastes another one
- **THEN** the agent gets the later one as `[Image #1]`
