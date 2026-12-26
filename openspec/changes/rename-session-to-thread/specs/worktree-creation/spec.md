# Spec Delta

## MODIFIED Requirements

### Requirement: A project can start new sessions in a new worktree
The settings of a project SHALL let the user choose whether its new sessions start in the project folder, which is the default, or in a new worktree. A choice in the chat SHALL take precedence for that session.

#### Scenario: New worktree by default
- **WHEN** a project is set to start in a new worktree and the user chooses "New thread"
- **THEN** the chat shows "New worktree" as the place, and sending the message creates one

#### Scenario: Chosen for one session
- **WHEN** the user picks "Project folder" in such a chat and sends the message
- **THEN** that session runs in the project folder, and the next new chat shows "New worktree" again

#### Scenario: Not a Git repository
- **WHEN** a project is set to start in a new worktree and is not a Git repository
- **THEN** its sessions start in the project folder
