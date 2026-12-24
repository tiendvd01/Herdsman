# Spec Delta

## MODIFIED Requirements

### Requirement: Saved choices apply to a new session
Every new session SHALL take the model, the reasoning effort and the permission mode that the user last chose for its provider, unless the user chooses others before the first message.

#### Scenario: Saved reasoning effort
- **WHEN** the user last chose high reasoning effort for Codex and starts a Codex session without changing it
- **THEN** the session runs with high reasoning effort

#### Scenario: Chosen for this session
- **WHEN** the user picks another model in the new session chat and sends the message
- **THEN** the first turn already uses that model

#### Scenario: Two accounts of one agent
- **WHEN** the user chooses a model in a session of the Claude provider "Personal"
- **THEN** the next session of "Personal" starts with it, and the next one of "Claude" does not

### Requirement: The default permission mode is named
The permission control of the new session chat SHALL name the mode that "Default permissions" applies for the chosen provider, including Bypass.

#### Scenario: Saved Bypass
- **WHEN** the last mode chosen in a Claude session was Bypass
- **THEN** the chat shows "Default (Bypass)" while Claude is selected

#### Scenario: Nothing saved
- **WHEN** no mode was ever chosen for the provider
- **THEN** the chat names the mode that a new session of that provider starts in

### Requirement: Test engines are hidden from users
The picker of the new session chat SHALL offer only the providers that are on in release builds. The test engine "Echo" SHALL stay available in development builds.

#### Scenario: Release build
- **WHEN** a user who has added no provider opens the picker in a release build
- **THEN** it lists Claude and Codex only

#### Scenario: Development build
- **WHEN** a developer opens the picker in a development build
- **THEN** it also lists Echo

### Requirement: "/clear" starts over in the same folder
"/clear" SHALL start a new session with the same provider in the same folder, show it, and close the session in which it was sent. When the new session cannot start, the old one SHALL stay open.

#### Scenario: Start over in a worktree
- **WHEN** the user sends "/clear" in a session of a worktree
- **THEN** an empty session in the same worktree is on view
- **AND** the old session is in History and no longer in the list

#### Scenario: New session cannot start
- **WHEN** the user sends "/clear" and the new session cannot start
- **THEN** the old session stays on view with its agent running, and the app shows the reason

## ADDED Requirements

### Requirement: A new session starts with a provider that is on
The new session chat SHALL start with Claude, or with the first provider that is on when Claude is off. Every other place that starts a session with an agent of the user's choice SHALL offer the same providers. When the chosen provider is turned off or removed before the first message, the chat SHALL say so and SHALL NOT send the message to another one.

#### Scenario: Claude is off
- **WHEN** Claude is off, Codex is on, and the user chooses "New session"
- **THEN** the chat starts with Codex

#### Scenario: Provider of a draft was turned off
- **WHEN** a draft is meant for "Personal" and the user turns "Personal" off
- **THEN** the draft says so, and it can be sent after the user has picked another provider

#### Scenario: Check a pull request with AI
- **WHEN** the user lets an agent check a pull request
- **THEN** the dialog offers every provider that is on by its name
