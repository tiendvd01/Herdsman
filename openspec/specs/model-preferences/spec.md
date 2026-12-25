# model-preferences Specification

## Purpose

Defines which models the model picker offers for each provider and in which order, so that a long list shows what the user works with.

## Requirements

### Requirement: The details list the models of a provider
The details of a provider SHALL list the models that its CLI offers and those that the user added, in the order of the picker. The list SHALL be available without a project.

#### Scenario: Account with fewer models
- **WHEN** the account of a provider may only use two of the models of the CLI
- **THEN** its details list these two

#### Scenario: Models cannot be listed
- **WHEN** the CLI does not give its models, for example because nobody is signed in
- **THEN** the details show the reason, and the models that the user added

### Requirement: The user hides models
The user SHALL be able to hide models of a provider from the picker and to show them again. A model that is in use, or that a new session would take, SHALL stay in the picker while that is so.

#### Scenario: Hidden model
- **WHEN** the user hides a model
- **THEN** the picker does not list it for this provider, and still does for others that have it

#### Scenario: Hidden model in use
- **WHEN** a session runs with a model that is hidden
- **THEN** its picker lists that model

### Requirement: Favourites come first
The user SHALL be able to mark models as favourites. The picker SHALL list them before the others and mark them.

#### Scenario: Mark a favourite
- **WHEN** the user marks the third model of a provider as a favourite
- **THEN** it is the first one in the picker of that provider

### Requirement: The user orders the models
The user SHALL be able to move a model up and down in the list of its provider, within the favourites or within the others. A model that the CLI adds later SHALL come after those that have a place.

#### Scenario: Move a model
- **WHEN** the user moves a model up
- **THEN** the picker lists it before the one that stood above it

#### Scenario: New model of the CLI
- **WHEN** an update of the CLI brings a model that the user has not seen yet
- **THEN** the picker lists it after the others

### Requirement: The user adds models that the CLI does not list
The user SHALL be able to add a model to a provider by its ID and to remove it again. The picker SHALL offer it like the others, without reasoning levels and without a fast mode. An ID that the provider already lists SHALL be refused.

#### Scenario: Model of an endpoint
- **WHEN** the user adds the model ID of a compatible endpoint and starts a session with it
- **THEN** the agent runs with exactly this model

#### Scenario: Switch to an added model
- **WHEN** a session runs with high reasoning effort and the user picks a model that they added
- **THEN** the session runs with it, with the default effort

#### Scenario: Model is listed already
- **WHEN** the user enters the ID of a model that the list has
- **THEN** the app says so and adds nothing

### Requirement: Preferences apply at once
A change of these preferences SHALL show in every picker of the provider without a restart of a session, also in sessions that an earlier version of the app started.

#### Scenario: Session is running
- **WHEN** the user hides a model while a session of the provider runs, and opens its picker
- **THEN** the model is not listed
