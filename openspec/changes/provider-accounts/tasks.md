# Tasks

The sidecar, the backend and the window meet in the contracts of the design. A flag, a file or a command that changes on one side changes on the other in the same step.

## 1. Sidecar: one module for each kind

- [ ] 1.1 Move `engines/` to `providers/` with one folder for each kind and the table of kinds that loads no SDK; `handoff.mjs`, `index.mjs` and `screen.mjs` take label and command pattern from it, and an unknown kind ends the start with a message; verify that all sidecar contract tests pass with only their import paths changed, and with a new test for the unknown kind
- [ ] 1.2 Replace the comparisons of the engine in `index.mjs` by `modes`, `efforts`, `delivery`, `turnIdField` and the replay of a module, and let `checkReasoning` find its own model; verify with the contract tests for queue, effort, modes, restart and switch, and a new one for a Claude session with a saved effort that only the default model has
- [ ] 1.3 Move the two journals of an edit into the modules with their order of steps and their stored keys; verify with the rewind tests of both agents and new tests that recover an edit from metadata as the version before wrote it
- [ ] 1.4 Verify with `rg` that `index.mjs` names a kind only in commands and stored names that must stay

## 2. Accounts in the database, the launch and the sidecar

- [ ] 2.1 Add migration 0022 with its trigger and read `provider_id` for sessions and earlier threads; verify with Rust tests that migrate a database with rows of version 21, write to it as version 21 does (Personal to Codex and back, two Claude rows and then Codex), and go from one account over a second one to Codex and back
- [ ] 2.2 Add `providers.rs` with list, add, change, remove, `usable` and `for_task`; verify with Rust tests for names and folders that are taken, the default folder in several spellings, the folder of a removed provider, refused variables, arguments and programs, and a secret that is kept, renamed, made plain and removed, without its value in the database
- [ ] 2.3 Resolve the launch of a provider with the lists of account variables, and write, remove and sweep its file; verify with Rust tests for each rule of the design and, against a stand-in for hc, that the arguments hold no secret and that nothing changes for a provider without settings
- [ ] 2.4 Read `--provider-id`, `--binary` and `--provider-file` in the sidecar, apply the launch to `process.env` before the metadata is read, put the arguments of the user where those of the app win, and stop when the file is unusable; verify with contract tests for a variable, names and prefixes in `unset`, the deleted file, a file that others can read, and the arguments of both CLIs
- [ ] 2.5 Compare provider ids for the metadata, the log, the record and the replay, write them into the events, the hello and `meta.json`, and use `previous` where the log names no agent; add the fields to the runtime contract and its fixtures; let the test Codex keep its threads in `CODEX_HOME` and refuse others; verify with contract tests for A to B to A within one kind, a restart before the first message, logs and metadata without ids, an imported conversation, the edit limit, and a queued effort that the other kind does not know

## 3. Questions to a provider

- [ ] 3.1 Add `probe.mjs` with the actions of the design and remove `account-usage.mjs`, `model-catalog.mjs` and the command line of `codex.mjs`; verify with tests against stand-ins for both CLIs: signed in, signed out with code 1, API key, no answer of the registry, a program that needs Node from `path`, a program that is missing, a failed update
- [ ] 3.2 Keep the last lines that Codex writes to stderr for its error, name the page in the hints to sign in; verify with contract tests
- [ ] 3.3 Ask through `hc exec -i` for state, models, usage, threads and running conversations, sign in through a floating terminal, update the CLI, and keep secrets and refusals in memory; verify with Rust tests against a stand-in for hc for the command lines, stdin and a poll after a refusal

## 4. Sessions

- [ ] 4.1 Create, resume, fork, clear and name sessions with their provider, key the saved choices by it, and refuse what is off, removed or signed out; verify with Rust tests for two accounts with different choices, each refusal, and a fork in a folder of its own
- [ ] 4.2 Compare the provider in the hello, and let a resume replace an agent of another account; verify with a Rust test that sends a message to such an agent
- [ ] 4.3 Switch between any two providers, also in a session whose agent has ended; verify in `tests/flow.rs` with two accounts of the test Codex: there and back, a start that fails, an ended session, a fork and an import that never ran, an unfinished edit, a removed provider, a worker of a removed provider
- [ ] 4.4 Follow a switch between accounts in `session_metadata.rs`; verify with Rust tests for a crash before and after the transaction within one kind, and for a crash followed by another switch
- [ ] 4.5 Choose MCP servers and skills again after every change of the provider with its folder, and delete an old selection when the new one is empty; verify with Rust tests for there and back
- [ ] 4.6 Give workers and the worktree tool a provider; verify with Rust tests for the same kind, the other kind, a provider that is off, and a repeated request

## 5. History, notes and branch names

- [ ] 5.1 Read the folders of all Claude providers that are on in one pass, ask each Codex provider by itself and each folder for running conversations, and open, fork, name and move conversations in the folder of their provider; verify with Rust tests for two folders, one folder that two providers share, one conversation in two folders, and the limit over all of them
- [ ] 5.2 Run notes and branch names with a provider that is on; verify with Rust tests with a stand-in for Claude that records its environment, and with every Claude provider off

## 6. Window: names, marks and the picker

- [ ] 6.1 Add the types, bindings, the provider store and the browser mock with a second Claude account without sign-in and a Codex with a newer version; verify with `pnpm typecheck` and a store test
- [ ] 6.2 Show the colour and the name of a provider with the mark of its agent in rows, workers, History, usage and the switch line, and lock messages by provider; verify with tests for two accounts of one agent and for unchanged output without added providers
- [ ] 6.3 Offer providers in the picker of a session and of a new chat and apply the model preferences to both lists; verify in `modelSwitcher.test.tsx` and `newSessionChat.test.tsx` for a pick of another account, a draft whose provider was turned off, Claude off, every provider off, a hidden model in use and an own model
- [ ] 6.4 Let an ended session switch: the picker with its own provider locked, or the first other one when it was removed, and the view opened again; verify in a `SessionView` test that a message can be sent afterwards
- [ ] 6.5 Key usage, dismissed warnings and the saved mode by provider, name the provider in the Bypass question, and offer providers in the check with AI; verify with their tests

## 7. Window: the Providers page

- [ ] 7.1 Add the page with the list, the switch, the state, refresh, name, colour, usage, sign-in and update, and take the two CLIs out of Integrations; verify with tests for selecting without switching, each state, a slow provider, a sign-in that ends by itself and a failed update
- [ ] 7.2 Add program, arguments and variables with one Save, and the dialogs to add and to remove a provider; verify with tests for a secret that stays, a renamed secret, the suggested folder and colour, and the confirmation
- [ ] 7.3 Add the models with search, show and hide, favourite, order and own models; verify with tests for each and for a catalog that cannot be loaded
- [ ] 7.4 Describe providers in the README, with the line that brings the global instructions to another folder and without the exception for notes, and the marks of providers in `.stitch/DESIGN.md`; verify by following the README text in the app

## 8. Check the whole flow

- [ ] 8.1 With the cheapest real models, tell a word to Claude, switch to a second Claude provider and ask for it, go to Codex and back to the first one; verify the answers, the threads and one entry in History
- [ ] 8.2 Open the data of the version before in a copy, and use the copy with that version again; verify that sessions, choices and a switch work in both
- [ ] 8.3 Take screenshots of the page, the dialogs, the picker with two accounts, the switch line and the status bar in the light and dark theme and at 960×600

## Workflow follow-up

- Archive the change and sync its specs before the pull request is merged.
