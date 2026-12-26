# Spec Delta

## MODIFIED Requirements

### Requirement: An empty project search offers all sessions
When a search limited to the selected project finds no session, the palette SHALL say so and offer to search all sessions, also when commands or projects match the query. Assistive technology SHALL hear that the search found nothing once.

#### Scenario: Conversation in another project
- **WHEN** the user searches for text that only appears in a session of another project
- **THEN** the palette offers "Search all threads"
- **AND** choosing it widens the scope and shows the match

#### Scenario: Query also matches a command
- **WHEN** the query matches a command but no session in the selected project
- **THEN** the palette lists the command and still offers "Search all threads"

#### Scenario: Screen reader
- **WHEN** a search limited to the selected project finds nothing at all
- **THEN** only "No threads in this project." is announced, not also "No results"
