# Proposal

## Why

A session belongs to Claude or to Codex for good. When the other agent suits the next step better, or one account has reached its limit, the user has to start a new session and explain everything again. T3 Code lets a conversation go on with another agent, and the new model picker already shows both agents side by side, with one of them locked.

## What Changes

- The model picker of a running session opens the models of the other agent too. Picking one of them switches the session to that agent, in the same conversation, folder and list entry.
- The new agent gets a record of the conversation with the next message, up to a size limit. It does not run the earlier tool calls again.
- Each agent keeps its own thread. When the user switches back, the agent goes on in its earlier thread and only gets what it missed.
- The conversation shows where the agent changed, and who wrote each answer. The permission mode goes to the closest mode of the new agent.
- When the new agent cannot start, the session goes on with the earlier one.
- **Changed**: History lists a session that used both agents once, also when it is searched or found through the stored conversation of either agent.
- **Changed**: in a session that has switched, only messages since the last switch can be edited, and Fork is not offered.

Not in this change: switching while the agent works or has background tasks, switching the agent of a worker or of a session whose agent has ended, handing over to a new session, summaries written by a model, and a setting for the size of the record.

## Capabilities

### New Capabilities

- `agent-switching`: how a session changes its agent, when it can, what the new agent learns about the conversation, what is kept for each agent, and what the user sees.

### Modified Capabilities

- `session-history`: a session that used several agents is one entry.

## Impact

- Sidecar: a switch event, the record of the conversation in the first message after a switch, startup code that reads the log per agent, and a command that stops the agent only while it is idle.
- Backend: a migration with a table for the threads of the other agents and a column on `sessions`; a new command `session_switch_agent`; session metadata, event ingestion, History and the move to the project folder know about several threads.
- Frontend: the model picker, the conversation, and the edit and fork actions; the browser mock.
- Privacy: the text of the conversation goes to the provider of the new agent. The picker says so before the switch.
- Depends on the model picker of pull request 31. No new dependencies.
