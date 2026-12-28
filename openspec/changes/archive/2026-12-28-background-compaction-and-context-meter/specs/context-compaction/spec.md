# Spec Delta

## ADDED Requirements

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

## MODIFIED Requirements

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
