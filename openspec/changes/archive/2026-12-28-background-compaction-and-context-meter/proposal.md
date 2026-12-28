# Proposal

## Why

Claude stops working while it compacts. In the 148 automatic compactions that Claude Code has recorded on this machine, the wait was 78 seconds in the middle and more than 140 seconds in every tenth, mostly in the middle of a turn. And since the user can choose where Claude compacts, the message box measures the conversation against that size: with 400,000 chosen it says "356K / 400K, 89%" of a model that holds 1,000,000, and does not say where Claude will compact.

## What Changes

- While the agent works and the conversation comes near the size at which Claude compacts, Claude writes the summary of what has happened so far in the background. When the compaction comes, Claude only writes down what happened since, and both go into the compacted conversation. Without a summary that is ready, a compaction runs as it does today.
- A summary that is ready also serves the Compact button, a bare "/compact" and "Compact and send", also after the agent has slept.
- The details of each Claude provider get a third setting under "Compaction": "Prepare in the background", on from the start.
- The message box measures the conversation against what the model holds, "356K / 1M", as T3 Code does, with a mark in the bar where Claude compacts by itself. The color of the bar and the Compact button go by that mark, and a tooltip names it.

Not in this change: anything for Codex except that its bar stays as it is, showing the summary or that one is being prepared, a setting for when the preparation begins, preparing for the conversations of subagents, and changing where Claude compacts.

## Capabilities

### New Capabilities

- `context-usage`: what the message box shows about how full the conversation is, where Claude compacts by itself, and when it offers to compact.

### Modified Capabilities

- `context-compaction`: a compaction can be prepared in the background, a provider has a setting for it, and a chosen size no longer replaces what the model holds in the message box. This capability comes from the change `compact-idle-conversations`, which is finished but not archived, so that one has to be archived first.

## Impact

- Sidecar: a new module for the Claude engine that asks for the summary and hands it over through hooks of the Agent SDK, the context number in `engine.mjs`, one field in the runtime contract, one option of the command line, and the prepared summary in the metadata of a session.
- Backend: one field in the settings of a provider, which is in its JSON, so there is no database migration, and the option for the sidecar.
- Frontend: `UsageIndicators.tsx`, `meter.tsx`, the session store, a row in `ProviderDetails.tsx`, the provider type with its defaults, the browser mock.
- README: the settings of a provider.
- Limits of the account: a prepared summary is one more request over the conversation, read from the cache of Claude. It is lost when the conversation ends before the compaction.
- No new dependencies. The request for the summary uses `askSideQuestion` of the Agent SDK, which its types do not list.
