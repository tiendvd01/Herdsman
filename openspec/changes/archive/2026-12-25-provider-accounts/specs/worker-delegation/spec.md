# Spec Delta

## ADDED Requirements

### Requirement: A worker runs with the account of its coordinator
A worker of the same agent as its coordinator SHALL run with the provider of the coordinator. A worker of the other agent SHALL run with the first provider of that agent that is on. The app SHALL show which provider a worker uses.

#### Scenario: Coordinator with an added account
- **WHEN** the agent of a session of the Claude provider "Personal" starts a Claude worker
- **THEN** the worker runs with "Personal"

#### Scenario: Worker of the other agent
- **WHEN** the agent of a Claude session starts a Codex worker
- **THEN** the worker runs with the first Codex provider that is on

#### Scenario: New worktree for a session
- **WHEN** the agent of a session of "Personal" makes a worktree with a new session in it
- **THEN** that session runs with "Personal"

### Requirement: Workers do not start with a provider that is off
When no provider of the requested agent is on, the app SHALL refuse to start the worker and SHALL tell the agent the reason. When the provider of the coordinator is off, its workers SHALL run with the first provider of the same agent that is on.

#### Scenario: Codex is off
- **WHEN** every Codex provider is off and the agent of a Claude session starts a Codex worker
- **THEN** no worker is created, and the agent is told that Codex is turned off in Herdsman

#### Scenario: Same request again
- **WHEN** an agent repeats the request for a worker that exists already, after its provider was turned off
- **THEN** it gets the worker that exists, and no second one starts
