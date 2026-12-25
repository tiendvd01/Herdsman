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
- **WHEN** the user stops a worker, ends its agent, or settles its session, with or without its worktree, and its coordinator is woken
- **THEN** the coordinator's agent reads that the user stopped it, not that it failed

#### Scenario: Worker waits for the user
- **WHEN** a worker is blocked on an approval or a question, or ends its turn without a report
- **THEN** its coordinator is not woken

### Requirement: A wake is not lost while the coordinator is away
The system SHALL keep the message for a coordinator whose agent is not running, and deliver it once that agent runs again. It SHALL wake a sleeping coordinator for the message. It MUST NOT start an agent that the user ended, by stopping it or by settling its session.

#### Scenario: Coordinator's agent was ended
- **WHEN** a worker ends after the user ended its coordinator's agent
- **THEN** the agent is not started
- **AND** it gets the message once the user resumes that session

#### Scenario: Coordinator asleep
- **WHEN** a worker ends while its coordinator sleeps
- **THEN** the coordinator wakes with its earlier conversation and gets the message, without the user
- **AND** its conversation shows the steps of the start

#### Scenario: Herdsman was restarted
- **WHEN** Herdsman closes after a worker ended and before its coordinator was woken
- **THEN** the coordinator is woken after Herdsman opens again

#### Scenario: Message was already waiting when the agent ended
- **WHEN** a message about a worker waits behind a turn of the coordinator, and the user ends and resumes that session without having stopped the turn before
- **THEN** the agent gets the message once, without the user having to continue the queue

#### Scenario: User stopped the coordinator's turn
- **WHEN** the user stops the coordinator's turn, or the turn fails, while a message about a worker is waiting for it
- **THEN** the message stays in the session's queue until the user continues or removes it
- **AND** after a stop, the next message that the user writes is delivered before it
