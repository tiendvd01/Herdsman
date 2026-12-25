# Tasks

Run only the tests named in a task, with at most six workers (`cargo test -j 6`, `vitest --maxWorkers=6`), and Haiku or the cheapest Codex model for any check with a real agent.

## 1. Sidecar

- [x] 1.1 Add `sleep_if_idle` to `index.mjs`: refuse it like `shutdown_if_idle`, otherwise end with `status {state: "done", kind: "asleep"}`, set the hc state to done with kind `asleep`, refuse prompts from then on, and exit like a shutdown; list it in `runtime-contract.json` and its fixture; verify with a contract test on the echo engine that an idle session accepts it and ends with kind `asleep`, and that a turn, a pending request, a queued prompt and a background task make it refuse

## 2. Backend: sleeping

- [x] 2.1 Pass the kind `asleep` through `reconciled_session_status` and `status:changed`, and add `asleep` to `Session` in `with_completion` (listed, `done`, last status of kind `asleep`); verify with unit tests on saved logs, also that a stopped and a settled session are not asleep and that `mark_lost` leaves a sleeping one alone
- [x] 2.2 Give the stop path a reason, so that a sleep records `done` with kind `asleep` and does not call `orchestration::ended_by_user`; verify that `the_user_can_stop_a_worker_of_this_coordinator` and the closing tests in `tests/flow.rs` still pass
- [x] 2.3 Add `session_sleep.rs` with the loop: every 30 seconds and once after the startup reconciliation, send `sleep_if_idle` to sessions that are idle with a live terminal, whose log is older than the idle time, that have no live child terminal and are no worker with an active dispatch; keep the idle time a constant that tests can shorten; verify in `tests/flow.rs` that an idle echo session sleeps and stays listed, and that a recent log, a child terminal, an active dispatch and a refusal keep it awake
- [x] 2.4 Make `agent::command` answer `agent_asleep` at once for a sleeping session, and `session_background_tasks` answer no tasks; verify with a test that both return in well under a second

## 3. Backend: waking

- [x] 3.1 Report the steps of `resume_session` through `Start` with the session id (`worktree` when made again, `terminal`, `agent`, `engine`), wait for the engine with the first command of `start_other_agent`, and report a failed step with its reason; verify in `tests/flow.rs` that a sleeping echo session wakes with its steps in order, is idle and listed, and goes on with its conversation, and that a missing project folder fails at a named step
- [x] 3.2 Wake a session and send once more when a prompt meets `agent_asleep` or a sidecar going to sleep; verify with a flow test that sends a prompt while the session falls asleep and finds it in the log exactly once
- [x] 3.3 Let `next_wake` return a sleeping coordinator with a pending wake, and resume it outside the `LIFECYCLE` lock before the wake is queued; verify with orchestration tests that a sleeping coordinator wakes and gets the message once, and that a stopped or settled one does not start
- [x] 3.4 Add `session_id` to `CodexHistoryEntry` from `Conversations::session("codex", id)`, and remove `history_claude` and `history_claude_running` with their registration; verify with a unit test for the Codex mapping and `cargo build`

## 4. Frontend: sleeping sessions

- [x] 4.1 Add `asleep` to `Session`, an `isAsleep(session, live)` helper, and treat a sleeping session like an idle one in `completionKey` and `shownStatus`; verify in `uiStore.test.ts` that a seen turn stays seen after a sleep and an unseen one keeps its mark
- [x] 4.2 Give `StatusDot` an asleep look with the label "Asleep" and use it in `SessionRow`, the project tabs and the palette; verify in `sessionList.test.tsx` and `runningSpinner.test.tsx`
- [x] 4.3 In `SessionView`, show no "agent is stopped" notice and no Resume button for a sleeping or settled session, set `onNeedResume` for both, and let `resumeAgent` rethrow so that a failed wake keeps the message; verify in `sessionPane.test.tsx` and `composerExpand.test.tsx`
- [x] 4.4 Skip `list_models` and `list_commands` for a sleeping session, and let the model picker and the "/" menu wake it when they open; keep the ended picker for settled and stopped sessions; verify in `composerSlash.test.tsx` and a model picker test that opening wakes once and that viewing does not
- [x] 4.5 Check that a sleep sends no notification; verify with a case in `completionNotification.test.tsx`

## 5. Frontend: steps while waking

- [x] 5.1 Keep wake steps per session in `useUiStore`, fill them from the `session:starting` listener, and show `StartSteps` at the end of the conversation with the labels for the terminal, the agent and the Claude session or Codex thread, also for the Resume button; verify with a test that plays the steps and a failure, and that `newSessionChat.test.tsx` still passes
- [x] 5.2 Run `tests/unit/spacingScale.test.ts` after the class changes of groups 4 and 5

## 6. Frontend: settling

- [x] 6.1 Say "Settle" instead of "Close" in `SessionMenu`, `SessionRow`, `CloseSessionDialog`, the palette command, the shortcut list, `actions.ts` and `ProjectsSettingsSection`, with "Settle session <title>" for assistive technology; verify in `sessionList.test.tsx`, `keyboardShortcuts.test.tsx` and `commandDialog.test.tsx`
- [x] 6.2 Add the Settled group below the list in `SessionList`: `historyStored('', projectId)` without listed sessions, collapsed with its number, ten newest first then more, rows that open with `openSession`, and no group when nothing is settled; verify in a new `settledGroup.test.tsx`, also with the keyboard and after a session is settled and continued

## 7. Frontend: History tab and palette

- [x] 7.1 Remove `HistoryPanel`, its test, the `history` tab and the bindings of the removed commands, and map a stored `history` tab to `agents`; verify `pnpm typecheck` and the tests that mocked them: `sidebarShortcuts.test.ts`, `gitFiles.test.tsx`, `folderTerminal.test.tsx` and `uiStore.test.ts`
- [x] 7.2 Add "Codex conversations" to the palette from `historyCodex` for each Codex provider that is on, matched on name and preview, named by provider when there are several, opening the session that holds a thread or `codexHistoryOpen` with its note when the folder is gone, and naming a provider that cannot be read; verify in `commandDialog.test.tsx` for browse, search, a held thread, two providers, a failing provider and both scopes

## 8. Mock and whole flow

- [x] 8.1 Teach `devMock.ts` sleeping and settled sessions, the wake steps and Codex history; verify by opening the `?mock` view in Playwright and taking screenshots of a sleeping row, the steps of a wake, and the Settled group
- [x] 8.2 In the real app with Haiku, check that an idle Claude session's terminal is gone from `hc ls` after two minutes, that a message wakes it with its steps and the earlier conversation, and do the same for Codex; record the wake time for a short and a long transcript in this change
- [x] 8.3 In the real app, settle a session, continue it from the Settled group, and find a Claude Code and a Codex conversation started outside Herdsman in the palette

## Workflow follow-up

- After archive, update the Purpose of `session-history` and `session-list`, which still name the History list and closing.
- After archive, scenario titles that say "closed" can be renamed by hand in the main specs; their steps already say "settles".
