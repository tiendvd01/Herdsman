# agent-requests Specification

## Purpose

Defines how a session shows the approvals and questions its agent raises, keeps them answerable at every window size, and sends the user's answers back to the agent.

## Requirements

### Requirement: Requests never hide the message box
The system SHALL keep the message box and its Stop control inside the window while a session shows pending approvals or questions, at every window size the app allows. Requests that do not fit SHALL scroll within an area of their own.

#### Scenario: Three requests at the default size
- **WHEN** a session has three pending requests in a 1440×900 window
- **THEN** the message box and Stop are fully visible
- **AND** the details and the Allow and Deny buttons of each request can be reached by scrolling the request area

#### Scenario: One large request at the minimum size
- **WHEN** a session asks to write a file in a 960×600 window
- **THEN** the message box and Stop are fully visible and the request's buttons can be reached

### Requirement: A plan is shown as it reads
When Claude asks to leave its plan mode, the request SHALL show the plan with its headings, lists and tables, and its buttons SHALL read "Approve plan" and "Keep planning".

#### Scenario: Plan with a table
- **WHEN** Claude proposes a plan that has a table
- **THEN** the request shows the table, and not the input of the tool

### Requirement: A request says why the agent asks
A request for an approval SHALL show the reason that the agent gave for it, above what the agent wants to do, so that a long command does not push it out of view. It SHALL show none when the agent gave none, or when the reason only says that an approval is needed.

#### Scenario: Rule of the user
- **WHEN** a rule in the settings of Claude makes it ask before a command, and Claude names that rule
- **THEN** the card shows the command and the reason

#### Scenario: No reason
- **WHEN** the agent asks to run a command and gives no reason
- **THEN** the card shows only the command

### Requirement: The deletion check of Claude does not stop a session in Bypass
Claude checks shell commands for dangerous deletions in every mode, and also stops a command that it cannot read for sure. In Bypass the system SHALL answer such a stop itself, without a request to the user: the command SHALL NOT run, and Claude SHALL be told that the user did not reject it, what the check said, and that it can send a command that deletes nothing again in plain syntax. In every other mode, and when a rule of the user asks for the command, the system SHALL show the request.

#### Scenario: Command that deletes nothing
- **WHEN** a Claude session is in Bypass and Claude runs its tests with a zsh expression that the check cannot read
- **THEN** no request is shown and the session goes on
- **AND** Claude gets the reason and can send the command again in plain syntax

#### Scenario: Deletion of the working directory
- **WHEN** a Claude session is in Bypass and Claude wants to delete the folder that it works in
- **THEN** the folder stays, and Claude is told to go on without the deletion and to tell the user about it

#### Scenario: Rule of the user
- **WHEN** a session is in Bypass and a rule in the settings of Claude asks for the same command
- **THEN** the request is shown

### Requirement: The task summary does not cover requests
The system SHALL show the list of a session's background tasks and subagents without covering pending requests or the message box.

#### Scenario: Task list opened while a request waits
- **WHEN** the user opens the task summary while a request card is shown
- **THEN** the Allow and Deny buttons of the request stay visible and can be clicked

### Requirement: Declining a set of questions says that it skips all of them
When the agent asks several questions at once, the control that declines them SHALL say that it skips all of them.

#### Scenario: Several questions
- **WHEN** the agent asks two or more questions at once
- **THEN** the control that declines them reads "Skip all"

#### Scenario: One question
- **WHEN** the agent asks a single question
- **THEN** the control that declines it reads "Skip"

### Requirement: A custom answer adds to the options of a multiple-choice question
For a question that accepts several options, the system SHALL send the ticked options and the custom answer together. For a question that accepts one option, choosing an option or typing a custom answer SHALL replace the other.

#### Scenario: Options and custom text on a multiple-choice question
- **WHEN** the user ticks two options and types a custom answer on a multiple-choice question
- **THEN** both options stay ticked and the text stays
- **AND** the agent receives the two options and the custom answer

#### Scenario: Single-choice question
- **WHEN** the user picks an option and then types a custom answer on a single-choice question
- **THEN** the option is cleared and the agent receives only the custom answer

### Requirement: Questions are answered at the message box
When the agent of a session asks the user something, the session SHALL show the question in a panel joined to the top of its message box, and the message box SHALL take an answer in the user's own words. The main button of the message box SHALL lead to the next question and, on the last one, send all answers together. The user SHALL be able to go back, to skip the questions, and to fold the panel to one line without closing the question. The question on view SHALL stay there until it ends.

#### Scenario: Own answer
- **WHEN** Claude asks a question with three options and the user types "keep the old API" in the message box and presses Enter
- **THEN** Claude receives "keep the old API" as the answer
- **AND** no message is queued or sent

#### Scenario: Set of three questions
- **WHEN** the agent asks three questions and the user has answered two of them
- **THEN** the panel shows the third question and that it is number three of three, and the main button sends the answers
- **AND** the agent receives nothing before that
- **AND** the user can go back to the second question and finds the answer there

#### Scenario: No answer yet
- **WHEN** nothing is picked and the message box is empty
- **THEN** the main button is disabled and Enter does nothing

#### Scenario: Two requests at once
- **WHEN** the agent has two open requests with questions
- **THEN** the panel shows the older one, and the other one after it has ended

#### Scenario: Another question during an answer
- **WHEN** the user types the answer to a question that Codex does not wait for, and Codex asks one that it waits for
- **THEN** the panel and the typed text stay, and the other question opens after the first one was answered or skipped

#### Scenario: Question next to an approval
- **WHEN** a question and an approval wait in the same session
- **THEN** the approval keeps its card with Allow and Deny, and the message box answers the question

#### Scenario: Answer that starts with a slash
- **WHEN** the user answers "/clear"
- **THEN** the agent receives "/clear" as the answer and the session stays open

### Requirement: The panel shows what the agent wrote
The panel SHALL show the text of the question with its formatting, the short heading that the agent gave it, and each option with its description and its preview. A question that does not fit SHALL scroll inside the panel.

#### Scenario: Option with a preview
- **WHEN** Claude offers two layouts and sends a sketch of each
- **THEN** the panel shows each sketch below its option

#### Scenario: Long question in the smallest window
- **WHEN** a question with a text of 800 characters and four options opens in a 960×600 window
- **THEN** the message box, its main button and Stop are fully visible, and the options can be reached by scrolling the panel

### Requirement: Requests that the message box does not take have a field of their own
A question of a worker in the session of its coordinator, and a request with a question whose answer is secret, SHALL be shown as a card with its own field and buttons. A secret answer SHALL be hidden while the user types it. The message box SHALL go on writing to the agent of its session.

#### Scenario: Worker asks
- **WHEN** a worker asks a question and waits, while the user views the coordinator session
- **THEN** a card with the name of the worker shows the question and takes the answer
- **AND** what the user types in the message box goes to the coordinator

#### Scenario: Secret answer
- **WHEN** Codex asks for a token and marks the answer as secret
- **THEN** the card hides the characters that the user types, and the token never appears in the message box

#### Scenario: Pick after typing in a card
- **WHEN** the user has typed an answer in a card and then picks an option
- **THEN** the option replaces the text, and nothing is sent before the user chooses the button

### Requirement: Number keys pick an option
The first nine options of the question at the message box SHALL show a number key. The key with Option or Alt SHALL pick the option, also while the user types in the message box. The digit alone SHALL do the same while the focus is in the conversation outside a text field, or nowhere. The keys SHALL NOT pick anything while the panel is folded, a dialog is open, or the session is not on view.

#### Scenario: Focus in the message box
- **WHEN** the message box has the focus and the user presses Option+2 on a Mac
- **THEN** the second option is picked and no character is typed

#### Scenario: Digit in an answer
- **WHEN** the user types "2 files" in the message box
- **THEN** the text is typed and no option is picked

#### Scenario: Keyboard that types a symbol with this key
- **WHEN** Option+2 types "@", "€" or "2" on the Mac keyboard of the user
- **THEN** the message box gets that character and no option is picked

#### Scenario: Another session waits too
- **WHEN** a session that is not on view has an open question and the user presses a number key
- **THEN** that question stays as it is

### Requirement: A pick on a single choice goes on by itself
When the user picks an option of a question that takes one option, the system SHALL show the pick for a short moment and then go on to the next question. On the last question it SHALL send the answers. Typing SHALL stop this. A question that takes several options SHALL wait for the main button.

#### Scenario: One question
- **WHEN** the agent asks a single question that takes one option and the user clicks an option
- **THEN** the option is marked, and the agent receives it without another click

#### Scenario: Wrong option
- **WHEN** the user picks an option and at once picks another one
- **THEN** only the second one is used

#### Scenario: Next project at once
- **WHEN** the user picks an option and goes to another project before the pick was sent
- **THEN** the agent receives the answer

#### Scenario: Several options
- **WHEN** the user ticks an option of a question that takes several
- **THEN** the panel stays on that question until the user chooses the main button

### Requirement: Answers in progress are kept
The system SHALL keep picks, typed answers and the place in the set until the request ends or the app is closed. When the answers cannot be sent, the system SHALL say why and keep them.

#### Scenario: Another project and back
- **WHEN** the user has answered the first of two questions, looks at another project and comes back
- **THEN** the panel shows the second question, and the first one still has its answer

#### Scenario: Sending fails
- **WHEN** the agent cannot be reached while the answers are sent
- **THEN** the app shows the reason, and the user can send the same answers again

#### Scenario: No room for the answers
- **WHEN** the session cannot store the answers because the disk is full
- **THEN** the app shows the reason, the question stays open, and the agent is not told anything

#### Scenario: Worker question on view in two sessions
- **WHEN** the user has picked an option of a worker's question in the coordinator session and opens the session of the worker
- **THEN** the option is picked there too

### Requirement: A question does not take the text of the user
The message that the user was writing SHALL stay as it is, with its attachments and its quote, while the message box takes an answer, and SHALL be back afterwards. A question that arrives while the user types SHALL open only after a pause. Text that was typed as an answer and not sent SHALL be added to that message, when a pick replaces it, when the user skips the question, or when it ends by itself. An Enter that was meant for the answer SHALL NOT send the message that has just come back.

#### Scenario: Question arrives while the user types
- **WHEN** the user types a message without a pause and the agent asks a question
- **THEN** the message box keeps the message, and Enter queues it
- **AND** the question opens after the user has stopped typing for about a second and a half

#### Scenario: Message with an attachment
- **WHEN** the message box holds a message with a file and the agent asks a question
- **THEN** the message box is empty for the answer, and the message and the file are back after the answers were sent

#### Scenario: Pick after typing
- **WHEN** the user has typed an answer to a question that takes one option and then picks an option
- **THEN** the agent receives the option
- **AND** the app says that the typed text was set aside, and the message box holds it afterwards

#### Scenario: Agent stopped
- **WHEN** the user has typed half an answer and stops the agent
- **THEN** the question closes and the message box holds the text

#### Scenario: Skip after typing
- **WHEN** the user has typed text into the answer and then skips the question
- **THEN** the message box holds the text

#### Scenario: Enter after a pick
- **WHEN** the message box held half a message, the user picks the last option and then presses Enter as well
- **THEN** the agent receives the option, and the half message stays in the message box

### Requirement: Questions stay in the conversation
When a request with questions ends, the conversation SHALL show each question with its answer, or that it was skipped or not answered, in place of the call of the tool. This SHALL also hold for a session whose agent has ended. Folding the work of a turn SHALL NOT hide it, and the search in the conversation SHALL find it. A secret answer SHALL NOT be stored or shown.

#### Scenario: Answered
- **WHEN** the user answers "Which files?" with two ticked options and a text
- **THEN** the conversation shows the question with the two options and the text

#### Scenario: Agent has ended
- **WHEN** the user opens a Codex session whose agent has ended, in which a question was answered
- **THEN** the conversation shows the question and the answer

#### Scenario: Skipped and stopped
- **WHEN** the user skips one question and stops the agent during the next one
- **THEN** the conversation says that the first was skipped and that the second was not answered

#### Scenario: Secret answer
- **WHEN** the user has answered a question whose answer is secret
- **THEN** the conversation shows the question and that its answer is hidden, and the stored session does not hold the answer

#### Scenario: Another agent goes on
- **WHEN** the user has answered a question of Codex and then switches the session to Claude
- **THEN** the record that Claude gets holds the question and the answer

### Requirement: A question that does not stop the agent is answered with a message
When Codex asks something without waiting for the answer, the session SHALL open the same panel while the agent goes on. The answers SHALL reach the agent as one message that repeats each question, in the running turn when it can still take a message and as the next message otherwise. The question SHALL stay open until the user answers it, skips it, stops the agent, or changes the agent. Skipping SHALL send nothing.

#### Scenario: Codex goes on working
- **WHEN** Codex asks which of two layouts to use, goes on working, and the user picks one
- **THEN** Codex gets a message with the question and the picked layout in the running turn

#### Scenario: Turn has ended
- **WHEN** Codex has ended its turn and the user then answers the question
- **THEN** the answer starts the next turn

#### Scenario: Stopped
- **WHEN** Codex has asked something, goes on working, and the user stops it
- **THEN** the panel closes, the message box takes a message again, and the question stays readable in the conversation

#### Scenario: Folded turn
- **WHEN** the work of a turn in which Codex asked something is folded
- **THEN** the question stays visible in the conversation

#### Scenario: Skipped
- **WHEN** the user skips the question, closes the app and opens the session again
- **THEN** the panel stays closed, and Codex was not told anything

#### Scenario: Two open questions
- **WHEN** Codex has asked two questions one after the other and the user answers the first
- **THEN** the panel shows the second one

#### Scenario: Message from before the question
- **WHEN** a message waits in the queue, Codex asks a question, and the queue sends that message at the end of the turn
- **THEN** the question stays open

#### Scenario: Answer waits in the queue
- **WHEN** Codex waits for an approval and the user answers its earlier question
- **THEN** the answer is queued, and the panel closes
