# context-compaction Specification

## Purpose

Defines when Herdsman has Claude compact a large conversation before it sends a message, how the user sees and prevents that, what happens to the message meanwhile, and which compaction settings a Claude provider has.

## Requirements

### Requirement: A message after a long break compacts a large conversation first
When the user sends a message in a Claude session whose conversation holds at least 200,000 tokens and whose last turn ended at least one hour ago, Claude SHALL compact the conversation first, and SHALL get the message right after. A turn that was stopped or failed SHALL count as a turn. In a sleeping session, the message SHALL wake the agent before the compaction.

#### Scenario: Back the next morning
- **WHEN** a Claude session holds 287,000 tokens, its last turn ended the evening before, and the user sends "Go on"
- **THEN** the agent wakes, compacts the conversation, and then answers "Go on" with what the summary kept

#### Scenario: Short break
- **WHEN** the last turn of the same session ended twenty minutes ago and the user sends a message
- **THEN** the message is sent at once, without a compaction

#### Scenario: Small conversation
- **WHEN** a session that holds 60,000 tokens is continued the next morning
- **THEN** the message is sent at once, without a compaction

#### Scenario: Last turn was stopped
- **WHEN** the user stopped a turn ten minutes ago and the turn before it ended the evening before
- **THEN** the next message is sent at once, without a compaction

#### Scenario: Codex session
- **WHEN** the user continues a large Codex session after a night
- **THEN** the message is sent as before, and nothing offers to compact first

### Requirement: Only a message that starts a turn compacts first
A compaction SHALL NOT come before "/compact", "/clear", "/fork", "/side" or "/btw", nor before a message that joins a queue because the agent works or because other messages wait. Other commands, such as "/review", SHALL count as messages.

#### Scenario: Command
- **WHEN** the last turn of a large session ended the evening before and the user sends "/compact", "/clear", "/fork" or "/side why?"
- **THEN** the command runs as before, without another compaction in front of it

#### Scenario: Messages wait already
- **WHEN** messages wait in the paused queue of a large session and the user sends another one
- **THEN** it joins the queue, and the button for it reads "Queue message"

### Requirement: The message box says that it compacts first
Before the user sends a message that compacts first, the message box SHALL say so: its Send button SHALL be named "Compact and send", and a pressed button "Compact first" SHALL stand beside it, whose tooltip names the size of the conversation and the reason. The app MUST NOT compact before a message when the Send button did not say it.

#### Scenario: Large session opened after a night
- **WHEN** the user opens a Claude session that holds 287,000 tokens and whose last turn ended the evening before
- **THEN** the message box shows "Compact first" as pressed, and its button is named "Compact and send"
- **AND** the tooltip says that the conversation holds 287K tokens and that Claude would have to read all of them again

#### Scenario: Conditions no longer hold
- **WHEN** that session has answered a message
- **THEN** "Compact first" is gone, and the button is named "Send"

### Requirement: The user can keep the full history for one message
Choosing the pressed "Compact first" SHALL turn the compaction off for the next message of that session, and choosing it again SHALL turn it back on. The choice MUST NOT change other sessions or messages after a later break.

#### Scenario: Full history kept
- **WHEN** the user turns "Compact first" off and sends a message
- **THEN** the button was named "Send", and Claude gets the message with the whole conversation

#### Scenario: Next long break
- **WHEN** the same session is continued after another night
- **THEN** "Compact first" is pressed again

### Requirement: The message is not lost when the compaction ends early
While the agent wakes, the message SHALL stay in the message box. Once the conversation shows the compaction, the message SHALL be below it with a dashed outline until Claude has it, and the user SHALL be able to cancel it there. When the user stops the compaction or it ends with an error, the message SHALL stay in the queue, which SHALL say why it waits and let the user send, edit or remove it. When the compaction cannot start, the message SHALL stay in the message box and the app SHALL say what went wrong.

#### Scenario: Message below the compaction
- **WHEN** a sleeping session has woken for such a message and Claude starts to compact
- **THEN** the message goes from the message box to below "Compacting context…", with a dashed outline and a cross under it
- **AND** its outline becomes solid in the same place when Claude has it

#### Scenario: Message cancelled
- **WHEN** the user presses the cross while Claude compacts
- **THEN** the message is gone, Claude does not get it, and the compaction goes on

#### Scenario: Compaction stopped
- **WHEN** the user presses Stop while Claude compacts before a message
- **THEN** the message waits in the queue with "Stopped by you.", and Claude has the whole conversation as before

#### Scenario: Agent cannot start
- **WHEN** the agent of a sleeping session cannot start for such a message
- **THEN** the text stays in the message box, and the app names the reason

### Requirement: A compaction is a line across the conversation
The conversation SHALL show a compaction as a line across it, which says "Compacting context…" while it runs and "Context compaction" afterwards, or that it failed or stopped. The line SHALL stay in view when the steps of its turn are folded. The conversation SHALL NOT show the "/compact" that started it.

#### Scenario: Compaction of the app
- **WHEN** the app has Claude compact before a message
- **THEN** the conversation has the line and the message, and no "/compact" that the user never wrote

#### Scenario: Compaction by the agent
- **WHEN** Claude compacts by itself in the middle of a turn that ends later
- **THEN** the line is between the summary of that turn and its answer

### Requirement: A compaction before a message is not the end of the work
The app SHALL NOT notify the user that the agent finished when a compaction ends while a message waits behind it. A compaction that no message waits for SHALL notify as other turns do.

#### Scenario: Message behind the compaction
- **WHEN** the user has turned completion notifications on, sends a message that compacts first and goes to another app
- **THEN** one notification says that the agent finished, once the message is answered

#### Scenario: Compaction alone
- **WHEN** the user presses Compact in a session and nothing waits behind it
- **THEN** a notification says that the agent finished when the compaction ends

### Requirement: The context number stays right after a stopped compaction
After the user stopped a compaction, the session SHALL show the size that its conversation still has.

#### Scenario: Stopped with a large conversation
- **WHEN** the user stops the compaction of a conversation that holds 287,000 tokens
- **THEN** the session goes on showing about 287K tokens, not 0

### Requirement: Compacting after a long break can be turned off
The details of each Claude provider SHALL have a switch for compacting first after a long break, which is on from the start. It SHALL be saved at once and apply to all sessions of that provider, also those that are open.

#### Scenario: Turned off
- **WHEN** the user turns the switch of a provider off and goes back to a large session of that provider whose last turn ended the evening before
- **THEN** the message box shows no "Compact first", and a message is sent at once

#### Scenario: Two accounts
- **WHEN** the switch is off for "Personal" and on for "Claude"
- **THEN** only large sessions of "Claude" compact first after a long break

#### Scenario: Codex provider
- **WHEN** the user opens the details of a Codex provider
- **THEN** they show no compaction settings

### Requirement: The user chooses the size at which Claude compacts by itself
The details of each Claude provider SHALL offer sizes from 200,000 to 1,000,000 tokens near which Claude compacts by itself, and Claude's own choice, which applies from the start. A chosen size SHALL apply to every agent of that provider that starts from then on, also when the settings of Claude Code name another size. A variable that the user has set for the provider SHALL win over it. The page SHALL say that a change applies when an agent starts.

#### Scenario: Smaller size
- **WHEN** the settings of Claude Code name 1,000,000 tokens, the user chooses 300,000 for the provider and an agent of it starts
- **THEN** Claude compacts by itself before its conversation reaches 300,000 tokens
- **AND** the message box marks where that is, and measures the context against what the model holds

#### Scenario: Nothing chosen
- **WHEN** the user has chosen no size
- **THEN** Claude compacts where it did before, by its own default or by the settings of Claude Code

#### Scenario: Model with a smaller window
- **WHEN** the user chooses 300,000 tokens and a session runs a model whose window holds 200,000
- **THEN** Claude compacts before the 200,000 tokens of that model

#### Scenario: Size that Claude does not take
- **WHEN** the app is asked to save a size below 100,000 or above 1,000,000 tokens
- **THEN** it refuses it and names the range

### Requirement: A compaction is prepared while the agent works
When the conversation of a Claude session reaches three quarters of the size at which Claude compacts by itself, Claude SHALL write a summary of it in the background. The agent MUST go on working meanwhile, and the conversation MUST NOT show the request or the summary. There SHALL be one attempt for each compaction. The conversation of a subagent SHALL NOT be prepared.

#### Scenario: Long turn
- **WHEN** the agent works in a session that compacts at 367,000 tokens and its conversation passes 275,000
- **THEN** the agent goes on with its steps, and the conversation shows nothing of the summary that is written meanwhile

#### Scenario: Preparation fails
- **WHEN** the request for the summary fails
- **THEN** the agent goes on, the user sees no error, and the next compaction runs without a prepared summary

#### Scenario: Subagent compacts
- **WHEN** a subagent compacts its own conversation while a summary of the main conversation is ready
- **THEN** the subagent gets nothing of that summary, and it stays ready for the main conversation

### Requirement: A prepared compaction only adds what happened since
When a summary is ready and Claude compacts, by itself or because the user asked for it without words of their own, Claude SHALL only write down what happened after the step up to which the summary goes, and the compacted conversation SHALL hold that and the whole prepared summary. The open requests of the user SHALL be in it word for word.

#### Scenario: Compaction in the middle of a turn
- **WHEN** Claude compacts by itself in the middle of a turn and a summary is ready
- **THEN** the agent goes on with the same turn, and knows the requests, values and decisions from before and after the summary

#### Scenario: Compact and send
- **WHEN** a session with a ready summary slept over the night and the user presses "Compact and send"
- **THEN** the compaction uses the summary, and the message is answered after it

#### Scenario: User says what to keep
- **WHEN** the user sends "/compact keep the test names"
- **THEN** Claude writes a full summary by these words, and the prepared one is not used

### Requirement: Without a ready summary a compaction runs as before
When no summary is ready, because it is still being written, was too long or could not be made, the compaction SHALL NOT wait for it and SHALL run as it does without this feature. A summary that comes after the compaction began MUST NOT be used for that or a later one.

#### Scenario: Compaction comes first
- **WHEN** Claude compacts while the summary is still being written
- **THEN** Claude writes a full summary at once, and the late one is dropped

#### Scenario: Hooks not allowed
- **WHEN** the settings of the organization keep the hooks of the app from running
- **THEN** compactions run as before

### Requirement: A prepared summary belongs to one state of the conversation
A summary SHALL be dropped when the conversation was compacted, was cleared, or went back to an earlier message. It SHALL survive that the agent sleeps, that the user stops a turn, that a compaction is stopped or fails, and that the user switches the model.

#### Scenario: Earlier message edited
- **WHEN** a summary is ready and the user edits an earlier message and sends it again
- **THEN** a later compaction does not use that summary

#### Scenario: Compaction stopped
- **WHEN** the user stops a compaction that used a ready summary
- **THEN** the next compaction uses it again

### Requirement: Preparing can be turned off
The details of each Claude provider SHALL have a switch for preparing compactions in the background, which is on from the start. A change SHALL apply when an agent starts, and the page SHALL say so and that preparing uses some of the limits of the account.

#### Scenario: Turned off
- **WHEN** the user turns the switch of a provider off and an agent of it starts
- **THEN** nothing is prepared in its sessions

#### Scenario: Codex provider
- **WHEN** the user opens the details of a Codex provider
- **THEN** they show no such switch
