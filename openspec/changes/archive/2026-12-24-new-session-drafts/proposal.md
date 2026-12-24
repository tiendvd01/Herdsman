# Proposal

## Why

Every "New session" added a row, so empty "New session" rows piled up. The unsent chat on view had no row, so choosing "New session" with a message written there only gave that chat a row and kept it on view, instead of opening another chat. The user asked for the behavior of T3 Code: "New session" always opens an empty chat, and a chat with a message stays as a draft row that looks like the drafts of T3 Code.

## What Changes

- "New session" (the sidebar button, Cmd/Ctrl+N and the command palette) always shows an empty chat. The chat it replaces stays as a draft when it has a message, and is dropped otherwise.
- Only drafts have a row: a new session chat with a message. A row does not appear while the user writes: the chat on view has a row only when it had a message when it came on view.
- Drafts are above the sessions, with a line between them. A draft row has a pen mark and a faint tint in the colour of warnings, the place to run and the engine above the first line of its message, and "Discard draft" on hover, with Undo.
- While an empty chat is on view, "New session" is marked as on view.

## Capabilities

### Modified Capabilities

- `session-creation`: "New session" always opens an empty chat; chats with a message are kept as drafts.
- `session-list`: only drafts have rows, above the sessions, and how a draft row looks.
- `keyboard-shortcuts`: "New Session" shows an empty chat.

## Impact

Frontend only: `useUiStore` (the chats of each project), `showNewSession`, `discardDraft`, `SessionList` and `SessionRow`. No API or database change.
