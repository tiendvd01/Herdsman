# Spec Delta

## Purpose

Defines which word the app uses for a conversation and which one for a run of an agent, toward the user and toward agents, so that one word never means both.

## ADDED Requirements

### Requirement: A conversation is called a thread
Every text of the app that the user reads SHALL call a conversation in Herdsman a thread: labels, menus, dialogs, shortcuts, settings, notifications, errors, and names for assistive technology. The other specs call it a session, as the code does. A label that a spec quotes is the text on the screen.

#### Scenario: Starting and settling
- **WHEN** the user looks at the list of a project, at the menu of a row and at the command palette
- **THEN** they offer "New thread" and "Settle thread"
- **AND** no text there calls a conversation a session

#### Scenario: Error from the backend
- **WHEN** the user renames a conversation to a title with a line break
- **THEN** the error says "Enter a thread title on one line"

### Requirement: A session is a run of an agent
The word session SHALL be left to a run of Claude or Codex and to what these two call a session themselves. A text that asks the user to start the agent again SHALL speak of the agent session, not of the thread.

#### Scenario: Stopping an agent in Resources
- **WHEN** the user stops an agent in Resources
- **THEN** the app asks "Stop agent session?"
- **AND** the thread stays in the list

#### Scenario: Agent from an older version
- **WHEN** the user picks a model and the running agent is too old to change it
- **THEN** the error says "Restart the agent session to switch models"

#### Scenario: Continuing a conversation with Codex
- **WHEN** a sleeping conversation with Codex wakes
- **THEN** its steps show "Resuming the Codex session"

#### Scenario: Limit of an account
- **WHEN** the user looks at the limits of a Claude account
- **THEN** the limit of five hours is called "Session (5h)"

### Requirement: Agents read the same words
The instructions, notes and tools that Herdsman gives to agents SHALL call a conversation a thread, in the descriptions of the tools and in their results.

#### Scenario: New thread for a task
- **WHEN** the user asks an agent to open a new thread in a worktree of its own
- **THEN** the agent has a tool whose description says that it starts a new Herdsman thread in a new worktree
- **AND** its result gives the ID of that conversation as `thread_id`

### Requirement: A new word renames nothing that is stored
A change of the words on the screen SHALL NOT rename what is stored or what running programs exchange. Saved shortcuts, settings, conversations and running agents SHALL go on working after the update.

#### Scenario: Shortcut from an earlier version
- **WHEN** the user had changed the keys of "New Session" and updates the app
- **THEN** the same keys show the chat for a new conversation
- **AND** Settings shows them at "New Thread"

#### Scenario: Agent that runs during the update
- **WHEN** the app is updated while an agent works
- **THEN** the app connects to that agent again, and its conversation goes on
