# branch-switching Specification

## Purpose

Defines how a session or a new session chat switches the branch of a project folder without surprising an agent that is working in the same Git checkout.

## Requirements

### Requirement: Switching the branch under a running agent asks first
The system SHALL ask for confirmation before it switches the branch of a folder while the agent of any session is working or waiting for the user in that folder or in another folder of the same Git checkout. A nested repository or a linked worktree is a different checkout. Without such a session it SHALL switch at once.

#### Scenario: Agent running in the folder
- **WHEN** the user picks another branch while an agent is working in that folder
- **THEN** the system asks for confirmation and says that an agent is working in this Git checkout
- **AND** the branch does not change until the user confirms

#### Scenario: Agent running in another folder of the checkout
- **WHEN** another project was added on a subfolder of the same repository and its agent is working
- **THEN** picking a branch asks for confirmation first

#### Scenario: Agent running in a linked worktree
- **WHEN** the only working agent runs in a linked worktree of the repository
- **THEN** picking a branch switches to it without asking

#### Scenario: Confirmation cancelled
- **WHEN** the user cancels the confirmation
- **THEN** the branch stays as it was

#### Scenario: No agent running
- **WHEN** no agent is working or waiting in that folder
- **THEN** picking a branch switches to it without asking
