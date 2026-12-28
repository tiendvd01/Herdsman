# Spec Delta

## Purpose

Defines which screens the navigation rail offers, how it groups them and where Settings sits, so that the screens for daily work, the setup of agents and the watch over the machine are easy to tell apart.

## ADDED Requirements

### Requirement: The rail groups its screens
The navigation rail SHALL show its screens in three groups, in this order: Work with Projects, Pull Requests, Issues and Notes; Agents with Skills, MCP and Memory; Monitor with Dashboard, HC Terminals and Resources. Settings SHALL sit apart from the groups at the bottom of the rail, above the control that opens and folds the rail.

#### Scenario: Order of the screens
- **WHEN** the user looks at the rail
- **THEN** it shows Projects, Pull Requests, Issues and Notes, then Skills, MCP and Memory, then Dashboard, HC Terminals and Resources, and Settings at the bottom

#### Scenario: Short window
- **WHEN** the window is too short for every button of the rail
- **THEN** the rail scrolls, and every screen, Settings included, can still be reached

### Requirement: The folded rail separates the groups with a line
While the rail is folded it SHALL show a line between two groups and between the last group and Settings, and no headings.

#### Scenario: Folded
- **WHEN** the rail is folded
- **THEN** a line separates the Memory button from the Dashboard button, and no group name is shown

### Requirement: The open rail names the groups
While the rail is open it SHALL show the name of each group, Work, Agents and Monitor, as a small heading above its screens.

#### Scenario: Open the rail
- **WHEN** the user opens the rail
- **THEN** "Work" stands above Projects, "Agents" above Skills and "Monitor" above Dashboard

#### Scenario: Fold it again
- **WHEN** the user folds the open rail
- **THEN** the headings disappear and the lines between the groups remain

### Requirement: Assistive technology hears the groups
Each group SHALL be exposed to assistive technology as a group named Work, Agents or Monitor, whether the rail is folded or open. The screen on view SHALL still be marked as the current one.

#### Scenario: Screen reader
- **WHEN** a screen reader moves from the MCP button to the Dashboard button
- **THEN** it announces that the user enters the group "Monitor"

### Requirement: The buttons keep what they do
Grouping SHALL NOT change what a button of the rail does: it SHALL open its screen, show its tooltip and its unread mark as before, and Settings SHALL keep its keyboard shortcut.

#### Scenario: Unread pull request
- **WHEN** a pull request has unread notifications
- **THEN** the Pull Requests button in the Work group shows its unread mark

#### Scenario: Settings shortcut
- **WHEN** the user presses the shortcut for Settings
- **THEN** the Settings screen opens and its button at the bottom of the rail is marked as current
