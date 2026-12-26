## MODIFIED Requirements

### Requirement: The sidebar lists the sessions of the selected project
The sidebar SHALL list the sessions of the selected project and of no other project, with the drafts of the project above them. It SHALL mark the session or the draft on view, also for assistive technology, and "New thread" while an empty chat is on view. A session SHALL stay in the list until the user settles it, whether its agent runs, sleeps or has ended, also after the app restarts.

#### Scenario: Two projects with sessions
- **WHEN** two projects are open and each has sessions
- **THEN** the sidebar lists only those of the selected project

#### Scenario: Another session selected
- **WHEN** the user selects another session in the list
- **THEN** its row, and no other, is marked as the session on view

#### Scenario: App restarted
- **WHEN** the user restarts the app without settling a session
- **THEN** the session is still in the list of its project

#### Scenario: Agent ended
- **WHEN** the agent of a session ends and the user has not settled the session
- **THEN** the session stays in the list and can be continued

#### Scenario: Agent asleep
- **WHEN** the agent of a session goes to sleep
- **THEN** the session stays at its place in the list

#### Scenario: No sessions
- **WHEN** the selected project has no session and no draft
- **THEN** the sidebar says that there are no sessions yet

### Requirement: A row shows the state of its session
A row SHALL mark a session that waits for the user, one that works, one that sleeps, and one that has finished or failed since the user last viewed it, each in its own way and also in text for assistive technology. A finished or failed mark SHALL win over the sleeping mark until the user views the session.

#### Scenario: Waiting for approval
- **WHEN** the agent of a session asks for approval
- **THEN** its row is marked as waiting for the user, and not as working

#### Scenario: Result seen
- **WHEN** a session finishes while another one is on view, and the user then opens it
- **THEN** its row is marked as finished until it is opened, and not afterwards

#### Scenario: Asleep
- **WHEN** a session whose result the user has seen goes to sleep
- **THEN** its row is marked as asleep, and assistive technology reads "Asleep"

#### Scenario: Asleep before the result was seen
- **WHEN** a session finishes while another one is on view and then goes to sleep
- **THEN** its row is marked as finished until the user opens it, and as asleep afterwards

### Requirement: Settling the last session of a worktree offers to delete the worktree
When the user settles the only listed session of a worktree, the app SHALL offer to delete that worktree. The choice SHALL be to keep it, unless the settings of the project preselect deleting it. Before it deletes a worktree, it SHALL list the files with uncommitted changes that would be lost. The branch SHALL stay.

#### Scenario: Worktree kept
- **WHEN** the user settles the only session of a worktree without choosing to delete the worktree
- **THEN** the worktree and its files stay on disk

#### Scenario: Uncommitted changes
- **WHEN** the user chooses to delete a worktree with two changed files
- **THEN** the app names both files before the user confirms
- **AND** the branch still exists after the worktree is deleted

#### Scenario: Another session uses the worktree
- **WHEN** another session in the list works in the same worktree
- **THEN** settling one of them does not offer to delete it

#### Scenario: Project folder
- **WHEN** the user settles a session that works in the project folder
- **THEN** the app does not offer to delete anything

#### Scenario: Deleting fails
- **WHEN** Git cannot delete the worktree
- **THEN** the session is settled, the worktree stays, and the app shows the reason

#### Scenario: Deleting is preselected
- **WHEN** the settings of the project preselect deleting and the user settles the only session of a worktree
- **THEN** the dialog has the choice to delete the worktree turned on, and the user can turn it off

## REMOVED Requirements

### Requirement: Closing a session ends its agent
**Reason**: Closing a session became settling it, which keeps the session in the Settled group of the sidebar instead of the History tab.
**Migration**: The same control, menu entry and shortcut settle the session; see "Settling a session ends its agent".

## RENAMED Requirements

- FROM: `### Requirement: Closing the last session of a worktree offers to delete the worktree`
- TO: `### Requirement: Settling the last session of a worktree offers to delete the worktree`

## ADDED Requirements

### Requirement: Settling a session ends its agent
The settle control of a row SHALL end the session's agent, take the session out of the list and put it in the Settled group. A session in which no message was sent SHALL be deleted instead. While the agent works or waits for the user, the app SHALL ask for confirmation first. The control SHALL be named for settling the session, and MUST NOT be announced as hiding or closing it.

#### Scenario: Agent idle
- **WHEN** the user settles a session whose agent neither works nor waits
- **THEN** its agent ends, and the session is in the Settled group and no longer in the list

#### Scenario: Agent running
- **WHEN** the user settles a session whose agent works
- **THEN** the app asks first, and nothing happens when the user cancels

#### Scenario: Agent asleep
- **WHEN** the user settles a sleeping session
- **THEN** the session moves to the Settled group, and its agent does not start

#### Scenario: No message sent
- **WHEN** the user settles a session in which no message was sent
- **THEN** the session is deleted, and is neither in the list nor in the Settled group

#### Scenario: Screen reader reads the control
- **WHEN** assistive technology reads the settle control of the session "Final task"
- **THEN** it announces "Settle thread Final task"

#### Scenario: Session on view settled
- **WHEN** the user settles the session that is on view
- **THEN** the new session chat of the project is shown

### Requirement: The user can delete a session
The app SHALL delete a session, listed or settled, only after the user has confirmed it. It SHALL end the agent and delete the conversation in Herdsman with its side chats, also from the search. It SHALL offer to delete the worktree as when a session is settled, and otherwise keep it. The transcript that the agent keeps of the session, its workers and its tokens on the Dashboard SHALL stay.

#### Scenario: Delete a settled session
- **WHEN** the user opens the context menu of a settled session, chooses "Delete thread" and confirms
- **THEN** the session is neither in the list nor in the Settled group, and the search does not find it as a session

#### Scenario: Cancelled
- **WHEN** the user cancels the question
- **THEN** the session, its agent and its worktree stay as they are

#### Scenario: Session with workers
- **WHEN** the user deletes a session whose worker still works
- **THEN** the worker goes on as a session of its own

### Requirement: Settled sessions are in a Settled group
Below the list, the sidebar SHALL show a Settled group with the number of settled sessions of the selected project, collapsed at first. Expanded, it SHALL list the ten newest by the time of their rows, newest first, and more on demand. Choosing a settled session SHALL show it without putting it back in the list. Sending a message in it SHALL wake it like a sleeping session and put it back in the list.

#### Scenario: Group collapsed
- **WHEN** the selected project has twelve settled sessions
- **THEN** the sidebar shows "Settled" with 12, collapsed, below the list

#### Scenario: Group expanded
- **WHEN** the user expands the Settled group, also with the keyboard
- **THEN** it lists the ten newest settled sessions, each with its title and time, and offers to show the others

#### Scenario: Only read
- **WHEN** the user chooses a settled session and only reads it
- **THEN** the session is on view, stays in the Settled group, and no notice says that its agent stopped

#### Scenario: Continued
- **WHEN** the user sends a message in a settled session
- **THEN** the steps of its start show, its agent goes on with the earlier conversation, and the session is in the list again

#### Scenario: Nothing settled
- **WHEN** the selected project has no settled session
- **THEN** the sidebar shows no Settled group
