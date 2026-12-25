# Tasks

Run only the tests named in a task, with at most six workers (`pnpm exec vitest run <files> --maxWorkers=6`). After a change of Tailwind classes, also run `tests/unit/spacingScale.test.ts`. Use Haiku, or the cheapest Codex model, for any check with a real agent.

## 1. Citations and their text

- [x] 1.1 Add `src/lib/citations.ts`: the `Citation` type, the limits (8,000 characters for a passage and a comment, 32 for the text around a passage), `withCitations`, `readCitations` with the old quote regex moved from `ItemView`, and `citationsPlainText`; verify with a new `tests/unit/citations.test.ts`: a round trip with line breaks, `</citations>`, `<`, `&`, backticks and an empty text; a damaged block stays plain text; old "Quoting" and "Replying to" quotes become one citation without source; the plain text for Copy
- [x] 1.2 Give `renderedMatches` a `loose` option that lets any whitespace in the query match none or more, and make it skip `[data-find-ignore]`; verify with a new `tests/unit/renderedFind.test.ts` for a passage over two paragraphs, a match inside an ignored element, and Find's present behaviour without the option

## 2. Message box

- [x] 2.1 Replace `quote` with `citations` and `editing` in the draft of `Composer.tsx`: `addComposerCitation` with its check for the same passage and its `comment` option, `updateDraft`, `moveComposerDraft`, the clean-up after an accepted send, `send` and `steer` with `withCitations`, `hasMessage` for Send, Queue, Steer and Stop, and no Esc branch for citations; verify in `stickyLatestMessage.test.tsx` that a citation without text is queued and steers with its block and that Esc leaves the citations, and in `composerQuestion.test.tsx` that citations are hidden while the box takes an answer and come back with their comments
- [x] 2.2 Add `CitationChip` with its comment popover (Enter, Shift+Enter, Cmd/Ctrl+Enter, Esc, Cancel, a click elsewhere, the 8,000-character limit, the focus after each) and show the chips in `Composer` in place of `MessageQuote`, opening the field of `editing` only while the composer is visible; verify with a new `tests/unit/citationChip.test.tsx` for each key, removing the second of three chips, and the mark of a chip with a comment

## 3. Conversation

- [x] 3.1 In `MessageList`, rename `data-quote-*` to `data-cite-*`, turn "Add to chat" into "Cite" with the whole passage, the text around it and the 8,000-character limit, let Reply cite the message's own text, and wire both to `addComposerCitation` in `SessionView`; verify in `stickyLatestMessage.test.tsx` (two passages in order with the comment field open after Cite, a selection on a button, a selection that is too long, the same passage twice), `orchestration.test.tsx` (Reply by "Herdsman" and by "You") and `switchAgent.test.tsx` (authors after a switch and between accounts)
- [x] 3.2 Add `CitationCard`, show the cards and their comments above the text of a user's message in `ItemView`, also while it is being sent, read old quotes through `readCitations`, and delete `MessageQuote.tsx`; verify in `stickyLatestMessage.test.tsx` that the old "Quoting Codex" and "Replying to You" cases show cards and that a message with two citations shows two cards, the comment, the text and no JSON
- [x] 3.3 Replace `jumpToQuoteRef` with `jumpToCitationRef(source, text)`, call it from chips and cards, highlight the passage for two seconds once its row is mounted, and add `::highlight(conversation-citation)` to `globals.css`; verify in `activityTrace.test.tsx` (a passage in a folded turn) and `stickyLatestMessage.test.tsx` (a jump from a chip and from a card, and the notice for a message that is gone)
- [x] 3.4 Let Find read a user's message as its comments and its text, mark the cards with `data-find-ignore`, and let Copy use `citationsPlainText`; verify in `stickyLatestMessage.test.tsx` that a word only in a passage is counted once, in its own message, and that Copy writes no JSON

## 4. Editing

- [x] 4.1 In the edit dialog of `SessionView`, put only the text in the field, show the cards above it, resend with the same citations, and allow Resend without text when there are citations; verify with a case in `stickyLatestMessage.test.tsx`, which renders the session view, that the text sent again keeps the block
- [x] 4.2 In `PromptQueue`, show the own text and the number of citations in the row, edit only the text, and save it with the same citations while `expected_text` stays the whole original; verify with a case in `orchestration.test.tsx`

## 5. Checks

- [x] 5.1 Run `pnpm typecheck` and `tests/unit/spacingScale.test.ts` on the final state
- [x] 5.2 In the `?mock` view with Playwright, cite two passages, comment one and send (teach `devMock.ts` a sent message with citations and one with an old quote if the mock cannot show them); take light and dark screenshots of the Cite button, the chips with an open comment field and the cards, and compare them with T3 Code
- [ ] 5.3 In the real app with Haiku, cite two passages of an answer, comment one and send; check that Claude answers about both, restart Herdsman and check that the cards still lead back to their passages; do the same once with Codex and its cheapest model
