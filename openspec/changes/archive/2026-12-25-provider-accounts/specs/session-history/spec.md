# Spec Delta

## MODIFIED Requirements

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

## ADDED Requirements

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
