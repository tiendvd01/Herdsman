# provider-accounts Specification

## Purpose

Defines which accounts of Claude and Codex the app can use, how the user adds, sets up, turns off and removes them, and how agents run with their settings.

## Requirements

### Requirement: Claude and Codex are there from the start
The app SHALL have one provider for Claude and one for Codex from the start. As long as the user sets nothing for them, they SHALL use the program, the sign-in and the settings that Claude Code and Codex have on this Mac, as before. They SHALL NOT offer to be removed.

#### Scenario: Update from an earlier version
- **WHEN** the user starts the app for the first time after the update
- **THEN** every session, draft and saved choice is as before and belongs to one of these two providers

#### Scenario: Agent runs during the update
- **WHEN** an agent was started by the version before and still runs
- **THEN** the user can go on with its session without a restart

#### Scenario: Nothing set up
- **WHEN** the user has not changed any provider and sends a message to Claude
- **THEN** Claude runs with the account that `claude` uses in a terminal

### Requirement: The settings show every provider
The settings SHALL have a page "Providers" that lists each provider with its name, the mark of its agent, its version, its state and a switch, and shows the details of the selected one. The page SHALL be usable in the smallest window.

#### Scenario: Open the page
- **WHEN** the user opens Settings and chooses "Providers"
- **THEN** the page lists Claude and Codex, and shows the details of the first one

#### Scenario: Select another provider
- **WHEN** the user selects Codex in the list
- **THEN** the details of Codex are on view, and its switch does not change

#### Scenario: Smallest window
- **WHEN** the window is as small as it can be
- **THEN** the list and the details are both readable, one below the other if need be

### Requirement: The user adds a provider
The user SHALL be able to add more providers of Claude and of Codex. A provider SHALL get a name that no other one in the list has, a colour, and a config folder for its sign-in, its settings and its conversations. The app SHALL suggest a colour and a folder, and create the folder when it does not exist. It SHALL say that the instructions, skills, MCP servers and permissions of the default folder do not apply in a folder of its own.

#### Scenario: Second account
- **WHEN** the user adds a Claude provider "Personal" with the suggested folder
- **THEN** the folder exists, "Personal" is selected in the list, and it is not signed in
- **AND** the sign-in of Claude did not change

#### Scenario: Folder that is in use already
- **WHEN** the user enters a folder in which Claude Code is signed in
- **THEN** the provider uses that sign-in and lists the conversations of that folder

#### Scenario: Share the folder of the CLI
- **WHEN** the user leaves the folder empty
- **THEN** the provider uses the sign-in, the settings and the conversations that the CLI has by default

#### Scenario: Name is taken
- **WHEN** the user enters the name of another provider
- **THEN** the app says so and does not add the provider

#### Scenario: Folder belongs to another provider
- **WHEN** the user enters the default folder of the CLI or that of another provider in the list
- **THEN** the app says to whom it belongs and does not add the provider

#### Scenario: Folder of a removed provider
- **WHEN** the user has removed "Personal" and adds a provider of the same agent with its folder
- **THEN** the sessions of "Personal" belong to the new provider and go on in their own threads

### Requirement: A provider keeps its config folder
The details SHALL show the config folder of a provider. The app MUST NOT let the user change it after the provider was added, because its sign-in and its conversations are stored there.

#### Scenario: Look for the folder
- **WHEN** the user opens the details of an added provider
- **THEN** they show the folder, and say that it stays

### Requirement: A provider has a name and a colour
The user SHALL be able to rename each provider and to give it one of a few colours. Wherever the app shows an agent for which there is more than one provider, it SHALL say which provider it is, by its name, and by its colour when it has one.

#### Scenario: Rename
- **WHEN** the user renames "Claude" to "Work"
- **THEN** the picker, the sessions, the status bar and earlier switches in conversations say "Work"

#### Scenario: Two accounts of one agent
- **WHEN** one session runs with "Claude" and another with "Personal", which is violet
- **THEN** the row of the second one has a violet mark, and its tooltip says "Personal"

#### Scenario: Name in a conversation
- **WHEN** the user quotes an answer from a session of "Personal"
- **THEN** the message to the agent names the author "Claude", and not "Personal"

### Requirement: A provider can be turned off
The user SHALL be able to turn each provider off and on. The app SHALL NOT offer a provider that is off for new sessions, for a switch or for workers, and SHALL NOT read its usage or list its conversations. Sessions that already use it SHALL go on.

#### Scenario: Codex turned off
- **WHEN** the user turns Codex off and starts a new session
- **THEN** the picker does not offer Codex

#### Scenario: Session of a provider that is off
- **WHEN** the user sends a message in a session whose provider is off
- **THEN** its agent answers

#### Scenario: Every provider is off
- **WHEN** no provider is on and the user opens a new session chat
- **THEN** the chat says that a provider has to be turned on, and nothing can be sent

### Requirement: An added provider can be removed
The user SHALL be able to remove a provider that they added. The confirmation SHALL say that its folder stays, with the account signed in, and that its sessions can only go on with another provider. Removing SHALL delete its settings and secret values, and MUST NOT delete its config folder or any session. An agent that runs with it SHALL go on until it ends.

#### Scenario: Remove a provider
- **WHEN** the user removes "Personal" and confirms
- **THEN** it is no longer in the list, in the picker or in the status bar
- **AND** its config folder is still there

#### Scenario: Session of a removed provider
- **WHEN** the agent of a session has ended and its provider was removed
- **THEN** the session still shows its conversation and the name of the provider
- **AND** the app says that it can go on with another provider

### Requirement: A provider can have its own program and arguments
The user SHALL be able to set the path of the CLI and additional arguments for the agents of each provider. The app SHALL then run this program and no other one. The arguments MUST NOT override what the app sets itself, such as the permission mode. An argument that would do so in every position SHALL be refused with a reason.

#### Scenario: Own path
- **WHEN** the user sets the path of another installation of Codex
- **THEN** the next session of that provider runs it, and its version is on the page

#### Scenario: No program at the path
- **WHEN** there is no program at the path and the user starts a session
- **THEN** the session does not start, and the app names the path

#### Scenario: Argument that the app sets too
- **WHEN** the arguments ask for a permission mode and the session is in another one
- **THEN** the agent runs in the mode of the session

#### Scenario: Argument that turns off all questions
- **WHEN** the user enters `--dangerously-skip-permissions` for a Claude provider
- **THEN** the app refuses it and says that Bypass is chosen in a session

#### Scenario: Argument that the CLI does not know
- **WHEN** the CLI refuses an argument
- **THEN** the app shows what the CLI said

### Requirement: A provider can have environment variables
The user SHALL be able to set environment variables for each provider. They SHALL apply to its agents and to everything else that the app runs for it. Names that the app needs itself SHALL be refused with a reason.

#### Scenario: Endpoint of another company
- **WHEN** the user sets the address and the token of a compatible endpoint for a Claude provider
- **THEN** the sessions of this provider use the endpoint, and those of other providers do not

#### Scenario: Name that is refused
- **WHEN** the user enters `CODEX_HOME` or `PATH` as a name
- **THEN** the app refuses it and says why

#### Scenario: Agent already runs
- **WHEN** the user changes the variables while an agent of the provider runs
- **THEN** the page says that the change applies when an agent starts

### Requirement: Secret values stay secret
A variable SHALL be secret unless the user says otherwise. The app SHALL store the value of a secret variable in the Keychain only. After it was saved, the page MUST NOT show it, and the app MUST NOT write it to the database, to a log or to the arguments of a command.

#### Scenario: Saved secret
- **WHEN** the user opens the details of a provider with a secret variable
- **THEN** the name is shown, and in place of the value the page says that it is saved

#### Scenario: Other setting changed
- **WHEN** the user changes the path and leaves the secret alone
- **THEN** the secret stays as it was

#### Scenario: Secret renamed or made plain
- **WHEN** the user renames a saved secret or makes it a plain variable
- **THEN** the app asks for the value again

#### Scenario: Secret is missing
- **WHEN** the Keychain does not give the value when an agent is about to start
- **THEN** the agent does not start, and the app names the variable

### Requirement: No other account takes the place of a provider's own one
A provider with its own config folder SHALL only use the sign-in of that folder. A provider with a key or token of its own SHALL only use these, and an address from a settings file MUST NOT apply to it. A key, token, profile or address from the environment of the Mac MUST NOT apply to a provider with its own folder or account variables.

#### Scenario: Key in the environment
- **WHEN** the environment holds an API key and "Personal" is signed in with a subscription
- **THEN** the sessions of "Personal" use the subscription

#### Scenario: Nobody is signed in
- **WHEN** nobody is signed in to the folder of "Personal" and this Mac has a sign-in to the Claude Console
- **THEN** "Personal" is signed out

#### Scenario: Address in a settings file
- **WHEN** a provider has its own address and token, and the settings file of a repository names another address
- **THEN** the token only goes to the address of the provider

### Requirement: Claude outside of sessions runs with a provider that is on
Where the app asks Claude for something without a session, such as an addition to a note or the name of a branch, it SHALL use a Claude provider that is on, with all its settings. The name of a branch SHALL come from the provider of the new session when that is a Claude provider.

#### Scenario: Only the added account is on
- **WHEN** Claude is off, "Personal" is on, and the user asks for an addition to a note
- **THEN** "Personal" writes it

#### Scenario: No Claude provider is on
- **WHEN** every Claude provider is off and the user starts a Codex session in a new worktree
- **THEN** the app names the branch after the words of the message, and says that no Claude provider is on
