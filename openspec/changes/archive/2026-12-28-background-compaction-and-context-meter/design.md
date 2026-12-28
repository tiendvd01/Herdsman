# Design

## Context

See proposal.md for the motivation. What shapes the approach:

- Automatic compactions come in the middle of a turn. All four in the logs of Herdsman did, 248 to 1,207 seconds into it. T3 Code prepares a compacted copy of the conversation and switches to it at the start of the next turn, so its way would have helped none of them. It also writes rows into the transcript file of Claude Code by hand.
- Claude Code has a background compaction of its own, `precomputeCompactionEnabled`. It never ran in a session of the Agent SDK, whether it was turned on in the settings or not. Its documentation names only the terminal, background sessions and the desktop app.
- A hooks module of a plugin may not answer `session.compact`, `classic.PreCompact` or `classic.SessionStart` on this machine. The account belongs to a team, and the guard that Claude Code puts first for managed settings skips such hooks. This design does not use one, and does not try to get past that guard.
- Hooks that the host of the SDK passes in `options.hooks` do run, and they are how the documentation lets a host add to a compaction. `PreCompact` can add instructions for the summary, and `SessionStart` with the source `compact` can add text to the compacted conversation. A string of more than 10,000 characters is cut to a preview.
- `askSideQuestion` of the SDK is what `/btw` uses: Claude answers from the conversation as it is, without tools, while the turn goes on. It read 36,469 tokens from the cache and left nothing in the transcript. The types of the SDK do not list it. Herdsman pins the SDK at 0.3.335, but takes the program `claude` that the user has.
- With `CLAUDE_CODE_AUTO_COMPACT_WINDOW`, `getContextUsage` reports the chosen size as `rawMaxTokens` and names `env` or `settings` as `autocompactSource`. Without a chosen size it reports what the model holds, with `model-default` or `auto`. `autoCompactThreshold` is the size less 33,000 tokens, and is missing when Claude does not compact by itself. What the model holds is in `modelUsage` at the end of a turn and in `context_window` of the input of a `PreToolUse` hook, both 1,000,000 with a chosen size of 400,000.

### What the trials showed

With the real SDK 0.3.335, Claude Code 2.1.358 and Haiku 5.5, which had to read 24 or 70 files one by one in one turn and list a number from each at the end:

| Trial | Wait with a ready summary | Wait without |
|---|---|---|
| Compacting at 67,000 tokens, instructions as below | 3.9 to 6.8 s, middle 5.6 s (17 compactions) | 6.0 to 21.3 s, middle 9.6 s (31) |
| Compacting at 167,000 tokens, prepared from 75% | 2.9 to 7.3 s, middle 4.3 s (6) | 6.3 to 13.8 s, middle 10.3 s (7) |

- All numbers from before and after the summary were in the final lists of the four runs with 70 files.
- An agent sometimes ended its turn early after a compaction: 4 of about 40 runs with a prepared summary and earlier wordings, none of 14 once Claude had to repeat the open request, and 1 of about 40 without a prepared summary. So Haiku does this by itself too. That is too few runs to be sure, so the integration check looks at it again.
- In the 221 compactions of large conversations on this machine, the wait grows by about 4.3 seconds for each 1,000 characters of the summary. The summaries of the automatic ones have 20,344 characters in the middle and 33,429 in every tenth. What has to be written after a prepared summary was 1,100 to 1,900 characters in the trials and will be more after 90,000 tokens of real work, so 15 to 25 seconds instead of 78 is an estimate, not a measurement. Opus was not tried.

### What the finished feature did

The real sidecar with Haiku 5.5 and a size of 200,000, so that Claude compacts at 167,000. Six threads read 60 files one by one in one turn, wrote about 250 words on each, and listed a number from each at the end. Each thread compacted three times.

| | Waits, from short to long | Middle |
|---|---|---|
| Prepared in the background | 4.3, 5.4, 5.8, 6.9, 9.0, 9.0, 9.1, 13.4, 16.6 s | 9.0 s |
| Not prepared | 11.3, 17.1, 18.2, 20.4, 20.8, 23.7, 25.8, 27.1, 28.7 s | 20.8 s |

- All six went on to the end in the same turn, with all 60 numbers. The conversation had only the lines of the compactions, no text of a summary.
- A thread with 20 files went to sleep with a ready summary, woke with "/compact" and a message behind it, compacted in 7.2 s and named all 20 numbers.
- The message box had 1M as the size of the model from the first tool call on, and a dash before it.
- Summaries that came too late were dropped, and those compactions ran as before. That was so for all of them with a size of 100,000, where the instructions, tools and memory of a thread already take 36,000 tokens and only 17,000 lie between the question and the compaction. It also happened with 200,000 when each step took only 1.5 s. The smallest size that the app offers is 200,000.

## Goals / Non-Goals

**Goals:**

- The user's threshold stays what it is. Nothing holds a compaction back.
- Every failure ends in the compaction of today.

**Non-Goals:**

- One place that also prepares for Codex. Its app server compacts without asking the client.
- Taking a second summary when the conversation grew a lot after the first.

## Decisions

### 1. The sidecar asks for the summary and hands it over with two hooks

A new module `sidecar/src/providers/claude/compaction.mjs` holds the state for one engine and returns the hooks for `options.hooks`:

1. With each reply of the main loop, the engine tells it the size of the conversation. From 75% of `autoCompactThreshold` on, it calls `askSideQuestion` once and keeps the answer together with the step up to which it goes.
2. `PreCompact` returns `{ systemMessage }` when a summary is ready and the input has neither an `agent_id` nor `custom_instructions`. The text tells Claude to write only what came after that step.
3. `SessionStart` with the matcher `compact` returns the prepared summary as `additionalContext`, when the `PreCompact` before it used it and the input has no `agent_id`.
4. `compact_boundary` of the main loop ends it: the summary is gone, and the next attempt is open.

An answer that arrives after `PreCompact` is dropped, because it describes a conversation that is about to go. The step is the last tool call whose result Claude had when it wrote the reply that is just in, or the last message of the user when there is none since. The question is asked from exactly that state or a later one, so the two parts can overlap but not leave a gap.

`systemMessage` as the way to give instructions from a callback is what the trials showed: the word asked for in it was in the summary, while `reason` and `additionalContext` had no effect. The documentation describes only the output of a command hook. If it stops working, Claude writes its full summary and the prepared one stands beside it: longer, not wrong.

Alternatives:
- Command hooks that print a file. They work too, but need a file for each session and a check of the input in shell. Rejected.
- A second Claude process on a fork of the conversation, as T3 does. It starts every MCP server again, and without them the tools differ, so nothing comes from the cache. Rejected.
- Stopping the turn to switch to a compacted copy. It loses subagents and background commands. Rejected.

### 2. The wording

Prepared summary, as asked with `askSideQuestion`:

> Write a summary of the conversation so far. It will stand in place of everything above, together with a second note about what happened after this point, and you will go on with the work from the two. You have no tools here. Keep every request of the user word for word, with all of its conditions and where it ends; decisions and their reasons; the files, commands and values that count; and what is done so far, with the result of the last step. The work goes on after this point, so do not write a next step. Stay under 35000 characters. Answer with the summary only.

Instructions for the compaction:

> A complete summary of this conversation up to and including the step … is already written and will be put right after yours. Do not repeat any of it. Skip the analysis and the sections named above, and answer with one `<summary>` block only. In it, write the request of the user that you are working on word for word, what happened after that step with every value and decision that counts, what is still left to do, and the exact next step.

In front of the prepared summary:

> Summary of the first part of this conversation, up to and including the step …. The summary above tells what happened after that step, and it is the newer one. The requests of the user below still stand until all of them are done.

`<summary>` has to be named. Without it, Claude left the block out in 5 of 13 runs, and Claude Code asked a second time, which doubled the wait.

### 3. Up to 38,000 characters, in four parts

`SessionStart` gets four callbacks, and each returns 9,500 characters of the text. Four parts of 9,000 characters arrived whole. A longer answer is dropped, and the compaction runs as today. One part alone would have cut the summary to less than half of what it has today in the middle.

### 4. From 75% of the threshold

In 141 automatic compactions near 367,000 tokens on this machine, a summary that takes as long as that compaction took would have been ready in 133 when begun at 65%, in 131 at 75%, in 127 at 80% and in 103 at 90%. Beginning later leaves less for Claude to write down at the end: 86,000 tokens after 75%, 122,000 after 65%, where T3 begins. A constant, not a setting.

### 5. The summary is kept in the metadata of the session

An idle agent sleeps after two minutes, and between 75% and the threshold lie 9 minutes in the middle. Without storing it, each wake in that range would ask for a new summary. `saveMeta({ prepared_summary: { session, step, text } })` keeps it, with the ID of the Claude session, and it counts only for that one. That covers "/clear" and "Clone and resume". Going back to an earlier message can keep the ID, so `rewind` clears it.

It also makes "Compact and send" after a night use it, because `PreCompact` runs for `/compact` as well.

### 6. The setting belongs to the provider

`Settings` gets `compact_ahead: bool`, true by default, next to `compact_idle`, and `provider_change` takes it. `providers::Launch` carries it, and `agent.rs` passes `--compact-ahead` to the sidecar of a Claude session. Not a variable, because those reach the commands of the agent.

The row "Prepare in the background" says: "While the agent works, Claude writes most of the summary ahead, so that it stops for a shorter time when it compacts. This uses some of your limits. Applies when an agent starts."

### 7. The meter gets the size of the model and the threshold separately

`context_tokens` of `usage_snapshot` becomes `{ used, max, compacts_at? }`. `max` is what the model holds, from the first of these that is known: `modelUsage` at the end of a turn, `context_window` of a `PreToolUse` callback, and `rawMaxTokens` when `autocompactSource` is neither `env` nor `settings`. `getContextWindow`, which the model list uses, answers by the same rule. `compacts_at` is `autoCompactThreshold`, which the engine reads once at the first reply of a process and again when the model or the effort changes.

Until one of them is known, `max` is null. The store then keeps the `max` that it had for the session, so a session that wakes does not blink.

`ctxPct` stays the share of the model. In `UsageIndicators`, the level comes from `used / compacts_at` when there is a `compacts_at`, and from `ctxPct` otherwise; the limits of `levelOf` stay at 80 and 95. `Meter` gets an optional `mark` in percent and draws a line there. The tooltip is the shared one.

T3 colors its bar by the model, so at 356,000 of 1,000,000 it would show no warning just before a compaction. The user asked for its look, and the warning is why the bar has a color, so this differs on purpose.

## Risks / Trade-offs

- [`askSideQuestion` is not in the types of the SDK and may go] → The module checks that it exists and catches every error. A test against the pinned SDK fails when an update removes it.
- [A new Claude Code treats the hooks in another way] → The worst case is a full summary with the prepared one beside it. The integration check of this change is written down so that it can be repeated.
- [Detail is lost between the two parts] → They overlap at the step, and both keep the open request word for word. The switch turns it off.
- [It uses limits for nothing when the thread ends before the threshold] → One request for each compaction at most, read from the cache, and stored over a sleep. In the one pair of trials that was compared, it added 2% to the cost of the turn.
- [A prepared summary sits in the metadata file as plain text] → The transcript of the same conversation lies beside it as plain text already.
- [The change that this one builds on is not archived] → Archive `compact-idle-conversations` first; OpenSpec refuses to archive this one otherwise.

## Migration Plan

Nothing to migrate. A provider without the new field reads as on. Agents that already run keep their old sidecar until they start again, and their snapshots have no `compacts_at`, so their bar has no mark until then.
