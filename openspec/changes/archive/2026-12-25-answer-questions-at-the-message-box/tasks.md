# Tasks

## 1. Sidecar

- [x] 1.1 Pass on the heading of a question and the previews of its options, and let Claude send previews; verify in `claude-model.contract.test.mjs` and `codex.contract.test.mjs`
- [x] 1.2 Record the questions of a request in `permission_resolved` when it is answered, skipped, stopped, or found open at the next start, without secret answers, and keep it open when the answers cannot be stored; extend the runtime contract and its fixtures; verify with contract tests for each way and that the log does not hold a secret, and with the contract tests of the frontend and Rust
- [x] 1.3 Add the questions that Codex asks without waiting to `assistant_message`; verify with a contract test, also for a thread that is read back
- [x] 1.4 Report a waiting question with the status kind `question`, and name it so in the terminal; verify with a contract test
- [x] 1.5 Give questions and answers to the next agent in the record of the conversation; verify in the handoff tests, with a skipped and a secret one

## 2. Conversation

- [x] 2.1 Turn a recorded request into an item that takes the place of the tool step, and keep the list of questions that Codex left open; verify with store tests for a live session, a saved one, an older log, and messages that close one question or all
- [x] 2.2 Show the item as a row that folding leaves alone and the search finds, and keep a message with questions unfolded; verify in `activityTrace.test.tsx`, also that the rows are the same live and saved

## 3. Message box

- [x] 3.1 Add `useAnswers` with the picks, the texts, the step, the timer and sending; verify with tests for one and several options, going back, a failed send, a double send, and answers that are kept across an unmount
- [x] 3.2 Split the panel from `QuestionCard`, with formatted text, heading, count, previews, folding and skipping, and use it in the card; verify in `questionCard.test.tsx` and `workerSessionView.test.tsx`
- [x] 3.3 Let the message box take the answer: text, placeholder, buttons, Enter, Esc, `/btw`, no attachments, and the draft that comes back; verify in a new `composerQuestion.test.tsx`
- [x] 3.4 Pick options with number keys; verify the focus in the box, in the conversation, around the panel, and in another field, keys that type a symbol or a digit with Option, a folded panel, a dialog and a hidden session
- [x] 3.5 Hold a question back while the user types, set typed text aside after a pick, and return it when the question ends; verify with fake timers
- [x] 3.6 Answer a question of Codex that did not stop it with a message, and remember a skipped one; verify steering, queueing, a failure and the skip after a reload
- [x] 3.7 Take no question before the log was read to its end; verify in `sessionQuestion.test.tsx`, with the real message box, that approvals and secrets keep their cards and that answers are back after a replay in two batches
- [x] 3.8 Keep the question on view until it ends, count a pick when the user leaves at once, return typed text after a skip, and keep an Enter that was meant for the answer from sending the message; verify in `composerQuestion.test.tsx`

## 4. Around it

- [x] 4.1 Name a question in the notification, also when the agent goes on working, and stop calling every wait an approval; verify in `completionNotification.test.tsx`, `sessionList.test.tsx` and a Rust test for the kind that `hc` leaves out
- [x] 4.2 Add questions of each kind to the browser mock, and describe the panel in `.stitch/DESIGN.md` and `README.md`; verify by answering them in `?mock`

## 5. Check the whole flow

- [x] 5.1 With the cheapest real models, answer, skip and stop a question of Claude, and answer a question of Codex; verify what the agent received and what the log holds
- [x] 5.2 Take screenshots of the panel with one and several options, a preview, a long question, the card of a worker and the rows in the conversation, in the light and dark theme and at 960×600
