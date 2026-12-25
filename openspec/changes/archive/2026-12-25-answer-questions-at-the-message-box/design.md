# Design

## Context

Both engines raise a question through `ctx.requestPermission('UserQuestion', { questions })`. The sidecar writes a `permission_request`, waits, and answers the engine from `permission_response`. `SessionView` draws `QuestionCard` for it above the message box, and the card keeps its state in `useState`. `permission_resolved` holds only the decision, and the backend leaves `permission_request` out of a saved conversation. So an answer is nowhere for Codex, and only in the result of a raw tool call for Claude.

Codex has a second tool, `request_user_input_async`. It returns at once, and its questions come as an `agentMessage` with `delivery: "async"`, whose text repeats the titles and options. In the local logs of Herdsman, 11 of 13 questions of Codex came this way.

T3 Code (read from the installed app) joins the question to its composer, and the composer writes the custom answer. It keeps answers in memory by thread and request, holds a question back while the user types, and goes on 200 ms after a pick on a single choice. It stores question and answer together, and treats asynchronous questions as requests that are answered with a message.

## Goals / Non-Goals

**Goals:** the message box behaves as before when no question is open; the draft of the user is never touched by an answer; the conversation is the same live and from the log; an older agent that still runs keeps working.

**Non-Goals:** one component for approvals and questions; questions as a state of their own in the database; partial answers.

## Decisions

### The text field is shared, the text is not

`Composer` keeps its one text field. While a question is open, `text` and `setText` lead to the answer instead of the draft, and the attachments and the quote of the draft are not shown. So the field keeps its focus, `@` still finds files, and everything that reads the draft (review notes, quotes, a send that is under way) goes on with the draft. This is also so while the panel is folded. What works on commands, attachments, steering and the expanded editor is off. `/btw` stays, because the user may want to ask about a question before answering it. Any other text that starts with a slash is an answer. The command list completes `/btw` with Enter as in a message, so an answer that is only `/` needs the button.

Alternative: a second box that takes the place of the first. The focus and a half-typed composition of an input method would be lost at each question.

### The panel belongs to the form of the message box

`PromptInput` gets a slot above its frame, and `QuestionPanel` goes there: narrower than the box, with the yellow band of a card that waits, and without a shadow. It takes at most 40% of the window or 24rem, scrolls inside, and shrinks before the box does. Being inside `[data-slot="prompt-input"]`, it also keeps Esc from closing the file drawer.

`QuestionCard` stays for workers and for secrets. It is the same panel with a field and buttons of its own, in a frame of its own. A message box can only answer for one session, and a text area cannot hide a secret.

### Answers in progress live in a store

`useAnswers(sessionId, request, …)` holds the picks, texts and the step in a store outside React, by session and request ID, because request IDs repeat between sessions. The panel, the message box and the card use this one hook, so a worker's question has the same answers in both sessions. An entry goes when the question at the message box ends, unless its answers were sent: the card in the session of the coordinator shows the request until the list of workers is read again, and must stay locked. A session that is loaded again, cannot be read, or cannot take a message at the moment only hides its question. A secret goes as soon as it was sent.

When it ends without being sent, also by a skip, the typed text goes to the draft with `appendComposerDraft`. A pick that replaces typed text does the same and says so, as in T3 Code. Without that, a click on an option would delete a long answer and send another one 200 ms later. A card has no draft to put the text into: the box may belong to another agent, and the text may be a secret. There, such a pick waits for the button.

### Which question the message box takes

1. The oldest open request of the session with tool `UserQuestion`, unless one of its questions is secret.
2. Otherwise the oldest question that Codex asked without waiting, that is still open and that was not skipped.

The one on view stays until it ends. A question that Codex waits for could otherwise take the place of the one that the user is answering, and get the rest of the sentence as its answer.

It takes none before the log was read to its end (`synced` or `closed`). A session that is opened gets its log in batches, and a question of the past looks open until the batch with its end arrives.

A new one waits while the message box has the focus and the user typed in it in the last 1.5 seconds. Otherwise the next Enter would send half a message as an answer. The pause is one between requests, so the questions of one set follow each other at once. Sending an answer ends it.

For a second after a question has ended without a skip, Enter and the main button do not send the message that came back, unless the user has changed it. Someone who confirms a pick with Enter would otherwise send half a message.

### Picks, keys, Esc

A pick on a single choice starts a timer of 200 ms and then does what the main button does. Whatever the user does next with the question stops it: typing, another pick, Back, or Skip. Going to another session does not, because the user has seen the pick and believes that it counts. Options are buttons, because a pick acts, and arrow keys must not do that. A click in the panel leaves the focus in the text field, so that the user can go on typing.

One listener per panel, only while it is on view and open, takes Option or Alt with a digit by its key code, and the bare digit when the focus is in the conversation and not in a text field. Cmd/Ctrl with a digit belongs to the projects. In the text field, a combination that types a character of normal text is left alone. Some keyboards have `@`, `[`, `€` or a quotation mark there, and on a Mac layouts such as Vietnamese type the digits with Option.

Esc does not stop the agent while a question is open, as in T3 Code. The answers to a set would be lost with the turn. Until now they were in the card, where Esc did nothing. Stop stays beside the main button, without naming Esc.

### The end of a request records the questions

`permission_resolved` gets two optional fields: `questions`, a list of `{ question, answers? }`, and `tool_use_id`. They are written wherever a request ends: answered, skipped, stopped, or found open at the next start. When the answers cannot be written, the question stays open. An approval still fails closed. The answers are at hand only there, the event is in every saved conversation, and older readers skip fields that they do not know. A secret question never gets `answers`, so an answered one without them is a secret one.

This stores answers, which the first version of the feature avoided. For Claude they were in the log all along, in the result of the tool.

Alternatives: a new event, which the restart cleanup, the cards of workers and older apps would not know; a user message, which would split the turn, could be edited, and would be sent again by a rewind.

The session store turns the event into an item of kind `question`. It takes the place of the `AskUserQuestion` step when there is one, and stands at the end otherwise. The item is a row of its own that folding leaves alone. `conversationRecord` adds the same content for the next agent.

### Questions that do not stop Codex come from the log

`recordMessage` adds the normalized `questions` to `assistant_message`. The session store keeps a list of open ones. A message from the app closes those whose text it repeats, and no others, because it can have been written before the question. A message from a terminal closes all, because it can be the answer in other words. A stopped turn closes all, as it does with the questions that the agent waits for, and so does a change of the agent. An edit closes those that came after the edited message. The normal end of a turn or of the agent closes none, because the answer can start the next turn. The state is therefore the same live, after a restart and in another window, and no command is needed for it.

The answer is an ordinary message, `question`, line break, `answer`, sent with the existing actions: `steer` when the turn can take it, else `enqueue`. A running turn takes no text that starts with a slash, as the text of a question can. It keeps its ID when it is sent again, so that it cannot arrive twice. The text of the agent is in the conversation already, so there is no extra row, but this message no longer folds.

That a question was skipped, or answered with a message that still waits in the queue, is only known to the app. The UI store keeps for each session up to which event this is so, next to the limits that the user has dismissed. An ID instead of a position would open the first question again after the second was answered.

Alternative: a request in the sidecar that does not block. It would need a second kind of pending request in the status, in the queue, at shutdown and in the restart cleanup.

### Previews of Claude

Claude Code describes previews to the model only when `toolConfig.askUserQuestion.previewFormat` is set, or for clients that it takes for a terminal, which T3 Code is. Herdsman sets `markdown`.

### The status says what it waits for

A question reports `blocked` with kind `question` instead of `permission`; `hc` knows both. Only a question gets a text of its own in the notification. An agent from before the update calls both `permission`, and "Agent needs your input" is right for both. The label of the robot becomes "Waiting for you" for the same reason.

A question that does not stop Codex reports `working` with kind `question`. `hc` 0.1.23 passes that change on but leaves out the kind (tried with an isolated server), so the backend takes it from the last status in the log, where it already looks for the end of a turn.

## Risks / Trade-offs

- [One click on the last question sends everything, without a way back] → This is what the user knows from T3 Code. The pick is shown first, and a second pick or typing stops it.
- [While a question is open, no message can be queued] → An answer in own words reaches the agent sooner than a queued message. "Skip" gives the box back.
- [An agent from before the update sends neither headings nor the record of the answers] → The panel works without a heading, and the conversation keeps the raw tool call for Claude.
- [A message that repeats the text of an open question by accident closes only that one] → The others stay open and can be skipped.
- [A half-typed answer to a question that ends while its project is not on view stays in memory only] → It is short text, and the user can only miss it when the agent ends by itself in that time.
- [The change `provider-accounts` moves the engine files] → This change is small there and goes first.
