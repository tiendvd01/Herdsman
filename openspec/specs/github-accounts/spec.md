# github-accounts Specification

## Purpose

Defines which GitHub account Herdsman uses for each repository, and how the user adds and removes the accounts it can use.

## Requirements

### Requirement: The account follows the repository
Unless the user picked one account for everything, the system SHALL use for each repository the signed-in account that has the most access to it. When several have the same access, it SHALL use the one that is active in GitHub CLI. Reading, notifications, "me" in lists, and every action SHALL use that account.

#### Scenario: Work and personal repositories
- **WHEN** the account work can write to acme/api and cannot open me/app, and the account me administers me/app
- **THEN** acme/api is read and changed as work, and me/app as me, without a choice by the user

#### Scenario: Public repository of the other account
- **WHEN** the account work can only read me/app, which the account me administers
- **THEN** me/app is read and changed as me

#### Scenario: One account signed in
- **WHEN** only one account is signed in
- **THEN** that account is used for every repository

#### Scenario: No account can open the repository
- **WHEN** no signed-in account can open a repository
- **THEN** its project says that GitHub access is unavailable, and the other projects still show their pull requests and issues

### Requirement: One account can be forced
Settings SHALL let the user pick one account for every repository instead of the automatic choice, and go back to the automatic choice.

#### Scenario: Account picked
- **WHEN** the user picks the account work in Settings
- **THEN** every repository is read and changed as work

#### Scenario: Back to automatic
- **WHEN** the user picks "Automatic"
- **THEN** each repository uses the account with the most access to it again

### Requirement: Settings shows what each account is used for
Settings SHALL list the accounts that are signed in to GitHub CLI, each with the repositories of the projects it is used for.

#### Scenario: Two accounts
- **WHEN** the user opens Settings → GitHub with work used for acme/api and me used for me/app
- **THEN** work is listed with acme/api, and me with me/app

### Requirement: Accounts are added with a sign-in code
The user SHALL be able to sign in to another account from Settings: the system shows a code and opens the GitHub page that asks for it. Adding an account SHALL NOT change which account the terminal and the agents use. The user SHALL be able to cancel.

#### Scenario: Account added
- **WHEN** the user enters the code on GitHub as the account me while work is the active account of GitHub CLI
- **THEN** me is listed in Settings, and work is still the active account of GitHub CLI

#### Scenario: Sign-in cancelled
- **WHEN** the user closes the dialog before entering the code
- **THEN** no account is added, and a new sign-in can start at once

#### Scenario: Sign-in failed
- **WHEN** the code expires
- **THEN** the dialog says so and offers to try again

### Requirement: Removing an account asks first
The system SHALL ask for confirmation before it removes an account, and SHALL say that the account is signed out of GitHub CLI for the terminal, the agents and other apps too.

#### Scenario: Removal confirmed
- **WHEN** the user removes the account me and confirms
- **THEN** me is signed out of GitHub CLI and no longer listed

#### Scenario: Forced account removed
- **WHEN** the user removes the account that was picked for every repository
- **THEN** the choice goes back to automatic
