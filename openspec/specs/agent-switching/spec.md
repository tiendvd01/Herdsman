# agent-switching Specification

## Purpose

Defines how a session goes on with another agent: when the user can switch, what the new agent learns about the conversation, what is kept for each agent, and what the user sees of it.

## Requirements

### Requirement: The user switches the agent in the model picker
The model picker of a session SHALL list the models of Claude and of Codex. Looking at the models of the other agent SHALL NOT change the session. Picking one of them SHALL switch the session to that agent and that model.

#### Scenario: Look only
- **WHEN** the user opens the models of Codex in a Claude session and closes the picker
- **THEN** the session still runs Claude with the same model

#### Scenario: Pick a model of the other agent
- **WHEN** the user picks a Codex model in a Claude session
- **THEN** the next message goes to Codex with that model
- **AND** the session keeps its title, its folder, its conversation and its place in the list

#### Scenario: Draft in the message box
- **WHEN** the message box holds text and attachments while the user switches
- **THEN** they are still there after the switch

#### Scenario: Models of the other agent cannot be listed
- **WHEN** the models of the other agent cannot be loaded
- **THEN** the picker shows the reason and offers to try again, and the session does not change

### Requirement: The picker says what the other agent gets
While the picker shows the models of the agent that the session does not run, it SHALL say that this agent gets the conversation so far. In a session without messages it SHALL NOT say so.

#### Scenario: Conversation exists
- **WHEN** the user opens the models of Codex in a Claude session with messages
- **THEN** the picker says that Codex gets the conversation so far

### Requirement: Switching waits for an idle agent
The app SHALL only switch while the agent neither works nor waits for the user, no message is queued and no background task runs. Otherwise the picker SHALL give the reason, and nothing SHALL be stopped.

#### Scenario: Agent works
- **WHEN** the agent works and the user opens the models of the other agent
- **THEN** they cannot be picked, and the picker says that the agent can change after this turn

#### Scenario: Background command runs
- **WHEN** a background command of the agent still runs and the user picks a model of the other agent
- **THEN** the session keeps its agent, the command goes on, and the app says that a background task runs

#### Scenario: Last turn failed
- **WHEN** the last turn ended with an error, such as a usage limit
- **THEN** the user can switch

### Requirement: Workers keep their agent
A session that runs as a worker SHALL keep the agent that it was started with, and its picker SHALL say so. A coordinator SHALL be able to switch, and its workers SHALL go on and report to it.

#### Scenario: Picker of a worker
- **WHEN** the user opens the model picker of a worker
- **THEN** the other agent cannot be chosen, and the picker says that a worker keeps its agent

#### Scenario: Worker ends after the switch
- **WHEN** a worker reports its result after its coordinator went from Claude to Codex
- **THEN** Codex is woken in that session and can read the result

### Requirement: The new agent learns the conversation
The first message after a switch that is not a command SHALL reach the new agent with a record of the part of the conversation that this agent has not seen. The record SHALL hold the messages of the user, the answers and a short line for each tool call, and SHALL name the agent that did the work. The conversation on view SHALL show only what the user wrote.

#### Scenario: First switch
- **WHEN** the user agreed on a plan with Claude, switches to Codex and writes "do step 2"
- **THEN** Codex knows the plan and works on step 2
- **AND** the conversation shows "do step 2" as the message

#### Scenario: Command first
- **WHEN** the first message after the switch is a slash command or names a skill
- **THEN** the command works as usual, and the record goes with the first message that is not a command

#### Scenario: Message removed by an edit
- **WHEN** the user had edited an earlier message, which removed what followed it
- **THEN** the record does not hold the removed part

#### Scenario: App restarted before the first message
- **WHEN** the app or the agent is restarted between the switch and the first message
- **THEN** that message still reaches the new agent with the record

### Requirement: The record is material, not a request
The record SHALL be marked as an account of what happened. It MUST NOT be presented as a request of the user, and no earlier tool call SHALL run again because of it.

#### Scenario: Old request in the record
- **WHEN** the record holds a request that Claude has already carried out
- **THEN** Codex gets it as finished work of Claude, apart from the new message

### Requirement: The record has a size limit
The record SHALL stay within a fixed size. When the conversation is longer, the newest part SHALL be kept, and the record SHALL say how many messages were left out.

#### Scenario: Long conversation
- **WHEN** the conversation is larger than the limit
- **THEN** the new agent gets the newest part and reads that earlier messages are missing

### Requirement: Each agent keeps its thread
The app SHALL keep the thread of the agent that the session leaves. When the user switches back, that agent SHALL go on in this thread and get only what happened since. When the thread is no longer available, the agent SHALL start a new one with the record of the whole conversation.

#### Scenario: Back to the first agent
- **WHEN** the user goes from Claude to Codex and back to Claude
- **THEN** Claude still knows its part of the conversation, and the next message tells it what happened with Codex

#### Scenario: Thread is gone
- **WHEN** the stored conversation of Claude was deleted in the meantime
- **THEN** Claude starts again with the record of the whole conversation, and the app does not show an error

### Requirement: The conversation shows the change of agent
The conversation SHALL show where the agent changed, from which one to which one. Earlier answers SHALL keep the name of the agent that wrote them. The session row, the message box and the picker SHALL name the agent that runs now.

#### Scenario: After a switch
- **WHEN** the session went from Claude to Codex
- **THEN** a line between the messages says so, and the row shows the mark of Codex

#### Scenario: Quote an earlier answer
- **WHEN** the user quotes an answer that Claude wrote before the switch
- **THEN** the quote names Claude

### Requirement: The permission mode goes to its closest counterpart
A switch SHALL put the new agent in the closest mode to the one the session had. Between Claude and Codex these SHALL be Ask and Read-only, Edit and Ask, Auto and Auto, Bypass and Bypass. Custom of Codex SHALL become Ask of Claude. The app SHALL show the new mode.

#### Scenario: Claude asks before each action
- **WHEN** a Claude session in Ask switches to Codex
- **THEN** Codex runs in Read-only

#### Scenario: Codex uses its own configuration
- **WHEN** a Codex session in Custom switches to Claude
- **THEN** Claude runs in Ask

#### Scenario: There and back
- **WHEN** a session in any mode but Custom goes to the other agent and back
- **THEN** it has the mode it started with

### Requirement: Effort and speed start from the choices for the new agent
After a switch the session SHALL have the reasoning effort that the user last chose for the new agent when the picked model has it, else the default of the model. It SHALL run at standard speed.

#### Scenario: Effort of the other agent
- **WHEN** the user last chose high effort for Codex and switches a Claude session in low effort to a Codex model that has high effort
- **THEN** the session runs Codex with high effort

#### Scenario: Fast mode was on
- **WHEN** fast mode is on in a Claude session and the user switches to Codex
- **THEN** Codex runs at standard speed until the user turns fast mode on

### Requirement: A failed switch keeps the session usable
When the new agent cannot be started, the session SHALL go on with the earlier agent, its thread and its settings, and the app SHALL say why the switch failed. An interrupted switch MUST NOT make the session unusable.

#### Scenario: New agent does not start
- **WHEN** the user picks a Codex model and Codex cannot be started
- **THEN** the app shows the reason, and the next message goes to Claude, which still knows the conversation

#### Scenario: App ends during the switch
- **WHEN** the app is closed or crashes while a session switches
- **THEN** the session can be continued after the next start, with one of the two agents and the whole conversation

### Requirement: Editing and forking stay within one agent
In a session that has switched agents, only the messages since the last switch SHALL offer to be edited, and the session SHALL NOT offer to fork.

#### Scenario: Message from before the switch
- **WHEN** the session went from Claude to Codex
- **THEN** a message that was sent to Claude has no edit action, and one that was sent to Codex has it

#### Scenario: Edit the first message after the switch
- **WHEN** the user edits and resends the first message after the switch
- **THEN** the new agent gets the record of the conversation again with it

#### Scenario: Session that never switched
- **WHEN** a session has only had one agent
- **THEN** editing and forking work as before
