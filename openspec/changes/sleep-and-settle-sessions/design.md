# Design

## Context

See proposal.md for the motivation. The state that shapes the approach:

- A session runs as an hc terminal (`hs-<id>`, started with `--outlive-parent`) that runs the Node sidecar, which runs Claude Code through the Agent SDK or the Codex app-server. The sidecar writes every event to `events.ndjson` in the session folder and answers commands on a unix socket.
- Measured on this machine with the installed sidecar and Haiku: `hc run` takes 20–35 ms, the sidecar answers `hello` 130–160 ms after it, and Claude answers its first command 1.0–1.7 s after that. A wake costs about 1.2–1.9 s; Herdsman's own polling adds up to 0.25 s. Resuming a long transcript was not measured.
- `sessions.status` has a CHECK constraint (`idle`, `working`, `blocked`, `done`, `error`), and `worker_dispatches` and `session_agents` refer to `sessions`. The same five states are in `runtime-contract.json` (`$state`) and in exhaustive `Record<SessionStatus, …>` maps of the frontend.
- `resume_session` already starts a new terminal and sidecar for a session whose agent ended, and `start_other_agent` already waits for the engine with a first command. `Start::tell` sends `session:starting` steps, which `StartSteps` shows for a new session.
- `close_session` ends the agent and sets `listed = 0`; a session without a title is deleted. `history_stored` returns every session of a project, listed or not.
- `agent::command` tries to connect 25 times, 200 ms apart, so a command to a session without a sidecar takes 5 s to fail. The composer asks every session on view for its models (`list_models`) and its commands (`list_commands`).
- The wake loop (`next_wake`) only picks coordinators with a live terminal, under the global `LIFECYCLE` lock, which `resume_session` also takes.

## Goals / Non-Goals

**Goals:**

- Bound the processes and memory of idle sessions without a new session state in the database.
- Make a wake look like T3 Code's "Resuming Claude session": visible steps, then the message.
- One place for past work: the sidebar's Settled group, plus the palette for search and outside conversations.

**Non-Goals:**

- Sleeping while Herdsman is closed. The backend owns the loop; a sidecar timer is rejected below.
- A setting for the idle time, or a different time per engine.
- Persisting the agent's lists (models, commands) so that a sleeping session can show them without waking.
- Changing what a Codex conversation from outside does when it is opened: it still becomes a listed session whose agent starts at once.

## Decisions

### 1. The backend puts sessions to sleep, the sidecar agrees

A loop in a new module `session_sleep.rs` runs every 30 seconds and once right after the startup reconciliation. A session is a candidate when all of these hold:

- its status is `idle` and its hc terminal is live;
- `events.ndjson` was last written more than two minutes ago (one `stat` per session);
- no live hc terminal has the session's terminal as `parent` (one unfiltered `hc.list`), since such terminals end with their parent;
- it is not a worker with an active dispatch (`orchestration::active_dispatch`).

The loop then sends `sleep_if_idle`. The sidecar refuses it on the same conditions as `shutdown_if_idle`: a turn, a pending approval or question, queued prompts, a side question, or background tasks. Otherwise it writes `status {state: "done", kind: "asleep"}`, sets the hc state to done with kind `asleep`, refuses later prompts, and exits like a shutdown. The backend waits for the terminal and records the status through the stop path, which takes a reason (`user` or `asleep`) so that a sleep neither calls `orchestration::ended_by_user` nor emits a plain `done`.

Alternative: a timer in the sidecar. It cannot see hc child terminals or worker dispatches, and it would put sessions to sleep while Herdsman is closed, when nobody will wake them. Rejected.

### 2. Asleep is a kind of `done`, not a new state

The database keeps `done`. `reconciled_session_status` passes the kind of the last status event on, so `status:changed` carries `kind: "asleep"`. `with_completion` adds `asleep: bool` to a session, read from the tail of its log like `completed_at`: true when the session is listed, its status is `done` and its last status event has kind `asleep`. `mark_lost` already skips `done`, so an hc restart leaves a sleeping session alone.

In the frontend, `isAsleep(session, live)` reads the live status first and the field second. `completionKey` treats a sleeping session like an idle one (its key stays `turn:<seq>`), so falling asleep creates no unread mark while an unseen turn keeps its mark. `StatusDot` gets an asleep look with the label "Asleep" through a prop, not a sixth status. The "Agent finished" notification only fires for `idle` or `turn_complete`, and `NOTIFY` has no `done`, so a sleep notifies nobody without a change there.

Alternative: a new status `asleep`. It needs a table rebuild because of the CHECK constraint and the foreign keys, a contract change for every sidecar, and a sixth entry in every exhaustive map. Rejected.

### 3. A sleeping agent answers at once, and only use wakes it

`agent::command` returns `agent_asleep` at once for a sleeping session instead of retrying for five seconds. The check reads the status in the database and the live terminals in `st.terminals`, not the log, so it costs nothing, and a resume, which starts its terminal first, is not affected. Callers that only read treat it as empty: `session_background_tasks` returns no tasks. The composer does not ask a sleeping session for its models and commands (`enabled: !asleep`); lists it already has stay in the query cache.

Use wakes the session. The composer already awaits `onNeedResume` before every send, answer and queue action; it is now set for a sleeping or settled session too. The model picker and the "/" menu, which need the agent's lists, call it when they open. A settled or stopped session keeps the picker of an ended agent, which offers the other providers without starting the earlier one; a sleeping session is not ended, so its picker wakes it. As a safety net, a prompt that the backend cannot deliver because the session fell asleep meanwhile (`agent_asleep`, or a refusal from a sidecar that is going to sleep) wakes the session and is sent once more.

Alternative: wake inside `agent::command`. The composer's queries would then wake every session the user looks at, and the stop path would wake an agent only to end it. Rejected.

### 4. A wake is a resume that reports its steps

`resume_session` gets a `Start` reporter keyed by the session id and reports:

- `worktree`, only when it makes the worktree again;
- `terminal`, once `hc run` returns;
- `agent`, once the sidecar answers `hello`;
- `engine`, once the engine answers its first command, as `start_other_agent` does: `list_models` for Claude, which starts Claude Code on the saved transcript, and `list_background_tasks` for Codex, which waits for `thread/resume`. A timeout counts as ready, like there.

A failed step is reported with its reason, and the error reaches the caller. The frontend keeps the steps per session (`useUiStore.waking[sessionId]`, filled by the existing `session:starting` listener when the id names a session) and shows `StartSteps` at the end of the conversation. The labels are "Starting the hc terminal", "Starting the agent", and "Resuming the Claude session" or "Resuming the Codex thread" ("Starting Claude" or "Starting Codex" when the session has no engine conversation yet). The Resume button of a stopped session goes through the same path. `resumeAgent` rethrows, so a failed wake leaves the message in the box; today the error is only shown in a toast and the send goes on.

### 5. The wake loop wakes sleeping coordinators outside the lock

`next_wake` keeps its query and its `LIFECYCLE` lock, and also returns a coordinator that has a pending wake and is asleep (`asleep`, as above). The loop releases the lock, resumes that coordinator, and goes round again, so the message is queued in the new sidecar as today. A coordinator that the user stopped or settled is not asleep and is not started.

### 6. Settling is closing under a new name

`listed = 0` means settled. The command `session_close`, `close_session`, `CloseSessionDialog` and their tests keep their names; only the words that users see change. The Settled group reuses `history_stored('', projectId)` and keeps the sessions with `listed = false`, sorted with `sessionTime` like the list; it shows ten and then more on demand. It shares the `qk.historySessions` key, which settling and `sessions:changed` already invalidate. A settled session on view has no "agent is stopped" notice: like a sleeping one, a message wakes it, and `resume_session` lists it again.

### 7. The History tab goes, and the palette takes Codex

`HistoryPanel`, the `history` tab and its test go. The store's persist `merge` turns a stored `rightTab: 'history'` into `'agents'`, as it does for `tasks` and `log`. `history_claude` and `history_claude_running` lose their only caller and go, with their bindings. `history_stored` (the Settled group), `claude_search`, `claude_open`, `history_codex` and `codex_history_open` (the palette) stay.

The palette gets a "Codex conversations" group from `history_codex`, asked once for each Codex provider that is on and filtered on name and preview in the frontend, like the panel did. A provider that cannot be read is named with its reason at the end of the results, as the panel did. `history_codex` gains `session_id`, the session that holds the thread, from `Conversations::session("codex", id)`, as `claude_search` does for Claude, so that both kinds open the session that holds them instead of listing the conversation twice.

## Risks / Trade-offs

- [The first message after a sleep waits 1.2–1.9 s] → The steps show the wait. Measured with the real agents (debug build, sessions in the project folder): Claude Haiku woke in 1.35 s with a 2 KB transcript and 1.23 s with a 135 KB one, Codex in 1.93 s with a 2 KB one, and a settled Claude session continued in 1.30 s. The length of the transcript does not change the wake, because Claude Code and Codex read it themselves on the first turn.
- [Wakes run one at a time, because `resume_session` holds the global `LIFECYCLE` lock] → A wake takes about 2 s, and several at once are rare: two coordinators woken by their workers at the same moment.
- [A user who writes a long message for over two minutes waits for a wake on send] → This is what T3 Code does. The idle time is one constant, easy to change later.
- [An event that the sidecar writes while idle keeps a session awake] → The sidecar writes nothing on its own between turns today. A test checks that an idle session falls asleep.
- [The agent's MCP servers and shell state restart on each wake] → The same as a Resume today; the conversation itself is kept by Claude Code and Codex.
- [The "/" menu of a sleeping session lacks the agent's commands until it wakes] → It wakes when the menu opens, and the cached list shows until then.

## Migration Plan

No database migration: a sleeping session is stored as `done` and a settled one as `listed = 0`. A stored History tab opens as the Agents tab. An older Herdsman reads a sleeping session as one whose agent ended, and its Resume continues it, so going back a version loses nothing.
