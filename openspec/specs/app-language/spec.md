# app-language Specification

## Purpose
Let the user read the app in English or Vietnamese.

## Requirements
### Requirement: Language setting
Settings → General SHALL let the user choose English or Vietnamese for the texts of the app. English SHALL be the default. A new choice SHALL apply at once, without a restart and without the loss of drafts or unsaved edits, and SHALL stay after a restart.

#### Scenario: Switch to Vietnamese
- **WHEN** the user chooses Tiếng Việt in Settings → General while a message box holds a draft
- **THEN** the app shows its texts, dates and times in Vietnamese, and the draft is still there

#### Scenario: Start again
- **WHEN** the user has chosen Vietnamese and starts the app again
- **THEN** the app opens in Vietnamese

### Requirement: Texts that stay as they are
The language SHALL NOT change what agents write or read: messages, tool results, review notes and requests to an agent. An error that has no text in the chosen language SHALL be shown in English.

#### Scenario: Review notes in Vietnamese
- **WHEN** the user works in Vietnamese and sends review notes of the diff to the agent
- **THEN** the agent gets the same English instructions as before

#### Scenario: Unknown error
- **WHEN** Git refuses an action with a message of its own
- **THEN** the app shows this message as Git wrote it
