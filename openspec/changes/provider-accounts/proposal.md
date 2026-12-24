# Proposal

## Why

Herdsman knows one Claude and one Codex: the login that each CLI has on this Mac. A second account, a CLI in another place or an endpoint that speaks the same protocol cannot be used, and nothing in the app says whether an agent is signed in, which version runs or that an update exists. When an account reaches its limit, the session can only go to the other agent, not to another account of the same one. T3 Code has a Providers page for this, and the user wants the same here.

## What Changes

- Settings get a **Providers** page: a list of providers with their version, state and a switch, and the details of the selected one next to it. A provider is one account of Claude or Codex.
- Claude and Codex are there from the start and behave as today. The user can add more of both, each with its own sign-in, and rename, colour, turn off and remove them.
- Each provider has its CLI, its config folder, extra launch arguments and environment variables. Secret values live in the Keychain.
- The page shows who is signed in and with which plan, signs in through the CLI in a terminal, and updates the CLI.
- Each provider has its own list of models: hidden ones, favourites, an order and models that the CLI does not list.
- The model picker offers providers instead of agents. A session can go on with every other provider, also with another account of the same agent and after its agent has ended. The new one gets the conversation so far as a record.
- The status bar shows the usage of each provider, History the conversations of each, and a worker runs with the account of its coordinator.
- **Changed**: the model, effort and permission mode of a new session are those last chosen for its provider, not for its agent. Nothing changes for the two providers that exist from the start.
- The sidecar is rebuilt around providers: one module for each kind behind one interface, so that the code that runs a session names no agent any more.

Not in this change: other kinds than Claude and Codex, settings of a provider for one project, a Codex home that shares its conversations between accounts, options for own models, usage of proxies, a model for titles and commit messages, checks in the background, signing out, and choosing the account of a worker.

## Capabilities

### New Capabilities

- `provider-accounts`: which providers exist, how the user adds, sets up, turns off and removes them, and how sessions run with their settings.
- `provider-status`: what the app says about the sign-in, the plan and the version of a provider, and how the user signs in and updates it.
- `model-preferences`: which models the picker offers for a provider, and in which order.

### Modified Capabilities

- `agent-switching`: a session switches between providers, also between two accounts of one agent.
- `account-usage`: the status bar shows each provider that is on, and leaves out those whose usage the app may not read.
- `session-creation`: the new session chat offers the providers that are on, and saved choices belong to a provider.
- `session-history`: History covers the conversations of every provider and goes on with the one they belong to.
- `session-list`: a row tells two accounts of one agent apart.
- `worker-delegation`: the account of a worker, and what happens when a provider is off.

## Impact

- Sidecar: `src/engines/` becomes `src/providers/`, `index.mjs` loses its branches for each agent, one probe replaces `account-usage.mjs`, `model-catalog.mjs` and the command line of `codex.mjs`, and a launch file carries the settings with their secrets.
- Backend: a migration with a table for providers, a column on `sessions` and a rebuilt table for the threads that a session left; commands to list, add, change, remove, check, sign in and update providers; every place that runs a CLI or reads its folder takes the provider.
- Frontend: the new page, the model picker, the new session chat, usage, History, the marks in rows and conversations; the browser mock.
- Existing data: sessions, drafts, settings and conversations stay as they are and belong to the two providers from the start. Agents that run during the update go on.
- Security: the app keeps secret values in the Keychain and in memory only, and hands them over in a private file that is deleted at once. An account of its own does not mix with others on this Mac.
- Network: the page asks the npm registry for the newest version of the two CLIs.
- No new dependencies.
