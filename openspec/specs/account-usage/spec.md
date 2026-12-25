# account-usage Specification

## Purpose

Defines how the status bar summarizes the account usage limits of each engine, so that the user sees a limit before it runs out.

## Requirements

### Requirement: The summary shows the window closest to its limit
For each provider that is on and whose usage the app may read, the status bar SHALL show the usage window with the highest percentage used, labelled with the window's length, next to the mark and the colour of the provider. It SHALL name the provider on hover and to assistive technology. When no window has a percentage, it SHALL show a dash with the weekly label.

#### Scenario: Five-hour window is higher
- **WHEN** Claude has used 83% of its 5-hour window and 12% of its weekly window
- **THEN** the status bar shows "83% 5h" for Claude

#### Scenario: Weekly window is higher
- **WHEN** Codex has used 20% of its 5-hour window and 64% of its weekly window
- **THEN** the status bar shows "64% 7d" for Codex

#### Scenario: No data
- **WHEN** an engine reports no usage data
- **THEN** the status bar shows "— 7d" for it

#### Scenario: Two accounts of one agent
- **WHEN** "Claude" has used 90% of its weekly window and the Claude provider "Personal" 10%
- **THEN** the status bar shows both, the second one with its colour, and names each on hover

#### Scenario: Provider is off
- **WHEN** the user turns Codex off
- **THEN** the status bar no longer shows Codex

### Requirement: The user decides whether the usage of a provider is read
The details of a provider SHALL let the user turn off reading its usage. The app SHALL then not ask for the usage of this account and not show it.

#### Scenario: Turn off
- **WHEN** the user turns off the usage of "Personal"
- **THEN** the status bar no longer shows "Personal", and the app asks for its usage no more

### Requirement: A dismissed warning counts for one provider
When the user dismisses the warning about a usage limit, it SHALL stay away until that limit resets in the sessions of the same provider only.

#### Scenario: Other account reaches its limit
- **WHEN** the user has dismissed the warning about the weekly limit of "Claude" and "Personal" nears its weekly limit
- **THEN** the sessions of "Personal" show the warning
