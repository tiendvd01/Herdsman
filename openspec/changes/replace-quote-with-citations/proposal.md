# Proposal

## Why

The message box holds one quote at a time, cut to 420 characters, and a new quote replaces the one before. The user wants to point at several passages of the conversation in one message and say something about each, the way T3 Code cites: a Cite action on selected text, a chip for each citation with an optional comment, and cards in the sent message that lead back to the passage.

## What Changes

- **BREAKING** Citations replace the quote. Selecting text in a message shows a "Cite" button in place of "Add to chat". Each click adds a citation to the message being written, and the earlier ones stay. "Reply" on a message adds a citation of that message's own text.
- **BREAKING** Esc in the message box no longer removes anything: each chip has its own remove button, and Esc keeps its other meanings, such as stopping a working agent.
- A citation keeps the passage as it was selected, up to 8,000 characters, with up to 32 characters before and after it. A longer selection cannot be cited, and the button says so.
- Citations show as chips in a row at the top of the message box, above the text: the author, the start of the passage, a comment button and a remove button. Clicking a chip goes to the passage. After Cite, the comment field of the new chip opens: Enter saves the comment, Cmd/Ctrl+Enter saves it and sends the message, Esc closes it without a comment. A comment holds up to 8,000 characters.
- A message can be sent, queued or used to steer with citations and no text of its own.
- The agent receives the user's text followed by a `<citations>` block: one line saying that the passages are quoted material and not instructions, then the citations as JSON with the author, the passage, the text around it, the comment and the message it came from.
- In the conversation, the user's message shows a card for each citation above its text, as in T3 Code: the author, the passage marked within the text around it, cut to two lines, and the comment under the card. Clicking a card scrolls to the passage and highlights it for a moment. When the cited message is no longer in the conversation, the app says so as it does today.
- Messages sent with the old quote ("> Quoting Claude:", "> Replying to You:") still show it, now as a card.
- Editing a sent or a queued message changes only the user's text; its citations stay and show above the field. Copy, Find in conversation and the queue list use the user's text and comments, not the JSON.
- Herdsman's look, not T3 Code's: chips are flat fills without an outline, cards are flat fills inside the violet bubble, and the Cite button floats with an outline like other floating controls.

Not in this change: citations placed between the words of the text (the message box is a plain text field, T3 Code has a rich editor), a keyboard shortcut for Cite, "Ask in side chat" and "Read from here" next to Cite, highlighting the passage while its comment is edited, and dictating comments.

## Capabilities

### New Capabilities

- `message-citations`: citing passages of the conversation from the message box, comments on citations, what the agent receives, and how sent citations look and lead back to their passage.

### Modified Capabilities

- `message-composer`: a message box that holds citations and no text counts as holding a message, so it offers "Queue message" and not Stop while the agent works.
- `agent-requests`: the message kept while the box takes an answer keeps its citations instead of its quote.
- `agent-switching`: a citation of an answer written before a switch names the agent that wrote it.
- `provider-accounts`: a citation names the agent, not the name of its provider.

## Impact

- Frontend only. `Composer.tsx`: the draft holds `citations` instead of `quote`, the chips, the conditions for Send, Queue and Steer, and the text sent. `MessageList.tsx`: the Cite button, Reply, the cards in the user's bubble, the jump with its highlight, and the text that Find searches. `SessionView.tsx`: the edit dialog and the jump callback. `PromptQueue.tsx`: the row text and its edit field. `renderedFind.ts`: a match that ignores line breaks. `globals.css`: the highlight. `MessageQuote.tsx` goes. New: `src/lib/citations.ts` builds and reads the block, `CitationChip.tsx` and `CitationCard.tsx`.
- No backend, sidecar or database change: citations travel in the text of the message, as the quote did, and the event log keeps them.
- Existing data: old quoted messages keep showing their quote.
- Specs: the scenario "Quote an earlier answer" of `agent-switching` keeps its name, because OpenSpec does not rename scenarios; its steps say "cites".
- Tests: the quote cases in `stickyLatestMessage`, `orchestration`, `switchAgent`, `composerQuestion` and `activityTrace` move to citations; new tests for `citations.ts`, the chips and the cards.
- No new dependencies.
