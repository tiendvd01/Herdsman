# Design

## Context

`engine` ("claude", "codex", and "echo" in development) says two things today: which agent runs, and with which account. The account is whatever the CLI finds in its environment. `sessions.engine`, `session_agents`, `meta.json`, the event log, the saved choices, the usage and the model lists are all keyed by it.

A session can already change its engine (archived change `switch-agent-in-session`): the sidecar stops, the database changes in one transaction, a new sidecar starts, compares its engine with the last one in the log, writes `agent_switched`, and puts a text record of the conversation before the next message. This works on engine names, so a change between two accounts of one engine would go unnoticed at every layer.

Facts about the CLIs that shape the design, checked with Claude Code 2.1.358, Agent SDK 0.3.335, Codex 0.178.0 and hc 0.1.23:

- `CLAUDE_CONFIG_DIR=~/.claude` is not the same as leaving it unset: the Keychain entry gets a suffix from a hash of the exact text, and `.claude.json` is read from inside the folder. The user would look signed out.
- `CODEX_HOME` must exist. `codex update` recognises its own installation only with the default `CODEX_HOME`.
- `claude auth status --json` prints JSON also when it ends with code 1. A version that is killed while it refreshes a token can sign the user out.
- The SDK option `env` replaces the whole environment, and `forkSession` and `getSessionMessages` read `process.env` of the sidecar, not that option.
- `hc run` starts a program with the environment of the hc core and has no way to add to it. `hc exec -i` passes on stdin. Arguments are public: `hc ls`, `ps` and the Process Manager show them.
- An installed Herdsman and `tauri dev` use the same data folder at the same time, so the previous version still writes to a database that this change has migrated.

## Goals / Non-Goals

**Goals:** one identity for an account that every layer uses; no account by accident, so a wrong folder, a missing secret or a missing program stops the start instead of falling back; a user who sets nothing gets the same command lines, files and rows as before; one place in the sidecar for each kind of agent.

**Non-Goals:** a plugin system for kinds; two agents at the same time in one session; continuing a native thread with another account; a change of the config folder of a provider; the page for MCP servers and skills of a project for the folders of added accounts (it keeps showing the default folder).

## Decisions

### A provider is a row, its settings are JSON

Migration 0022 adds `providers (id, engine, settings, created_at, removed_at)` with the rows `claude` and `codex`. Their ids are the engine names on purpose: a row, a log, a metadata file or a saved choice without a provider belongs to the provider with the id of its engine. So nothing has to be rewritten. Added providers get a ULID. `settings` is one JSON value, as for projects, because nothing is searched in it.

A removed provider keeps its row with `removed_at`, so that names in old conversations and the settings of agents that still run stay known. Its settings are emptied except for the name, the colour and the folder.

Alternatives: rows in `settings` (any page can read and write these through `settings_get` and `settings_set`); a config file (two versions of the app would write it).

### `provider_id` stands next to `engine`

`engine` stays the kind, and about 60 places that ask what an agent can do stay as they are. New is the account:

- `sessions.provider_id` and `worker_dispatches.provider_id`, both nullable. They are read as the provider only when it has the same engine, else as `engine`. The previous version changes `engine` without knowing the other column, and this rule keeps its rows right.
- `session_agents` is rebuilt with `provider_id` and a unique index on `(session_id, COALESCE(provider_id, engine))` instead of the primary key `(session_id, engine)`. With the old key, going from A over B to Codex fails after the agent has stopped. The index also accepts what the previous version writes.
- `meta.json` gets `provider_id`. `session_started` gets `provider_id`, `agent_switched` gets `from_provider_id` and `to_provider_id`. `engine`, `from` and `to` keep their meaning. `usage_snapshot.provider` is an enum of kinds and stays: another value makes a log unreadable, also for the previous version.
- The hc label `herdsman.provider`. `herdsman.engine` stays, because it decides which terminal belongs to a session.

Alternative: put the provider id into `engine`. Every check for a kind would then be wrong for added providers without failing.

### The folder of a provider never changes

An added provider gets its folder when it is added, or none, which means the default folder with its sign-in. The app expands `~`, makes the path absolute, drops a slash at the end, creates the folder with mode 0700, and from then on hands exactly this text to the CLI. The default folder and those of other providers are refused, compared by their canonical paths. The providers from the start have no folder of their own, and nothing is set for them.

If the folder could change, the threads of all sessions of the provider would be gone without an error, because a wrong folder looks like a deleted conversation. Whoever wants another folder adds another provider.

### The backend resolves an account, the sidecar only applies it

`providers.rs` turns a provider into a launch: `{ binary, args, env, unset }`. `env` holds the variables of the user with secrets from the Keychain, and `CLAUDE_CONFIG_DIR` or `CODEX_HOME` when the provider has a folder. `unset` names variables that would choose another account, and is only filled for a provider with its own folder. A missing secret, an unknown folder or a program that is not executable is an error, never a fallback.

For a session, `binary` is the argument `--binary` and the rest goes into `provider-launch.json` in the folder of the session, written like the file for MCP servers (mode 0600) right before `hc run`, deleted by the sidecar before it reads it, deleted by the backend when `hc run` fails, and swept at the start of the app. There is no file when there is nothing to pass. The sidecar changes `process.env` first of all, before it reads metadata, because the recovery of an edit already reads transcripts. When it cannot read the file it stops with the existing startup error.

Alternative: `hc run -- /usr/bin/env NAME=value node …`. The values would be on screen in the Process Manager.

### Every question to a provider goes through one probe

`sidecar/src/probe.mjs <engine> <action> [argument]` gets the launch as JSON on stdin, applies it as a session does, and prints one JSON value. It replaces `account-usage.mjs`, `model-catalog.mjs` and the command line of `codex.mjs`. The backend always starts it with `hc exec -i`, as it already does for Codex. So the page, the model lists and the usage see the same environment as the sessions, which today is only true for Codex. The price: usage and Claude models need a running hc, without which no session runs either.

Actions: `status`, `models`, `usage`, `threads` and `thread <id>` (Codex only; the backend reads transcripts of Claude itself).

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
- `delivery`: `direct` (Echo), `confirmed` (Claude: a queued message counts when the stream names it) or `deferred` (Codex: every message counts when the turn starts). This replaces the comparisons in the queue.
- `turnIdField`: `agent_turn_id` or `codex_turn_id`
- `createReplay({ resumed })` with `add(event)` and `result()`: what the engine needs from its own parts of the log
- `createEngine(ctx)`: as today. A method that is missing means that the agent cannot do it.
- `createRewind(session)`: the journal of an edit, with `recoverBefore()`, `recoverAfter(engine)`, `start(…)` and `undo()`. The two journals keep their order of steps and their stored keys, because a session may have stopped in the middle of one before the update.
- `probes`

Constraints for the move: the module is loaded before anything else, because engine callbacks use variables that are declared later in `index.mjs` and an `await` in between would let them run too early; `herdsman-mcp.mjs`, `runtime-contract.mjs` and `.json` keep their paths, because running agents and the web view load them; `claude_prompt_with_effort` and `prompt_with_reasoning` keep their names, because the app also talks to sidecars from before the update.

Alternatives: classes with inheritance (the engines share almost nothing but their interface); moving the queue and the attachments out of `index.mjs` too (not about providers).

### A switch compares accounts and maps by kind

`session_switch_agent` takes a provider id. Compared with today:

1. "Same agent" compares provider ids. A Claude provider that is known to be signed out is refused before anything stops (`claude auth status`, 0.3 s, before the locks). Codex checks its sign-in at the start anyway, and a failed start is undone.
2. A session whose agent has ended skips the shutdown. Its folder is brought back first, as when it is resumed. When the new agent does not start, the database is put back and the session stays ended.
3. The earlier thread is looked for with the provider that the session goes to, in its folder. For Claude to Claude it is the record that moves, never the transcript: Claude Code refuses to go on with the session of another account in recent versions, and Codex encrypts its reasoning for one account.
4. The mode is only mapped when the kind changes. Within a kind the effort goes along, and the check whether the model has it stays.
5. `follow_switch`, `prepare` and the check in the sidecar compare provider ids. `engine_since_seq` keeps out what the earlier account said about itself, as before.

The record names agents by their kind. The text is compared with the stored transcript when a message is edited, so a renamed account must not change it, and the name of an account is nobody's business but the user's.

`resume_session` adopts a live agent only when its label names the provider of the session. After a failed way back an agent of the other account may still run, and the next message would go to it.

### Off, removed, signed out

`providers::usable(id)` is the one check for `session_create`, `session_switch_agent`, workers and the worktree tool. Existing sessions do not go through it, so they go on when their provider is off. Starting an agent for a removed provider is refused, also on resume, because its secrets are gone and a fallback would use another account. The picker of an ended session leads out of this.

### Claude outside of sessions, workers, MCP and skills

- `providers::for_task(engine, preferred)` gives `preferred` when it has that engine and is on, else the first one that is on. Branch names prefer the provider of the new session, notes have no preference, a worker prefers that of its coordinator. The provider of a worker is stored with its request, so a restart does not choose again.
- Notes and branch names run the CLI directly. A helper prepares the command with the launch of the provider. Notes thereby find the CLI that the app downloaded.
- MCP servers and skills are chosen for a session with the folder of its provider. A new selection without servers now deletes the older file, which a switch between accounts would otherwise bring back.

### History reads each folder once

The folders of all Claude providers that are on, without duplicates, are read in one pass over their files, so the order and the limit of 50 stay global. A hit belongs to the provider of its session, else to the first provider with that folder. When two folders hold the same conversation, the newer file counts. Codex is asked once for each provider, by one query each, so a slow or signed out account does not hold back the others. Conversations are still matched with sessions by kind and native id, which are unique.

### State, sign-in and update

- `status` runs the CLI for its version and its account and asks the npm registry for the newest version, all at once. The registry gets 5 s and may fail. The timeout of the whole probe is 35 s, and nothing ends the CLI earlier.
- Signing in runs `claude auth login` or `codex login` in a floating terminal of hc, shown in a dialog. The command line only holds `PATH`, the folder and the names of variables to leave out. The CLIs open the browser themselves and may ask for a code, which a terminal covers without code for each of them.
- Updating runs `<program> update` as a child of the app with the environment of the app, without the folder of the provider. The CLI knows how it was installed. Programs below `runtimes/` in the data folder are pinned by the app and offer no update.

### The window keeps the providers in a small store

`useProviderStore` (zustand) holds the list, starts with the two providers that always exist, and is filled at the start and on `providers:changed`. Marks and names are needed in many small components and outside of React, and tests render these without a query client. Lines such as "Switched from Claude to Personal" are made from the ids when they are shown or searched, so they follow a new name.

Hidden, favourite, ordered and own models are applied in the window by one function on both model lists. A sidecar from before the update does not know them.

`NewSession.provider` is empty for "the first that is on", so turning Claude off needs no change of stored state.

## Contracts

Tauri commands. `Provider` is `{ id, engine, name, color, enabled, removed, binary, home, args, env, usage, models }`; `name` is never empty; `color` is 1 to 6 (the colours of the project tiles) or null; `env` is `[{ name, value, secret }]` with `value: null` for a secret; `models` is `{ hidden: string[], favorites: string[], order: string[], custom: string[] }`.

| Command | Arguments | Result |
| --- | --- | --- |
| `provider_list` | | `Provider[]`, also removed ones, Claude first |
| `provider_add` | `engine, name, color, home` | `Provider` |
| `provider_change` | `id, change`: any of `name, color, enabled, binary, args, env, usage, models` | `Provider` |
| `provider_remove` | `id` | |
| `provider_status` | `id` | `{ binary, version, newest, managed, signed_in: bool\|null, account, plan, method: "subscription"\|"api_key"\|"other"\|null, home, problem }` |
| `provider_sign_in` | `id` | terminal, to attach and stop as a floating one |
| `provider_update` | `id` | what the CLI said |
| `model_catalog` | `projectId\|null, provider` | as before |
| `account_usage` | `provider` | as before |
| `session_create` | `provider` in place of `engine` | `Session` |
| `session_switch_agent` | `id, provider, model` | `Session` |
| `claude_open`, `codex_history_open` | plus `provider` | `Session` |
| `history_codex` | plus `provider` | as before |

`Session`, `OrchestrationWorker`, `ClaudeHit` and each entry of `earlier_threads` get `provider_id`. Every change of a provider emits `providers:changed`. In `change.env`, a secret without a value keeps the stored one, and a name that is left out is deleted with its secret.

Error codes: `provider_unknown`, `provider_off`, `provider_removed`, `provider_signed_out`, `provider_program`, `provider_secret`, `invalid_provider`.

Saved choices keep their keys with the provider id in front: `<provider_id>_model_preference`, `_permission_mode_preference`, `_reasoning_effort_preference`.

Sidecar: `--engine <kind> --provider-id <id> --binary <path> --provider-file <path>`. `--provider-id` defaults to the engine. The file and the stdin of the probe hold `{ binary?, args, env, unset }`.

## Risks / Trade-offs

- [The previous version opens a session of an added account] → It starts it with the default account, where the thread is not found. It cannot be told about providers. Rows that it writes stay valid.
- [Launch arguments of Claude use an SDK option that is documented for the JavaScript runtime only] → With a program they stand before the arguments of the SDK, so those win. A contract test holds this, and the SDK version is pinned.
- [Usage starts one more CLI every 30 seconds for each provider] → The switch for reading the usage stops it.
- [macOS asks again for the Keychain after an update of an unsigned app] → As for MCP servers today. The start waits, and says which value is missing when it is refused.
- [A program that an agent starts through `hc run` runs with the default account] → As today. The variables of a provider reach what the agent starts itself.
- [`usage`, `status` and `models` of Claude now use the environment of hc] → When it differs from that of the app, they now show what sessions use.
- [Moving the engines breaks behaviour that no test covers] → The contract tests run before and after each step, and the branches move one at a time.
- [Another kind needs more than a module] → The checks in `sessions` and `worker_dispatches`, `Runtime` in the backend, and the names, marks and modes in the window. The design does not hide this.

## Migration Plan

The migration adds a table and two columns and rebuilds `session_agents`, which no other table refers to. It runs in one transaction. Agents that run during the update keep their sidecar and take part in everything but a switch, for which sidecars from before `shutdown_if_idle` ask for a restart as today. Going back to the previous version works on the migrated database, with the limit named above.
