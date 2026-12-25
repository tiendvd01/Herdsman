# Design

## Context

`engine` ("claude", "codex", and "echo" in development) says two things today: which agent runs, and with which account. The account is whatever the CLI finds in its environment. `sessions.engine`, `session_agents`, `meta.json`, the event log, the saved choices, the usage and the model lists are all keyed by it.

A session can already change its engine (archived change `switch-agent-in-session`): the sidecar stops, the database changes in one transaction, a new sidecar starts, compares its engine with the last one in the log, writes `agent_switched`, and puts a text record of the conversation before the next message. This works on engine names, so a change between two accounts of one engine would go unnoticed at every layer.

Facts that shape the design, checked with Claude Code 2.1.358, Agent SDK 0.3.335, Codex 0.178.0 and hc 0.1.23:

- `CLAUDE_CONFIG_DIR=~/.claude` is not the same as leaving it unset: the Keychain entry gets a suffix from a hash of the exact text, and `.claude.json` is read from inside the folder. The user would look signed out.
- A config folder of its own does not separate everything. Variables such as `ANTHROPIC_API_KEY` go before the sign-in of the folder, a Console sign-in without a key lies in `~/.config/anthropic`, and an address in a settings file, also that of a repository, replaces the one in the environment, so a token can go to a stranger.
- `CODEX_HOME` must exist. `codex update` recognises its own installation only with the default `CODEX_HOME`.
- `claude auth status --json` prints JSON also when it ends with code 1. A CLI that is killed while it refreshes a token can sign the user out.
- The SDK option `env` replaces the whole environment, and `forkSession` and `getSessionMessages` read `process.env` of the sidecar, not that option.
- `hc run` starts a program with the environment of the hc core and has no way to add to it. `hc exec -i` passes on stdin and leaves no trace of it. Neither has the `PATH` of the login shell. Arguments are public: `hc ls`, `ps` and the Process Manager show them.
- An installed Herdsman and `tauri dev` use the same data folder at the same time, so the previous version still writes to a database that this change has migrated.

## Goals / Non-Goals

**Goals:** one identity for an account that every layer uses; no account by accident, so a wrong folder, a missing secret or a missing program stops the start instead of falling back; a user who sets nothing gets the same command lines, files and rows as before; one place in the sidecar for each kind of agent.

**Non-Goals:** a plugin system for kinds; two agents at the same time in one session; continuing a native thread with another account; a change of the config folder of a provider; signing out; the pages for MCP servers and skills of a project for the folders of added accounts (they keep showing the default folder).

## Decisions

### A provider is a row, its settings are JSON

Migration 0022 adds `providers (id, engine, settings, created_at, removed_at)` with the rows `claude` and `codex`. Their ids are the engine names on purpose: a row, a log, a metadata file or a saved choice without a provider belongs to the provider with the id of its engine. So nothing has to be rewritten. Added providers get a ULID. `settings` is one JSON value, as for projects, because nothing is searched in it. "echo" has no row; it is always usable and has an empty launch.

A removed provider keeps its row with `removed_at`, its name, its colour and its folder, so that old conversations can name it. Everything else is emptied. Its name is free again. Adding a provider of the same engine with its folder brings the row back, as adding the folder of a removed project does, and its sessions go on in their own threads.

The order everywhere is the engine (Claude first), then the age, with the two from the start first. "The first that is on" means this order.

Alternatives: rows in `settings` (any page can read and write these through `settings_get` and `settings_set`); a config file (two versions of the app would write it).

### `provider_id` stands next to `engine`

`engine` stays the kind, and about 60 places that ask what an agent can do stay as they are. New is the account:

- `sessions.provider_id`, nullable, read as `COALESCE(provider_id, engine)`. A trigger sets it to NULL when an update changes `engine` and leaves `provider_id` alone. Only the previous version does that, and it runs the default account.
- `session_agents` is rebuilt with a nullable `provider_id` and a plain index instead of the primary key `(session_id, engine)`. With the old key, going from A over B to Codex fails after the agent has stopped. A unique index would refuse what the previous version writes. The new code deletes the row of a provider before it inserts one and reads the rows in the order of their age. The row of a provider from the start gets the lowest rowid, because the previous version goes on with the first row of a kind, which must be the thread of the default account.
- `meta.json` gets `provider_id`, `session_started` gets `provider_id`, `agent_switched` gets `from_provider_id` and `to_provider_id`, and the hello of the sidecar gets `provider_id`. `engine`, `from` and `to` keep their meaning. `usage_snapshot.provider` is an enum of kinds and stays: another value makes a log unreadable, also for the previous version.
- The hc label `herdsman.engine` stays the kind, because it decides which terminal belongs to a session.

Alternative: put the provider id into `engine`. Every check for a kind would then be wrong for added providers without failing.

### Every connection to an agent checks the account

`exchange_agent_hello` already compares the session. It now also compares the provider, with the engine where the hello has none. So messages, wakes and views refuse an agent of another account, which can run after a failed way back or because the previous version resumed the session. Resuming stops such an agent and starts the right one, and a switch stops it too. A check on resume alone would not help, because messages do not go through it.

### The folder of a provider never changes

An added provider gets its folder when it is added, or none, which means the default folder with its sign-in. The app expands `~`, makes the path absolute, drops a slash at the end, creates the folder with mode 0700, and from then on hands exactly this text to the CLI. The default folder and those of other providers are refused, compared by their canonical paths. The providers from the start have no folder of their own, and nothing is set for them.

If the folder could change, the threads of all sessions of the provider would be gone without an error, because a wrong folder looks like a deleted conversation. Whoever wants another folder adds another provider.

### The backend resolves an account, the sidecar only applies it

`providers.rs` turns a provider into a launch: `{ binary, args, env, unset }`. A missing secret, an unknown folder or a program that is not executable is an error, never a fallback. The variables:

- `env` holds what the user set, with secrets from the Keychain, and `CLAUDE_CONFIG_DIR` or `CODEX_HOME` when the provider has a folder.
- A provider with its own folder, or with an account variable of its own, does not inherit account variables. `unset` lists them and is applied before `env`. Claude: `ANTHROPIC_*`, `CLAUDE_CODE_OAUTH_*`, `CLAUDE_CODE_USE_*`, `CLAUDE_SECURESTORAGE_CONFIG_DIR`. Codex: `OPENAI_*`, `CODEX_ACCESS_TOKEN`, `CODEX_API_KEY`, `CODEX_SQLITE_HOME`.
- A Claude provider with its own folder also gets `ANTHROPIC_CONFIG_DIR` inside it, so that a Console sign-in elsewhere does not count, and `CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG=1`, so that its sessions go on after the user has signed in to this folder with another account, which the page announces.
- A Claude provider with its own `ANTHROPIC_AUTH_TOKEN` or `ANTHROPIC_API_KEY` also gets `CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST=1`, with which settings files cannot redirect it. `CLAUDE_CODE_OAUTH_TOKEN` is only accepted with a folder of its own, because a key helper in the shared settings goes before it.

Refused as variables: `PATH`, `HOME`, `NODE_OPTIONS`, `CLAUDE_CONFIG_DIR`, `CODEX_HOME`, `CLAUDE_SECURESTORAGE_CONFIG_DIR`, `CODEX_SQLITE_HOME`, `HC_*`, `HERDSMAN_*`. Refused as arguments of Claude: `--dangerously-skip-permissions`, which counts in every position, and `--settings`, which the SDK drops as soon as the app has settings of its own. Refused as a program of Claude: a script ending in `.js` and the like, because the SDK gives the arguments to Node then.

For a session, `binary` is the argument `--binary` and the rest goes into `provider-launch.json` in the folder of the session, written like the file for MCP servers (mode 0600) right before `hc run`. There is no file when there is nothing to pass. The sidecar deletes it before it reads it and changes `process.env` first of all, before it reads metadata, because the recovery of an edit already reads transcripts. When it cannot read the file it stops with the existing startup error. The backend removes an old file before every start, and the new one when `hc run` fails or the sidecar does not answer; the sweep at the start of the app knows its name.

The arguments apply to sessions, models, usage and threads. They stand before those of the app, so that the app wins: for Claude through the SDK option `executableArgs`, for Codex right after `app-server`.

Alternative: `hc run -- /usr/bin/env NAME=value node …`. The values would be on screen in the Process Manager.

### Secrets

A secret variable is `{ name, secret: <random id> }` in the settings, and the value is in the Keychain under `provider/<random id>` of the existing service. The id is random because the ids `claude` and `codex` are the same in every data folder. A new value gets a new id, and the old entry goes when the row is saved.

A secret is read once and kept in memory while the app runs, because the usage is asked every 30 seconds and macOS may ask the user each time. When the user refuses, the refusal is kept too, and only a start, a refresh or a change asks again. The launch of a session is resolved before the lifecycle lock, so a dialog of macOS holds back no other session.

### Every question to a provider goes through one probe

`sidecar/src/probe.mjs <engine> <action> [argument]` gets the launch and the `PATH` of the app as JSON on stdin, applies them as a session does, and prints one JSON value. It replaces `account-usage.mjs`, `model-catalog.mjs` and the command line of `codex.mjs`. The backend starts it with `hc exec -i`. So the page, the model lists and the usage see the same environment as the sessions. The price: usage and Claude models need a running hc, without which no session runs either.

Actions: `status`, `models`, `usage`, `running` (Claude), `threads` and `thread <id>` (Codex), `update`, and `login <file>`, which reads the launch from a private file, because it runs in a terminal.

### The sidecar knows kinds through one interface

```
sidecar/src/
  index.mjs            one session: log, queue, requests, commands. Names no kind.
  launch.mjs           reads and deletes a private launch file, applies a launch to process.env
  probe.mjs            one question to a provider
  providers/
    index.mjs          the table of kinds: label, command pattern, load()
    user-question.mjs
    claude/  index.mjs engine.mjs rewind.mjs probes.mjs activity.mjs shell.mjs
    codex/   index.mjs engine.mjs rewind.mjs probes.mjs activity.mjs skills.mjs connection.mjs
    echo/    index.mjs
```

`providers/index.mjs` imports no SDK, because `handoff.mjs` needs names and patterns. `loadProvider(engine)` imports one module and fails for an unknown kind; today an unknown name runs Claude. A module exports:

- `modes` and `efforts` (missing: any text)
- `delivery`, which says when a message with an id counts as sent (from the queue, an edit or `prompt_with_reasoning`): `direct` (Echo: at once), `confirmed` (Claude: when the stream names it) or `deferred` (Codex: when the turn starts, and it is asked once more right before). A plain `prompt` and text from the terminal go out directly for every kind.
- `turnIdField`: `agent_turn_id` or `codex_turn_id`
- `createReplay({ meta })` with `add(event)` and `result()`: what the engine needs from its own parts of the log
- `createEngine(ctx)`: as today. A method that is missing means that the agent cannot do it. `checkReasoning` without a model uses the one that the engine runs with.
- `createRewind(session)`: the journal of an edit, with `recoverBefore()`, `recoverAfter(engine)`, `start(…)` and `undo()`. The two journals keep their order of steps and their stored keys, because a session may have stopped in the middle of one before the update.
- `probes`

Constraints for the move: the module is loaded before anything else, because engine callbacks use variables that are declared later in `index.mjs` and an `await` in between would let them run too early; `herdsman-mcp.mjs`, `runtime-contract.mjs` and `.json` keep their paths, because running agents and the web view load them; `claude_prompt_with_effort` and `prompt_with_reasoning` keep their names, because the app also talks to sidecars from before the update.

Alternatives: classes with inheritance (the engines share almost nothing but their interface); moving the queue and the attachments out of `index.mjs` too (not about providers).

### A switch compares accounts and maps by kind

`session_switch_agent` takes a provider id. Compared with today:

1. "Same agent" compares provider ids. Before the locks, the launch of the new provider is resolved and its sign-in is checked, for both kinds, without the newest version from the registry. Nothing has stopped yet when one of them fails. The launch of the current provider is resolved there too when its agent runs, because a failed switch starts it again under the lock.
2. The earlier thread is looked for with the provider that the session goes to, in its folder. Between two accounts it is the record that moves, never the transcript: Claude Code refuses to go on with the session of another account in recent versions, and Codex encrypts its reasoning for one account.
3. The mode is only mapped when the kind changes. Within a kind the effort goes along, and the check whether the model has it stays.
4. `follow_switch`, `prepare` and the check in the sidecar compare provider ids. `follow_switch` says whether the provider changed, and MCP servers and skills are chosen again then, with the folder of the new provider, also on the way back. The folder of the session notes in `skills-provider` for which Claude provider they were chosen, so that a start of another provider that failed leaves no choice behind. `engine_since_seq` keeps out what the earlier account said about itself, as before.

New is the switch of a session whose agent has ended:

5. Its folder is brought back first, as when it is resumed, and `follow_switch` runs for the provider in the database, because the app may have ended in the middle of an earlier switch. The thread is taken from `meta.json` only when that names the provider that leaves.
6. While `meta.json` holds an unfinished edit, the switch is refused with the advice to resume once, unless the provider was removed.
7. A conversation from History and a fork have neither an engine in `meta.json` nor an agent in the log until they run. `follow_switch` therefore recognises metadata without a provider by its thread, and notes the provider that left as `previous` in the new metadata. The sidecar writes `agent_switched` from that note when the log names no agent.
8. After the start the session is listed and its view opened again, as after a resume. Messages in the queue wait for the user, as after a restart, and lose their effort when the kind changes. The queue notes the kind that saved it, which decides this.
9. When the new agent does not start, the database, `meta.json` and the queue are put back and the session stays ended. An agent of a removed provider is not started again. The window leaves out a last switch line whose provider is not the one of the session.

The record names agents by their kind. The text is compared with the stored transcript when a message is edited, so a renamed account must not change it, and the name of an account is nobody's business but the user's.

### Off, removed, signed out

`providers::usable(id)` is the one check for `session_create`, `session_switch_agent`, workers and the worktree tool. Existing sessions do not go through it, so they go on when their provider is off. Starting an agent for a removed provider is refused, also on resume and before a live agent is stopped, because its secrets are gone and a fallback would use another account. The picker leads out of this, also for a worker whose agent has ended.

The app remembers which provider the last check found signed out. `session_create` checks such a one again before it makes a folder, and refuses when nobody has signed in since. Others start without a check, so a normal start does not get slower.

### Claude outside of sessions, and workers

- `providers::for_task(engine, preferred)` gives `preferred` when it has that engine and is on, else the first one that is on. Branch names prefer the provider of the new session, notes have no preference, a worker prefers that of its coordinator and gets it handed over at the start, like the permission mode.
- Notes and branch names run the CLI directly, with the variables of the launch and without the arguments, which are meant for sessions. Notes thereby find the CLI that the app downloaded.
- `reserve()` stays before the check of the provider, so a repeated request gets its worker.

### History reads each folder once

The folders of all Claude providers that are on, without duplicates, are read in one pass over their files, so the order and the limit of 50 stay global. A hit belongs to the provider of its session, else to the first provider with that folder. When two folders hold the same conversation, the newer file counts. Codex is asked once for each provider, by one query each, so a slow or signed out account does not hold back the others. Which conversations run now is asked for each folder that exists. Conversations are still matched with sessions by kind and native id, which are unique.

### State, sign-in and update

- `status` runs the CLI for its version and its account and asks the npm registry for the newest version, all at once. The registry gets 5 s and may fail; Claude is compared with the tag `stable`, which every kind of installation can reach. The probe has 35 s, and nothing ends the CLI earlier.
- Signing in runs `claude auth login` or `codex login` in a floating terminal of hc, shown in a dialog. The CLIs open the browser themselves and may ask for a code, which a terminal covers without code for each of them. While the dialog is open the state is checked every 3 s, and the dialog closes when the account is there. It is only offered where the provider has a sign-in of its own: for the two from the start and with a folder. The file with the settings of the sign-in is deleted by the probe when it reads it, and by the backend 30 s after the terminal started, in case the terminal ended first. When the account before the sign-in is not known, the dialog waits for the CLI to end.
- Updating runs `<program> update` with the variables of the user but without the folder of the provider. The CLI knows how it was installed. Programs below `runtimes/` in the data folder are pinned by the app and offer no update.

### The window keeps the providers in a small store

`useProviderStore` (zustand) holds the list, starts with the two providers that always exist, and is filled at the start and on `providers:changed`. Marks and names are needed in many small components and outside of React, and tests render these without a query client. Lines such as "Switched from Claude to Personal" are made from the ids when they are shown or searched, so they follow a new name.

Texts that speak of the agent ("Message Claude…", the author of an answer) keep the name of the kind, because quotes carry them into messages. The mark of a provider is the logo with a dot in one of the six project colours and an ink outline.

Hidden, favourite, ordered and own models are applied in the window by one function on both model lists. A sidecar from before the update does not know them.

`NewSession.provider` is empty only while the chat is empty. The first message or choice stores the provider that is shown, so turning it off later cannot send a draft to another company.

The page puts the list next to the details from a container width of 40rem and above them below that, in the one scroll area that Settings has.

## Contracts

Tauri commands. `Provider` is `{ id, engine, name, color, enabled, removed, binary, home, args, env, usage, models }`; `name` is never empty; `color` is 1 to 6 or null; `args` is `string[]`; `env` is `[{ name, value, secret }]` with `secret: boolean` and `value: null` for a secret; `models` is `{ hidden: string[], favorites: string[], order: string[], custom: string[] }`.

| Command | Arguments | Result |
| --- | --- | --- |
| `provider_list` | | `Provider[]`, also removed ones, in the order above |
| `provider_add` | `engine, name, color, home` | `Provider` |
| `provider_change` | `id, change`: any of `name, color, enabled, binary, args, env, usage, models` | `Provider` |
| `provider_remove` | `id` | |
| `provider_status` | `id` | `{ binary, managed, home, version, newest, signed_in: bool\|null, account, plan, method: "subscription"\|"api_key"\|"other"\|null, problem }` |
| `provider_sign_in` | `id` | terminal, to attach and stop as a floating one |
| `provider_update` | `id` | what the CLI said, as text |
| `model_catalog` | `projectId\|null, provider` | as before |
| `account_usage` | `provider` | as before |
| `session_create` | `provider` in place of `engine` | `Session` |
| `session_switch_agent` | `id, provider, model` | `Session` |
| `claude_open`, `codex_history_open` | plus `provider` | `Session` |
| `history_codex` | plus `provider` | as before |

`Session`, `OrchestrationWorker` (null until its session exists), `ClaudeHit` and each entry of `earlier_threads` get `provider_id`. Every change of a provider emits `providers:changed`. In `change.env`, a secret without a value keeps the stored one when the stored variable of that name is secret, and a name that is left out is deleted with its secret.

Error codes: `provider_unknown`, `provider_off`, `provider_removed`, `provider_signed_out`, `provider_program`, `provider_secret`, `provider_failed` (a probe), `provider_other` (the agent that runs has another account), `invalid_provider`, `edit_unfinished`.

Saved choices keep their keys with the provider id in front: `<provider_id>_model_preference`, `_permission_mode_preference`, `_reasoning_effort_preference`.

Sidecar: `--engine <kind> --provider-id <id> --binary <path> --provider-file <path>`, without `--claude-binary` and `--codex-binary`. `--provider-id` defaults to the engine. The file holds `{ args, env, unset }`; stdin of the probe and the file of `login` hold `{ path, binary, args, env, unset }`. A name in `unset` that ends in `*` is a prefix. Answers of the probe: `status` gives `{ version, newest, signed_in, account, plan, method, problem }`; `models`, `usage`, `threads` and `thread` what their predecessors gave; `running` the array of `claude agents --json`; `update` gives `{ ok, output }`. A failure prints its reason as the last line on stderr and ends with code 1.

`meta.json`: `provider_id`, and `previous: { engine, provider_id }` after a switch.

## Risks / Trade-offs

- [The previous version opens a session of an added account] → It starts it with the default account, where the thread is not found. It cannot be told about providers. Rows that it writes stay right, and this version refuses to talk to such an agent.
- [The previous version undoes a failed switch of a session of an added account] → `meta.json` still names that account while the database names the default one, and Resume refuses with the advice to pick a model of that provider, which goes on with its thread.
- [A Claude provider has only an address of its own, or only a folder] → A settings file, also that of a repository, can still send its requests to another address. `CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST` would also make the CLI leave out the sign-in of the folder, so it is only set with a key or token of the provider.
- [The previous version runs at the same time and answers the tools of agents, because the first app that starts owns their socket] → It starts workers with the default account. As with every new field of these tools today.
- [An agent, a hook or an MCP server can read and print the variables of its provider] → The app does not store or show a secret itself, but it cannot keep it from the program that needs it. Claude Code could hide variables from commands, but then a `claude` that an agent starts would use the default account.
- [Launch arguments of Claude use an SDK option that is documented for the JavaScript runtime only] → A contract test holds the order, and the SDK version is pinned.
- [Usage starts one more CLI every 30 seconds for each provider] → The switch for reading the usage stops it.
- [macOS asks for the Keychain after an update of an unsigned app] → As for MCP servers today, once for each secret and run of the app.
- [The environment of the hc core can name another default folder than that of the app] → As today: History, titles and notes use the one of the app, sessions the one of hc. The page shows the folder that sessions use.
- [Moving the engines breaks behaviour that no test covers] → The contract tests run before and after each step, and the branches move one at a time.
- [Another kind needs more than a module] → The checks in `sessions` and `worker_dispatches`, `Runtime` in the backend, and the names, marks and modes in the window. The design does not hide this.

## Migration Plan

The migration adds a table, a column and a trigger and rebuilds `session_agents`, which no other table refers to. It runs in one transaction. Agents that run during the update keep their sidecar and take part in everything but a switch, for which sidecars from before `shutdown_if_idle` ask for a restart as today. Going back to the previous version works on the migrated database, with the limits named above.
