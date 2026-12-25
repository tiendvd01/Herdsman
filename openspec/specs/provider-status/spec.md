# provider-status Specification

## Purpose

Defines what the app says about the sign-in, the plan and the version of each provider, and how the user signs in and updates its program without leaving the app.

## Requirements

### Requirement: The page says who is signed in
For each provider the page SHALL say whether it is signed in, and in the details with which account and plan, as far as the CLI tells. What the app cannot find out SHALL be named as unknown and MUST NOT be shown as signed out.

#### Scenario: Subscription
- **WHEN** a provider is signed in with a subscription
- **THEN** its details show the address of the account and the name of the plan

#### Scenario: API key
- **WHEN** a provider uses an API key
- **THEN** its details say so, without the key

#### Scenario: Signed out
- **WHEN** nobody is signed in to a provider
- **THEN** the list and the details say so, and the details offer to sign in

#### Scenario: Program is not installed
- **WHEN** the CLI of a provider is not on this Mac
- **THEN** the page says so, and that the app downloads it when it is first needed

#### Scenario: Check fails
- **WHEN** the CLI does not answer
- **THEN** the page shows the reason, and does not say that the provider is signed out

### Requirement: The state is checked when the page opens and on demand
The app SHALL check the providers when the user opens the page and when the user asks for it, and SHALL say when it last did. Each provider SHALL show its state as soon as it is known. The app SHALL NOT check them in the background.

#### Scenario: Check again
- **WHEN** the user signed in with another account in a terminal and chooses "Refresh"
- **THEN** the page shows that account

#### Scenario: One provider is slow
- **WHEN** one CLI takes long to answer
- **THEN** the other providers already show their state

### Requirement: The user signs in from the page
The details of a provider with a sign-in of its own SHALL offer to sign in. The app SHALL run the sign-in of the CLI for exactly this provider in a terminal on the page, and SHALL download the CLI first when it is missing. The terminal SHALL close when the provider is signed in. When the user closes it earlier, the sign-in SHALL end.

#### Scenario: Sign in to a second account
- **WHEN** the user signs in to "Personal" and finishes in the browser
- **THEN** the details show the account, and "Claude" is still signed in with its own one

#### Scenario: Change the account
- **WHEN** a provider is signed in and the user signs in again with another account
- **THEN** the page has said before that the sessions of this provider go on with the new account, and that a provider of its own keeps both
- **AND** the details show the new account

#### Scenario: Provider without its own folder
- **WHEN** an added Claude provider shares the default folder
- **THEN** its details say that it uses the sign-in of Claude, and do not offer to sign in

#### Scenario: Give up
- **WHEN** the user closes the terminal before the sign-in is complete
- **THEN** nothing of it goes on, and the provider is as it was

### Requirement: The page shows the version
The page SHALL show the version of the program that a provider runs, and SHALL say when a newer one exists that its installation can get. Without a connection it SHALL still show the version.

#### Scenario: Newer version
- **WHEN** Codex 0.178.0 is installed and 0.180.0 has been released
- **THEN** the list marks Codex, and its details name the newer version

#### Scenario: Program that the app downloaded
- **WHEN** a provider runs the CLI that the app downloaded
- **THEN** the details say so, that an installation of the user takes its place, and show no newer version

#### Scenario: No connection
- **WHEN** the newest version cannot be found out
- **THEN** the page shows the version in use and no mark

### Requirement: The user updates the program from the page
When a newer version exists, the details SHALL offer to update. The app SHALL let the CLI update itself, so that it stays installed the way it was, and SHALL show what the CLI said when that fails. A program that the app itself downloaded SHALL NOT offer to update.

#### Scenario: Update
- **WHEN** the user updates Codex
- **THEN** the details show that it runs, and then the new version
- **AND** agents that run go on with the version they were started with

#### Scenario: CLI cannot update itself
- **WHEN** the CLI does not know how it was installed
- **THEN** the details show its message, and the old version stays in use
