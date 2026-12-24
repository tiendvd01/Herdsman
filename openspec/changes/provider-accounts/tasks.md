# Tasks

## 1. Sidecar: one module for each kind

- [ ] 1.1 Move `engines/` to `providers/` with one folder for each kind and the table of kinds that loads no SDK; `handoff.mjs`, `index.mjs` and `screen.mjs` take label and command pattern from it, and an unknown kind ends the start with a message; verify that all sidecar contract tests pass with only their import paths changed, and with a new test for the unknown kind
- [ ] 1.2 Replace the comparisons of the engine in `index.mjs` by `modes`, `efforts`, `delivery`, `turnIdField` and the replay of a module; verify with the contract tests for queue, effort, modes, restart and switch
- [ ] 1.3 Move the two journals of an edit into the modules with their order of steps and their stored keys; verify with the rewind tests of both agents and a new test that recovers an edit from metadata as the version before wrote it
- [ ] 1.4 Verify with `rg` that `index.mjs` names a kind only in commands and stored names that must stay

## 2. Sidecar: accounts

- [ ] 2.1 Read `--provider-id`, `--binary` and `--provider-file`, apply the launch to `process.env` before the metadata is read, put the arguments of the user where those of the app win, and stop when the file is unusable; verify with contract tests for a variable, an unset variable, the deleted file, a file that others can read, and arguments of Claude and Codex
- [ ] 2.2 Compare provider ids for the metadata, the log, the record and the replay, and write them into `session_started`, `agent_switched` and `meta.json`; add the fields to the runtime contract and its fixtures; verify with contract tests for A to B to A within one kind, a restart before the first message, a log and metadata without ids, the edit limit, and a name that never reaches the record
- [ ] 2.3 Add `probe.mjs` with `status`, `models`, `usage`, `threads` and `thread`, and remove `account-usage.mjs`, `model-catalog.mjs` and the command line of `codex.mjs`; verify with tests against stand-ins for both CLIs: signed in, signed out with code 1, API key, no answer of the registry, a program that is missing
- [ ] 2.4 Keep the last lines that Codex writes to stderr for its error, and name the folder in the hint to sign in; verify with a contract test

## 3. Backend: providers

- [ ] 3.1 Add migration 0022 and read `provider_id` with the fallback to the engine in sessions, earlier threads and workers; verify with Rust tests that migrate a database with rows of version 21, write to it as version 21 does, and go from one account over a second one to Codex and back
- [ ] 3.2 Add `providers.rs` with list, add, change, remove, `usable` and `for_task`; verify with Rust tests for names and folders that are taken, the default folder in several spellings, names of variables that are refused, a secret that is kept, renamed, made plain and removed, and settings without secrets in the database
- [ ] 3.3 Build the launch of a provider, write its file, delete it on every way out and sweep old ones; verify with a Rust test against a stand-in for hc that the arguments hold no secret and that nothing changes for a provider without settings
- [ ] 3.4 Ask providers through `hc exec -i` for state, models, usage and threads, sign in through a floating terminal, and update the CLI with the environment of the app; verify with Rust tests for the command lines and for an update that fails

## 4. Backend: sessions

- [ ] 4.1 Create, resume, fork, clear and name sessions with their provider, key the saved choices by it, and refuse what is off or removed; verify with Rust tests for two accounts with different choices, a provider that is off, one that was removed, and a fork in a folder of its own
- [ ] 4.2 Switch between any two providers, also in a session whose agent has ended, refuse a Claude provider that is signed out, and adopt only an agent of the right provider; verify in `tests/flow.rs` with two accounts of the test Codex, a start that fails, an ended session, and a live agent of the wrong account
- [ ] 4.3 Follow a switch between accounts in `session_metadata.rs`; verify with Rust tests for a crash before and after the transaction within one kind
- [ ] 4.4 Give workers and the worktree tool a provider, and answer a repeated request before the check whether it is on; verify with Rust tests for the same kind, the other kind, a provider that is off, and a repeat

## 5. Backend: History and helpers

- [ ] 5.1 Read the folders of all Claude providers that are on in one pass, ask each Codex provider by itself, and open, fork and move conversations in the folder of their provider; verify with Rust tests for two folders, one folder that two providers share, one conversation in two folders, and the limit over all of them
- [ ] 5.2 Choose MCP servers and skills with the folder of the session's provider, and delete an old selection when the new one is empty; verify with Rust tests
- [ ] 5.3 Run notes and branch names with a provider that is on; verify with Rust tests with a stand-in for Claude that records its environment, and with every Claude provider off

## 6. Window: names, marks and the picker

- [ ] 6.1 Add the types, bindings, the provider store and the browser mock with a second Claude account, one without sign-in and one that is off; verify with `pnpm typecheck` and a store test
- [ ] 6.2 Show the colour and the name of a provider with the mark of its agent in rows, workers, History, usage and the switch line, and lock messages by provider; verify with tests for two accounts of one agent and for unchanged output without added providers
- [ ] 6.3 Offer providers in the picker of a session and of a new chat, also when the agent has ended, and apply the model preferences to both lists; verify in `modelSwitcher.test.tsx` and `newSessionChat.test.tsx` for a pick of another account, an ended session, a draft whose provider was turned off, Claude off, every provider off, a hidden model in use and an own model
- [ ] 6.4 Key usage, dismissed warnings and the saved mode by provider, and offer providers in the check with AI; verify with their tests

## 7. Window: the Providers page

- [ ] 7.1 Add the page with the list, the switch, the state, refresh, name, colour, usage, sign-in and update; verify with tests for selecting without switching, each state, a slow provider and a failed update
- [ ] 7.2 Add program, arguments and variables with one Save, and the dialogs to add and to remove a provider; verify with tests for a secret that stays, a renamed secret, the suggested folder and the confirmation
- [ ] 7.3 Add the models with search, show and hide, favourite, order and own models; verify with tests for each and for a catalog that cannot be loaded
- [ ] 7.4 Describe providers in the README and the marks of providers in `.stitch/DESIGN.md`; verify by following the README text in the app

## 8. Check the whole flow

- [ ] 8.1 With the cheapest real models, tell a word to Claude, switch to a second Claude provider and ask for it, go to Codex and back to the first one; verify the answers, the threads in each folder and one entry in History
- [ ] 8.2 Open the data of the version before in a copy, and use the copy with that version again; verify that sessions, choices and a switch work in both
- [ ] 8.3 Take screenshots of the page, the dialogs, the picker with two accounts, the switch line and the status bar in the light and dark theme and at 960×600

## Workflow follow-up

- Archive the change and sync its specs before the pull request is merged.
