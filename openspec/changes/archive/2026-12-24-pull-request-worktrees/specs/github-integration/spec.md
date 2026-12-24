# Spec Delta

## ADDED Requirements

### Requirement: An open pull request can be opened in a worktree
The details of an open pull request SHALL offer "Open in worktree". It SHALL show a new session chat of the project whose place is the pull request, and SHALL create nothing before the user sends the first message. The user SHALL be able to choose another place there.

#### Scenario: Open and send
- **WHEN** the user chooses "Open in worktree" for pull request 12 and sends a message
- **THEN** a session starts in a worktree that has the latest commit of the pull request
- **AND** the actions that prepare new worktrees run in it

#### Scenario: Nothing sent
- **WHEN** the user chooses "Open in worktree" and goes elsewhere without a message
- **THEN** no worktree, branch or remote was created

#### Scenario: Code of someone else
- **WHEN** the chat shows a pull request as its place
- **THEN** it says that the actions that prepare new worktrees will run on the code of the pull request

### Requirement: The worktree of a pull request has its branch
The app SHALL fetch the head of the pull request. A pull request of the same repository SHALL use a local branch with the name of its head branch, and one from a fork a branch `pr-<number>-<head branch>`. The branch SHALL have the head branch as its upstream when that can be fetched, also when it existed before, so that a push from the app updates the pull request. The app MUST NOT offer a push that goes elsewhere. A worktree that has this branch SHALL be used instead of a new one.

#### Scenario: Same repository
- **WHEN** pull request 12 comes from feature/login of the same repository
- **THEN** the session works on the local branch feature/login with the upstream origin/feature/login

#### Scenario: Fork
- **WHEN** pull request 12 comes from the branch patch of a fork
- **THEN** the session works on the local branch pr-12-patch, whose upstream is that branch of the fork

#### Scenario: Fork cannot be fetched
- **WHEN** the fork was deleted or the user has no access to it
- **THEN** the session starts from the head that the base repository has
- **AND** the app says that a push does not update the pull request, and offers none

#### Scenario: Worktree exists
- **WHEN** a worktree of the project has the branch of the pull request
- **THEN** the session works there, and no other worktree is created

#### Scenario: Local branch is behind
- **WHEN** the local branch exists without commits of its own and the pull request has newer ones
- **THEN** the worktree has the latest commit of the pull request

#### Scenario: Pull request was rewritten
- **WHEN** the author force-pushed the pull request, also to take commits back, and the local branch has nothing that the user committed or pushed
- **THEN** the worktree has the latest commit of the pull request, and the app says at which commit it was before

#### Scenario: Ignored file in the way
- **WHEN** the pull request adds a file that is an ignored file of the user in the worktree
- **THEN** the file of the user stays, and the app says that the branch was not updated

#### Scenario: Agent at work
- **WHEN** another session works in the worktree of the pull request, which has newer commits
- **THEN** its files do not change, and the app says that the worktree does not have the latest state

#### Scenario: Local branch has commits of its own
- **WHEN** the local branch and the pull request have both moved on
- **THEN** the local branch keeps its commits, and the app says that it was not updated

#### Scenario: Branch of the project folder
- **WHEN** the branch is checked out in the project folder
- **THEN** no session starts, and the app says why

## MODIFIED Requirements

### Requirement: Check with AI asks where to run
"Check with AI" SHALL always start a new session. Its dialog SHALL let the user choose the project folder, one of the project's worktrees or, for a pull request of the project's repository, a new worktree unless its branch is already in one of these places. It SHALL preselect the place that has the pull request's branch, otherwise the new worktree, and the project folder for an issue. The request SHALL wait unsent in the message box of the new session.

#### Scenario: Pull request with a worktree
- **WHEN** the user checks a pull request whose branch feature/login is checked out in a worktree of the project
- **THEN** that worktree is preselected, and the new session works there

#### Scenario: Pull request without a worktree
- **WHEN** the user checks a pull request whose branch has no worktree
- **THEN** a new worktree is preselected, and the new session works in a worktree with the latest commit of the pull request

#### Scenario: Branch in the project folder
- **WHEN** the branch of the pull request is checked out in the project folder
- **THEN** the project folder is preselected

#### Scenario: Project of another repository
- **WHEN** the user chooses a project of another repository in the dialog
- **THEN** a new worktree of the pull request is not offered

#### Scenario: Pull request from a fork
- **WHEN** a pull request from a fork has a branch with the same name as a worktree of the project
- **THEN** that worktree is not preselected, but one with the local branch of this pull request is

#### Scenario: Issue mention
- **WHEN** the user checks an issue mention
- **THEN** the project folder is preselected

#### Scenario: Request not sent
- **WHEN** the new session is on view
- **THEN** its message box holds the request, and the agent does not start on it before the user sends it
