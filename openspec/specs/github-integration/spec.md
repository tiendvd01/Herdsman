# github-integration Specification

## Purpose

Defines how the user triages GitHub pull request notifications and issue mentions in the app and starts agent work on them in the right project.

## Requirements

### Requirement: Check with AI preselects the issue's repository
When the user checks an issue mention with AI, the dialog SHALL preselect the project whose GitHub repository is the issue's repository. When several projects have it, it SHALL prefer the current project. When none has it, or several do and none is current, it SHALL preselect no project and require a choice before a session opens.

#### Scenario: Matching project exists
- **WHEN** the user checks an issue of acme/api-server while another project is open
- **THEN** the project of acme/api-server is preselected

#### Scenario: No matching project
- **WHEN** no project has the issue's repository
- **THEN** no project is preselected and "Open session" stays unavailable until the user picks one

### Requirement: Deleting notifications asks first
The system SHALL ask for confirmation before it deletes pull request notifications. The confirmation SHALL say that deleted notifications do not come back and that new activity still appears.

#### Scenario: Delete confirmed
- **WHEN** the user deletes a notification and confirms
- **THEN** the notification leaves the inbox

#### Scenario: Delete cancelled
- **WHEN** the user deletes a notification and cancels
- **THEN** the notification stays in the inbox

### Requirement: A title that opens GitHub says so
A notification title that opens GitHub in the browser SHALL show that it opens an external page.

#### Scenario: Inbox title
- **WHEN** the user looks at a notification in the inbox
- **THEN** its title carries an external link icon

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
