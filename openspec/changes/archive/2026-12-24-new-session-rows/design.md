# Design

## Decisions

- **Chats by key.** The first chat of a project keeps the key `new-session:<project>` and later ones get `new-session:<project>:<uuid>`. The choices and the draft of a chat use its key. The store keeps, for each project, the chats with a row (newest first), the next chat (without a row yet) and the chat that shows while no session is on view. Like drafts, none of this is saved across restarts.
- **Shared view.** The drawer and the review notes keep the key `new-session:<project>` for all chats of a project, so opening another chat does not lose an open file or notes. Review notes go to the draft of the chat on view.
- **No double row while starting.** The backend lists the session before its agent is ready, and the list can be fetched meanwhile. Until the start ends, the list leaves out untitled sessions created after the earliest start of the project. The session takes the place of the row when the start ends, or as soon as it has a title.
- **Close and Undo.** Closing a row drops its choices. When it had a message, the draft stays in memory, and Undo puts the row back with its choices.

## Risks

- An untitled session that something else creates during a start, such as a worker, shows a few seconds later.
- Drafts of closed rows stay in memory until the app restarts.
