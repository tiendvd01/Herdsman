# app-start Specification

## Purpose

Defines what the user sees between opening the app and the moment it can show their projects.

## Requirements

### Requirement: A start screen shows while the app loads
While the app starts, its window SHALL show the icon of the app in the middle, on the ground color of the theme that was last in effect. The start screen SHALL fade out once the open projects and their sessions are read, or cannot be read, and MUST NOT wait for the network. With reduced motion it SHALL go at once. The icon SHALL keep its size while it shows, whatever the zoom of the app is.

#### Scenario: App opens
- **WHEN** the user opens the app with a dark theme
- **THEN** the window shows the icon of the app on the ground of that theme, without a light flash of the page
- **AND** the icon gives way to the projects once they and their sessions are read

#### Scenario: Sessions cannot be read
- **WHEN** the sessions cannot be read while the app starts
- **THEN** the start screen goes, and the app shows

#### Scenario: Terminal window
- **WHEN** the user opens a terminal in a window of its own
- **THEN** that window does not show the start screen
