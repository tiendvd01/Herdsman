# worktree-cleanup Specification

## Purpose

Defines when the app deletes a worktree without being asked for it each time, what always keeps a worktree, and what remains after it.

## Requirements

### Requirement: The user decides for each project which worktrees are deleted
The settings of a project SHALL let the user turn on deleting worktrees whose pull request is merged, and deleting worktrees that no session used for a number of days, which the user chooses. Both SHALL be off until the user turns them on.

#### Scenario: Default
- **WHEN** the user has not changed these settings
- **THEN** the app deletes no worktree on its own

#### Scenario: Another project
- **WHEN** the user turns a rule on for one project
- **THEN** the worktrees of other projects stay

### Requirement: A worktree goes when its pull request is merged
When the rule is on, the app SHALL delete a worktree after the pull request of its branch was merged. It SHALL do so only when every commit of the worktree is part of that pull request, also when GitHub squashed them.

#### Scenario: Merged
- **WHEN** the pull request of a worktree's branch is merged and the last commit of the worktree is the one that was merged
- **THEN** the worktree is deleted

#### Scenario: Later commits
- **WHEN** the worktree has a commit that was made after the merge or was never pushed
- **THEN** the worktree stays

#### Scenario: Another pull request is open
- **WHEN** the branch has a merged and an open pull request
- **THEN** the worktree stays

#### Scenario: Closed without a merge
- **WHEN** the pull request was closed and not merged
- **THEN** the worktree stays

### Requirement: A worktree goes when it is not used
When the rule is on, the app SHALL delete a worktree when the last activity of every session that worked in it is older than the chosen number of days.

#### Scenario: Not used
- **WHEN** the rule says 7 days and all sessions of a worktree had their last activity 8 days ago
- **THEN** the worktree is deleted, with commits that were not pushed still on its branch

#### Scenario: One session was active
- **WHEN** one of two sessions of the worktree had activity yesterday
- **THEN** the worktree stays

### Requirement: What is in use stays
The app MUST NOT delete a worktree on its own while a session had activity in it within the last hour, an agent in it works or waits for the user, a worker of its sessions has not reported, or a program runs in it, wherever it was started. It SHALL check this again right before it deletes the worktree.

#### Scenario: Running server
- **WHEN** a terminal of the worktree still runs a command or a shell of the user
- **THEN** the worktree stays

#### Scenario: Finished setup
- **WHEN** the only terminals of the worktree are those of actions whose commands have ended
- **THEN** they do not keep the worktree

#### Scenario: Terminal of another program
- **WHEN** the user opened the worktree in Rex, or an agent left a server behind that runs in it
- **THEN** the worktree stays

#### Scenario: Command after the setup
- **WHEN** the user started a command in the shell that a finished action left
- **THEN** the worktree stays

#### Scenario: Idle coordinator
- **WHEN** a session of the worktree is idle and a worker that it started works in another worktree
- **THEN** the worktree stays

#### Scenario: Message sent meanwhile
- **WHEN** the user sends a message in a session of the worktree just before the app deletes it
- **THEN** the worktree stays

### Requirement: What is not saved or not the app's stays
The app MUST NOT delete a worktree on its own when it was not made by the app, no session belongs to it, no branch is checked out in it, it is locked, or it has something that would be lost: uncommitted changes, untracked files, submodules, another worktree or project inside, or a repository in an ignored folder with work that is not on its remote.

#### Scenario: Uncommitted file
- **WHEN** the pull request is merged and the worktree has an untracked file
- **THEN** the worktree stays

#### Scenario: Worktree of the user
- **WHEN** the user made a worktree with Git and a session works in it
- **THEN** the app never deletes it on its own

#### Scenario: File that Git does not look at
- **WHEN** the user told Git not to look at a file of the worktree, for example with `--skip-worktree`
- **THEN** the worktree stays, because Git would not notice a change in it

#### Scenario: Worktree inside
- **WHEN** another worktree is in an ignored folder of the worktree
- **THEN** both stay

#### Scenario: Repository inside
- **WHEN** an ignored folder of the worktree has a clone of another repository with a commit that was not pushed
- **THEN** the worktree stays

### Requirement: The branch and the conversations stay, and the user is told
Deleting a worktree SHALL keep its branch and its sessions, listed or closed, and SHALL end their idle agents. The app SHALL say which worktree it deleted and why.

#### Scenario: Listed session
- **WHEN** the app deletes the worktree of a session in the list
- **THEN** the session stays in the list and can be read and continued
- **AND** a message names the branch and the reason, as a notification of the system when the app does not have the focus
