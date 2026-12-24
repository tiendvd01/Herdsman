# Design

## Decisions

- **Drafts by content.** The store keeps the chats of each project, newest first, and the chat that shows while no session is on view. A chat is a draft when its message box holds text or attachments. "New session" and selecting a draft drop the chat they replace unless it has a message or its session is starting.
- **No row while writing.** As in T3 Code, the list remembers whether the chat on view had a message when it came on view. Only then does it show its row, so the list does not move while the user types in an empty chat.
- **The look of T3 Code.** A draft row has a square pen in the warning colour, a faint warning tint (stronger on hover), the place and the engine above the first line of the message, and "Discard draft" on hover. A thin line separates the drafts from the sessions.

## Risks

- A draft whose message was emptied while on view keeps its row until the user leaves it.
- The message of a discarded draft stays in memory for Undo until the app restarts.
