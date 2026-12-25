# Proposal

## Why

Every session keeps its agent running in an hc terminal until the user closes it: about 150 MB and six processes each, so twenty idle sessions hold some 3 GB, and the number only grows. A new hc terminal and sidecar start in about 0.15 s, and the agent itself in 1 to 1.7 s (measured), so an idle agent can end and come back when it is needed. T3 Code does this after two idle minutes.

Closed sessions leave the sidebar for a History tab in the right panel, which also lists conversations held outside Herdsman. Past work is in two places, and the sidebar shows only part of it. T3 Code keeps finished threads in a "Settled" group of its sidebar.

## What Changes

- An agent that has been idle for two minutes goes to sleep: its sidecar and its hc terminal end. The session stays where it is in the list, marked as asleep. A session does not sleep while it waits for the user, has queued messages, background tasks or terminals that its agent started, or is a worker whose task has not ended.
- Sleeping is not finishing: no notification, no unread mark, no "agent is stopped" notice.
- Sending a message wakes the session: a new hc terminal, sidecar and agent, which goes on with the earlier conversation, and then the message. Opening the model picker or the "/" menu wakes it too, because only the agent knows those lists. Viewing a sleeping session does not wake it. While it starts, the conversation shows each step, like T3 Code: the terminal, the agent, and the resumed Claude session or Codex thread. Resume of a stopped session shows the same steps.
- A worker's result wakes a sleeping coordinator. A coordinator that the user ended is still not started.
- **BREAKING** "Close" becomes "Settle". A settled session leaves the list for a "Settled" group at the bottom of the sidebar, collapsed and newest first. Sending a message in it brings it back. Everything else that closing does stays: the confirmation while the agent works, the offer to delete the worktree, the end of the worktree's terminals, and deleting a session without messages.
- **BREAKING** The History tab of the right panel is removed. Searching conversations, also across all projects, stays in the command palette. Conversations held outside Herdsman are found only there, and the palette now lists those of every Codex provider too, and names a provider that it cannot read.
- Sessions sleep only while Herdsman runs. When it opens, sessions that have been idle for two minutes go to sleep.

Not in this change: settling by itself after days without activity or when a pull request merges, a setting for the idle time, finer start steps such as loading plugins or starting MCP servers, deleting settled sessions, and deleting worktrees a number of days after they settle.

## Capabilities

### New Capabilities

- `session-sleep`: when an idle agent goes to sleep and what keeps it awake, how a sleeping session looks, and how it wakes with the steps of its start.

### Modified Capabilities

- `session-list`: closing becomes settling; settled sessions are in a Settled group of the sidebar; a row marks a sleeping session.
- `session-history`: the Settled group and the command palette take the place of the History tab, also for the providers that History covered.
- `session-view`: the menu offers Settle; the terminals of a worktree end when its last session is settled.
- `session-creation`: "/clear" settles the session in which it was sent.
- `worker-delegation`: a wake starts the agent of a sleeping coordinator.
- `command-palette`: the palette lists and finds conversations held outside Herdsman, of Claude and of Codex.
- `worktree-cleanup`: the sessions that stay when a worktree is deleted are listed or settled, no longer closed.
- `keyboard-shortcuts`: Cmd/Ctrl+W settles the session on view.
- `project-bar`: a project whose last session on view was settled opens on the first session of the list.
- `project-actions`: settling the last session of a worktree, or a worker, during its setup does what closing did.
- `agent-switching`: a conversation that has not run yet is opened from the palette, and a sleeping session has not ended.

## Impact

- Sidecar: a command `sleep_if_idle` that stops like `shutdown_if_idle` and ends with the status `done` of kind `asleep`; `runtime-contract.json` lists it.
- Backend: a loop that puts idle sessions to sleep; the kind `asleep` in status reconciliation and a derived `asleep` field on sessions; commands to a sleeping agent answer at once instead of retrying for five seconds; resume reports its steps and waits for a working agent; the wake loop resumes sleeping coordinators; `history_codex` names the session that holds a thread; `history_claude` and `history_claude_running` go with the History tab. No migration: a sleeping session is stored as `done`, and a settled one as `listed = 0`.
- Frontend: the sleeping state in the row, the status dot and the session view; start steps while a session wakes; the Settled group in the sidebar; the History tab removed; Codex conversations in the palette; "Close" becomes "Settle" in every text; the browser mock.
- Specs: `session-history` describes the Settled group and the palette instead of the History list. Scenario titles that say "closed" keep their names, because OpenSpec does not rename scenarios; their steps say "settles".
- No new dependencies.
