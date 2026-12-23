# workspace-creation Specification

## Purpose

Defines the New workspace dialog: how it keeps the first prompt the user writes, which engines it offers, and how it presents the permission mode a new session will use.

## Requirements

### Requirement: The draft prompt survives closing the dialog
The system SHALL keep the prompt and attachments typed in the New workspace dialog when the dialog closes without starting a workspace, separately for each project, until a workspace starts with that prompt.

#### Scenario: Closed by mistake
- **WHEN** the user types a prompt, presses Esc, and opens New workspace for the same project again
- **THEN** the prompt is still there

#### Scenario: Another project
- **WHEN** the user opens New workspace for a different project
- **THEN** the dialog shows that project's own draft, or an empty prompt

#### Scenario: Workspace started
- **WHEN** a workspace is created and its first prompt is queued
- **THEN** the next New workspace dialog for that project starts with an empty prompt

#### Scenario: First prompt not queued
- **WHEN** the workspace is created but its first prompt cannot be queued
- **THEN** the draft is kept

### Requirement: The default permission mode is named
The permission control of the dialog SHALL name the mode that "Default permissions" applies for the chosen engine, including Bypass.

#### Scenario: Saved Bypass
- **WHEN** the last mode chosen in a Claude session was Bypass
- **THEN** the dialog shows "Default (Bypass)" while Claude is selected

#### Scenario: Nothing saved
- **WHEN** no mode was ever chosen for the engine
- **THEN** the dialog names the mode that a new session of that engine starts in

### Requirement: Permission modes keep the session menu's order
The permission control of the dialog SHALL list the modes in the order of the session's mode menu for the chosen engine, without Bypass.

#### Scenario: Codex
- **WHEN** Codex is selected
- **THEN** the modes after the default read Read-only, Ask, Auto, Custom

### Requirement: Test engines are hidden from users
The engine menu of the dialog SHALL offer only Claude and Codex in release builds. The test engine "Echo" SHALL stay available in development builds.

#### Scenario: Release build
- **WHEN** a user opens the engine menu in a release build
- **THEN** it lists Claude and Codex only

#### Scenario: Development build
- **WHEN** a developer opens the engine menu in a development build
- **THEN** it also lists Echo
