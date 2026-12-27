# session-list Specification

## Purpose

Defines the list of a project's sessions in the sidebar: which sessions it holds and in which order, what a row says, how sessions get their names, and what closing one does to its agent and its worktree.

## Requirements

### Requirement: The sidebar lists the sessions of the selected project
The sidebar SHALL list the sessions of the selected project and of no other project, with the drafts of the project above them. It SHALL mark the session or the draft on view, also for assistive technology, and "New session" while an empty chat is on view. A session SHALL stay in the list until the user closes it, whether or not its agent runs, also after the app restarts.

#### Scenario: Two projects with sessions
- **WHEN** two projects are open and each has sessions
- **THEN** the sidebar lists only those of the selected project

#### Scenario: Another session selected
- **WHEN** the user selects another session in the list
- **THEN** its row, and no other, is marked as the session on view

#### Scenario: App restarted
- **WHEN** the user restarts the app without closing a session
- **THEN** the session is still in the list of its project

#### Scenario: Agent ended
- **WHEN** the agent of a session ends and the user has not closed the session
- **THEN** the session stays in the list and can be continued

#### Scenario: No sessions
- **WHEN** the selected project has no session and no draft
- **THEN** the sidebar says that there are no sessions yet

### Requirement: A row says what the session is and where it works
A row SHALL show the title and the time of the session, and below them the branch that is checked out in its worktree or "Project folder", the number of the pull request of that branch when there is one, and the engine. A title that does not fit SHALL be available in full on hover and to assistive technology.

#### Scenario: Session in a worktree
- **WHEN** a Claude session works in the worktree of branch feature/login, which has pull request 42
- **THEN** its row shows feature/login, 42 and the mark of Claude

#### Scenario: Session in the project folder
- **WHEN** a session works in the project folder
- **THEN** its row shows "Project folder" and no pull request number

#### Scenario: Branch changed
- **WHEN** the agent of a session checks out another branch in its worktree and ends its turn
- **THEN** the row shows that branch and its pull request

#### Scenario: Worktree without a branch
- **WHEN** no branch is checked out in the worktree of a session
- **THEN** its row shows the name of the worktree's folder

#### Scenario: Several pull requests for one branch
- **WHEN** a branch has a merged and an open pull request
- **THEN** the row shows the open one

#### Scenario: Open the pull request
- **WHEN** the user chooses the number in a row
- **THEN** that pull request opens on GitHub

### Requirement: A row shows the state of its session
A row SHALL mark a session that waits for the user, one that works, one that only waits for a background task, and one that has finished or failed since the user last viewed it, each in its own way and also in text for assistive technology.

#### Scenario: Waiting for approval
- **WHEN** the agent of a session asks for approval
- **THEN** its row is marked as waiting for the user, and not as working

#### Scenario: Waiting for a background task
- **WHEN** the turn of an agent is over and a command that it started in the background goes on
- **THEN** its row says "Waiting" and counts the time of the wait, and stays among the sessions that work

#### Scenario: Time of the work
- **WHEN** the agent of a session works
- **THEN** its row counts, each second and in place of the time of the session, how long the turn has worked without the waits for the user, also after the app restarts

#### Scenario: Result seen
- **WHEN** a session finishes while another one is on view, and the user then opens it
- **THEN** its row is marked as finished until it is opened, and not afterwards

### Requirement: The latest session is first
The list SHALL be ordered by the time in the rows, newest first. That time SHALL be the end of the last finished turn, or the start of the session when no turn has finished. Opening, renaming or resuming a session SHALL NOT move it.

#### Scenario: Turn finished
- **WHEN** a session further down in the list finishes a turn
- **THEN** it becomes the first session of the list

#### Scenario: Session opened
- **WHEN** the user opens a session further down in the list and only reads it
- **THEN** the order does not change

### Requirement: A session is named after its conversation
A session SHALL be named after its first message until its agent provides a title, which then takes its place. A name that the user gives to a session SHALL NOT be replaced.

#### Scenario: First message
- **WHEN** the user starts a session with "Fix the login redirect after sign-out"
- **THEN** its row shows that text, shortened when it is long

#### Scenario: Title of the agent
- **WHEN** the agent provides a title for that session
- **THEN** the row shows the title of the agent

#### Scenario: Renamed by the user
- **WHEN** the user renames a session and its agent provides a title later
- **THEN** the session keeps the name that the user gave it

### Requirement: Closing a session ends its agent
The close control of a row SHALL end the session's agent, take the session out of the list and leave it in History. While the agent works or waits for the user, the app SHALL ask for confirmation first. The control SHALL be named for closing the session, and MUST NOT be announced as hiding it.

#### Scenario: Agent idle
- **WHEN** the user closes a session whose agent neither works nor waits
- **THEN** its agent ends, and the session is in History and no longer in the list

#### Scenario: Agent running
- **WHEN** the user closes a session whose agent works
- **THEN** the app asks first, and nothing happens when the user cancels

#### Scenario: Screen reader reads the control
- **WHEN** assistive technology reads the close control of the session "Final task"
- **THEN** it announces "Close session Final task"

#### Scenario: Session on view closed
- **WHEN** the user closes the session that is on view
- **THEN** the new session chat of the project is shown

### Requirement: Closing the last session of a worktree offers to delete the worktree
When the user closes the only listed session of a worktree, the app SHALL offer to delete that worktree. The choice SHALL be to keep it, unless the settings of the project preselect deleting it. Before it deletes a worktree, it SHALL list the files with uncommitted changes that would be lost. The branch SHALL stay.

#### Scenario: Worktree kept
- **WHEN** the user closes the only session of a worktree without choosing to delete the worktree
- **THEN** the worktree and its files stay on disk

#### Scenario: Uncommitted changes
- **WHEN** the user chooses to delete a worktree with two changed files
- **THEN** the app names both files before the user confirms
- **AND** the branch still exists after the worktree is deleted

#### Scenario: Another session uses the worktree
- **WHEN** another session in the list works in the same worktree
- **THEN** closing one of them does not offer to delete it

#### Scenario: Project folder
- **WHEN** the user closes a session that works in the project folder
- **THEN** the app does not offer to delete anything

#### Scenario: Deleting fails
- **WHEN** Git cannot delete the worktree
- **THEN** the session is closed, the worktree stays, and the app shows the reason

#### Scenario: Deleting is preselected
- **WHEN** the settings of the project preselect deleting and the user closes the only session of a worktree
- **THEN** the dialog has the choice to delete the worktree turned on, and the user can turn it off

### Requirement: The row of a session tells about its workers
A worker SHALL have no row of its own while the session that started it is in the list. The row of that session SHALL tell how many of its workers work or wait for an answer, with the state of each in color, and in text how many of them wait. It SHALL say nothing of workers when none works or waits. While a worker waits, the row SHALL be marked like one that waits for the user. When the session that started it is not in the list, the worker SHALL be listed like any other session.

#### Scenario: Two workers
- **WHEN** one of the two workers of a session works and the other one waits for an answer
- **THEN** the row of the session says that it has 2 workers and that 1 waits, and shows the state of each
- **AND** the names of the workers show on hover

#### Scenario: Workers have ended
- **WHEN** no worker of a session works or waits any more
- **THEN** its row looks like that of a session without workers

#### Scenario: Worker on view
- **WHEN** the user views a worker in place of the session that started it
- **THEN** the row of that session is the selected one
- **AND** going to the next session goes on from that row

### Requirement: Workers that have ended are settled with their session
Settling a session SHALL also settle those of its workers that have reported and do nothing now, and SHALL keep their worktrees. A worker that works, waits, has not reported or has files with unsaved edits SHALL stay in the list, on its own.

#### Scenario: One ended and one works
- **WHEN** the user settles a session of which one worker has reported and another one still works
- **THEN** the first one is settled too, and its worktree stays
- **AND** the second one is listed on its own and goes on

### Requirement: The row of a new session says what it will be
Only a draft SHALL have a row: a new session chat with a message. The row SHALL show the place to run and the engine above the first line of the message, with the mark of a draft. It SHALL show while the session starts, and when the session could not start. The chat on view SHALL have a row only when it had a message when it came on view.

#### Scenario: Message written
- **WHEN** the user writes "Fix the login" in a new session chat
- **THEN** no row appears while the chat is on view
- **AND** once the user opens another session, a draft named "Fix the login" is above the sessions

#### Scenario: Start failed
- **WHEN** the session of a draft could not start
- **THEN** its row is marked as failed, and its chat shows the reason

### Requirement: A row tells the providers of one agent apart
The row of a session and of a draft SHALL show the colour of its provider next to the mark of the agent when the provider has one, and SHALL name the provider on hover and to assistive technology.

#### Scenario: Provider with a colour
- **WHEN** a session runs with the Claude provider "Personal", which is violet
- **THEN** its row shows the mark of Claude with a violet dot, and names "Personal" on hover

#### Scenario: Nothing set up
- **WHEN** the user has not added or changed a provider
- **THEN** the rows look as before
