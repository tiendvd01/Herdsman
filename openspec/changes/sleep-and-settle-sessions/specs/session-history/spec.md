## MODIFIED Requirements

### Requirement: Every stored session shows a time
The Settled group SHALL show a time for every settled session and sort by it, newest first. The time SHALL be that of the last finished turn, or the start of the session when no turn has finished. Settling a session SHALL NOT change its time.

#### Scenario: Session without a finished turn
- **WHEN** a session was started an hour ago, has not finished a turn and is settled
- **THEN** the Settled group shows that it started an hour ago and places it among other settled sessions by that time

#### Scenario: Unfinished session closed
- **WHEN** the user settles a session that has not finished a turn
- **THEN** its time does not change

#### Scenario: Session with finished turns
- **WHEN** a settled session has finished turns
- **THEN** the Settled group shows the time of its last finished turn

### Requirement: Stored conversations belong to their project
The Settled group SHALL list the settled sessions of the selected project. The command palette SHALL find stored sessions and the conversations held outside Herdsman in the selected project, or in all projects when the user chooses so. A conversation SHALL belong to the project in whose folder or worktree it was held, also when it was held outside Herdsman, and also when that worktree was made by Herdsman and is deleted by now.

#### Scenario: Conversation in a worktree
- **WHEN** the user talked to Claude Code in a terminal, in a worktree of the project
- **THEN** the command palette lists the conversation among those of that project

#### Scenario: Deleted worktree
- **WHEN** the worktree in which a settled session worked was deleted in Herdsman
- **THEN** the Settled group of its project still lists the session

#### Scenario: All projects
- **WHEN** the user chooses to search all sessions in the command palette
- **THEN** it finds the conversations of every project, and each entry names its project

### Requirement: A stored session is shown in its project
Opening a session from the Settled group or the command palette SHALL select its project, reopen that project when it was closed, and show the session. A settled session SHALL be in the list again as soon as its agent runs, and not before.

#### Scenario: Only read
- **WHEN** the user opens a settled session from the command palette and only reads it
- **THEN** the session is on view and not in the list of its project

#### Scenario: Continued
- **WHEN** the user sends a message in that session
- **THEN** its agent runs again with the earlier conversation, and the session is in the list

#### Scenario: Unsettled from its row
- **WHEN** the user points at a row of the Settled group and chooses its Unsettle button
- **THEN** its agent runs again with the earlier conversation, and the session is in the list and no longer in the Settled group

#### Scenario: Session of a closed project
- **WHEN** the user opens a session whose project was closed
- **THEN** that project has a tab again and is the selected project

#### Scenario: Folder without a project
- **WHEN** the user opens a conversation that was held in a folder that belongs to no project
- **THEN** that folder is added as a project and selected

### Requirement: Sessions of versions with workspaces are removed
The first start after the update SHALL remove the sessions and workspaces that an earlier version stored, and end their agents and terminals. It SHALL keep the projects, the settings, the notes, the worktrees with their branches, and the conversations that Claude Code and Codex store themselves, also those of the removed sessions.

#### Scenario: First start after the update
- **WHEN** the user starts the new version for the first time
- **THEN** the projects and settings are as before, and no project has a session in its list
- **AND** the command palette lists the conversations that Claude Code and Codex have stored, also those of the removed sessions, and they can be continued

#### Scenario: Old agent still runs
- **WHEN** the agent of a removed session still runs at that start
- **THEN** the app ends it

#### Scenario: Terminal service not available
- **WHEN** the app cannot reach the terminal service at that start
- **THEN** the app starts without the old sessions and ends their agents at a later start

#### Scenario: Another data folder
- **WHEN** the new version starts with a data folder of its own while the installed app uses another one
- **THEN** the sessions, agents and terminals of the installed app are not touched

### Requirement: A session that used several agents is one entry
The Settled group and the command palette SHALL list a session that has switched providers once, with the provider that it had last. The conversations that Claude Code and Codex stored for it SHALL lead to this session and SHALL NOT be listed apart from it.

#### Scenario: Session went from Claude to Codex
- **WHEN** a session was started with Claude and continued with Codex
- **THEN** the command palette lists it once, as a Codex session, and has no second entry for the part with Claude

#### Scenario: Session went to another account
- **WHEN** a session was started with "Claude" and continued with the Claude provider "Personal"
- **THEN** the command palette lists it once, as a session of "Personal"

#### Scenario: Search finds the earlier part
- **WHEN** a search finds text in the conversation that Claude Code stored for that session
- **THEN** opening the result shows the session with its whole conversation

#### Scenario: Folder is gone
- **WHEN** the worktree of such a session is gone and the session continues in the project folder
- **THEN** the user can still switch back to the earlier agent, which knows its part of the conversation

### Requirement: The palette covers every provider that is on
The command palette SHALL cover the conversations that every provider that is on has stored, of Claude and of Codex, also when they were held outside Herdsman. A conversation that several providers have in common SHALL be listed once. An entry SHALL say to which provider it belongs when there is more than one of its agent.

#### Scenario: Conversation of an added account
- **WHEN** the user held a conversation in a terminal with the config folder of "Personal"
- **THEN** the command palette lists it as one of "Personal"

#### Scenario: Open and go on
- **WHEN** the user opens that conversation and sends a message
- **THEN** "Personal" answers and knows the conversation

#### Scenario: Two providers with one folder
- **WHEN** two Claude providers use the same config folder
- **THEN** each conversation in it is listed once

#### Scenario: One provider cannot be read
- **WHEN** a Codex provider is not signed in
- **THEN** the command palette names this provider and the reason, and lists the conversations of the others

## RENAMED Requirements

- FROM: `### Requirement: History covers every provider that is on`
- TO: `### Requirement: The palette covers every provider that is on`

- FROM: `### Requirement: History covers the selected project or all projects`
- TO: `### Requirement: Stored conversations belong to their project`

- FROM: `### Requirement: A session from History is shown in its project`
- TO: `### Requirement: A stored session is shown in its project`
