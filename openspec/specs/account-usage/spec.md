# account-usage Specification

## Purpose

Defines how the status bar shows the account usage limits of each provider, so that the user sees a limit before it runs out.

## Requirements

### Requirement: Usage lists the limits of each account
The status bar SHALL show one Usage button without a percentage. On hover and on focus it SHALL list each provider that is on and whose usage the app may read, with the mark, the colour and the name of the provider, and for its 5-hour and its weekly window the percentage used, a bar and the time until the window resets. A provider without usage data SHALL say so.

#### Scenario: Both windows
- **WHEN** Claude has used 83% of its 5-hour window and 12% of its weekly window
- **THEN** the status bar shows "Usage", and its list shows 83% for the session of Claude and 12% for its week

#### Scenario: No data
- **WHEN** an engine reports no usage data
- **THEN** the list says that the usage data of this provider is unavailable

#### Scenario: Two accounts of one agent
- **WHEN** "Claude" has used 90% of its weekly window and the Claude provider "Personal" 10%
- **THEN** the list shows both with their names, the second one with its colour

#### Scenario: Provider is off
- **WHEN** the user turns Codex off
- **THEN** the list no longer shows Codex, and without any provider left the status bar shows no Usage

### Requirement: The user decides whether the usage of a provider is read
The details of a provider SHALL let the user turn off reading its usage. The app SHALL then not ask for the usage of this account and not show it.

#### Scenario: Turn off
- **WHEN** the user turns off the usage of "Personal"
- **THEN** Usage no longer lists "Personal", and the app asks for its usage no more

### Requirement: A dismissed warning counts for one provider
When the user dismisses the warning about a usage limit, it SHALL stay away until that limit resets in the sessions of the same provider only.

#### Scenario: Other account reaches its limit
- **WHEN** the user has dismissed the warning about the weekly limit of "Claude" and "Personal" nears its weekly limit
- **THEN** the sessions of "Personal" show the warning
