# agent-requests Specification

## Purpose

Defines how a session shows the approvals and questions its agent raises, keeps them answerable at every window size, and sends the user's answers back to the agent.

## Requirements

### Requirement: Requests never hide the message box
The system SHALL keep the message box and its Stop control inside the window while a session shows pending approvals or questions, at every window size the app allows. Requests that do not fit SHALL scroll within an area of their own.

#### Scenario: Three requests at the default size
- **WHEN** a session has three pending requests in a 1440×900 window
- **THEN** the message box and Stop are fully visible
- **AND** the details and the Allow and Deny buttons of each request can be reached by scrolling the request area

#### Scenario: One large request at the minimum size
- **WHEN** a session asks to write a file in a 960×600 window
- **THEN** the message box and Stop are fully visible and the request's buttons can be reached

### Requirement: The task summary does not cover requests
The system SHALL show the list of a session's background tasks and subagents without covering pending requests or the message box.

#### Scenario: Task list opened while a request waits
- **WHEN** the user opens the task summary while a request card is shown
- **THEN** the Allow and Deny buttons of the request stay visible and can be clicked

### Requirement: Declining a set of questions says that it skips all of them
When the agent asks several questions at once, the control that declines them SHALL say that it skips all of them.

#### Scenario: Several questions
- **WHEN** the agent asks two or more questions at once
- **THEN** the control that declines them reads "Skip all"

#### Scenario: One question
- **WHEN** the agent asks a single question
- **THEN** the control that declines it reads "Skip"

### Requirement: A custom answer adds to the options of a multiple-choice question
For a question that accepts several options, the system SHALL send the ticked options and the custom answer together. For a question that accepts one option, choosing an option or typing a custom answer SHALL replace the other.

#### Scenario: Options and custom text on a multiple-choice question
- **WHEN** the user ticks two options and types a custom answer on a multiple-choice question
- **THEN** both options stay ticked and the text stays
- **AND** the agent receives the two options and the custom answer

#### Scenario: Single-choice question
- **WHEN** the user picks an option and then types a custom answer on a single-choice question
- **THEN** the option is cleared and the agent receives only the custom answer
