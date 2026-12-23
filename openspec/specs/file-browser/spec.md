# file-browser Specification

## Purpose

Defines how the file tree of the side panel stays current while agents change files or the user switches branches, and how it names the folder it lists.

## Requirements

### Requirement: The file tree follows the changes Git reports
The file tree SHALL show files that Git reports as added, deleted or renamed in the listed folder within 10 seconds, while the window stays focused.

#### Scenario: Agent creates a file
- **WHEN** an agent creates a file in a folder that is open in the tree
- **THEN** the file appears in the tree within 10 seconds

#### Scenario: Changed file deleted
- **WHEN** a file that already had changes is deleted
- **THEN** it disappears from the tree within 10 seconds

### Requirement: The file tree follows a branch switch
After the user switches the branch of the listed folder, the file tree SHALL list the files of the new branch.

#### Scenario: Switch between two clean branches
- **WHEN** the user switches from one branch without changes to another that has different files
- **THEN** the tree lists the files of the new branch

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
