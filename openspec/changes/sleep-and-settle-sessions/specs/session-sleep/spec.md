## Purpose

Defines when the agent of an idle session goes to sleep, what keeps it awake, what sleeping does not do, and how a sleeping session wakes with the steps of its start.

## ADDED Requirements

### Requirement: An idle agent sleeps after two minutes
While Herdsman runs, a session whose agent has been idle for two minutes SHALL go to sleep: its agent, its sidecar and its hc terminal end. The session SHALL stay where it is in the list, and its conversation SHALL stay readable. When Herdsman opens, sessions that have been idle for two minutes SHALL go to sleep. While Herdsman is closed, no session SHALL go to sleep.

#### Scenario: Idle session
- **WHEN** the agent of a session ends its turn and nothing happens in the session for two minutes
- **THEN** its hc terminal ends
- **AND** the session stays at its place in the list and can be read

#### Scenario: Herdsman opens after a while
- **WHEN** Herdsman opens and the agent of a session has been idle for an hour
- **THEN** that session goes to sleep within a minute

#### Scenario: Herdsman closed
- **WHEN** Herdsman is closed while the agent of a session is idle
- **THEN** the agent keeps running until Herdsman opens again

### Requirement: Work in progress keeps an agent awake
A session SHALL NOT sleep while its agent works, waits for an approval or an answer, has queued messages, runs commands in the background, or has terminals that it started and that still run, nor while it is a worker whose task has not ended. It SHALL go to sleep two minutes after the last of these ends.

#### Scenario: Waiting for approval
- **WHEN** the agent of a session has waited ten minutes for an approval
- **THEN** the session is still awake and the request is still there

#### Scenario: Command in the background
- **WHEN** the agent ended its turn while a command that it started runs in the background
- **THEN** the session does not sleep until two minutes after the command ends

#### Scenario: Terminal started by the agent
- **WHEN** the agent started a server in an hc terminal of its own and the server still runs
- **THEN** the session does not sleep, and the server keeps running

#### Scenario: Worker with a task
- **WHEN** the agent of a worker is idle and the worker has not reported the result of its task
- **THEN** the worker does not sleep
- **AND** it sleeps two minutes after its task has ended

### Requirement: Sleeping is not finishing
A session that goes to sleep SHALL NOT notify the user, SHALL NOT get a finished or unread mark, and SHALL NOT show that its agent stopped. A turn that finished before the user saw it SHALL keep its finished mark until the user views the session. A restart of the hc service SHALL NOT change a sleeping session.

#### Scenario: Result already seen
- **WHEN** the user has seen the last turn of a session and the session goes to sleep
- **THEN** no notification comes and the row gets no finished mark

#### Scenario: Result not seen yet
- **WHEN** a session finishes a turn while another session is on view, and then goes to sleep
- **THEN** its row keeps the finished mark until the user opens the session

#### Scenario: Session on view
- **WHEN** the session on view goes to sleep
- **THEN** the conversation stays as it was, and no notice says that the agent stopped

#### Scenario: hc restarted
- **WHEN** the hc service restarts while a session sleeps
- **THEN** the session is still asleep, and is not marked as stopped by the restart

### Requirement: Viewing does not wake a session
Opening and reading a sleeping session, its log, its files, its changes and its terminals SHALL NOT start its agent. Lists that only its agent knows, such as its commands in the background, SHALL be empty while it sleeps, and SHALL NOT keep the session waiting for an agent. The conversation SHALL show at once from what the app has saved, without a try to reach the agent. The model picker and the "/" menu SHALL list what a new session of the provider would have.

#### Scenario: Session opened
- **WHEN** the user opens a sleeping session and scrolls through its conversation
- **THEN** its agent does not start, and the session stays asleep
- **AND** nothing says that the app connects to an agent

#### Scenario: Model picker opened
- **WHEN** the user opens the model picker or the "/" menu of a sleeping session and closes it again
- **THEN** it listed the models or the commands of the provider, and the session is still asleep

#### Scenario: Agent panel
- **WHEN** the side panel of a sleeping session shows its commands in the background
- **THEN** it shows none at once, without waiting for the agent

### Requirement: Using the agent wakes a session
Sending a message, answering a question, or choosing another model, reasoning level, speed or permission mode in a sleeping session SHALL wake it: a new hc terminal and agent start, and the agent goes on with the earlier conversation of Claude or of Codex, with the model, the reasoning level and the permission mode of the session. A message SHALL be delivered once the agent runs.

#### Scenario: Claude session
- **WHEN** the user sends "Go on" in a sleeping Claude session
- **THEN** Claude goes on with the earlier conversation and answers "Go on"

#### Scenario: Codex session
- **WHEN** the user sends a message in a sleeping Codex session
- **THEN** the Codex thread of the session goes on with that message

#### Scenario: Model chosen
- **WHEN** the user picks another model in the picker of a sleeping session
- **THEN** the session wakes, and its agent takes that model

#### Scenario: Message sent while it falls asleep
- **WHEN** the user sends a message at the moment the session goes to sleep
- **THEN** the session wakes and the message is delivered once

#### Scenario: Settings kept
- **WHEN** the user had chosen Opus and plan mode before the session went to sleep, and then sends a message
- **THEN** the agent that wakes uses Opus and plan mode

### Requirement: Waking a session does not interrupt its conversation
While a sleeping session wakes for a message, its conversation SHALL stay as it is, with the message below it, and one line SHALL say "Resuming the Claude session…" or "Resuming the Codex session…" where it says afterwards that the agent works. The user SHALL be able to write the next message meanwhile. The conversation SHALL NOT keep a note that the agent was resumed.

Resuming a stopped or a settled session, or one whose worktree has to be made again, SHALL show each step with its progress instead: starting the hc terminal, starting the agent, and resuming the session of Claude or of Codex, and making the worktree again when it does so. When a step fails, the conversation SHALL say which one and why, also for a sleeping session, and the message SHALL go back into the message box, before what the user has written since.

#### Scenario: Sleeping session
- **WHEN** the user sends a message in a sleeping Claude session
- **THEN** the message is below the conversation at once and the message box is empty
- **AND** "Resuming the Claude session…" shows until "Working" takes its place, and neither the message nor the conversation above it moves

#### Scenario: Codex
- **WHEN** a sleeping Codex session wakes
- **THEN** the line says "Resuming the Codex session…"

#### Scenario: Stopped session resumed
- **WHEN** the user resumes a session whose agent stopped when hc restarted
- **THEN** "Starting the hc terminal", "Starting the agent" and "Resuming the Claude session" show while it starts, each checked when done

#### Scenario: Start fails
- **WHEN** the agent cannot start while a session wakes for a message
- **THEN** the steps show which one failed and why
- **AND** the message is not sent and is in the message box again, so that the user can try once more
