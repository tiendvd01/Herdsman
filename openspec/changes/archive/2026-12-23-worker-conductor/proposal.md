# Proposal

## Why

A session can start workers, but nothing tells its agent when or how to use them, and nothing brings the agent back when a worker finishes. In the only real run so far (2026-12-13) the coordinator spent a turn of 1.3 million input tokens waiting for two small tasks, the Claude worker stopped twice for approval just to report, and the Codex worker finished its task but was not able to report at all.

## What Changes

- Every ordinary Claude and Codex session gets a built-in system prompt that teaches its agent to conduct workers: what to do itself, when to hand parts over, how to brief a worker, to end its turn instead of waiting, and what to do with the results. Worker sessions do not get it.
- The agent may start a worker on its own judgment. Today the tool tells it to wait until the user asks. The session's permission mode still decides whether the user is asked first.
- Herdsman wakes the coordinator when a worker reports, fails or is stopped, so the work continues without the user prompting it. The message is labelled as coming from Herdsman.
- Listing workers and reporting progress or a result never wait for approval. This also repairs Codex, where reports are rejected today in the `ask`, `auto` and `custom` modes, and where a session in `auto` or `custom` cannot start a worker.
- Workers are told to report also when they are blocked, so that a coordinator is not left waiting, and to ask for approval when their sandbox blocks a command such as `git commit`.
- Closing a worker's tab, ending its agent, and archiving or deleting its workspace count as stopping it. Today they read as a failure, which an agent may try again.

Permission modes are named here as they are stored. In Codex sessions the app shows `auto` as "Ask", `accept_edits` as "Auto", and `ask`, which it no longer offers there, as "Read-only".

Not in this change:

- More than two active workers, choosing a worker's model, roles, and workers without their own worktree.
- Tools that let the coordinator agent message, stop or approve workers. These stay user actions.
- The permission mode a worker starts in. A coordinator in `bypass` or `custom` still gets workers in `ask`, which for Codex means read-only with an approval for each write.
- A setting to turn the prompt off, and a switch for Claude's ultracode.
- Claude Code's own system prompt, which Claude sessions in Herdsman run without today.
- Approval cards for other MCP servers in Codex sessions, whose calls are rejected in the same way.

## Capabilities

### New Capabilities

- `worker-delegation`: how an agent decides to hand work to workers, what it is told about conducting them, how workers report, and how their coordinator is brought back when they finish.

### Modified Capabilities

None. The project has no main specs yet. `worker-supervision`, from the change `worker-visibility-and-control`, covers what the user sees and controls, and its requirements stay as they are.

## Impact

- **All new Claude and Codex sessions, not only those that use workers**: about 3.5 KB of extra instructions, and agents that can create worktrees and branches and spend tokens on workers without being asked to. Claude asks first in `ask` and `accept_edits`. Codex does not ask, not even in the mode shown as "Ask"; only read-only sessions are refused. Both match how Codex sessions create worktrees today.
- Sidecar: a new module with the prompt, `index.mjs`, both engines, the tool descriptions and annotations in `workspace-mcp.mjs`, and the runtime contract.
- Prompt queue of every session: a restarted agent no longer pauses a queue that holds only messages from Herdsman, unless the user had stopped it. Queues with messages of the user behave as before.
- Backend: `orchestration.rs` (waking, worker prompt), `agent.rs` (launch flag, wake check on status changes), `lib.rs` (starts the wake check), `commands/sessions.rs` and `commands/workspaces.rs` (a worker ended by the user), one additive migration for `worker_dispatches`.
- Frontend: the label of a wake message in `MessageList.tsx`, `PromptQueue.tsx`, `useSessionStore.ts` and `types.ts`, and the text of the built-in server in the project settings.
- Dependencies: none added.
