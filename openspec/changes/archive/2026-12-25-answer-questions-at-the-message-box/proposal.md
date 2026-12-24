# Proposal

## Why

A question of the agent opens as a card above the message box, with a text field of its own and a button for each step. Answers in progress are lost when the user looks at another project, and nothing in the conversation says what was asked and answered. Most questions that Codex asks in Herdsman do not even open the card: they come as plain text while Codex goes on, and disappear below "Worked for …". T3 Code answers questions at the message box, and this change brings that flow to Herdsman.

## What Changes

- A question of the session's agent opens in a panel joined to the top of the message box, one question at a time, with its heading, its place in the set, the formatted text, and the options with their descriptions and previews. An own answer is typed in the message box, and its main button reads "Next" or "Send answers".
- The number keys pick options. A pick on a question that takes one option goes on by itself, and on the last question it sends the answers.
- Picks and typed answers are kept until the question ends, also when the user goes to another session or project.
- The message that the user was writing stays apart and is back after the question. A question that arrives while the user types waits for a pause.
- Questions stay in the conversation with their answers, or as skipped or not answered. They are there after the agent has ended, and another agent that goes on with the session learns them.
- Questions that Codex asks without waiting for the answer open in the same panel while it goes on working. The answer goes to Codex as a message.
- A notification says when the agent has a question, also when it goes on working.
- **Changed**: while a question is open at the message box, a message cannot be queued, and Esc does not stop the agent. `/btw` and the Stop button still work, and "Skip" gives the box back.
- **Changed**: the event log of a session stores the answers. A secret answer stays out of it.

A question of a worker, and a request that asks for a secret, keep a card with a field of its own. The card gets the headings, the previews, the kept answers and the step that follows a pick.

Not in this change, although T3 Code has it: files in an answer, a mark in the session list for a question that does not stop the agent, and answering a question that the agent waited for after it has ended. A question that a Codex worker does not wait for appears only in the session of the worker, not in the one of its coordinator.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `agent-requests`: where a question is answered, how options are picked, what is kept, what the conversation shows afterwards, and questions that do not stop the agent.
- `message-composer`: what the main button, Enter and Esc do while the box takes an answer.
- `session-status`: what the empty box says while it takes an answer, and what a notification says.

## Impact

- Sidecar: more fields of a question reach the app, `permission_resolved` and `assistant_message` get optional fields, a waiting question has its own kind of status, Claude is told that it may send previews, and the record for another agent holds the answers.
- Backend: the kind of a status for an agent that asks and goes on working, because `hc` leaves it out.
- Frontend: the message box, the question card, the session store, the rows of the conversation, the notifications, and the browser mock.
- Agents that were started before the update keep working. Their questions have no heading, and the conversation does not show the answers.
- Database and dependencies: no change.
