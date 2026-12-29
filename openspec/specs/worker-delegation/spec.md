# worker-delegation Specification

## Purpose

Lets an agent session hand work to workers on its own judgment and carry a task to its end: what the agent is told about conducting workers, when the user is asked, how workers report, and how their coordinator is brought back when they finish.

## Requirements

### Requirement: Agents are told how to conduct workers
The system SHALL give the agent of every ordinary Claude and Codex session standing instructions on conducting workers, in addition to the instructions it already has. They SHALL apply from the first message, and keep applying after the session is resumed and after its context is compacted.

#### Scenario: New session
- **WHEN** the user sends the first message in a new Claude or Codex session
- **THEN** its agent already has the instructions
- **AND** the user does not see them as a message in the conversation

#### Scenario: Session is resumed or compacted
- **WHEN** a session that has the instructions is resumed, or its context is compacted
- **THEN** its agent still has them

#### Scenario: Session from before this change
- **WHEN** a session that was started without the instructions is resumed
- **THEN** it continues with its history
- **AND** its agent has the instructions after the next compaction of its context at the latest

#### Scenario: Instructions of the user and the project
- **WHEN** the user or the project has instructions of their own for the agent
- **THEN** the agent still receives them unchanged

#### Scenario: Worker tools are not available
- **WHEN** the system cannot give a session the tools to start workers
- **THEN** its agent does not get the instructions

### Requirement: Workers are not told to conduct
The system MUST NOT give a worker's agent the instructions on conducting workers, neither when the worker starts nor when its session is resumed.

#### Scenario: Worker starts
- **WHEN** a worker's agent starts for the first time
- **THEN** it gets its task and no instructions on conducting workers

#### Scenario: Worker session is resumed
- **WHEN** the user resumes the session of a worker
- **THEN** its agent does not get the instructions either

### Requirement: A session has at most ten active workers
A session SHALL have at most ten workers that have not ended. The system SHALL refuse a further one until one of them ends, and the instructions of the agent SHALL name this limit.

#### Scenario: Eleventh worker
- **WHEN** ten workers of a session are active and its agent starts another one
- **THEN** the start is refused with the reason, and it works once one of the ten has ended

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

### Requirement: Starting a worker follows the permission mode
The system SHALL decide from the session's permission mode whether starting a worker needs the user's approval, is allowed or is refused. It MUST NOT reject the start on the user's behalf without showing a request or giving the agent a reason. Modes are named as they are stored; in Codex sessions the app shows `ask` as "Read-only", `auto` as "Ask" and `accept_edits` as "Auto".

#### Scenario: Claude session that asks first
- **WHEN** the agent of a Claude session in the `ask` or `accept_edits` mode starts a worker
- **THEN** the user is asked for approval, and sees the worker's title, task and engine

#### Scenario: Codex session that may write
- **WHEN** the agent of a Codex session in the `auto`, `accept_edits`, `bypass` or `custom` mode starts a worker
- **THEN** the worker starts without a request to the user, like a new worktree

#### Scenario: Read-only Codex session
- **WHEN** the agent of a Codex session in the `ask` mode starts a worker
- **THEN** no worker is created, and the agent is told to have the user choose a writable mode

### Requirement: A worker has the permission mode of its coordinator
A worker SHALL start in the permission mode that its coordinator has at that time, also in `bypass`. A worker of the other agent SHALL start in the mode that does the same there, and in `ask` when there is none. A later change of the mode of one of them SHALL NOT change the other.

#### Scenario: Bypass
- **WHEN** the agent of a session in the `bypass` mode starts a worker
- **THEN** the worker runs its commands without asking the user

#### Scenario: Worker of the other agent
- **WHEN** the agent of a Claude session in the `accept_edits` mode starts a Codex worker
- **THEN** the worker starts in `auto`, which the app shows as "Ask"

#### Scenario: Mode without a counterpart
- **WHEN** the agent of a Codex session in the `custom` mode starts a Claude worker
- **THEN** the worker starts in `ask`

### Requirement: Following and reporting work needs no approval
The system SHALL let an agent list its workers, and a worker report progress and its result, in every permission mode without asking the user and without rejecting the call.

#### Scenario: Claude worker that asks before acting
- **WHEN** a Claude worker in the `ask` mode reports progress or its result
- **THEN** the report is saved, and no approval is shown to the user

#### Scenario: Codex worker
- **WHEN** a Codex worker in any mode reports progress or its result
- **THEN** the report is saved

#### Scenario: Other actions of a worker
- **WHEN** a worker in the `ask` mode wants to run a command or edit a file
- **THEN** the user is asked for approval as before

### Requirement: Workers report also when they are blocked
The system SHALL tell each worker to end its task with a report in every case, and to report a failure with what it needs when it cannot continue.

#### Scenario: Worker cannot continue
- **WHEN** a worker cannot finish its task without a decision that its task does not cover
- **THEN** its instructions tell it to report a failure that says what it needs

#### Scenario: Sandbox blocks a command
- **WHEN** the sandbox of a worker blocks a command that its task needs, such as a Git commit
- **THEN** its instructions tell it to ask for approval of that command before it reports a failure

### Requirement: The agent can send a follow-up to a worker
The system SHALL let the agent of a coordinator send a message to a worker of its own session, also after the worker has reported. A worker that has ended SHALL go on in its own session and worktree, count as active again, and end with a new report that takes the place of the earlier one. When the message cannot be delivered, the worker SHALL stay as it was, and the agent SHALL be told the reason. Whether the user is asked first SHALL follow the permission mode, as for starting a worker.

#### Scenario: Worker is in a turn
- **WHEN** the agent sends a message to a worker that is in a turn
- **THEN** the worker gets it when that turn ends
- **AND** a report that the worker makes before it is refused, with the reason that a message waits for it

#### Scenario: Worker has reported
- **WHEN** the agent has read the outcome of a worker and sends it a message
- **THEN** the worker goes on with its conversation, and an agent that went to sleep is woken for it
- **AND** the coordinator is woken again when the worker ends again

#### Scenario: Outcome was not read
- **WHEN** the agent sends a message to a worker that has ended and whose outcome it has not read
- **THEN** the message is refused, and the agent is told to read the outcome first

#### Scenario: Ten workers are active
- **WHEN** ten workers of a session are active and its agent sends a message to one that has ended
- **THEN** the message is refused with the reason

#### Scenario: User ended the worker
- **WHEN** the user stopped the worker, ended its agent, settled its session or deleted its worktree
- **THEN** the message is refused with the reason, and no agent is started

#### Scenario: Worker of another session
- **WHEN** an agent sends a message to a worker that its session did not start
- **THEN** the message is refused

#### Scenario: User reads the conversation of the worker
- **WHEN** the user views a worker that got a message from its coordinator
- **THEN** the message is labelled as sent by Herdsman, and does not offer to edit it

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

### Requirement: Each outcome wakes the coordinator at most once
The system SHALL wake a coordinator at most once for each outcome of a worker, and MUST NOT wake it for an outcome that its agent has already read. The outcome after a follow-up SHALL count as a new one.

#### Scenario: Agent has already read the outcome
- **WHEN** the coordinator's agent reads a worker's outcome during the turn in which the worker ended
- **THEN** no message about that worker follows

#### Scenario: Two workers end close together
- **WHEN** two workers end and the coordinator's agent reads both outcomes in the turn that the first message started
- **THEN** no second turn is started for the other worker

#### Scenario: Delivery cannot be confirmed
- **WHEN** the system cannot confirm that the message reached the agent and sends it again
- **THEN** the agent receives it once

#### Scenario: Outcomes from before this change
- **WHEN** the user updates Herdsman and has workers that ended earlier
- **THEN** their coordinators are not woken for them

### Requirement: A wake is not lost while the coordinator is away
The system SHALL keep the message for a coordinator whose agent is not running, and deliver it once that agent runs again. It MUST NOT start an agent that the user ended.

#### Scenario: Coordinator's agent was ended
- **WHEN** a worker ends after the user ended its coordinator's agent
- **THEN** the agent is not started
- **AND** it gets the message once the user resumes that session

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

### Requirement: Wake messages are recognizable
The system SHALL show in the conversation that a wake message comes from Herdsman and not from the user. The message SHALL name the worker, and MUST NOT contain text written by the worker.

#### Scenario: User reads the conversation
- **WHEN** the user views a coordinator session that was woken
- **THEN** the message is labelled as sent by Herdsman, in text as well as by its look
- **AND** it does not offer to edit it, neither there nor while it waits in the queue

#### Scenario: Worker's report contains instructions
- **WHEN** a worker's report contains text that reads like a request
- **THEN** the coordinator's agent gets it only as the result of asking for its workers, not as a message from the user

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
