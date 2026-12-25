# Tasks

## 1. Sidecar

- [x] 1.1 Add the `agent_switched` event, the `shutdown_if_idle` command and their fixtures to the runtime contract; verify with `runtime-contract.test.mjs` and the Rust contract test
- [x] 1.2 Write `agent_switched` at the start when the log ends with another agent, and read the log per agent for Codex and Claude; verify with contract tests: Echo to Codex, a restart before the first message, and back to an earlier thread without importing it twice
- [x] 1.3 Build the record of the missed part in its own module; verify with unit tests for the first switch, the way back, a rewind, subagents, attachments, a failed tool, the limit, one entry over the limit, and text that holds a closing mark
- [x] 1.4 Put the record before the first message that is not a command, on every way a message takes (direct, queued, with effort, edit); verify with contract tests that the engine gets it once, the event holds only the text of the user, and an edited first message gets it again
- [x] 1.5 Stop on `shutdown_if_idle` only when nothing is open, and refuse editing messages from before the last switch; verify with a contract test for a running turn, a request, a queued message and a background task

## 2. Backend

- [x] 2.1 Add migration 0021 and the store functions to switch and to undo in one transaction, with the mapping of the modes; verify with Rust tests for there and back in every mode, `custom`, and a deleted session
- [x] 2.2 Let `session_metadata::prepare` write metadata for the agent of the database when the other one is known, and let the recovery read IDs only after the last switch; verify with Rust tests for a crash before and after the transaction, an unknown agent, and damaged metadata of a switched session
- [x] 2.3 Ignore events of the earlier agent when they arrive after the switch; verify with a Rust test that replays a log with a switch into a session that has seen none of it
- [x] 2.4 Add `session_switch_agent` with the checks, the start and the way back to the old agent; verify in `src-tauri/tests/flow.rs` with Echo and a test Codex: switch, new agent that does not start, worker, busy agent, and an agent from an older version
- [x] 2.5 Refuse a fork of a switched session, and bring the Claude transcript along when a session that moved to another folder returns to Claude; verify with Rust tests
- [x] 2.6 Lead History and search from every thread to its session; verify with Rust tests for a hit in the transcript of the earlier agent

## 3. Frontend

- [x] 3.1 Add the binding, the types and the browser mock for a switch and its failure; verify with `pnpm typecheck`
- [x] 3.2 Let the picker of a session show the models of the other agent, switch on a pick, and give the reason when it cannot; verify in `modelSwitcher.test.tsx` for looking only, a pick, a failure, a busy agent, a worker and a catalog that cannot be loaded
- [x] 3.3 Keep the draft and disable the message box while the switch runs; verify with a composer test
- [x] 3.4 Show the line for the change of agent, the author of each answer, and the edit action only since the last switch, without fork; verify with session store and message list tests
- [x] 3.5 List a session with several threads once in History; verify in the History panel test

## 4. Check the whole flow

- [x] 4.1 With the cheapest real models, tell Claude a word, switch to Codex and ask for it, switch back and ask Claude what Codex did; verify the answers, the threads and that History has one entry
- [x] 4.2 End the app during a switch and verify that the session can be continued
- [x] 4.3 Take screenshots of the picker on the other agent, the line in the conversation and a failed switch, in the light and dark theme and at 960×600
