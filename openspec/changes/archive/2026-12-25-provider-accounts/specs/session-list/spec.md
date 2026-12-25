# Spec Delta

## ADDED Requirements

### Requirement: A row tells the providers of one agent apart
The row of a session, of a worker and of a draft SHALL show the colour of its provider next to the mark of the agent when the provider has one, and SHALL name the provider on hover and to assistive technology.

#### Scenario: Provider with a colour
- **WHEN** a session runs with the Claude provider "Personal", which is violet
- **THEN** its row shows the mark of Claude with a violet dot, and names "Personal" on hover

#### Scenario: Nothing set up
- **WHEN** the user has not added or changed a provider
- **THEN** the rows look as before
