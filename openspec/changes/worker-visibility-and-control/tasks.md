# Tasks

## 1. Pending requests of a worker

- [x] 1.1 Split the backwards log reader out of `read_turn_completion` in `src-tauri/src/agent.rs` without changing its behavior, and verify with the existing turn-completion tests (`cargo test --manifest-path src-tauri/Cargo.toml turn`)
- [x] 1.2 Add a function that returns the unresolved permission requests from an event log, stopping at the newest `status` event that is not `blocked`; verify with Rust tests for one open request, two open requests, one of two resolved, all resolved, and a request older than 8 KB from the end
- [x] 1.3 Return `pending` for blocked workers and the session's `model` from the `orchestration_workers` command only, add both to `OrchestrationWorker` in `src/lib/types.ts`, and verify with a Rust test that the `worker_list` tool response has no request content

## 2. Stopping a worker

- [x] 2.1 Add migration `0017` with `worker_dispatches.stopped_at`, report `stopped` from the shared column list, and treat it as final in `worker_list`; verify with a Rust test that a stopped dispatch reads as `stopped`, frees a slot in `reserve`, and refuses a later report
- [x] 2.2 Add the `orchestration_stop_worker` command (ownership check, lifecycle locks, `stop_runtime` with child processes, then record), register it in `src-tauri/src/lib.rs`, and verify with Rust tests that a foreign coordinator is refused, a reported outcome is kept, a `worker_exited` failure during the stop becomes `stopped`, and a worker without a live terminal is recorded as stopped
- [x] 2.3 Add the binding in `src/lib/api.ts`, the `stopped` state in `src/lib/types.ts`, and its label in the roster and transcript card ("Stopped", "Worker stopped"); verify with `pnpm typecheck` and a case in `tests/unit/orchestration.test.tsx`

## 3. Worker strip in the coordinator session

- [x] 3.1 Move the per-second elapsed clock out of `MessageList.tsx` into a shared hook and verify that `tests/unit/stickyLatestMessage.test.tsx` and `tests/unit/sessionViewRenders.test.tsx` still pass
- [x] 3.2 Add `WorkerStrip` (title, engine, model, state, elapsed time, note, Open) for unfinished workers above the message box, and drop active workers from the pill in `SessionTasks.tsx`; verify in `tests/unit/orchestration.test.tsx` that two active workers show without a click, that a finished one moves to the pill, that setting up shows no elapsed time, that an unknown model is left out, and that attention states have text
- [x] 3.3 Add Stop with a `ConfirmDialog` that says the files are kept; verify in the same test file that nothing is sent before confirming and that a failed stop shows the reason
- [x] 3.4 Add Message with a one-line input that enqueues to the worker session; verify in the same test file that a failed send keeps the text and reuses the same message ID

## 4. Answering requests in the coordinator session

- [x] 4.1 Add the optional focus-target prop to `PermissionCard` and `QuestionCard`, and verify in `tests/unit/questionCard.test.tsx` that focus returns to the coordinator's message box
- [x] 4.2 Render each worker's pending requests in `SessionView`, titled with the worker's title and answered with the worker's session ID; verify with a test that has two workers asking at once and checks that each answer goes to the right session
- [x] 4.3 Refetch the worker query in `src/lib/events.ts` when a session enters or leaves `blocked`, and verify with a unit test on the `status:changed` listener

## 5. Way back to the coordinator

- [x] 5.1 Add the `orchestration_coordinator` command with its binding and query key, and verify with Rust tests for a worker session, an ordinary session, and a deleted coordinator
- [x] 5.2 Show the "Worker of …" bar with a back button in `SessionView`; verify with a test that it opens the coordinator in another workspace and is absent for an ordinary session

## 6. Integration check

- [x] 6.1 Add sample workers (one running, one waiting for approval) to `src/lib/devMock.ts`, open the `?mock` web view with Playwright, and verify with screenshots in light and dark that the strip, a request card and the back bar fit at a narrow window width
- [ ] 6.2 In `pnpm tauri dev`, start two workers on the cheapest available model, approve one request from the coordinator, send one message, stop one worker, and go back from a worker session; verify that the stopped worker's files are still in its worktree
- [x] 6.3 Run `pnpm typecheck` and the test files touched by this change with at most 6 workers, and verify that they pass
