# Proposal

## Why

"New session" shows one empty chat for each project. Choosing it again brings back the same chat, so the user cannot prepare two new sessions side by side, and an unsent chat has no place in the sidebar to come back to.

## What Changes

- Each "New session" (the sidebar button, Cmd/Ctrl+N, the command palette) opens an empty chat with a row of its own at the top of the session list, and shows it.
- The row is named after the message, or "New session" while there is none. It shows the place to run and the engine, a spinner while the session starts, and a mark when the start failed.
- Selecting the row shows its chat again with its message, attachments and choices. Its close control drops it, and Undo brings back a row that had a message.
- Once the first message is sent and the session has started, the session takes the place of the row.
- **Changed behavior**: choosing "New session" again opens another empty chat instead of the one left before, which stays in its own row. Each chat starts on its own, so two chats of a project can start at the same time.

## Capabilities

### Modified Capabilities

- `session-creation`: a row for each new session chat, kept until its message is sent or the row is closed.
- `session-list`: marks the row of the new session chat on view.
- `keyboard-shortcuts`: "New Session" opens another chat with its row.

## Impact

Frontend only: `useUiStore` (new session chats by key, kept in memory), `startSession`, `NewSessionChat`, `SessionList` and `SessionRow`. No API or database change.
