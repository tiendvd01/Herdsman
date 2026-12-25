# Proposal

## Why

The navigation rail shows nine screens as one column of equal icons, so the screens for daily work, the setup of agents and the watch over the machine run together, and every new screen makes the column longer. The app also says how close an account is to its limit, but not how many tokens its agents used, with which model or in which project. T3 Code has a Usage page for that. Herdsman should have one, on a Dashboard screen in a group of the rail.

## What Changes

- The navigation rail puts its screens in groups: **Work** (Projects, Pull Requests, Issues, Notes), **Agents** (Skills, MCP) and **Monitor** (Dashboard, HC Terminals, Process Manager). Settings moves to the bottom of the rail. In the folded rail a line separates the groups. In the open rail each group has a small heading.
- A new **Dashboard** screen in the Monitor group shows the usage of the agents, modelled on the Usage page of T3 Code:
  - the limits of each provider: the 5-hour and the weekly window, how much is used and when it resets;
  - a period (past 24 hours, 7, 30 or 90 days) and a filter for one provider;
  - a chart of the tokens processed per hour or per day, stacked by provider;
  - totals by type of token: input, cache reads, cache writes and output, with the cache hit rate and the number of sessions;
  - a breakdown by model and by project, with the share of each.
- The app records the tokens of every agent turn that ends, with its provider, model, project and session. For Claude this includes what subagents and compaction used, not only the main loop.
- Tokens only: no prices and no costs.
- Counting starts with this version. Every turn that ends after the update counts, also in sessions that existed before. Turns that ended earlier are not read back from the logs: the app is not in daily use yet.
- The records of a deleted session or project stay, so that totals do not shrink. They hold numbers, models and times, no text of a conversation.

Not in this change: costs and model prices, usage of Claude or Codex outside Herdsman (a terminal, T3 Code, other apps), reading old session logs, a breakdown by session or by time in a table, more statistics (activity of agents, tools and approvals, changed lines), choosing, folding or hiding groups of the rail, a keyboard shortcut for the Dashboard, export, and deleting old records.

## Capabilities

### New Capabilities

- `navigation-rail`: which screens the navigation rail offers, how it groups them and where Settings sits.
- `usage-dashboard`: the Dashboard screen: how the app counts the tokens of agent turns, and how it shows them with the limits of each provider.

### Modified Capabilities

None. The palette already has a command for each screen of the rail (`command-palette`), so it offers "Open Dashboard" without a change of its requirements. The status bar summary (`account-usage`) stays as it is.

## Impact

- Sidecar: the Claude engine adds the cumulative usage of each model, as the SDK reports it, to `turn_end`. The runtime contract gets the new optional field.
- Backend: a migration with a table for the tokens of each turn and model, and a table for the last cumulative usage of each provider in a session. `persist_events` records a turn when its `turn_end` arrives. A new command returns the tokens since a time, grouped by hour.
- Frontend: the groups of `NavigationRail`, a `dashboard` screen and its view in `AppShell`, the chart through the existing Vega-Lite `Chart` component, the limits through the query of `AccountUsage`, and replies for the browser mock.
- Existing data: nothing is converted. Old sessions work as before, and their new turns count from the update on.
- No new dependencies. No new network requests: the limits use the usage check that the status bar already runs.
