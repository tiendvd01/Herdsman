# session-creation Specification

## Purpose

Defines how a session starts: the new session chat, what the app keeps until the first message is sent, where the agent can run, and how engines and permission modes are offered.

## Requirements

### Requirement: A new session starts with its first message
The sidebar SHALL offer "New session" above the list of sessions. Choosing it SHALL show an empty chat of the selected project, without a dialog and with the focus in the message box. The session SHALL come into being when the user sends the first message, and not before.

#### Scenario: Start a session
- **WHEN** the user chooses "New session", writes a message and sends it
- **THEN** the session is on view and the first one in the list of the project
- **AND** its agent works on the message

#### Scenario: Nothing sent
- **WHEN** the user chooses "New session" and opens another session without writing a message
- **THEN** no session, branch or worktree was created
- **AND** the list has no row for the chat

#### Scenario: User goes elsewhere while it starts
- **WHEN** the user sends the first message and opens another session before the agent has started
- **THEN** the new session appears in the list, and the session on view does not change

### Requirement: The first message shows at once
From the moment it is sent, the first message SHALL be in the conversation, the chat SHALL have its title, and the message box SHALL be empty. Nothing of that SHALL move or go away when the session takes over, or when its agent begins to work.

#### Scenario: Message sent
- **WHEN** the user sends the first message of a new session
- **THEN** the message is at the top of the conversation, with "Starting the thread…" below it until "Working" takes its place

### Requirement: The first message is written as in a session
The message box of the new session chat SHALL offer the larger editor, the commands of the chosen provider after "/" and from the commands button, the skills of Codex after "$", and files after "@". The commands SHALL include the skills that are enabled for the project. The files SHALL be those of the folder where the agent will work, or of the project folder when that is a worktree that does not exist yet. The chat SHALL NOT offer commands that need a conversation, and SHALL keep the message instead of starting a session when the user sends one.

#### Scenario: Command for the first message
- **WHEN** the user chooses "New session", types "/deliv" and picks "/delivery"
- **THEN** the message box holds the command, and no session was created
- **AND** sending it starts a session whose agent runs the command

#### Scenario: Commands not known yet
- **WHEN** the user types "/" before the CLI of the provider has answered
- **THEN** the chat says that the commands are loading, and lists them when they are there

#### Scenario: Files of a worktree
- **WHEN** the user picks a worktree and types "@" with the name of a file that only this worktree has
- **THEN** the file is offered

#### Scenario: Command that needs a conversation
- **WHEN** the user sends "/compact" as the first message
- **THEN** the app says that it needs a conversation, the message stays, and no session was created

### Requirement: A session that cannot start keeps the message
When a session cannot start, the app SHALL show the reason, keep the message, its attachments and the choices in the new session chat, and leave no session, no worktree and no branch that it created behind. When the session has started but did not take the message, the message SHALL be in the message box of that session.

#### Scenario: Agent cannot start in a new worktree
- **WHEN** the user sends the first message for a new branch and the agent cannot start
- **THEN** the chat shows the reason and still holds the message
- **AND** there is no session, no worktree and no such branch, and sending again tries again

#### Scenario: Message not taken
- **WHEN** the session has started but its first message could not be delivered
- **THEN** the session is on view, and its message box holds the message

### Requirement: An unsent new session is kept for each project
The app SHALL keep a new session chat that has a message as a draft, with its attachments and choices, while the app runs, until the message is sent or the draft is discarded. Choosing "New session" SHALL show an empty chat, and a chat without a message SHALL NOT be kept. Discarding a draft SHALL offer Undo.

#### Scenario: New session again
- **WHEN** the user writes a message for a new session and chooses "New session" again
- **THEN** an empty chat is on view
- **AND** the first chat is a draft in the list, with its message

#### Scenario: Another session opened
- **WHEN** the user writes a message for a new session, opens another session and then selects the draft
- **THEN** the message, its attachments, the place to run and the engine are as the user left them

#### Scenario: Empty chat left
- **WHEN** the user chooses "New session" twice without writing a message
- **THEN** the list has no draft

#### Scenario: Another project
- **WHEN** the user selects a different project
- **THEN** its list shows its own drafts, and none of the first project

#### Scenario: Row closed
- **WHEN** the user discards a draft from its row
- **THEN** the draft is gone, and Undo brings it back with its message and choices

#### Scenario: Message sent
- **WHEN** the first message was sent and the user chooses "New session" again
- **THEN** the chat is empty

### Requirement: The user chooses where the agent runs
The new session chat SHALL let the user run the agent in the project folder, in a new worktree whose branch the app names, in a new worktree for a new or an existing branch that the user names, or in a worktree that already exists. The default SHALL be the project folder unless the settings of the project say otherwise. A branch that is checked out in a worktree SHALL lead to that worktree. A worktree that already exists SHALL be named after its folder, with its branch beside it in the list, and SHALL be found by either name. The choice SHALL be below the message box, where a session says whether it works in the project folder or in which worktree folder. Hovering or focusing that name SHALL show the full path, the branch that is checked out there now, and how much is not committed.

#### Scenario: No choice made
- **WHEN** the user sends the first message without choosing a place, in a project with the default settings
- **THEN** the agent runs in the project folder

#### Scenario: New worktree
- **WHEN** the user picks "New worktree" and sends the message
- **THEN** the agent runs in a new worktree of a new branch, without a question about its name

#### Scenario: New branch
- **WHEN** the user enters the name of a branch that does not exist and sends the message
- **THEN** the agent runs in a new worktree of that new branch

#### Scenario: Existing worktree
- **WHEN** the user picks a branch that is checked out in a worktree
- **THEN** the agent runs in that worktree, and no other worktree is created

#### Scenario: Branch of the project folder
- **WHEN** the user picks the branch that is checked out in the project folder
- **THEN** the chat says so, and the user can choose the project folder instead

#### Scenario: Not a Git repository
- **WHEN** the project is not a Git repository
- **THEN** the chat says so and offers only the project folder

#### Scenario: Project folder is missing
- **WHEN** the folder of the project no longer exists
- **THEN** the chat says so and the message cannot be sent

### Requirement: The chat says where a new branch starts
A new branch SHALL start from the remote branch of the project's default branch, or from the local default branch when there is no such remote branch, unless the user picks another local or remote branch or enters a full commit SHA. The chat SHALL say from where the branch starts, and MUST NOT send the message while that place is unknown.

#### Scenario: Default branch
- **WHEN** the user picks "New worktree" in a project whose default branch is main and has the remote branch origin/main
- **THEN** the chat says that the branch starts from origin/main

#### Scenario: No remote
- **WHEN** the repository has no remote and its default branch is main
- **THEN** the chat says that the branch starts from main

#### Scenario: Remote branch
- **WHEN** the user names origin/release as the start of the new branch
- **THEN** the worktree starts from the commit of origin/release

#### Scenario: Local branch
- **WHEN** the user picks the local branch develop as the start of the new branch
- **THEN** the worktree starts from the commit of develop

#### Scenario: Unknown start
- **WHEN** the user enters a start that is neither a branch nor a full commit SHA
- **THEN** the chat says so and the message cannot be sent

### Requirement: Saved choices apply to a new session
Every new session SHALL take the model and the reasoning effort that its project keeps for its provider, and the permission mode that the user last chose for the provider in any project, unless the user chooses others before the first message. A project SHALL keep the model and the effort with which the user last started a session of the provider there, or that they chose since in one of its sessions, also when that is the default of the agent. While a project keeps nothing for a provider, a new session SHALL take what the user last chose for the provider in any project. A session that an agent starts SHALL take the same and SHALL NOT change what the project keeps.

#### Scenario: Saved reasoning effort
- **WHEN** the user last chose high reasoning effort for Codex in a project and starts a Codex session there without changing it
- **THEN** the session runs with high reasoning effort

#### Scenario: Another project
- **WHEN** the user has started a session with Opus in one project, without choosing it there, and then chooses Haiku in another project
- **THEN** the next session of the first project starts with Opus, and the next one of the other project with Haiku

#### Scenario: Provider is new to the project
- **WHEN** the user last chose Haiku for Claude, and opens the new session chat of a project where they have not used Claude yet
- **THEN** the chat shows Haiku, and the session starts with it

#### Scenario: Worker
- **WHEN** a session starts a worker with Codex
- **THEN** the worker runs with the model and the effort that the project keeps for Codex, and the next new session chat of the project is as it was before

#### Scenario: Chosen for this session
- **WHEN** the user picks another model in the new session chat and sends the message
- **THEN** the first turn already uses that model

#### Scenario: Two accounts of one agent
- **WHEN** the user chooses a model in a session of the Claude provider "Personal"
- **THEN** the next session of "Personal" starts with it, and the next one of "Claude" does not

### Requirement: The default permission mode is named
While the user has chosen no permission mode, the model picker of the new session chat SHALL show the mode that a new session of the chosen provider takes, including Bypass, and mark it as the default. While the user has chosen neither a model nor a reasoning effort, it SHALL show the saved reasoning effort when the default model has it.

#### Scenario: Saved Bypass
- **WHEN** the last mode chosen in a Claude session was Bypass
- **THEN** the chat shows Bypass as the mode while Claude is selected

#### Scenario: Nothing saved
- **WHEN** no mode was ever chosen for the provider
- **THEN** the chat names the mode that a new session of that provider starts in

### Requirement: Permission modes keep the order of a session
The model picker of the new session chat SHALL list the permission modes in the order of a session of the chosen engine. It SHALL list Bypass only where Bypass is the default.

#### Scenario: Codex
- **WHEN** Codex is selected
- **THEN** the modes read Read-only, Ask, Auto, Custom

### Requirement: Test engines are hidden from users
The picker of the new session chat SHALL offer only the providers that are on in release builds. The test engine "Echo" SHALL stay available in development builds.

#### Scenario: Release build
- **WHEN** a user who has added no provider opens the picker in a release build
- **THEN** it lists Claude and Codex only

#### Scenario: Development build
- **WHEN** a developer opens the picker in a development build
- **THEN** it also lists Echo

### Requirement: "/clear" starts over in the same folder
"/clear" SHALL start a new session with the same provider in the same folder, show it, and close the session in which it was sent. When the new session cannot start, the old one SHALL stay open.

#### Scenario: Start over in a worktree
- **WHEN** the user sends "/clear" in a session of a worktree
- **THEN** an empty session in the same worktree is on view
- **AND** the old session is in History and no longer in the list

#### Scenario: New session cannot start
- **WHEN** the user sends "/clear" and the new session cannot start
- **THEN** the old session stays on view with its agent running, and the app shows the reason

### Requirement: A new session starts with a provider that is on
The new session chat SHALL start with the provider with which the user last started a session in the project, or to which they moved one since. When there is none or it is not on, the chat SHALL start with Claude, or with the first provider that is on when Claude is off, the other Claude providers before Codex. Every other place that starts a session with an agent of the user's choice SHALL offer the same providers. When the provider of a draft is turned off or removed, the chat SHALL say so and SHALL NOT send the message to another one.

#### Scenario: Provider of the last session
- **WHEN** the user starts a session with Codex in a project and then chooses "New session" there
- **THEN** the chat starts with Codex, and that of a project without a session starts with Claude

#### Scenario: Claude is off
- **WHEN** Claude is off, "Personal" and Codex are on, and the user chooses "New session" in a project where they have started none
- **THEN** the chat starts with "Personal"

#### Scenario: Claude is turned off while a draft waits
- **WHEN** the user has written a message for Claude without choosing anything, and turns Claude off
- **THEN** the draft is still meant for Claude and says that Claude is off

#### Scenario: Provider of a draft was turned off
- **WHEN** a draft is meant for "Personal" and the user turns "Personal" off
- **THEN** the draft says so, and it can be sent after the user has picked another provider

### Requirement: A signed-out account does not use up the first message
When the app knows that nobody is signed in to the provider of a new session, it SHALL say so and where to sign in, before it makes a worktree or a session, and SHALL keep the message. When this only turns out in the first turn, the conversation SHALL say where to sign in.

#### Scenario: Account that was just added
- **WHEN** the user has added "Personal", has not signed in, and sends the first message of a new session with it
- **THEN** the chat names "Personal" and the place to sign in, and still holds the message
- **AND** there is no session and no worktree
