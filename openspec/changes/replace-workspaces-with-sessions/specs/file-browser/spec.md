# Spec Delta

## ADDED Requirements

### Requirement: The tree lists the folder of the session on view
The file tree SHALL list the folder in which the session on view works, and the project folder while the new session chat is on view. Its header SHALL name the worktree when the tree lists one.

#### Scenario: Session in a worktree
- **WHEN** the session on view works in the worktree of branch feature/login
- **THEN** the header shows the project name and feature/login

#### Scenario: Session in the project folder
- **WHEN** the session on view works in the project folder
- **THEN** the header shows the project name only

#### Scenario: New session chat
- **WHEN** the new session chat is on view
- **THEN** the tree lists the project folder, and the header shows the project name only

## REMOVED Requirements

### Requirement: The header names the listed worktree
**Reason**: It describes which workspace is current, and there are no workspaces any more.
**Migration**: The new requirement "The tree lists the folder of the session on view" keeps the behavior and says which folder is listed.
