# Tasks

The sidecar, the backend and the window meet in the `model_usage` field of `turn_end` and in the rows of `usage_report`. A field that changes on one side changes on the other in the same step. Run only the tests named in a task, with at most 6 workers.

## 1. Groups of the navigation rail

- [x] 1.1 Give each entry of `RAIL_SCREENS` its group (`work`, `agents`, `monitor`, `settings`) in the order of the spec, and render each group in `NavigationRail` as `role="group"` with its name: a 1.5px line between groups while folded, a small muted heading above each group while open, Settings at the bottom above the toggle; verify with a new `tests/unit/navigationRail.test.tsx` for the order, the named groups, headings only when open, the lines when folded, the unread mark of Pull Requests, and Settings marked current with its shortcut; and with `pnpm exec vitest run tests/unit/navigationRail.test.tsx tests/unit/commandDialog.test.tsx tests/unit/spacingScale.test.ts --maxWorkers=6`

## 2. Sidecar: the cumulative usage of each model

- [x] 2.1 Add `model_usage` to the `turn_end` of the Claude engine with `inputTokens`, `outputTokens`, `cacheReadInputTokens` and `cacheCreationInputTokens` of each model of `msg.modelUsage`, and leave it out when the result has none; add `"model_usage?": "object|null"` to `turn_end` in `sidecar/src/runtime-contract.json` and a `turn_end` with it to `sidecar/test/fixtures/runtime-contract.json`; verify with new cases in `sidecar/test/claude-model.contract.test.mjs` (a result with two models gives both, a result without `modelUsage` and a stopped turn give no field) run with `node --test sidecar/test/claude-model.contract.test.mjs sidecar/test/runtime-contract.test.mjs`, and with `cargo test --manifest-path src-tauri/Cargo.toml runtime_contract`

## 3. Backend: recording and reading tokens

- [x] 3.1 Add migration `0023_usage.sql` with `usage_turns` and `usage_cursors` as in the design and register it in `MIGRATIONS` of `store.rs`; verify with a Rust test that migrates a database of version 22, inserts one row twice and keeps one, and deletes a session: its cursor goes, its usage rows stay
- [x] 3.2 Add `src-tauri/src/usage.rs` with the rules of design decision 3, and call it from `persist_events` for fresh `session_started`, `history_rewind` and `turn_end` events, with the provider and engine of the last `session_started` in the batch, else of the session row; verify with Rust tests on fixtures of events: a new Claude session over three turns where a subagent uses a second model, a wake with `resumed: true` that goes on from the cursor, a fork without a cursor (the main loop once, then differences), a rewind, a number that goes down, a stopped turn before a finished one, a Codex turn, a `turn_end` without usage, an event seen twice, and input that is clamped at zero
- [x] 3.3 Add the command `usage_report(since)` with one row per UTC hour, session, provider and model, joined with the name and the removed state of the project, register it in `lib.rs`, and add its binding to `src/lib/api.ts` and its row type to `src/lib/types.ts`; verify with a Rust test over two hours, two models, a removed project and a purged one, and with `pnpm typecheck`

## 4. The Dashboard screen

- [x] 4.1 Write `summarizeUsage(rows, { period, provider, now })` in `src/lib/usageSummary.ts` as in design decision 5, with a `shortcut:` comment on UTC hours; verify with `tests/unit/usageSummary.test.ts` for hourly buckets of 24 hours and daily buckets of 7 days in local time with an empty day, the provider filter, the totals and the 84% cache hit rate of the spec, distinct sessions, the breakdowns by provider and model and by project with their shares and order, "Deleted project", the busiest bucket and no rows
- [x] 4.2 Add the `dashboard` screen to `Screen` and to the Monitor group of `RAIL_SCREENS` with the `LayoutDashboard` icon, keep its period and provider in the part of `useUiStore` that is not persisted, render `src/components/dashboard/DashboardView.tsx` in `AppShell`, and answer `usage_report` with sample rows in `src/lib/devMock.ts`; verify that `tests/unit/navigationRail.test.tsx` lists Dashboard first in Monitor and `tests/unit/commandDialog.test.tsx` finds "Open Dashboard"
- [x] 4.3 Build the toolbar (period as a segmented `RadioGroup`, provider as a `NativeSelect`), the headline, the chart through `Chart` (stacked bars by provider in the chart colours, a legend, tooltips, a `description` with the total and the busiest bucket), the totals with the bar of token types, the breakdown with its Model and Project switch, the empty state, and a refetch every 30 seconds; verify with `tests/unit/dashboardView.test.tsx` against a mocked `api.usageReport`: a change of period asks again and changes the buckets, the provider filter, the breakdown switch, the text of the empty state, the text alternative of the chart, and a kept period after leaving the screen
- [x] 4.4 Show the limits: export `usageQuery` from `AccountUsage.tsx`, reuse `limitView` and `Meter`, leave out the limits of a provider whose usage reading is off while its tokens stay, and say when the data is unavailable; verify with cases in `tests/unit/dashboardView.test.tsx`, then run `pnpm exec vitest run tests/unit/usageSummary.test.ts tests/unit/dashboardView.test.tsx tests/unit/usageIndicators.test.tsx tests/unit/spacingScale.test.ts --maxWorkers=6` and `pnpm typecheck`

## 5. Checks across the parts

- [x] 5.1 Open `http://localhost:1420/?mock` with Playwright and take screenshots in light and dark mode: the rail folded and open, the Dashboard with 24 hours and 90 days, one provider, the breakdown by project, and a short window in which Settings is still reachable; compare the order of the page with T3 Code's Usage page
- [ ] 5.2 In the desktop app (`pnpm tauri dev`), with the cheapest model, finish one Claude turn that runs a subagent and one Codex turn, and check that both appear on the Dashboard within 30 seconds; let the Claude session sleep, wake it, finish one more turn, and check that the totals grew by that turn only

## Workflow follow-up

- Open a pull request that lists the checks run and has screenshots of the rail and the Dashboard.
- Archive the change after it is merged.
