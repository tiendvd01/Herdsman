# Proposal

## Why

A session can already delegate work to up to two workers, but the user cannot follow or steer them from the session that started them. Worker status sits behind a collapsed pill, a worker that needs approval only says "needs attention", and opening a worker moves the user to another workspace with no way back.

## What Changes

- Show every active worker above the message box of the coordinator session at all times: title, engine, model, state, elapsed time and latest progress note. No click is needed to see it.
- Show a worker's pending approval or question in the coordinator session, labelled with the worker's title, and let the user answer it there.
- Add **Stop** to an active worker. It ends the worker, keeps its worktree and branch, and frees its slot. The outcome reads "Stopped", not "Failed".
- Add **Message** to an active worker, to send it a follow-up without leaving the coordinator session.
- Show a "Worker of …" bar in a worker session, with a button that returns to the coordinator session.
- Finished workers stay in the existing pill and in the transcript cards, unchanged.

Not in this change:

- Waking the coordinator when a worker reports. This is a separate follow-up change.
- A higher limit than two workers, choosing a worker's model, and a dedicated side panel.
- Any new tool for the coordinator agent. Approving, stopping and messaging workers stay user actions.

## Capabilities

### New Capabilities

- `worker-supervision`: how the user sees and controls the workers a session has delegated to: status, approvals, stopping, follow-up messages and moving between a coordinator and its workers.

### Modified Capabilities

None. The project has no main specs yet.

## Impact

- Backend: `src-tauri/src/orchestration.rs` (pending requests, model, stop, coordinator lookup), command registration in `src-tauri/src/lib.rs`, one additive migration for `worker_dispatches`.
- Frontend: `SessionView.tsx`, `SessionTasks.tsx`, `WorkerActivity.tsx`, `PermissionCard.tsx`, `QuestionCard.tsx`, and the bindings in `src/lib/api.ts`, `src/lib/types.ts`, `src/lib/queries.ts` and `src/lib/devMock.ts`.
- Coordinator agents: `worker_list` can report a new `stopped` state. Its tool names and inputs do not change.
- Sidecar: no change.
- Dependencies: none added.
