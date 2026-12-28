# Tasks

Run only the tests named in a task, with at most six workers (`cargo test -j 6`, `vitest --maxWorkers=6`), and Haiku for any check with a real agent. Name each file for `node --test`.

## 1. Backend: settings of a provider

- [x] 1.1 Add `compact_idle` (true by default) and `compact_at` (none by default) to the settings of a provider, to its view and to `provider_change`, and refuse a size outside of 100,000 to 1,000,000 tokens with the range; verify with new cases in `settings_that_cannot_work_are_refused_with_a_reason`, and with a test that a provider saved without the fields reads as on and without a size
- [x] 1.2 Give the agents of a Claude provider with a size `CLAUDE_CODE_AUTO_COMPACT_WINDOW`, unless the user has set that variable for the provider; verify with a test in `providers/run.rs` for a size, no size, a variable of the user's own, and a Codex provider

## 2. Sidecar

- [x] 2.1 Keep the published status at `working` when a `/compact` ends as complete and a message waits in a queue that is not paused, publish `working` again for the message, and publish `idle` when the message cannot be sent; verify with a contract test on the echo engine in `prompt-queue.contract.test.mjs` that no `idle` comes before the message, that the turn of the message ends with `idle` of kind `turn_complete`, that a `/compact` alone still does, and that a message whose attachment is gone leaves the session idle with the reason in the queue
- [x] 2.2 Treat a usage of zero as no measurement in the Claude engine; verify in `claude-model.contract.test.mjs` that a compaction that was stopped is followed by the size that Claude reports and never by 0

## 3. Settings page

- [x] 3.1 Add both fields to the provider type, its defaults in `useProviderStore.ts`, `providerChange`, `testSession.ts` and `devMock.ts`; verify with `pnpm typecheck`
- [x] 3.2 Add the "Compaction" section to the details of a Claude provider: a switch for compacting first after a long break, and a select with Claude's choice and the six sizes, each saved at once, with hints that say when Claude compacts and that a size applies when an agent starts; verify in `providersSettings.test.tsx` that both save, that the select shows a saved size and goes back to Claude's choice, and that Codex has no such section
- [x] 3.3 Describe both settings under "Accounts of Claude and Codex" in `README.md`; verify that the text names them as the page does

## 4. Message box

- [x] 4.1 Keep the end of the last turn as `turnEndedAt` in the session store; verify in `sessionStore.test.ts` for a turn that completed, one that was stopped and one that failed
- [x] 4.2 Offer to compact first in `Composer`: the condition and the two limits of design.md, the pressed "Compact first" button with its tooltip, the name "Compact and send", and a choice that ends with the send; verify in a new `composerCompact.test.tsx` for a large session after a night, a short break, a small conversation, a turn stopped ten minutes ago, a Codex session, a provider with the switch off, a paused queue, and the choice to keep the history, which is gone after the send
- [x] 4.3 Send `/compact` and then queue the message, without drawing the message in advance; verify in `composerCompact.test.tsx` the order of both calls, also after a wake, that "/compact", "/clear", "/fork" and "/side" go without a compaction in front of them, that a failed first call keeps the draft and queues nothing, and that `composerExpand.test.tsx` and `composerSlash.test.tsx` still pass
- [x] 4.4 Give the browser mock a large session whose last turn ended hours ago, and look at the message box and the settings in the `?mock` view with Playwright, in Light, Dark and Nord: the button pressed and not pressed, its tooltip, the open select, and the message box at the width of the side panel; verify with the screenshots and with `spacingScale.test.ts`

## 5. Integration check

- [x] 5.1 With the real sidecar and Haiku 5.5, repeat the trial of design.md with a size of 300,000: a session that slept wakes, compacts and answers the queued message from the summary, no `idle` comes in between, the context is measured against 300,000, and after a stopped compaction the number is not 0 and the message waits; record the result in design.md

## Workflow follow-up

- Archive the change after it is merged.
