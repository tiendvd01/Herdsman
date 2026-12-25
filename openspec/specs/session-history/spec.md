# session-history Specification

## Purpose

Defines which conversations the History list holds, which time it shows for each and how it orders them, how the user continues a conversation from it, and what the update from a version with workspaces removes.

## Requirements

### Requirement: Every stored session shows a time
The History list SHALL show a time for every stored session and sort by it, newest first. The time SHALL be that of the last finished turn, or the start of the session when no turn has finished. Closing a session SHALL NOT change its time.

#### Scenario: Session without a finished turn
- **WHEN** a session was started an hour ago and has not finished a turn
- **THEN** History shows that it started an hour ago and places it among other sessions by that time

#### Scenario: Unfinished session closed
- **WHEN** the user closes a session that has not finished a turn
- **THEN** its time and its place in History do not change

#### Scenario: Session with finished turns
- **WHEN** a session has finished turns
- **THEN** History shows the time of its last finished turn

### Requirement: History covers the selected project or all projects
History SHALL list the conversations of the selected project, or of all projects when the user chooses so. A conversation SHALL belong to the project in whose folder or worktree it was held, also when it was held outside Herdsman, and also when that worktree was made by Herdsman and is deleted by now.

#### Scenario: Conversation in a worktree
- **WHEN** the user talked to Claude Code in a terminal, in a worktree of the project
- **THEN** the History of that project lists the conversation

#### Scenario: Deleted worktree
- **WHEN** the worktree in which a session worked was deleted in Herdsman
- **THEN** the History of its project still lists the session

#### Scenario: All projects
- **WHEN** the user chooses "All projects"
- **THEN** History lists the conversations of every project, and each entry names its project

### Requirement: A session from History is shown in its project
Opening a session from History or the command palette SHALL select its project, reopen that project when it was closed, and show the session. A session that the user had closed SHALL be in the list again as soon as its agent runs, and not before.

#### Scenario: Only read
- **WHEN** the user opens a closed session from History and only reads it
- **THEN** the session is on view and not in the list of its project

#### Scenario: Continued
- **WHEN** the user sends a message in that session
- **THEN** its agent runs again with the earlier conversation, and the session is in the list

#### Scenario: Session of a closed project
- **WHEN** the user opens a session whose project was closed
- **THEN** that project has a tab again and is the selected project

#### Scenario: Folder without a project
- **WHEN** the user opens a conversation that was held in a folder that belongs to no project
- **THEN** that folder is added as a project and selected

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

### Requirement: Sessions of versions with workspaces are removed
The first start after the update SHALL remove the sessions and workspaces that an earlier version stored, and end their agents and terminals. It SHALL keep the projects, the settings, the notes, the worktrees with their branches, and the conversations that Claude Code and Codex store themselves, also those of the removed sessions.

#### Scenario: First start after the update
- **WHEN** the user starts the new version for the first time
- **THEN** the projects and settings are as before, and no project has a session in its list
- **AND** History lists the conversations that Claude Code and Codex have stored, also those of the removed sessions, and they can be continued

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
History and the command palette SHALL list a session that has switched providers once, with the provider that it had last. The conversations that Claude Code and Codex stored for it SHALL lead to this session and SHALL NOT be listed apart from it.

#### Scenario: Session went from Claude to Codex
- **WHEN** a session was started with Claude and continued with Codex
- **THEN** History lists it once, as a Codex session, and has no second entry for the part with Claude

#### Scenario: Session went to another account
- **WHEN** a session was started with "Claude" and continued with the Claude provider "Personal"
- **THEN** History lists it once, as a session of "Personal"

#### Scenario: Search finds the earlier part
- **WHEN** a search finds text in the conversation that Claude Code stored for that session
- **THEN** opening the result shows the session with its whole conversation

#### Scenario: Folder is gone
- **WHEN** the worktree of such a session is gone and the session continues in the project folder
- **THEN** the user can still switch back to the earlier agent, which knows its part of the conversation

### Requirement: History covers every provider that is on
History SHALL cover the conversations that every provider that is on has stored, also when they were held outside Herdsman, and the command palette those of every Claude provider that is on. A conversation that several providers have in common SHALL be listed once. An entry SHALL say to which provider it belongs when there is more than one of its agent.

#### Scenario: Conversation of an added account
- **WHEN** the user held a conversation in a terminal with the config folder of "Personal"
- **THEN** History lists it as one of "Personal"

#### Scenario: Open and go on
- **WHEN** the user opens that conversation and sends a message
- **THEN** "Personal" answers and knows the conversation

#### Scenario: Two providers with one folder
- **WHEN** two Claude providers use the same config folder
- **THEN** each conversation in it is listed once

#### Scenario: One provider cannot be read
- **WHEN** a Codex provider is not signed in
- **THEN** History names this provider and the reason, and lists the conversations of the others
