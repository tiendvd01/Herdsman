# Design

## Context

See proposal.md for the motivation. What shapes the approach:

- An idle agent sleeps after two minutes (change `sleep-and-settle-sessions`), so a session that is continued after an hour always wakes first. The message box already awaits `onNeedResume` before every send.
- `/compact` is sent at once with `session_prompt`, and other messages go through the queue with `session_prompt_queue`. The sidecar refuses a queued `/compact`.
- Tried with the real sidecar and Haiku 4.5 on a session that had slept: `/compact` was acknowledged while the agent worked on it, a message queued right after waited, was sent when the compaction ended, and Claude answered from the summary. Stopping midway left the message in the queue with "Stopped by you.".
- The same trial showed two faults that this change would make common: the compaction ends with the status `idle` of kind `turn_complete`, from which the app notifies "Agent finished", and after a stop the context number becomes 0, because Claude's own reply "Compaction canceled." reports a usage of zero.
- `completed_at` of a session leaves out turns that were stopped or failed, so it can be hours older than the last request to Claude.
- Claude Code names its size "auto-compact window". Asked without sending a prompt, it answered for Opus 5.6 with a 1,000,000 window in the user's settings: `CLAUDE_CODE_AUTO_COMPACT_WINDOW=300000` gives a window of 300,000 and compacts at 267,000; 50,000 is raised to 100,000; a model with a window of 200,000 stays at 200,000.
- The settings of a provider are JSON in one column, read with `#[serde(default)]`. `useProviderChange` saves one of them at once, and variables of a provider reach its agents through `Launch.env`.

## Goals / Non-Goals

**Goals:**

- What the button says is what happens: the choice is made where the user sees it.
- No new command of the sidecar and no new stored state for a session.

**Non-Goals:**

- Changing how Claude writes its summary, or showing it.
- A setting for the hour or for the 200,000 tokens.

## Decisions

### 1. The message box decides

`Composer` works out `canCompactFirst` when it renders: a Claude session, the switch of its provider on, nothing queued and no running turn, at least 200,000 tokens in `contextTokens.used`, and an hour since the end of the last turn. `compactsFirst` is that without the user's choice to keep the history, which is state of the component and is cleared by a send. The submit label, the "Compact first" button and `send` all read the same value.

The end of the last turn becomes `turnEndedAt` in the session store, set where `turn_end` is applied. It comes from the same log as the context number and counts stopped and failed turns.

The two limits are those of T3 Code. An hour is how long Claude keeps a conversation for a subscription; T3 recorded this for every turn on this machine. With an API key it is shorter, so the offer comes later than it could, never too early.

Alternatives: deciding in the backend or in the sidecar would compact without having said so. `completed_at` would offer a compaction right after a stopped turn. A timer that updates the button at the hour is left out: typing renders the box, so the button is right by the time a message is sent, and a draft typed before the hour goes out as its button says.

### 2. Two existing calls, in order

For a message that compacts first, `send` calls `session_prompt` with `/compact` and then queues the message as usual. The sidecar is working before it acknowledges the first call, so the message waits behind it. A failure of the first call leaves the draft in the box; after a failure of the second, the session works and the next send queues. The message is not drawn in the conversation in advance, since it shows in the queue right away.

Alternative: one command that does both. It would need a change of the runtime contract and would not work with agents that an earlier Herdsman started. Rejected.

### 3. A session keeps working from the compaction to its message

When the turn of a `/compact` ends as complete and a message waits in a queue that is not paused, `index.mjs` does not publish `idle`. It starts the message and publishes `working` once more, because the conversation takes the start time of a turn from that event. When the message cannot be sent, it publishes `idle` after all.

So neither the log nor hc says in between that the agent is idle, which silences both ways in which the backend reports a finished turn: the status event of kind `turn_complete`, and `reconcile`, which reads the end of the last turn from the log whenever hc reports an idle terminal.

Alternatives: publishing `idle` without that kind silences only the first of the two. Leaving the notification out in the frontend is not reliable, because the status and the events of a session reach it on two channels. Both rejected.

### 4. A usage of zero is no measurement

`usedTokens` in the Claude engine returns nothing for a usage of zero, which no real request has. The number after a turn then comes from `getContextUsage`, as it already does when a turn has no usage.

### 5. Both settings belong to the provider

`Settings` gets `compact_idle: bool`, true by default, and `compact_at: Option<u32>`, None for Claude's own choice. `provider_change` takes both and refuses a size outside of 100,000 to 1,000,000, the range that Claude takes. For Claude, `launch_with` adds `CLAUDE_CODE_AUTO_COMPACT_WINDOW` unless the user has set that variable for the provider.

`ProviderDetails` shows a "Compaction" section for Claude only, with a switch and a select, both saved at once like the other switches: Claude's choice, 200,000, 300,000, 400,000, 500,000, 700,000 and 1,000,000 tokens. The hint says that Claude compacts shortly before this size, because it keeps about 33,000 tokens free, and that a change applies when an agent starts. With agents that sleep after two minutes, that is the next message of most sessions.

Alternatives: a field for any number needs a button to save and a place for its error, and the variable is there for other sizes. The setting `autoCompactWindow` through the SDK would need a change of the sidecar for what the variable does alone. One setting for all accounts would be the only one of its kind outside of the provider that it changes.

## Risks / Trade-offs

- [A summary loses details that the next message needs] → The button says so before the send, one click keeps the history, and the switch turns it off for good. The conversation in Herdsman stays complete.
- [The answer waits for the compaction, about 43 seconds in the median of 38 on this machine] → The conversation shows "Compacting context", the message stands in the queue, and Stop ends it.
- [A size of 200,000 keeps a conversation below the 200,000 tokens of the first rule, which then never applies] → Intended: such a conversation is never large.
- [`env` in the settings file of Claude Code can name the variable too and may win over the provider] → The user wrote it there; the message box shows the window that applies.
- [A later Claude Code renames the variable] → The size then has no effect and Claude uses its own; the real check in tasks.md would show it.

## Check with the real agent

Done with the finished sidecar and Haiku 5.5, on sessions that had slept, with a size of 300,000 for the provider and small conversations:

- `/compact` and the message behind it: the statuses were `working`, `working`, `idle` of kind `turn_complete`, and Claude answered from the summary, 10 seconds after the send. The context was measured against 300,000.
- Stopped midway: the context showed 40,860 tokens and not 0, and the message waited in the queue with "Stopped by you.".

A conversation of more than 200,000 tokens was not tried.

## Migration Plan

No database migration: missing fields read as their defaults. An older Herdsman ignores the fields and drops them when it saves that provider again.
