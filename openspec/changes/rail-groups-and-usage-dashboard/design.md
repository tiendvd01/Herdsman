# Design

## Context

See proposal.md for why, and the specs `navigation-rail` and `usage-dashboard` for the behaviour.

- **Rail.** `src/components/layout/NavigationRail.tsx` renders `RAIL_SCREENS`, a flat list that the palette (`CommandDialog.tsx`) also turns into "Open …" commands. The rail folds to icons and opens to labels with an animated width, and its `<nav>` scrolls when the window is short.
- **Tokens today.** The sidecar writes a `turn_end` event into the `events.ndjson` of the session at the end of every turn. Nothing reads its usage yet.
  - Claude: `usage` is the main loop of this turn only. The SDK documents it as "MAIN AGENT LOOP ONLY … Prefer modelUsage for token/cost accounting". The SDK's `modelUsage` has the tokens of each model, subagents, compaction and other internal calls included. It is cumulative within one `query()`. A resumed or forked conversation continues from the total its transcript saved, and `/clear` resets it. The engine does not pass `modelUsage` on today.
  - Codex: `usage` is already the usage of this turn, worked out from the totals of the thread with a baseline that survives a resume.
  - Both report `input_tokens` with cache reads and cache writes included.
- **Where events land.** `persist_events` in `src-tauri/src/agent.rs` handles each event whose `seq` is above the session's `last_seen_seq`, live and when the app catches up after a start. The session row has `project_id`, `provider_id` and `engine`. `session_started` carries `provider_id`, `engine` and `resumed` each time a sidecar starts, also after a switch to another provider or a wake from sleep.
- **Imported conversations** (forks, History) write only user and assistant messages, so they never bring a `turn_end` with them.
- **Limits.** `AccountUsage.tsx` asks `account_usage` for each provider every 30 seconds and shows it through `limitView` and `Meter`. The browser mock already answers `account_usage`.
- **Charts.** `src/components/conversation/Chart.tsx` renders a Vega-Lite spec with the theme's chart colours and loads Vega lazily. Vega-Lite is already a dependency.
- **Reference.** T3 Code's Usage page is the chunk `_chat.usage-*.js` in `/Applications/T3 Code (Beta).app/Contents/Resources/app.asar`. From top to bottom it has the period and the metric, the limits, a headline total with the number of sessions, a chart "Daily processed tokens by provider", Totals, a bar "Tokens by type", and a Breakdown that switches between Model and Hour or Day.

## Goals / Non-Goals

**Goals:**
- Exact tokens for every turn that ends from now on, subagents and compaction included for Claude, and nothing counted twice.
- One place that turns events into numbers, with tests on fixtures of events.
- Reuse what exists: the rail list, the limits query, the chart component, the segmented control of the theme picker.

**Non-Goals:**
- Tables of sums per day, a live event to the screen, or deleting old rows.
- Counting turns: one turn can use several models, so the rows do not count turns without a second query. The spec asks for sessions only.
- Reading the transcripts of Claude or Codex, and reading earlier `turn_end` events from the logs.

## Decisions

### 1. Groups are a field of each rail screen

Each entry of `RAIL_SCREENS` gets `group: 'work' | 'agents' | 'monitor' | 'settings'`, in the order of the spec. The list stays flat, so the palette keeps its commands and gains "Open Dashboard" without a change. The rail wraps each run of one group in `<div role="group" aria-label="Work">`. In the folded rail a 1.5px line stands between two groups. In the open rail a small muted heading stands above each group and fades in like the labels. The `settings` group gets `mt-auto`, so it sits at the bottom above the toggle and still scrolls with the rest in a short window.

Alternative: a nested `RAIL_GROUPS` list of groups with their screens. Rejected: every caller of the flat list would need to flatten it again.

### 2. Tokens are recorded in SQLite when `turn_end` arrives

`persist_events` records the tokens of a turn in the same pass that already stores the state of the session. A new command reads them.

Alternatives: scan all logs when the Dashboard opens. Rejected: slow with many sessions, and the tokens of a deleted session would vanish. Read the transcripts of the providers, as T3 Code does. Out of scope by the user's choice.

### 3. Claude: differences of the cumulative `modelUsage`, with a cursor per provider

The Claude engine adds `model_usage` to `turn_end`: for each model, `inputTokens`, `outputTokens`, `cacheReadInputTokens` and `cacheCreationInputTokens`, copied from the SDK. The sidecar keeps no state for it. The backend keeps the last `model_usage` it has seen for each session and provider in `usage_cursors`, and applies these rules:

| Event | What the backend does |
|---|---|
| `session_started`, `resumed: false` | Set the cursor of this session and provider to zero: a new conversation starts at zero. |
| `session_started`, `resumed: true` | Keep the cursor. After a wake it holds what the transcript continues from. |
| `history_rewind` | Drop the cursors of the session: the conversation goes on from an earlier total that the app has not seen. |
| `turn_end` with `model_usage`, cursor present, no number went down | One row per model with the difference. Models without a difference get no row. |
| `turn_end` with `model_usage`, no cursor or a number went down | One row from `usage`, the main loop of this turn, under `turn_end.model`. |
| `turn_end` with `model_usage`, either case above | Then set the cursor to `model_usage`. |
| `turn_end` without `model_usage` (Codex, a stopped Claude turn, a sidecar from before the update) | One row from `usage` when there is one, under `turn_end.model`. The cursor stays. |

A stopped Claude turn reports no usage, so its tokens appear in the difference of the next turn. A fork, a rewind, the first turn of a session from before the update and a resume without a saved total have no usable cursor, so they count their main loop once and are exact again from the next turn.

Alternatives:
- `turn_end.usage` alone. Rejected: it misses subagents and compaction.
- Sum the usage of each assistant message, main loop and subagents, in the sidecar. Rejected: it misses compaction and the classifier, and needs tracking by message ID.
- Work out the differences in the sidecar's memory. Rejected: the sidecar restarts each time an idle agent sleeps and wakes, so many turns would lose their baseline.

### 4. Rows of a turn and model, without foreign keys

Migration `0023_usage.sql`:

```sql
CREATE TABLE usage_turns (
  session_id          TEXT NOT NULL,
  seq                 INTEGER NOT NULL,  -- the seq of the turn_end
  model               TEXT NOT NULL DEFAULT '',
  project_id          TEXT NOT NULL,
  provider_id         TEXT NOT NULL,
  engine              TEXT NOT NULL,
  ended_at            INTEGER NOT NULL,  -- completed_at, else ts of the turn_end
  input_tokens        INTEGER NOT NULL,  -- without cache reads and writes
  cache_read_tokens   INTEGER NOT NULL,
  cache_write_tokens  INTEGER NOT NULL,
  output_tokens       INTEGER NOT NULL,
  PRIMARY KEY (session_id, seq, model)
);
CREATE INDEX usage_turns_time ON usage_turns(ended_at);
CREATE TABLE usage_cursors (
  session_id   TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  provider_id  TEXT NOT NULL,
  totals       TEXT NOT NULL,  -- JSON, the model_usage of the last turn_end
  PRIMARY KEY (session_id, provider_id)
);
```

`usage_turns` has no foreign keys, so its rows outlive their session and project, as the spec requires. A cursor is useless without its session and goes with it. `INSERT OR IGNORE` on the primary key makes a repeated event harmless. Uncached input from `usage` is `input_tokens − cache_read − cache_write`, clamped at zero. `modelUsage.inputTokens` is uncached already. Each turn belongs to the session's project, and to the provider and engine of the last `session_started` earlier in the same batch, else of the session row.

### 5. One command returns hourly rows, and the screen sums them

`usage_report(since: i64)` returns one row for each UTC hour, session, provider and model since `since`, with sums of the four kinds of tokens. It joins `projects` for the name and whether the project was removed. A purged project has no name. A pure function `summarizeUsage(rows, { period, provider, now })` in `src/lib/usageSummary.ts` filters by provider, buckets by local hour or local day, and returns the series, totals, cache hit rate, distinct sessions, the breakdowns by provider and model and by project, and the busiest bucket. Ninety days of hourly rows are a few thousand at most.

Alternative: one SQL query for each part of the screen. Rejected: more commands and time zones in SQL.

The hours are UTC hours, so in a time zone with a half-hour offset the hour across midnight falls into one day. The code gets a `shortcut:` comment for that.

### 6. The screen

`src/components/dashboard/DashboardView.tsx`, rendered by `AppShell` in the tile like Notes or the Process Manager, follows the order of T3 Code's page without its cost metric:

1. `ModuleHeader` "Dashboard". A toolbar with the period as a segmented `RadioGroup`, styled like the theme picker in Settings, and the provider as a `NativeSelect` with "All providers" first.
2. **Limits**: `usageQuery` is exported from `AccountUsage.tsx` and reused with `limitView` and `Meter`. Each provider shows its mark, its name, the 5-hour and weekly windows and "Resets in …". A provider whose usage reading is off is left out of the limits only.
3. The headline: tokens processed and the number of sessions.
4. The chart through `Chart`: a Vega-Lite stacked bar per hour or day, coloured by provider with the chart colours in the order of the provider list (blue, violet, amber, green, as `.stitch/DESIGN.md` asks for charts), a legend with names, tooltips, and a `description` with the total and the busiest bucket as the text alternative.
5. **Totals**: tokens processed, uncached input, cache reads, cache writes, output, cache hit rate, then the bar "Tokens by type".
6. **Breakdown**: a segmented Model | Project control and a table with the provider mark, the name, the tokens, the share and the sessions. A purged project is "Deleted project", a removed one has its name and "(removed)".

Numbers are compact (`1.2M`) with the exact value in a tooltip. Period and provider live in the part of `useUiStore` that is not persisted, so they last while the app runs. The query refetches every 30 seconds while the screen is mounted and when the window gets the focus. The browser mock answers `usage_report` with sample rows, so `?mock` shows a full page.

## Risks / Trade-offs

- [The SDK changes what `modelUsage` means] → A turn without `model_usage` falls back to `usage`. The tests pin the rules on fixtures, and the rules live in one function.
- [A fork, a rewind, the first turn of an old session and a resume without a saved total count their main loop only] → One turn each, stated in the spec.
- [A resume whose saved total is below the cursor, but a large turn lifts every number above it] → That turn is undercounted. Rare, and it never counts twice.
- [Sidecars outlive the app in hc terminals, so the ones from before the update send no `model_usage`] → Their turns count the main loop until they restart.
- [Codex reports what its thread used] → Anything that Codex does not include in the thread's totals is not counted.
- [The table only grows] → About one row per turn and model, tens of thousands a year. Deleting old rows can come later.
- [Vega is heavy] → It already loads lazily for charts in conversations, and only the Dashboard mounts it.

## Migration Plan

- Migration 0023 adds two empty tables. Nothing is converted.
- The new `model_usage` field is optional in the runtime contract. The app's contract check ignores fields it does not list, so old and new sidecars both work during the update.
- Rollback: an older version runs no migration above its own, leaves the tables alone, and the sidecar field is ignored.
