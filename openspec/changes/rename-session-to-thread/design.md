# Design

## Context

See proposal.md for the motivation. What shapes the approach, measured on master `fab5152`:

- About 200 texts that people or agents read say "session", in some 55 source files, and about 300 lines of tests look for them. The code itself says it in about 6,400 lines of 250 files.
- The code already has another meaning for "thread": the conversation that a provider holds. A session keeps those that it left in `earlier_threads` (`EarlierThread` in `store.rs`), and Codex names its conversations by a `threadId`. The GitHub screens have the threads of reviews and of the inbox. 43 files use both words.
- "Session" is also stored and exchanged: tables and columns, the folders `sessions/` and `session-locks/`, the label `herdsman.session` of hc terminals, the argument `--session`, the events in the logs, and the socket between the app and agents that go on running while the app is updated.
- T3 Code draws the same line. In its English texts, "thread" is the conversation, and "session" is what runs or ends: "Restart agent session", "Your next message starts a fresh session", "Provider sessions are kept".
- Five changes are open, with deltas that find their requirements by name. Archiving `sleep-and-settle-sessions` against specs with new requirement names was tried and fails with "not found".

## Goals / Non-Goals

**Goals:**

- One meaning for each of the two words on every screen and in everything that an agent reads.
- An update that changes nothing but words.

**Non-Goals:**

- Renaming the code, now or step by step.
- Other words for a conversation. "Conversation", "chat" and "side chat" stay where they are.

## Decisions

### 1. Only texts change, the code keeps "session"

Renaming the code would swap the meaning of two words in the same files: today's `earlier_threads` would have to become sessions while sessions become threads. Both kinds of ID are plain strings, so the compiler would not notice a mix-up. The search index is a virtual table of SQLite, whose columns cannot be renamed, and the names that running agents use would need a new version of the runtime contract. All of that for something that nobody sees.

The app has done it this way before: the shortcut `workspace-terminal` kept its ID when workspaces went away, so that saved keys go on working.

Alternative: rename everything, as #18 did when sessions replaced workspaces. That changed the model and not only its name. If it is ever wanted, it is cheapest while the database holds no sessions, as on 2026-12-26.

### 2. Which word a text gets

| The text is about | Word | Example |
| --- | --- | --- |
| what the list shows, what the user starts, names, settles and continues | thread | "Rename thread", "Resume the thread to change its model." |
| the running process of Claude or Codex, also when it is too old for a command | agent session | "Stop agent session?", "Restart the agent session to use this command." |
| what Claude or Codex call a session themselves | session, with their name | "Resuming the Codex session", "The Codex session stopped before the turn began." |
| the usage window of Claude | session | "Session (5h)" |
| a review on GitHub | review thread | "Reply to a review thread" |
| a log line for developers | as in the code | "Could not put session … to sleep" |

"Worker sessions" become "workers", because "worker threads" is a term of programming.

Alternative: "Restart this thread". Rejected, because nothing in the app restarts a thread. Stopping the agent in Resources and resuming does what the text asks for.

### 3. Agents get the words too, also in results

The user says "open a new thread for this", and the agent has to find the tool for it. So the instructions, the descriptions and the results of the tools change together. Nothing but the agent reads `session` and `session_id` in the results of `project_context` and `create_worktree`, so these two keys change as well. The names of the tools do not hold the word, and saved permission rules keep matching.

Tried on 2026-12-26 with Haiku 5.5, the new instructions and the tools of the sidecar: "Open a new thread in a worktree of its own, for fixing the login redirect" and the same in Vietnamese for another bug each called `create_worktree` once and passed on the ID, the branch and the path as those of the new thread. "Hand this to a worker" called `worker_start`.

### 4. The specs keep "session" outside of quotes

123 of the 210 requirements use the word for the conversation. Rewording them would need a delta for each and would break the open changes. A line in the new spec `vocabulary` says how to read them, and only the labels that they quote change. Where an open change replaces the same requirement, the label is corrected in its delta, so that the order of archiving does not matter.

### 5. Tests change where they name a text

A test that expects a text to be absent still passes after the text got a new word, but then it checks nothing. So every test string that holds an old text changes, not only those that fail. Titles of tests stay: they speak of the code.

## Risks / Trade-offs

- [The screen says thread and the code says session, so whoever follows a report into the code has to translate] → `AGENTS.md` names both words and where each belongs.
- [A text is missed] → The texts are listed with the TypeScript parser and with a search over the Rust strings. What still says "session" at the end is read line by line against the table above.
- [A branch that is open now brings back "session" in a new text] → `AGENTS.md` is read at the start of every agent. A test that guards the word would also have to know every exception in the table, so there is none.
- [An agent that started before the update still reads the old words] → Harmless. Its tools have the same names and parameters.
