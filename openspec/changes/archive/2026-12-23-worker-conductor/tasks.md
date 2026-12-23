# Tasks

## 1. Instructions for conducting workers

- [x] 1.1 Add `sidecar/src/conductor.mjs` with the text from design.md and a `--conductor` option in `sidecar/src/index.mjs`, and pass the text as `systemPrompt` in `sidecar/src/engines/claude.mjs`; verify in `sidecar/test/claude-model.contract.test.mjs` that a new and a resumed session get it with the option, and that no `systemPrompt` is set without it
- [x] 1.2 Send the text as `developerInstructions` in `sidecar/src/engines/codex.mjs`, after the user's own `developer_instructions` from `config/read`, on `thread/start` and on both `thread/resume` calls; verify in `sidecar/test/codex.contract.test.mjs` for a new thread, a resumed thread and a replacement connection, that the user's text is kept, that nothing is sent when the config cannot be read, and that the title thread and a session without the option do not get it
- [x] 1.3 Pass `--conductor` from `spawn_with_skills` in `src-tauri/src/agent.rs` together with `--workspace-mcp`, unless the session is a worker; verify with Rust tests for an ordinary session, a linked worker, a worker on its first start (known by its branch), and a second ordinary session in a worker's workspace

## 2. Worker tools and reports

- [x] 2.1 Mark the worker tools as non-destructive in `sidecar/src/workspace-mcp.mjs` and rewrite the descriptions of `worker_start` and `worker_list`; verify by checking the annotations in the stdio test of `src-tauri/src/workspace_mcp.rs`
- [x] 2.2 Let Claude call `worker_list`, `worker_progress` and `worker_done` without approval through `allowedTools`; verify in `sidecar/test/claude-model.contract.test.mjs` that exactly these three are listed when the workspace server is attached, and none when it is not
- [x] 2.3 Tell workers in `deliver` to finish with `worker_done` in every case, and when blocked to report `failed` with what they need; verify with a Rust test on the message a worker gets
- [x] 2.4 Mention workers in the description of the built-in server in `src/components/settings/ProjectMcpSection.tsx`; verify that `tests/unit/mcpView.test.tsx` passes

## 3. Waking the coordinator

- [x] 3.1 Add migration `0018` with `worker_dispatches.wake`, set to `read` for dispatches that have already finished; verify with a Rust test that upgrades a database with a finished and a running dispatch
- [x] 3.2 Add `source` to `queue_prompt` in `sidecar/src/runtime-contract.json` and its fixture; verify with both runtime contract tests and a case in `sidecar/test/prompt-queue.contract.test.mjs` where a message queued during a turn is delivered after it with `source: "worker"`, and is delivered once when it is sent twice
- [x] 3.3 Add the background task that sends due messages, start it next to `watch_hc` in `src-tauri/src/lib.rs`, and notify it from `changed` and from `watch_hc`; verify with Rust tests against a fake agent socket that a report, a failed setup, an exit and a stop each send one message with the coordinator's reasoning effort, that a blocked worker or one without a report sends none, that nothing is sent while a stop is in progress, that a coordinator without a live terminal gets the message once it has one, and that a failed send is repeated with the same ID
- [x] 3.4 Mark outcomes as read when the `worker_list` tool returns them, and cancel their message if it still waits; verify with Rust tests that an outcome that was read first sends nothing, that reading two outcomes cancels the message for the second, that a message is cancelled when its outcome was read while it was being sent, and that the app's own `orchestration_workers` query marks nothing

## 4. Wake messages in the conversation

- [x] 4.1 Add `worker` to the `source` of `user_message` in `src/lib/types.ts`, and in `MessageList.tsx` show the "From Herdsman" label, quote such messages as Herdsman and leave out Edit and resend; verify with a case in `tests/unit/orchestration.test.tsx`
- [x] 4.2 Add a wake message to the coordinator session in `src/lib/devMock.ts`, open the `?mock` web view with Playwright, and verify with screenshots in light and dark that the label is readable at a narrow window width

## 5. Integration check

- [x] 5.1 In `pnpm tauri dev`, in a throwaway repository and on the cheapest model of each engine, give a Claude session in `ask` and a Codex session in `auto` (shown as "Ask") a task with two independent parts without mentioning workers, up to three tries each; verify that the agent starts workers, ends its turn without polling, is woken, reads both outcomes and finishes the task
- [x] 5.2 From the Claude session in `ask`, start a Claude and a Codex worker; verify that their progress and results are saved without an approval, while their commands and edits still ask
- [x] 5.3 In the same app, verify that a coordinator is woken while a background command of its own still runs, after a restart of Herdsman, and after it was ended and resumed, that it does not start a stopped worker's task again, and that sessions from before the change resume as before
- [x] 5.4 Run `pnpm typecheck` and the test files touched by this change with at most 6 workers, and verify that they pass

## 6. Found while applying

- [x] 6.1 Send a short note as `additionalContext` with each turn of a Codex conductor, because Codex's own rule about sub-agents keeps it from starting workers and its sandbox blocks Git; verify in `sidecar/test/codex.contract.test.mjs` that turns of a conductor get it, and that the title turn, a session without the option and a failed `config/read` do not
- [x] 6.2 Do not pause the queue of a restarted agent for wake messages alone, and let the user's next message go before them after a stop; verify with a case in `sidecar/test/prompt-queue.contract.test.mjs`
- [x] 6.3 Record a worker as stopped when the user closes its tab, ends its agent, or archives or deletes its workspace; verify with a Rust test, and by closing a tab and archiving a workspace in the app
- [x] 6.4 Refuse `worker_start` at once in a workspace without a commit on a local branch, and repeat a failed send after 30 seconds; verify the refusal with a Rust test
- [x] 6.5 Carry `source` in the entries of `prompt_queue`, so that a wake is labelled while it is sent, cannot be edited while it waits, and cannot be removed where that would send it; verify with a case in `tests/unit/orchestration.test.tsx`
