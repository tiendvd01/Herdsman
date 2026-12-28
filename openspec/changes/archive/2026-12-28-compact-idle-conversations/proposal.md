# Proposal

## Why

Claude keeps what it has read of a conversation for about an hour. The first message after a longer break makes it read the whole conversation again, and every turn after that carries it along: with 290,000 tokens this uses up the limits of the account quickly. Herdsman only compacts when the user asks, or when Claude does it by itself near the end of its window, which for Opus 5.6 is at 967,000 of 1,000,000 tokens. T3 Code compacts at the right moment, when the user comes back: on this machine it did so 38 times in ten days, typically from 287,000 to 21,000 tokens in 43 seconds.

## What Changes

- The first message in a large Claude conversation after a break of an hour compacts the conversation first and is sent right after. Large means 200,000 tokens or more. The Send button then reads "Compact and send", and a "Compact first" button beside it turns this off for one message.
- The details of each Claude provider under Settings → Providers get a "Compaction" section with two settings: whether a message after a long break compacts first (on from the start), and the size near which Claude compacts by itself (Claude's own choice from the start).
- When the user stops the compaction, or it ends with an error, the message stays in the queue with the reason.
- The "Agent finished" notification no longer comes for a compaction while a message still waits behind it.
- A compaction that was stopped no longer sets the context number of the session to 0.

Not in this change: compacting before the hour is over while nobody is there, preparing a compaction in the background while the agent works, turning Claude's own compaction off, and anything for Codex, which goes on compacting by its own settings.

## Capabilities

### New Capabilities

- `context-compaction`: when Herdsman compacts a conversation before a message, how the user sees and prevents it, what happens to the message, and the compaction settings of a provider.

### Modified Capabilities

None. Queueing, waking a sleeping session and the other settings of a provider keep their requirements.

## Impact

- Frontend: the message box (`Composer.tsx`), the end of the last turn in the session store, a "Compaction" section in `ProviderDetails.tsx`, the provider type and its defaults, the browser mock.
- Backend: two fields in the settings of a provider with a check of the size, and the variable `CLAUDE_CODE_AUTO_COMPACT_WINDOW` for the agents of a Claude provider that has a size. The fields live in the JSON of the provider, so there is no database migration.
- Sidecar: the status after a compaction that a message waits for, and the context number after a stopped compaction. No new command, so agents that an earlier Herdsman started work with it.
- README: the settings of a provider.
- No new dependencies.
