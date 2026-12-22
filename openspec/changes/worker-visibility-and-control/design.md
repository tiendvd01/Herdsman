# Design

## Context

See proposal.md for the motivation. What shapes the approach today:

- `orchestration::list` builds the worker list for both callers: the UI command `orchestration_workers` and the MCP tool `worker_list` that the coordinator agent uses. It derives `blocked`, `awaiting_report` and `disconnected` from the live terminal; the database only stores `starting`, `delivering`, `running`, `succeeded` and `failed`, enforced by a CHECK constraint.
- `SessionView` polls that list every 3 seconds while a worker is unfinished, and refetches it on `orchestration:changed`.
- A session's pending requests live only in the frontend store, rebuilt from its event stream while its view is open. `SessionView` resets that store entry on mount and releases it on unmount, so another component cannot safely share a worker's entry.
- The sidecar appends every `permission_request` and `permission_resolved` to the session's `events.ndjson`. It logs a `blocked` status right after each request and leaves `blocked` only when the last request is closed.
- `session_permission` and `session_prompt_queue` send commands straight to a session's sidecar. They work without an open view of that session.
- `stop_runtime` in `commands/sessions.rs` already ends a session's agent, with an option to stop its child processes, and returns `Ok(None)` when no live terminal exists.

## Goals / Non-Goals

**Goals:**

- One source for the coordinator's view of its workers: the existing worker query.
- Reuse the existing approval, question, confirm and queue code paths.
- No sidecar change, so workers that are already running are supported.

**Non-Goals:**

- Streaming worker transcripts into the coordinator session.
- Cleaning up worktrees or branches of stopped workers.
- Changing the native notifications for blocked sessions.

## Decisions

### 1. Read pending requests from the worker's event log, in the UI command only

`orchestration_workers` returns each worker plus a `pending` list with the same shape as the store's `PermissionReq`. For a worker whose derived state is `blocked`, the backend reads `events.ndjson` backwards, collects resolved IDs and keeps unresolved requests, and stops at the newest `status` event that is not `blocked`. Usually that is one small read from the tail. The backwards reader in `agent.rs` (`read_turn_completion`) is split so both uses share it.

`pending` is added in the Tauri command, not in `list` or `Worker`, so `worker_list` never carries request content to the coordinator agent. The command also adds `model`, read from the session's `meta.json`, which the agent keeps current. The session row is only the fallback: it is updated from an open view, so it can be empty for a worker the user never opened.

*Alternatives:* opening each worker's event stream in the coordinator view would clash with the reset and release done by the worker's own `SessionView`, and would load a full transcript to show one card. Storing requests in the database would duplicate the log and need its own cleanup.

### 2. Reuse the approval and question cards

`SessionView` renders `PermissionCard` and `QuestionCard` for each worker request after its own, with the worker's session ID and `Worker “<title>”` as the agent name. Both cards return focus to a message box by session ID when they close, so they get one optional prop naming the session whose message box should receive focus: here, the coordinator.

`status:changed` in `events.ts` also refetches the worker query when a session enters or leaves `blocked`. The 3-second poll stays as the fallback, which keeps the 5-second limit in the spec.

### 3. Active workers get a strip, finished ones keep the pill

A `WorkerStrip`, in its own file, renders one entry per worker with `finished_at === null`, above the message box. With a limit of two workers it takes at most two entries, so it needs no collapse control. Request cards and the strip share one area that shrinks and scrolls, and Allow and Deny stay in view, because two cards do not fit at the minimum window height. In a narrow view the row actions show only their icons, with tooltips. `SessionTasks` keeps the pill for finished workers, subagents and background tasks, and stops counting active workers.

*Alternative:* a side panel like the one in devdy. It costs a panel, layout state and a toggle to show two rows. Reconsider it if the worker limit is raised.

The per-second clock in `MessageList` (`WorkingDetails`, `formatElapsed`) moves to a small shared hook, so only the time text renders again each second.

### 4. Record a stop in a new column

A migration adds `stopped_at INTEGER` to `worker_dispatches`. A stopped worker is stored as `failed` with `stopped_at` set, and the shared column list reports `stopped` when `stopped_at` is not null. `result` is `Stopped by the user.`, which is what the coordinator agent reads. `worker_list` treats `stopped` as final when it waits.

*Alternative:* adding `stopped` to the CHECK constraint needs a table rebuild in SQLite for the same visible result.

### 5. Stop the agent first, then record it

A new command `orchestration_stop_worker(session_id, dispatch_id)`:

1. Checks that the dispatch belongs to the calling coordinator, is `delivering` or `running`, and has a worker session.
2. Takes the same lifecycle locks as `session_kill` and calls `stop_runtime` with child processes included.
3. On success, records the stop only if the dispatch is still active, or was closed by `worker_exited` while stopping. An outcome the worker reported itself is never overwritten.

If step 2 fails, nothing is recorded and the error is shown. A disconnected worker with no live terminal goes straight to step 3, which frees a slot that can only be freed today by the agent exiting. Closing the session is not used because `close_session` deletes sessions without a title.

Stop is offered from `delivering` on. During worktree setup there is no agent to stop yet.

### 6. Follow-ups go through the existing prompt queue

**Message** opens a one-line input in the worker's entry and sends `session_prompt_queue` with `enqueue` to the worker session. The sidecar already delivers a queued message when the current turn ends, or right away when idle, and ignores an ID it has seen. The input keeps one message ID until the send succeeds, so sending again after an error cannot deliver twice.

### 7. Look up the coordinator by worker session

A new command `orchestration_coordinator(session_id)` returns the coordinator's session and workspace, or null. `SessionView` queries it under the `orchestration` key and shows the bar only when there is a result. The button opens the coordinator with `openStoredSession`, the same way workers are opened. Dispatches are deleted with their coordinator, so a deleted coordinator gives null without extra handling.

## Risks / Trade-offs

- [A worker running in `ask` mode can raise many cards in the coordinator session] → Cards appear only while a request is open, and each worker waits on its own requests. This makes existing waits visible; it does not add any.
- [The user approves for the wrong worker] → Every card is titled with the worker's title and shows the worker's own path and command.
- [A message to a worker whose queue the user paused in its own session waits there] → The worker session shows the paused queue, as it does today.
- [A stopped worker can be resumed from its own session, and then cannot report] → Accepted. The backend already refuses reports for closed dispatches, and the session keeps working as an ordinary one.
- [Active workers leave the pill] → `orchestration.test.tsx` asserts the old pill text and is updated with this change.

## Migration Plan

The migration only adds a nullable column, so existing rows stay valid and no data is rewritten. An older app version ignores the column and shows stopped workers as failed.
