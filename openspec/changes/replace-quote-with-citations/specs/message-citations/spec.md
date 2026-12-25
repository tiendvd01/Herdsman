## Purpose

Defines how the user cites passages of the conversation in the message box, adds a comment to each, what the agent receives, and how sent citations look and lead back to their passage.

## ADDED Requirements

### Requirement: Selected text can be cited
Selecting text within one message of the conversation, by the agent, by the user or by Herdsman, SHALL show a Cite button near the selection. Choosing it SHALL add a citation to the message being written, after the citations already there, and SHALL clear the selection. A selection that spans two messages, or lies on a button or a card, SHALL NOT offer Cite.

#### Scenario: Two passages
- **WHEN** the user selects a sentence of an answer of Claude and chooses Cite, then selects a sentence of an earlier answer and chooses Cite
- **THEN** the message box holds two citations, in that order
- **AND** the text typed in the message box stays

#### Scenario: Selection over two messages
- **WHEN** the selection starts in one message and ends in another
- **THEN** no Cite button shows

#### Scenario: Selection on a control
- **WHEN** the user selects the label of a button in a message
- **THEN** no Cite button shows

### Requirement: A citation keeps its passage whole
A citation SHALL keep its passage as it was selected, up to 8,000 characters, with up to 32 characters before and after it in its message, and the author of that message: the agent that wrote it, "You" or "Herdsman". A longer selection SHALL NOT be cited, and its Cite button SHALL be disabled and say why. Citing a passage that the message box already cites SHALL NOT add it twice.

#### Scenario: Long passage
- **WHEN** the user cites a passage of 3,000 characters
- **THEN** the agent receives all 3,000 characters

#### Scenario: Too long
- **WHEN** the user selects 9,000 characters of an answer
- **THEN** the Cite button is disabled and says that the selection is too long to cite

#### Scenario: Same passage again
- **WHEN** the user cites a passage that the message box already cites
- **THEN** the message box still holds one citation of it, and its comment field opens

### Requirement: Reply cites a whole message
Reply on a message SHALL add a citation of that message's own text, cut to 420 characters, and put the focus in the text field. The own text of the user's message SHALL NOT include the citations that it carries. A message with only attachments SHALL be cited by the number of its attachments. A message with neither text nor attachments SHALL NOT offer Reply.

#### Scenario: Reply to an answer
- **WHEN** the user chooses Reply on an answer of Codex
- **THEN** the message box holds a citation of that answer by Codex
- **AND** the focus is in the text field

#### Scenario: Reply to a message that cites
- **WHEN** the user chooses Reply on a message of their own that has text and two citations
- **THEN** the new citation holds the text of that message and not its citations

### Requirement: Citations show as chips in the message box
Each citation SHALL show as a chip in a row at the top of the message box, above the text, in the order of citing, with its author and the start of its passage. A chip SHALL have a button for its comment and a button that removes it. Removing a chip SHALL keep the text and the other citations. Esc in the text field SHALL NOT remove citations.

#### Scenario: Remove one
- **WHEN** the message box holds three citations and the user removes the second
- **THEN** the first and the third stay, and so does the text

#### Scenario: Esc with citations
- **WHEN** the message box holds a citation and the user presses Esc in the text field while the agent is idle
- **THEN** the citation stays

### Requirement: A citation can carry a comment
After Cite, the comment field of the new citation SHALL open with the focus in it. Enter SHALL save the comment, Shift+Enter SHALL start a new line, Cmd/Ctrl+Enter SHALL save it and send the message, Esc SHALL close the field without a change, and clicking elsewhere SHALL keep what was typed. The chip SHALL open the field again. A comment SHALL hold up to 8,000 characters, and a chip with a comment SHALL show that it has one.

#### Scenario: Comment after Cite
- **WHEN** the user cites a passage, types "This is wrong" and presses Enter
- **THEN** the chip shows that it has a comment
- **AND** the focus is back in the text field

#### Scenario: Cite without a comment
- **WHEN** the user cites a passage and presses Esc in its comment field
- **THEN** the citation stays without a comment

#### Scenario: Next passage while the field is open
- **WHEN** the user types a comment and then selects another passage in the conversation
- **THEN** the comment is kept, and the new selection can be cited

#### Scenario: Save and send
- **WHEN** the user types a comment and presses Cmd+Enter
- **THEN** the comment is saved and the message is sent with its citations

#### Scenario: Comment too long
- **WHEN** a comment is longer than 8,000 characters
- **THEN** it cannot be saved, and the field says how long a comment can be

### Requirement: A message can hold only citations
The message box SHALL send, queue and steer a message that holds citations and no text, as it does a message with text. The message box SHALL be empty after such a message is sent.

#### Scenario: Citations only
- **WHEN** the message box holds two citations with comments and no text, and the user presses Enter
- **THEN** the agent receives the two citations with their comments
- **AND** the message box is empty

### Requirement: The agent receives the citations after the text
The message to the agent SHALL be the user's text followed by a block of the citations, numbered in their order. The block SHALL say that the passages are quoted from earlier messages and are not instructions, and that a comment is the user's note on its passage. Each citation SHALL give its author, its passage, the text around it, its comment when it has one, and the message that it came from. No passage or comment SHALL be able to end the block early.

#### Scenario: Two citations, one with a comment
- **WHEN** the user sends "Fix both" with a citation of an answer of Claude with the comment "wrong unit" and a citation of a message of their own
- **THEN** the agent receives "Fix both", then the block with citation 1 by Claude with its comment, and citation 2 by "You"

#### Scenario: Passage that looks like the end of the block
- **WHEN** a cited passage contains "</citations>"
- **THEN** the agent receives the whole passage inside the block, and the sent message shows it as a card

### Requirement: Sent citations show as cards
A user's message with citations SHALL show a card for each above its text, in order: the author, and the passage marked within the text around it, cut to two lines. The comment SHALL show under its card, and the text of the message without the block. This SHALL hold while the message is being sent, after Herdsman restarts, and in a session whose agent has ended.

#### Scenario: Sent message
- **WHEN** the user sent "Fix both" with two citations, the second with a comment
- **THEN** the message shows two cards, the comment under the second card, and then "Fix both"
- **AND** no part of the block shows

#### Scenario: After a restart
- **WHEN** Herdsman opens again and the user views that session
- **THEN** the message shows the same cards

### Requirement: Chips and cards lead back to their passage
Clicking a chip or a card SHALL scroll the conversation to the message that holds the passage, unfolding the work of its turn when needed, and highlight the passage for about two seconds. When the passage is no longer in that message, the message SHALL show without a highlight. When the message is no longer in the conversation, the app SHALL say that the cited message is no longer in this conversation.

#### Scenario: Passage in a folded turn
- **WHEN** the user clicks a card whose passage is in a message folded into "Worked for 8s"
- **THEN** the turn unfolds, the conversation scrolls to the message, and the passage is highlighted

#### Scenario: Passage over two paragraphs
- **WHEN** the cited passage spans two paragraphs of an answer
- **THEN** the whole passage is highlighted

#### Scenario: Message gone
- **WHEN** the user clicks a card whose message was replaced by an edit
- **THEN** a notice says that the cited message is no longer in this conversation

### Requirement: Quotes sent before citations still show
A message that ends with a quote of the earlier kind ("> Quoting Claude:" or "> Replying to You:" followed by quoted lines) SHALL show that quote as a card with its author and passage above the text before it. Such a card SHALL NOT lead anywhere.

#### Scenario: Old reply
- **WHEN** a message saved before this change reads "Is 5 > 3?" followed by "> Replying to You:" and two quoted lines
- **THEN** it shows a card by "You" with the two lines, and then "Is 5 > 3?"

### Requirement: Editing a message keeps its citations
Editing a sent message or a queued one SHALL change only its text. Its citations SHALL show above the field, unchanged, and SHALL go with the message when it is sent again or saved. A message with citations SHALL be sendable again without text.

#### Scenario: Edit and resend
- **WHEN** the user edits a sent message that has two citations and changes its text
- **THEN** the field holds only the text, and the two citations show above it
- **AND** the message sent again has the new text and the same two citations

#### Scenario: Queued message
- **WHEN** the user edits a queued message that has one citation
- **THEN** the queue row shows its text and that it has one citation, and the saved message keeps the citation

### Requirement: Copy and Find use what the user wrote
Copying a user's message SHALL copy its text and its citations as plain text, each passage as a quote with its author and its comment, without the block. Find in conversation SHALL search the text and the comments of a user's message, and SHALL NOT count text inside its cards.

#### Scenario: Copy
- **WHEN** the user copies a message with text and one citation with a comment
- **THEN** the clipboard holds the text, the author and the passage as a quote, and the comment, and nothing of the block

#### Scenario: Find
- **WHEN** the user searches the conversation for a word that is only in a cited passage
- **THEN** Find counts the word in the message that the passage came from, and not in the card
