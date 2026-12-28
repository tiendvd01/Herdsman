# Tasks

Run only the tests named in a task, with at most six workers (`cargo test -j 6`, `vitest --maxWorkers=6`), and Haiku for any check with a real agent. Name each file for `node --test`. Other sessions have uncommitted changes in this checkout: commit only the hunks of this change.

## 1. Context number in the sidecar

- [x] 1.1 Add `compacts_at?` to `$context` in `runtime-contract.json` and its fixture, and to `ContextTokens` in `types.ts`; verify with `runtime-contract.test.mjs` and `pnpm typecheck`
- [x] 1.2 Report what the model holds as `max` and the threshold as `compacts_at`, by the rule of design decision 7, also for `getContextWindow`; verify in `claude-model.contract.test.mjs` for a chosen size before and after the first tool call and after the turn, for no chosen size, for compacting turned off, and for a switch of the model

## 2. Meter

- [x] 2.1 Keep the known `max` in the session store when a snapshot has none; verify in `sessionStore.test.ts`
- [x] 2.2 Draw the mark in `Meter`, and take the level, the tooltip and the status text in `UsageIndicators` from the threshold; verify in `usageIndicators.test.tsx` for 120K, 310K and 356K of 1M with a threshold at 367K, for no threshold, for an unknown window, and for Codex, and that `composerCompact.test.tsx` still passes
- [x] 2.3 Give the sessions of the browser mock a threshold and look at the message box in the `?mock` view with Playwright, in Light, Dark and Nord, with the tooltip open and at the width of the side panel; verify with the screenshots and with `spacingScale.test.ts`

## 3. Setting

- [x] 3.1 Add `compact_ahead`, true by default, to the settings, the view and `provider_change`, and pass `--compact-ahead` to the sidecar of a Claude session; verify by extending `claude_compacts_where_it_wants_until_the_user_chooses`, with a row without the field, and with a test of the arguments for on, off and Codex
- [x] 3.2 Add the row "Prepare in the background" to the "Compaction" section, with the provider type, its defaults, `providerChange`, `testSession.ts` and `devMock.ts`; verify in `providersSettings.test.tsx` that it saves and that Codex does not have it
- [x] 3.3 Describe the setting and the mark under "Accounts of Claude and Codex" in `README.md`; verify that the text names them as the page does

## 4. Preparing a compaction

- [x] 4.1 Write `compaction.mjs` with the state, the question, the two hooks and the four parts, and use it in `engine.mjs` when `--compact-ahead` is there; verify in a new `claude-compaction.contract.test.mjs`: one question at 75% and none below, the instructions and the whole text at the compaction, a late answer dropped, an answer over 38,000 characters dropped, a failed question without an error for the user, nothing for a subagent, nothing with instructions of the user, and a new attempt after `compact_boundary`
- [x] 4.2 Keep the summary in the metadata; verify in the same file that it is used after a restart of the sidecar, also by "/compact", that it stays after a stopped compaction and a switch of the model, and that a rewind and another Claude session drop it
- [x] 4.3 Check that the pinned SDK still has `askSideQuestion`; verify with a test that fails without it

## 5. Integration check

- [x] 5.1 With the real sidecar and Haiku 5.5, on a provider with a size of 200,000 (100,000 leaves no time to prepare): a long turn compacts at least twice, the agent goes on to the end and knows the values from before the summary, and the conversation shows only the line of the compaction; measure the waits with the setting on and off, and record them in design.md
- [x] 5.2 In the same way: a session with a ready summary sleeps, wakes with "Compact and send", and answers the message; the message box shows 1M from the first tool call on

## Workflow follow-up

- Archive `compact-idle-conversations` first, then this change.
- After some days of use, compare the waits of Opus in the transcripts (`compactMetadata.durationMs`) with the 78 seconds of today, and see whether 75% is right.
