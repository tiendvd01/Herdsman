# notes Specification

## Purpose

Defines notes: questions with answers that Claude writes from what the user reads, and that come back for review just before the user would forget them.

## Requirements

### Requirement: Claude writes the notes
The user SHALL be able to have notes written about a selected passage of a conversation, about a whole answer of an agent, and about words or a text in the New note dialog, which starts with the text that is selected when its shortcut is pressed. Claude SHALL write at most three notes, each with one question and its answer, in the language of the text, and none when nothing is worth remembering.

#### Scenario: Passage of an answer
- **WHEN** the user selects a sentence of an answer and chooses "Note"
- **THEN** Claude gets the sentence and the message around it, and writes only about the sentence

#### Scenario: A few words
- **WHEN** the user writes "git rebase --onto" in the New note dialog and presses Enter
- **THEN** the dialog shows what Claude wrote about it, and its field is empty for the next note

#### Scenario: Nothing to remember
- **WHEN** the text only says that a pull request was merged
- **THEN** no note is saved, and the app says that Claude found nothing to remember

### Requirement: Writing a note holds up nothing
While Claude writes about a conversation, the user SHALL be able to go on. The app SHALL then say how many notes it saved and offer to show them, so that the user can change or delete them. When there is no note, it SHALL say why, and the dialog SHALL keep the text.

#### Scenario: Note from a conversation
- **WHEN** Claude has written a note about a passage
- **THEN** the conversation is still on view, and the app says that it saved a note, with a button that shows it

#### Scenario: Claude is signed out
- **WHEN** the user asks for a note and Claude Code answers that nobody is signed in
- **THEN** the app shows that answer

### Requirement: Notes use the model that the user chose and nothing else of their setup
Notes SHALL be written with the model from Settings → Notes, or with the one that the user chooses in the dialog, by the first Claude provider that is on. The run SHALL NOT load the user's settings, instructions, tools or MCP servers, and SHALL NOT show up in their history of Claude.

#### Scenario: History of Claude
- **WHEN** Claude has written a note and the user lists the conversations of Claude
- **THEN** the run that wrote the note is not among them

### Requirement: Notes come back for review
A new note SHALL come back on the next day. On the Notes screen the notes that are due SHALL come first, the one that waits longest on top and on view. A due note SHALL show only its question until the user asks for the answer. The user then says how well they knew it: Forgot, Hard, Good or Easy. Each choice SHALL say when the note would come back, and SHALL have a number key. The next due note SHALL then take its place. A forgotten note SHALL come back on the same day, after the others.

#### Scenario: Known note
- **WHEN** two notes are due and the user shows the answer of the first one and chooses "Good"
- **THEN** the second one is on view without its answer, and the first one is listed with the day of its next review

#### Scenario: Forgotten note
- **WHEN** the user chooses "Forgot" while two other notes are due
- **THEN** the note comes back after those two

#### Scenario: Last note
- **WHEN** the user has reviewed the last due note
- **THEN** the screen says that nothing is left for today, and when the next note comes back

### Requirement: The next review follows what the user remembers
The app SHALL find the day of the next review with FSRS-6 and its default weights, as the day on which the user still knows the answer with a chance of 90 %. It SHALL count the days that have really gone by since the last review. A note SHALL come back at the start of a day on the clock of the user.

#### Scenario: Always known
- **WHEN** the user chooses "Good" each time, on the day on which the note comes back
- **THEN** it comes back after 2, 11, 46 and 163 days

### Requirement: The app says how many notes wait
The navigation rail SHALL show on Notes how many notes are due, also when a new day begins while the app runs.

#### Scenario: New day
- **WHEN** the app runs overnight and three notes are due the next morning
- **THEN** the rail shows 3 on Notes

### Requirement: Notes can be found and changed
The Notes screen SHALL list the notes that are not due by the day on which they were added, newest first, with the time of their next review, and SHALL find notes by the text of the question and the answer. The user SHALL be able to change the question and the answer of a note. That SHALL NOT change when it comes back.

#### Scenario: Wrong answer
- **WHEN** the user corrects the answer of a note that comes back in five days
- **THEN** the note shows the new answer, and still comes back in five days

### Requirement: Deleting a note asks first
The system SHALL ask for confirmation before it deletes a note, and SHALL say that the deletion cannot be undone.

#### Scenario: Delete confirmed
- **WHEN** the user chooses to delete a note and confirms
- **THEN** the note is deleted and does not come back

#### Scenario: Delete cancelled
- **WHEN** the user chooses to delete a note and cancels
- **THEN** the note stays unchanged

### Requirement: The update keeps the notes of a day
A version that had one text per day SHALL leave no text behind: each SHALL become a note that asks what the user learned on that day, with the text as its answer.

#### Scenario: Text of an earlier version
- **WHEN** the user updates the app and has a text for 2 January 2026
- **THEN** a due note asks "What did you learn on 2026-01-02?", and its answer is the text
