# Spec Delta

## MODIFIED Requirements

### Requirement: A session that cannot start keeps the message
When a session cannot start, the app SHALL show the reason, keep the message, its attachments and the choices in the new session chat, and leave no session, no worktree and no branch that it created behind. When the session has started but did not take the message, the message SHALL be in the message box of that session.

#### Scenario: Agent cannot start in a new worktree
- **WHEN** the user sends the first message for a new branch and the agent cannot start
- **THEN** the chat shows the reason and still holds the message
- **AND** there is no session, no worktree and no such branch, and sending again tries again

#### Scenario: Message not taken
- **WHEN** the session has started but its first message could not be delivered
- **THEN** the session is on view, and its message box holds the message

### Requirement: The user chooses where the agent runs
The new session chat SHALL let the user run the agent in the project folder, in a new worktree whose branch the app names, in a new worktree for a new or an existing branch that the user names, or in a worktree that already exists. The default SHALL be the project folder unless the settings of the project say otherwise. A branch that is checked out in a worktree SHALL lead to that worktree.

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
