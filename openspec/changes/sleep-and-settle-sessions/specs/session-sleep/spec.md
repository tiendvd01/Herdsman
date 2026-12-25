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
Opening and reading a sleeping session, its log, its files, its changes and its terminals SHALL NOT start its agent. Lists that only its agent knows, such as its commands in the background, SHALL be empty while it sleeps, and SHALL NOT keep the session waiting for an agent.

#### Scenario: Session opened
- **WHEN** the user opens a sleeping session and scrolls through its conversation
- **THEN** its agent does not start, and the session stays asleep

#### Scenario: Agent panel
- **WHEN** the side panel of a sleeping session shows its commands in the background
- **THEN** it shows none at once, without waiting for the agent

### Requirement: Using the agent wakes a session
Sending a message, answering a question, or opening the model picker or the "/" menu of a sleeping session SHALL wake it: a new hc terminal and agent start, and the agent goes on with the earlier conversation of Claude or of Codex, with the model, the reasoning level and the permission mode of the session. A message SHALL be delivered once the agent runs.

#### Scenario: Claude session
- **WHEN** the user sends "Go on" in a sleeping Claude session
- **THEN** Claude goes on with the earlier conversation and answers "Go on"

#### Scenario: Codex session
- **WHEN** the user sends a message in a sleeping Codex session
- **THEN** the Codex thread of the session goes on with that message

#### Scenario: Model picker
- **WHEN** the user opens the model picker of a sleeping session
- **THEN** the session wakes, and the picker lists the models once the agent runs

#### Scenario: Message sent while it falls asleep
- **WHEN** the user sends a message at the moment the session goes to sleep
- **THEN** the session wakes and the message is delivered once

#### Scenario: Settings kept
- **WHEN** the user had chosen Opus and plan mode before the session went to sleep, and then sends a message
- **THEN** the agent that wakes uses Opus and plan mode

### Requirement: Waking shows the steps of the start
While a session wakes, its conversation SHALL show each step with its progress: starting the hc terminal, starting the agent, and resuming the Claude session or the Codex thread, and making the worktree again when it does so. Resuming a stopped session SHALL show the same steps. When a step fails, the conversation SHALL say which one and why, and the message SHALL stay in the message box.

#### Scenario: Steps shown
- **WHEN** the user sends a message in a sleeping Claude session
- **THEN** the conversation shows "Starting the hc terminal", "Starting the agent" and "Resuming the Claude session", each checked when done
- **AND** the message follows once the last step is done

#### Scenario: Codex
- **WHEN** a sleeping Codex session wakes
- **THEN** the last step is "Resuming the Codex thread"

#### Scenario: Stopped session resumed
- **WHEN** the user resumes a session whose agent stopped when hc restarted
- **THEN** the same steps show while it starts

#### Scenario: Start fails
- **WHEN** the agent cannot start while a session wakes for a message
- **THEN** the steps show which one failed and why
- **AND** the message is not sent and stays in the message box, so that the user can try again
