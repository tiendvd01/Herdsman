# Spec Delta

## ADDED Requirements

### Requirement: The agent decides when to start workers
The instructions SHALL tell the agent to do small and sequential work itself, and to start workers without being asked when a task has independent parts that each need real work, needs a fresh view, or can run beside the conversation. A request of the user to use a worker, or not to use one, SHALL take precedence.

#### Scenario: Question or quick change
- **WHEN** the user asks a question or for a change that takes a few steps
- **THEN** the agent does it without starting a worker

#### Scenario: Task with independent parts
- **WHEN** the user gives a task with independent parts that each need real work, and does not mention workers
- **THEN** its instructions tell the agent to start workers for them, within the limit of active workers

#### Scenario: User asks for a worker
- **WHEN** the user asks the agent to use a worker for a task
- **THEN** the agent starts one for it, also when the task is small

#### Scenario: User declines a worker
- **WHEN** the user refuses the approval to start a worker
- **THEN** no worker is created
- **AND** the agent continues the task without one

#### Scenario: Folder that workers cannot start from
- **WHEN** the agent starts a worker from a session whose folder has no commit on a local branch, such as a detached `HEAD`, a new repository or a folder that is not a Git repository
- **THEN** no worker is created, and the agent is told why in the answer to its call

## MODIFIED Requirements

### Requirement: Coordinator is woken when a worker ends
The system SHALL send a message to the coordinator's agent when one of its workers reports a result, fails or is stopped, so that the agent continues without the user prompting it. A worker that only waits for the user MUST NOT cause such a message.

#### Scenario: Coordinator is idle
- **WHEN** a worker ends while its coordinator has no turn running
- **THEN** the coordinator's agent starts a new turn within 5 seconds

#### Scenario: Coordinator is busy
- **WHEN** a worker ends during a turn of its coordinator
- **THEN** that turn is not interrupted
- **AND** the message is delivered when it ends

#### Scenario: Coordinator only has a background command running
- **WHEN** a worker ends while its coordinator's turn is over but a command it started still runs
- **THEN** the coordinator's agent starts a new turn without waiting for that command

#### Scenario: Worker could not be set up
- **WHEN** a worker fails before its agent has started
- **THEN** its coordinator is woken in the same way

#### Scenario: User stops a worker
- **WHEN** the user stops a worker, ends its agent, or closes its session, with or without its worktree, and its coordinator is woken
- **THEN** the coordinator's agent reads that the user stopped it, not that it failed

#### Scenario: Worker waits for the user
- **WHEN** a worker is blocked on an approval or a question, or ends its turn without a report
- **THEN** its coordinator is not woken

## REMOVED Requirements

### Requirement: The agent decides when to delegate
**Reason**: One of its scenarios describes a workspace that workers cannot start from, and there are no workspaces any more.
**Migration**: The new requirement "The agent decides when to start workers" keeps the behavior and names the folder of the session instead.
