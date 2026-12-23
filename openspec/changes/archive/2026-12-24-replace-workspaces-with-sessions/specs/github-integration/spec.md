# Spec Delta

## ADDED Requirements

### Requirement: Check with AI asks where to run
"Check with AI" SHALL always start a new session. Its dialog SHALL let the user choose the project folder or one of the project's worktrees, and SHALL preselect the worktree of the pull request's branch when there is one, otherwise the project folder. The request SHALL wait unsent in the message box of the new session.

#### Scenario: Pull request with a worktree
- **WHEN** the user checks a pull request whose branch feature/login is checked out in a worktree of the project
- **THEN** that worktree is preselected, and the new session works there

#### Scenario: Pull request without a worktree
- **WHEN** the user checks a pull request whose branch has no worktree
- **THEN** the project folder is preselected

#### Scenario: Issue mention
- **WHEN** the user checks an issue mention
- **THEN** the project folder is preselected

#### Scenario: Request not sent
- **WHEN** the new session is on view
- **THEN** its message box holds the request, and the agent does not start on it before the user sends it
