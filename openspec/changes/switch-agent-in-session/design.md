# Design

## Context

One sidecar process runs one session. It gets its agent as `--engine` at the start, and `args.engine` decides about 25 branches in `sidecar/src/index.mjs`. The backend stores one `engine` and one `engine_session_id` in `sessions`, and passes binaries, MCP servers, skills and instructions for that agent when it starts the sidecar (`agent.rs`, `spawn_with_skills`). `meta.json` repeats the agent, and a mismatch stops the start (`metadata_identity`).

`events.ndjson` is the one record of the conversation. The view, the search index and the recovery read it, and it does not depend on the agent.

T3 Code (read from the installed app) keeps one native thread per agent. On a switch it puts a text with the missed part of the conversation before the next message: at most 16,000 tokens, newest first, long command output cut. It refuses to switch while background work runs.

## Goals / Non-Goals

**Goals:** reuse the start of a session as it is; a crash at any point leaves a session that can be resumed; sessions that never switch behave as before.

**Non-Goals:** two agents running in one session at the same time; a sidecar that holds several engines; moving tool results or images into the new thread as such.

## Decisions

### A switch stops the sidecar and starts one for the other agent

Everything that depends on the agent is set up at the start, so a new process gets it right without new code. The price is a pause of a few seconds.

Alternative: swap the engine inside the running sidecar. Every `args.engine` branch and all state for turns, queue and rewind would have to change at run time, and the backend would have to send binaries and secrets to a running process.

`session_switch_agent(id, engine, model)` does this under the lifecycle lock and the lock of the session:

1. Refuse a worker, the same agent, and an agent that is not running.
2. Get the runtime of the new agent ready (`Runtime::ensure`, which may download it) and check that its earlier thread still exists. The old agent still runs.
3. Send the new command `shutdown_if_idle`. The sidecar refuses with `agent_busy` or `background_tasks` when a turn, a request, a queued message, an edit, a fork or a background task is open. Otherwise it stops at once. Check and stop are one step, so no message can slip in between. A sidecar of an earlier version answers `unknown_command` and goes on, and the app asks for a restart of the session. A new field on `shutdown` would not do, because such a sidecar would ignore it and stop.
4. Change the database in one transaction (see below).
5. Start the new sidecar, wait for it, ask it for something that needs a working agent (the models of Claude, the background tasks of Codex), and apply the saved effort as `start_session` does.
6. If step 5 fails, undo step 4 and start the old agent again. The agent that failed keeps a row in `session_agents`, without an ID when it never held a conversation, because its metadata can still be in the folder. If the old agent does not start either, the session is shown as ended with it, and "Resume" works.

An open view waits for the next agent while a lifecycle operation runs, and goes on from the last event it has. So the conversation neither closes nor loads again.

### The database decides, and the metadata follows

Migration 0021 adds:

- `session_agents (session_id, engine, engine_session_id)`, one row for each agent that a session has left. The key is `(session_id, engine)`, and the rows go with the session.
- `sessions.engine_since_seq`, the last event before the last switch, 0 for a session that never switched.

Step 4 reads the native ID from `meta.json`, because the last `engine_session` event may not have reached the database. It stores the row of the old agent, removes that of the new one, and sets `engine`, `engine_session_id`, `model`, `reasoning_effort`, `permission_mode` and `engine_since_seq`.

`session_metadata::prepare` then finds metadata of another agent. When `session_agents` has a row for that agent, it writes new metadata for the agent of the database: its native ID, model, mode, and the title of the session, so that the new agent does not name the session after the record. Without such a row the mismatch stays an error. So the normal way and the start after a crash are the same code. A crash before step 4 leaves the old agent, one after it leaves the new agent.

Alternative: keep the threads in `meta.json`. Then History could not find them without reading every session folder, and database and file could disagree without a way to tell who is right.

### The log says which agent did what

A starting sidecar compares its agent with the last one in the log (`agent_switched.to`, else `session_started.engine`). When they differ, it writes `agent_switched { from, to, model }` before it creates the engine. So the log splits into parts, one for each stay of an agent, and nothing else has to be stored:

- The part that an agent has missed starts where its last part ended, or at the beginning.
- Start-up code that replays the log for Codex (recorded items, turns, activity, "thread was never used") or Claude (todo list) reads only the parts of that agent. The check for a never used Codex thread needs this, or a restart right after a switch to Codex would fail with "no rollout found".
- `evidence()` in `session_metadata.rs` collects native IDs only after `engine_since_seq`.
- `persist_events` ignores `engine_session`, `model_changed`, `model_fallback` and `permission_mode_changed` up to `engine_since_seq`. Otherwise a view that opens late would write the ID and the model of the old agent over those of the new one.

### The record goes in front of the first message

`submitPrompt` puts the record before the text that the engine gets, and leaves the `user_message` event as the user wrote it. This works the same for both agents and is stored in their threads, so it survives a restart and a compaction treats it like any text.

Whether it is due follows from the log: no message that still counts, other than a command, was accepted since the last `agent_switched`. So a restart, a rejected message and an edit of the first message need no extra state. Commands (`/name`, `$name`) go out unchanged, because both agents only recognise them at the start of a message.

Alternatives: the system prompt (Claude does not store it in the thread, so it would be lost at the next start) and `additionalContext` of Codex (no counterpart with the same lifetime in Claude).

The record is plain text: one line that says what it is, the parts with the name of their agent, and a closing line that the message of the user follows. It holds messages, answers, and one line for each tool call with its main input and whether it failed. It leaves out thinking, tool output, and what subagents did, because the new agent can read the files itself. Attachments appear with their local path, as in a normal message. `history_rewind` removes what it removed on view. The limit is 64 KB, about 16,000 tokens. Whole entries are dropped from the oldest side, and an entry that is too long by itself is cut in the middle.

### Modes map by what they do, not by their stored name

The stored names differ between the agents: `auto` is "Auto" in Claude and "Ask" in Codex, and `accept_edits` is "Edit" in Claude and "Auto" in Codex. The mapping swaps these two, keeps `ask` and `bypass`, and turns `custom` into `ask`. It is its own inverse except for `custom`. Codex "Ask" runs sandboxed commands in the folder without asking, which Claude "Edit" does not, so the new mode is shown next to the switch. Bypass stays on, because the user has confirmed it for this session.

Alternative: the mode last used with the new agent. That could turn on Bypass in a session that never had it.

### The picker looks first and switches on a pick

`ModelPicker` gets a state for the agent that is looked at. For the other agent of a session it shows `model_catalog`, which the new session chat already uses. The levels and the speed belong to the running model, so they make room for a note that they can change after the switch. The line at the bottom says "Codex gets the conversation so far.", or why the agent cannot change now. The message box is disabled while the switch runs and keeps its draft.

### Answers keep their author

The session store keeps the current agent while it replays `session_started` and `agent_switched`, and marks answers with it. `MessageList` takes the author from there instead of from the session. The sequence number of the last switch also limits the edit action. The sidecar enforces the same limit, and the backend refuses a fork when another agent has a thread in the session, because a fork copies the stored conversation of Claude only.

### History knows all threads of a session

`HistoryContext.sessions` also gets the rows of `session_agents`, so a hit in the transcript of an earlier agent leads to the session. Sessions carry these threads to the frontend, where `historyRows` merges the entries. A session can move to another folder while Codex works in it. So the switch back to Claude copies the transcript into the folder of the session when it is not there, because Claude only resumes transcripts of its folder.

## Risks / Trade-offs

- [The conversation goes to another provider] → The picker says so before the switch, and nothing is sent before the user sends a message.
- [The new agent knows less than the old one] → The files are in the folder, the newest part is kept, and switching back returns to the full thread. The limit is one constant.
- [The new agent starts but its account is not signed in] → Codex says so during the switch, which is undone. Claude only finds out with the first turn, which fails with its message as in a new session, and the user can switch back.
- [Text in the record reads like an instruction] → The record is marked as an account of the past, and closing marks inside it are escaped. A model can still misread it.
- [An older app version opens the data] → It does not know migration 0021. Its check of the metadata is unchanged, so it runs the last agent of a session as before.
- [Two sidecars during a switch] → The new one only starts after the old terminal has ended, as with a resume, and `spawn_sidecar` checks the socket.

## Migration Plan

The migration only adds a table and a column with a default. Sessions that run during the update keep their old sidecar and ask for a restart when the user wants to switch.
