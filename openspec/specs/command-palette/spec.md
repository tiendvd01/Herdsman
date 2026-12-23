# command-palette Specification

## Purpose

Defines how the ⌘K palette searches conversations across scopes and opens every screen of the app.

## Requirements

### Requirement: An empty scoped search offers all sessions
When a search limited to the current workspace or project finds no session, the palette SHALL say so and offer to search all sessions, also when commands or projects match the query. Assistive technology SHALL hear that the search found nothing once.

#### Scenario: Conversation in another workspace
- **WHEN** the user searches for text that only appears in a session of another workspace
- **THEN** the palette offers "Search all sessions"
- **AND** choosing it widens the scope and shows the match

#### Scenario: Query also matches a command
- **WHEN** the query matches a command but no session in the current workspace
- **THEN** the palette lists the command and still offers "Search all sessions"

#### Scenario: Screen reader
- **WHEN** a search limited to the current workspace finds nothing at all
- **THEN** only "No sessions in this workspace." is announced, not also "No results"

### Requirement: Every screen can be opened from the palette
The palette SHALL have a command that opens each screen listed in the navigation rail.

#### Scenario: Open Pull Requests
- **WHEN** the user types "pull" in the palette
- **THEN** "Open Pull Requests" is listed and choosing it shows the Pull Requests screen
