# worktree-creation Specification

## Purpose

Defines how the app makes a worktree for a session: what its branch is called and where it starts, which project runs new sessions there by default, and what the user sees and can stop while it is made.

## Requirements

### Requirement: The branch of a new worktree is named after the message
When the user sends the first message for a new worktree without naming a branch, the app SHALL let Haiku name the branch after that message, following the instructions of the project. The name SHALL be a valid branch name that no local or remote branch of the repository has. When Haiku cannot name the branch in time, the app SHALL name it after the words of the message and say so. The message SHALL be treated as material to name only.

#### Scenario: Message in another language
- **WHEN** the user sends "Sửa lỗi đăng nhập" for a new worktree in a project with the default instructions
- **THEN** the branch has a short English name for that work, such as fix/login-error

#### Scenario: Name is taken
- **WHEN** Haiku answers with the name of a branch that exists
- **THEN** the new branch gets that name with a number behind it

#### Scenario: Haiku is not available
- **WHEN** the Claude CLI is missing, fails or does not answer in time
- **THEN** the session starts on a branch that is named after the words of the message
- **AND** the app says that Haiku could not name it

#### Scenario: Message without words
- **WHEN** the message holds no text that can be part of a branch name and Haiku does not answer
- **THEN** the branch still gets a valid name of its own

#### Scenario: Unusable answer
- **WHEN** Haiku answers with a sentence or with characters that Git does not allow
- **THEN** the branch does not get that answer as its name

### Requirement: The instructions for branch names can be edited for each project
The settings of a project SHALL show the instructions that Haiku follows for its branch names, and SHALL let the user change them and go back to the default ones. A project without changes SHALL use the default instructions.

#### Scenario: Own instructions
- **WHEN** the user saves "Use the prefix team/ and the issue number" for a project
- **THEN** Haiku follows them for the next new worktree of that project
- **AND** the instructions of other projects do not change

#### Scenario: Back to the default
- **WHEN** the user resets the instructions
- **THEN** the settings show the default instructions, and the next branch is named with them

#### Scenario: Instructions emptied
- **WHEN** the user saves empty instructions
- **THEN** the project uses the default ones

### Requirement: A project can start new sessions in a new worktree
The settings of a project SHALL let the user choose whether its new sessions start in the project folder, which is the default, or in a new worktree. A choice in the chat SHALL take precedence for that session.

#### Scenario: New worktree by default
- **WHEN** a project is set to start in a new worktree and the user chooses "New session"
- **THEN** the chat shows "New worktree" as the place, and sending the message creates one

#### Scenario: Chosen for one session
- **WHEN** the user picks "Project folder" in such a chat and sends the message
- **THEN** that session runs in the project folder, and the next new chat shows "New worktree" again

#### Scenario: Not a Git repository
- **WHEN** a project is set to start in a new worktree and is not a Git repository
- **THEN** its sessions start in the project folder

### Requirement: A new branch starts from the latest commit of its start
Before the app creates a branch that starts from a remote branch, it SHALL fetch that branch. When that fails, it SHALL start from the last commit that is known of it and say so. A branch that starts from a local branch or a commit SHALL need no network.

#### Scenario: Remote is ahead
- **WHEN** origin/main has commits that the repository does not have yet, and the user starts a session in a new worktree
- **THEN** the worktree holds those commits

#### Scenario: Offline
- **WHEN** the remote cannot be reached
- **THEN** the session starts from the last known commit of origin/main
- **AND** the app says that it could not fetch it

#### Scenario: Unpushed commits
- **WHEN** the local main has commits that are not on origin/main, and the user picks main as the start
- **THEN** the worktree holds those commits

### Requirement: The chat shows how a start proceeds
While a session starts in a new worktree, the chat SHALL list all its steps below the first message, which are naming the branch, fetching, creating the worktree and starting the agent, and say of each whether it waits, runs or is done, with the name of the branch once it is known. Steps that are not needed SHALL NOT be listed. The list SHALL fold away once the agent works.

#### Scenario: New worktree with a name from Haiku
- **WHEN** the user sends a message for a new worktree that starts from origin/main
- **THEN** the chat shows that the branch is being named and origin/main is being fetched, then that the worktree is being created, then that the agent is starting

#### Scenario: Project folder
- **WHEN** the session starts in the project folder
- **THEN** the chat only says that the session is starting

### Requirement: The user can cancel a start
Until the agent starts, the chat SHALL offer to cancel. Cancelling SHALL leave no session, no worktree and no branch of that start behind, and SHALL keep the message with its attachments and choices in the chat.

#### Scenario: Cancelled while fetching
- **WHEN** the user cancels while the app fetches
- **THEN** the message is back in the message box and can be sent again
- **AND** the repository has no new branch and no new worktree

#### Scenario: Agent is starting
- **WHEN** the agent is already starting
- **THEN** the chat does not offer to cancel

### Requirement: A session shows the setup of its worktree
While actions still prepare the worktree of a session, the session SHALL say which ones run, and SHALL offer to show their terminals. An action that failed SHALL stay there until its terminal is closed. The user SHALL be able to write to the agent meanwhile.

#### Scenario: Setup is running
- **WHEN** a session starts in a new worktree and the action "Install" prepares it
- **THEN** the session shows that "Install" is running, and no longer once it has succeeded

#### Scenario: Setup failed
- **WHEN** "Install" fails
- **THEN** the session says so, and choosing to show it opens its terminal
