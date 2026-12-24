# Spec Delta

## MODIFIED Requirements

### Requirement: A session whose folder is gone continues in the project folder
When the folder of a session no longer exists, the user SHALL still be able to read the session and to continue it. When the app made that folder as a worktree and its branch still exists and is not checked out elsewhere, the app SHALL make the worktree again at the same path and prepare it like a new one. Otherwise the session SHALL continue in the project folder. The app SHALL say which of both happens before the user continues it.

#### Scenario: Deleted worktree
- **WHEN** the user opens a session whose worktree was deleted and whose branch is gone
- **THEN** the app says that its folder no longer exists and that it continues in the project folder

#### Scenario: Worktree deleted outside the app
- **WHEN** the worktree of the session on view is deleted outside the app, and the user returns to the window
- **THEN** the app says the same before the user sends a message

#### Scenario: Continued
- **WHEN** the user sends a message in a session that continues in the project folder
- **THEN** the agent runs in the project folder with the earlier conversation
- **AND** the title line and the row say "Project folder"

#### Scenario: Project folder is gone too
- **WHEN** neither the folder of the session nor the project folder exists
- **THEN** the conversation can be read, and the app says why it cannot be continued

#### Scenario: Worktree is made again
- **WHEN** the worktree of a session on feature/login was deleted and the user sends a message in that session
- **THEN** the worktree is there again on feature/login, and the agent runs in it with the earlier conversation
- **AND** the actions that prepare new worktrees run in it

#### Scenario: Worktree cannot be made again
- **WHEN** the app said that it makes the worktree again and Git then fails to do so
- **THEN** the message is not sent, the app says why, and the session keeps its folder so that the user can try again

#### Scenario: Branch is checked out elsewhere
- **WHEN** the branch of the deleted worktree is checked out in the project folder
- **THEN** the session continues in the project folder

#### Scenario: Worktree of the user
- **WHEN** the deleted worktree was not made by the app
- **THEN** the session continues in the project folder
