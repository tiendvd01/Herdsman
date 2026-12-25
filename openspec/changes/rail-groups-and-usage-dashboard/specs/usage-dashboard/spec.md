# Spec Delta

## Purpose

Defines the Dashboard screen: how the app counts the tokens that its agents use in each turn, and how it shows them over time, by type, by model and by project, next to the limits of each provider.

## ADDED Requirements

### Requirement: The Dashboard shows the usage of the agents
The Monitor group of the navigation rail SHALL offer a Dashboard screen. It SHALL show the limits of the providers and the tokens that the agents of Herdsman used in a period.

#### Scenario: Open from the rail
- **WHEN** the user chooses Dashboard in the rail
- **THEN** the screen shows the limits, a chart of tokens, the totals and a breakdown

#### Scenario: Open from the palette
- **WHEN** the user types "dash" in the palette
- **THEN** "Open Dashboard" is listed and choosing it shows the Dashboard

### Requirement: The app counts the tokens of each turn
When an agent turn ends, the app SHALL record the tokens it used for each model: uncached input, cache reads, cache writes and output, with its provider, project and session. Turns that were stopped or failed SHALL count what they used. Counting SHALL start with this version: a turn that ended before the update SHALL NOT count.

#### Scenario: Turn ends
- **WHEN** a Claude turn in project "herdsman" ends after it used 2,000 uncached input tokens, 30,000 cache reads and 500 output tokens
- **THEN** the Dashboard counts them for Claude, for the model of the turn and for "herdsman"

#### Scenario: Turns before the update
- **WHEN** the user opens the Dashboard for the first time after the update
- **THEN** no turn that ended before the update is counted

#### Scenario: Session from before the update
- **WHEN** a session that was started before the update has a new turn
- **THEN** that turn counts

#### Scenario: Stopped turn
- **WHEN** the user stops a turn
- **THEN** the tokens it used count, at the latest when the next turn of that session ends

### Requirement: Claude turns count subagents and compaction once
For Claude the count SHALL include the tokens of subagents and of compaction, under the model that used them. A token SHALL NOT count twice when a session is resumed, woken from sleep, forked or rewound. When the app cannot tell what earlier turns used, it SHALL count that turn's main conversation only.

#### Scenario: Subagent
- **WHEN** a Claude turn runs a subagent on another model
- **THEN** the turn counts the tokens of the subagent under that model

#### Scenario: Woken session
- **WHEN** a sleeping Claude session wakes and its next turn ends
- **THEN** the Dashboard adds the tokens of that turn only, not again those of earlier turns

#### Scenario: Fork
- **WHEN** the user forks a session and the first turn of the fork ends
- **THEN** the tokens of the original conversation are not counted again, and that turn counts its main conversation

### Requirement: Records outlive their session and project
The records of the tokens SHALL stay when their session or project is deleted. They SHALL hold numbers, models, providers, projects, sessions and times only, never text of a conversation.

#### Scenario: Delete a session
- **WHEN** the user deletes a session that used 50,000 tokens this week
- **THEN** the totals of the week still include them

#### Scenario: Delete a project permanently
- **WHEN** the user deletes a project for good
- **THEN** the breakdown by project lists its tokens as "Deleted project"

### Requirement: The user picks a period
The Dashboard SHALL offer the past 24 hours, 7 days, 30 days and 90 days, and SHALL open with 7 days. The past 24 hours SHALL be shown per hour and the others per day, in local time. Every figure except the limits SHALL cover the chosen period. The Dashboard SHALL keep the period while the app runs.

#### Scenario: First open
- **WHEN** the user opens the Dashboard
- **THEN** it shows the past 7 days, one bar per day

#### Scenario: Past 24 hours
- **WHEN** the user chooses the past 24 hours
- **THEN** the chart shows one bar per hour, and the totals and breakdown cover those hours

#### Scenario: Come back
- **WHEN** the user chose 30 days, opens another screen and returns to the Dashboard
- **THEN** it still shows 30 days

### Requirement: The user filters by provider
The Dashboard SHALL offer all providers or one of them: each provider that is on or has tokens in the period. With one chosen, every figure on the screen SHALL cover that provider only. The Dashboard SHALL keep the choice while the app runs.

#### Scenario: One provider
- **WHEN** the user chooses "Personal"
- **THEN** the limits, chart, totals and breakdown show "Personal" only

### Requirement: The chart shows tokens over time by provider
The Dashboard SHALL show a bar for each hour or day of the period with the tokens processed in it, stacked by provider in the colours of charts, with a legend that names each provider. Hovering a bar SHALL show the tokens of each provider in it. The chart SHALL have a text alternative with the total and the busiest hour or day.

#### Scenario: Two providers on one day
- **WHEN** Claude and Codex both worked on Monday
- **THEN** the bar of Monday has a part for each, and hovering it shows both numbers

#### Scenario: Screen reader
- **WHEN** a screen reader reaches the chart
- **THEN** it hears the total of the period and its busiest day

### Requirement: Totals by type of token
The Dashboard SHALL show for the period the tokens processed (uncached input, cache reads, cache writes and output together), each of these four, the cache hit rate (cache reads out of all input) and the number of sessions that used tokens. A bar SHALL show the share of each type.

#### Scenario: Totals
- **WHEN** the agents used 10,000 uncached input tokens, 80,000 cache reads, 5,000 cache writes and 5,000 output tokens in the period
- **THEN** the Dashboard shows 100,000 tokens processed and a cache hit rate of 84%

### Requirement: Breakdown by model and by project
The Dashboard SHALL list the models of the period, or on demand its projects, each with its tokens processed, its share of the total and its number of sessions, the largest first. A model SHALL show the mark of its provider, and one model used by two providers SHALL have a row for each.

#### Scenario: By model
- **WHEN** Opus processed 600,000 tokens and Sonnet 400,000 in the period
- **THEN** the list shows Opus with 60% above Sonnet with 40%

#### Scenario: Same model, two accounts
- **WHEN** "Claude" and "Personal" both used the same model
- **THEN** the list has a row for each, with the mark of its provider

#### Scenario: By project
- **WHEN** the user switches the breakdown to projects
- **THEN** the list shows each project with its tokens, share and sessions

### Requirement: The Dashboard shows the limits of each provider
For each provider whose usage the app may read, the Dashboard SHALL show the used share of its 5-hour and weekly windows with a bar and the time until each resets. A provider whose usage reading is off SHALL show no limits but SHALL still show its tokens. A limit that cannot be read SHALL be said to be unavailable.

#### Scenario: Weekly window
- **WHEN** Claude used 40% of its weekly window, which resets in 2 days
- **THEN** the Dashboard shows 40% with a bar and "Resets in 2d"

#### Scenario: Usage reading off
- **WHEN** the user turned off the usage of "Personal"
- **THEN** the Dashboard shows no limits for "Personal", and its tokens still count

#### Scenario: Unavailable
- **WHEN** the limits of Codex cannot be read
- **THEN** the Dashboard says that the usage data of Codex is unavailable

### Requirement: An empty period says so
When no turn ended in the chosen period, the Dashboard SHALL say so in place of the chart, totals and breakdown, and SHALL say that tokens count from the turns that end after the update.

#### Scenario: Nothing yet
- **WHEN** the user opens the Dashboard before any turn has ended since the update
- **THEN** it says that no turn ended in this period and that counting starts with the update

### Requirement: The figures stay current
While the Dashboard is on screen, it SHALL include a turn that ends within 30 seconds, without the user asking.

#### Scenario: Turn ends while open
- **WHEN** a turn ends while the Dashboard is open
- **THEN** the totals include it within 30 seconds
