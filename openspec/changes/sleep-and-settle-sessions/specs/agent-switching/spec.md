## MODIFIED Requirements

### Requirement: A session whose agent has ended can switch
When the agent of a session has ended, the picker SHALL still offer the other providers that are on. Picking one of their models SHALL start the session with that provider, without the earlier one running again. When it cannot start, the session SHALL stay ended with the provider it had. A sleeping session has not ended: opening its picker wakes it.

#### Scenario: Provider was removed
- **WHEN** the provider of a session was removed and its agent has ended
- **THEN** the picker opens with the models of another provider, and after a pick the user can send a message, which the new agent answers knowing the conversation
- **AND** the session is in the list

#### Scenario: Conversation that has not run yet
- **WHEN** the user opens a conversation of Claude Code from the command palette, or forks a session, and picks a model of Codex before any message
- **THEN** Codex knows the conversation

#### Scenario: Messages in the queue
- **WHEN** the session ended with messages in its queue and the user picks a model of another provider
- **THEN** the messages are still in the queue, and wait for the user

#### Scenario: Unfinished edit
- **WHEN** the agent ended while an edited message was being sent again
- **THEN** the app asks the user to resume the session once before it switches

#### Scenario: New provider does not start
- **WHEN** the user picks a model of another provider in a session whose agent has ended, and that provider cannot be started
- **THEN** the app shows the reason, and the session can be resumed as before

#### Scenario: Sleeping session
- **WHEN** the user opens the picker of a sleeping session
- **THEN** the session wakes, and the picker offers the models of its provider as well as the other providers
