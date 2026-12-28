# agent-switching Specification

## Purpose

Defines how a session goes on with another agent: when the user can switch, what the new agent learns about the conversation, what is kept for each agent, and what the user sees of it.

## Requirements

### Requirement: The user switches the agent in the model picker
The model picker of a session SHALL list the models of every provider that is on, and of the one that the session uses. Looking at the models of another provider SHALL NOT change the session. Picking one of them SHALL switch the session to that provider and that model.

#### Scenario: Look only
- **WHEN** the user opens the models of Codex in a Claude session and closes the picker
- **THEN** the session still runs Claude with the same model

#### Scenario: Pick a model of the other agent
- **WHEN** the user picks a Codex model in a Claude session
- **THEN** the next message goes to Codex with that model
- **AND** the session keeps its title, its folder, its conversation and its place in the list

#### Scenario: Pick a model of another account
- **WHEN** a session of "Claude" has reached the limit of its account and the user picks a model of the Claude provider "Personal"
- **THEN** the next message goes to "Personal", which knows the conversation
- **AND** the session keeps its title, its folder, its conversation and its place in the list

#### Scenario: Draft in the message box
- **WHEN** the message box holds text and attachments while the user switches
- **THEN** they are still there after the switch

#### Scenario: Models of the other agent cannot be listed
- **WHEN** the models of the other agent cannot be loaded
- **THEN** the picker shows the reason and offers to try again, and the session does not change

### Requirement: The picker says what the other agent gets
While the picker shows the models of a provider that the session does not use, it SHALL say by the name of this provider that it gets the conversation so far. In a session without messages it SHALL NOT say so.

#### Scenario: Conversation exists
- **WHEN** the user opens the models of Codex in a Claude session with messages
- **THEN** the picker says that Codex gets the conversation so far

#### Scenario: Another account
- **WHEN** the user opens the models of the Claude provider "Personal" in a session of "Claude" with messages
- **THEN** the picker says that Personal gets the conversation so far

### Requirement: Switching waits for an idle agent
As long as the agent of a session runs, the app SHALL only switch while it neither works nor waits for the user, no message is queued and no background task runs. Otherwise the picker SHALL give the reason, and nothing SHALL be stopped.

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
A session that runs as a worker SHALL keep the provider that it was started with, and its picker SHALL say so, unless that provider was removed and the agent has ended. A coordinator SHALL be able to switch, and its workers SHALL go on and report to it.

#### Scenario: Picker of a worker
- **WHEN** the user opens the model picker of a worker
- **THEN** no other provider can be chosen, and the picker says that a worker keeps its agent

#### Scenario: Worker ends after the switch
- **WHEN** a worker reports its result after its coordinator went from Claude to Codex
- **THEN** Codex is woken in that session and can read the result

### Requirement: The new agent learns the conversation
The first message after a switch that is not a command SHALL reach the new agent with a record of the part of the conversation that this agent has not seen. The record SHALL hold the messages of the user, the answers and a short line for each tool call, and SHALL name the agent that did the work. The conversation on view SHALL show only what the user wrote.

#### Scenario: First switch
- **WHEN** the user agreed on a plan with Claude, switches to Codex and writes "do step 2"
- **THEN** Codex knows the plan and works on step 2
- **AND** the conversation shows "do step 2" as the message

#### Scenario: Other account of the same agent
- **WHEN** the user agreed on a plan in a session of "Claude", switches to the Claude provider "Personal" and writes "do step 2"
- **THEN** the agent knows the plan and works on step 2
- **AND** nothing of the earlier conversation is stored in the folder of "Personal" but this record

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
The app SHALL keep the thread of each provider that the session leaves. When the user switches back, that provider SHALL go on in this thread and get only what happened since. When the thread is no longer available, the agent SHALL start a new one with the record of the whole conversation.

#### Scenario: Back to the first agent
- **WHEN** the user goes from Claude to Codex and back to Claude
- **THEN** Claude still knows its part of the conversation, and the next message tells it what happened with Codex

#### Scenario: Two accounts and another agent
- **WHEN** the user goes from "Claude" to "Personal", to Codex, and back to "Claude"
- **THEN** "Claude" goes on in its own thread, and that of "Personal" is kept too

#### Scenario: Thread is gone
- **WHEN** the stored conversation of Claude was deleted in the meantime
- **THEN** Claude starts again with the record of the whole conversation, and the app does not show an error

### Requirement: The conversation shows the change of agent
The conversation SHALL show where the provider changed, from which one to which one, by their present names. Earlier answers SHALL keep the name of the agent that wrote them. The session row, the message box and the picker SHALL name the provider that runs now.

#### Scenario: After a switch
- **WHEN** the session went from Claude to Codex
- **THEN** a line between the messages says so, and the row shows the mark of Codex

#### Scenario: After a switch between accounts
- **WHEN** the session went from "Claude" to the Claude provider "Personal"
- **THEN** a line between the messages says that it switched from Claude to Personal

#### Scenario: Quote an earlier answer
- **WHEN** the user quotes an answer that Claude wrote before the switch
- **THEN** the quote names Claude

### Requirement: The permission mode goes to its closest counterpart
A switch SHALL put the new agent in the closest mode to the one the session had. Between two providers of the same agent the mode SHALL stay. Between Claude and Codex these SHALL be Ask and Read-only, Edit and Ask, Auto and Auto, Bypass and Bypass. Custom of Codex SHALL become Ask of Claude. The app SHALL show the new mode.

#### Scenario: Claude asks before each action
- **WHEN** a Claude session in Ask switches to Codex
- **THEN** Codex runs in Read-only

#### Scenario: Codex uses its own configuration
- **WHEN** a Codex session in Custom switches to Claude
- **THEN** Claude runs in Ask

#### Scenario: There and back
- **WHEN** a session in any mode but Custom goes to the other agent and back
- **THEN** it has the mode it started with

#### Scenario: Another account of the same agent
- **WHEN** a session in Edit switches from "Claude" to the Claude provider "Personal"
- **THEN** it is still in Edit

### Requirement: Effort and speed start from the choices for the new agent
After a switch to another agent the session SHALL have the reasoning effort that a new session of the new provider would take in the project when the picked model has it, else the default of the model. Between two providers of the same agent it SHALL keep its effort when the picked model has it. It SHALL run at standard speed.

#### Scenario: Effort of the other agent
- **WHEN** the user last chose high effort for Codex and switches a Claude session in low effort to a Codex model that has high effort
- **THEN** the session runs Codex with high effort

#### Scenario: Effort between two accounts
- **WHEN** a session with high effort switches from "Claude" to the same model of the Claude provider "Personal"
- **THEN** it runs with high effort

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
In a session that has switched providers, only the messages since the last switch SHALL offer to be edited, and the session SHALL NOT offer to fork.

#### Scenario: Message from before the switch
- **WHEN** the session went from Claude to Codex
- **THEN** a message that was sent to Claude has no edit action, and one that was sent to Codex has it

#### Scenario: Message to another account
- **WHEN** the session went from "Claude" to the Claude provider "Personal"
- **THEN** a message that was sent to "Claude" has no edit action, and one that was sent to "Personal" has it

#### Scenario: Edit the first message after the switch
- **WHEN** the user edits and resends the first message after the switch
- **THEN** the new agent gets the record of the conversation again with it

#### Scenario: Session that never switched
- **WHEN** a session has only had one agent
- **THEN** editing and forking work as before

### Requirement: A provider that is signed out does not get the session
When nobody is signed in to the provider of the picked model, or it cannot be started for another reason that the app can find out before, the app SHALL say so before it stops anything, and the session SHALL keep its provider.

#### Scenario: Signed out account
- **WHEN** nobody is signed in to "Personal" and the user picks one of its models in a session of "Claude"
- **THEN** the app says that "Personal" is not signed in and where to sign in
- **AND** the agent of the session still runs

### Requirement: A session whose agent has ended can switch
When the agent of a session has ended, the picker SHALL still offer the other providers that are on. Picking one of their models SHALL start the session with that provider, without the earlier one running again. When it cannot start, the session SHALL stay ended with the provider it had.

#### Scenario: Provider was removed
- **WHEN** the provider of a session was removed and its agent has ended
- **THEN** the picker opens with the models of another provider, and after a pick the user can send a message, which the new agent answers knowing the conversation
- **AND** the session is in the list

#### Scenario: Conversation that has not run yet
- **WHEN** the user opens a conversation of Claude Code from History, or forks a session, and picks a model of Codex before any message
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
