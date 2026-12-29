# Herdsman

<img src="./src-tauri/icons/128x128.png" alt="Herdsman app icon" width="96" height="96">

Herdsman is a desktop app for developers who use Claude or Codex across Git projects. It keeps a thread with an agent, its working tree, and a terminal together so you can follow the agent’s progress and review its changes before moving on to the next task.

![Herdsman with the sample project Atlas: its threads, a Codex conversation about a finished task, and the diff of the changed files](docs/images/herdsman-session.png)

## Requirements

You need macOS 13.5 or later, on Apple Silicon or Intel, and an account for Claude or Codex. On Linux, you need Ubuntu 24.04 or later on x86_64, see [Install on Ubuntu](#install-on-ubuntu). The Liquid Glass look needs macOS 26; on older versions the window is blurred instead.

### To run the app

| Tool | Used for | Install |
| --- | --- | --- |
| Git | Projects, worktrees, and diffs | `xcode-select --install`; the Ubuntu package brings it |
| Node.js 24 | The process that runs agent sessions | [Node.js downloads](https://nodejs.org/en/download), or `nvm install 24` |
| herdr-core (`hc`) | Agent and project terminals | `curl -fsSL https://releases.herdr.dev/core/install.sh \| sh` ([about herdr-core](https://herdr.dev/core/)) |

You do not need to install the Claude or Codex CLI first. On macOS, Herdsman downloads a missing one when you first use it.

The [install script](#install-on-macos) brings Node.js 24 and `hc` when you have none. They go into `runtimes/` in the data folder of the app: `~/Library/Application Support/app.herdsman/` on macOS and `~/.local/share/app.herdsman/` on Ubuntu. If you install the tools yourself, check them in a new terminal window:

```sh
git --version
node --version   # v24.x
hc --version
```

If Herdsman was open while you installed Node.js or `hc`, reopen it.

### Optional tools

| Tool | Adds | Install |
| --- | --- | --- |
| GitHub CLI (`gh`) | Pull requests and issues in the app | `brew install gh`, then `gh auth login` |
| TypeScript language server | Type information on hover in the file editor | `npm install -g typescript-language-server typescript` |

**Settings → Integrations** shows which of these tools Herdsman found. The Claude and Codex CLIs are under **Settings → Providers**.

### To build from source

Install these as well as the tools that run the app:

| Tool | Install |
| --- | --- |
| Xcode Command Line Tools | `xcode-select --install` |
| pnpm 12 | `npm install -g pnpm@12` |
| Rust 1.95 or later | [rustup](https://rustup.rs/), then `rustup update stable` |

## Install on macOS

1. On Apple Silicon, run the install script. It puts the latest release into **Applications** and brings Node.js and `hc` when they are missing. Running it again updates the app:

   ```sh
   curl -fsSL https://raw.githubusercontent.com/tiendvd01/herdsman/master/scripts/install.sh | sh
   ```

   Or install the [tools that run the app](#to-run-the-app), download the DMG from [GitHub Releases](https://github.com/tiendvd01/herdsman/releases) and drag Herdsman into **Applications**. Apple has not checked the app, so macOS blocks the first start of an app from the DMG: choose **Open Anyway** under **System Settings → Privacy & Security**.

   On an Intel Mac, follow [Run from source on macOS](#run-from-source-on-macos) and run `pnpm build:installer` to create a DMG in `release/`.
2. Open Herdsman, add a local Git repository, and start a thread with Claude or Codex. Herdsman uses an installed CLI when available. On first use, it downloads and verifies any missing CLI and saves it in `~/Library/Application Support/app.herdsman/runtimes/` for reuse. If the CLI is not signed in yet, sign in under **Settings → Providers**.

## Install on Ubuntu

1. Install the CLI of Claude or Codex that you want to use. Herdsman downloads a missing CLI only on macOS.
2. Run the install script. It downloads the `.deb` package of the latest release and installs it with `apt`, which asks for your password, and brings Node.js and `hc` when they are missing. Herdsman does not update itself on Linux: run the script again for a new release.

   ```sh
   curl -fsSL https://raw.githubusercontent.com/tiendvd01/herdsman/master/scripts/install.sh | sh
   ```

3. Open Herdsman, add a local Git repository, and start a thread.

Secret values of providers and MCP servers are stored in the keyring of the desktop (Secret Service). `sudo apt remove herdsman` removes the app and keeps its data. On another distribution, install [Tauri’s Linux prerequisites](https://v2.tauri.app/start/prerequisites/#linux) and run Herdsman from source, which is untested.

## Tech stack

| Area | Technologies | Role in Herdsman |
| --- | --- | --- |
| Desktop | Tauri 2, Rust, Tokio | Host the desktop window and handle native operations such as file access, Git commands, and process management. |
| Frontend | React 18, TypeScript, Vite, Tailwind CSS | Build and style the thread list, conversation views, and project navigation. |
| State | Zustand, TanStack Query | Track UI state and fetch and cache data from the Rust backend. |
| Storage | SQLite, rusqlite | Persist project and thread records locally. |
| Agent integration | Node.js, Claude Agent SDK, Codex CLI | Run Claude and Codex sessions through a dedicated sidecar process. |
| Editor and terminal | CodeMirror 6, xterm.js, portable-pty | Display editable files and diffs, and connect the terminal view to a local shell. |
| Testing | Vitest, React Testing Library, Node.js test runner, Cargo | Test frontend interactions, sidecar behavior, and Rust backend logic. |

When you start a thread, the React frontend sends a Tauri command to the Rust backend. Rust prepares the folder in which the thread runs and launches the Node.js sidecar, which communicates with the selected agent. Its updates flow back to the UI so you can follow the conversation alongside the files the agent is changing.

## Working with Herdsman

1. **Open a project.** Choose **Projects** on the left to see every project that you saved, and **Add project** there to add a local folder. Worktrees and diffs need a Git repository. Choosing a project opens it as a tab in the title bar, and the sidebar lists the threads of the selected one. Closing the tab stops the agents of the project, after asking, and keeps its threads.
2. **Start a thread.** A thread is a conversation with an agent. Choose **New thread**, describe the task, and send it to Claude or Codex. It starts with the provider, the model, and the effort that you last used in the project, unless you pick others below the message. The agent works in the project folder, or in a Git worktree when you want to work in parallel, as you choose below the message box. The app fetches the default branch and names the new branch after your message. The settings of a project hold the instructions for these names, whether its threads start in a new worktree, and when worktrees that are no longer needed are deleted. A thread whose worktree was deleted gets it back when you continue it. You can respond to permission requests and answer the questions of the agent as it works. A message that you send meanwhile steers the running turn, and `Cmd+Return` queues it for after the turn.
3. **Keep an eye on the thread.** **Thread details**, at the top right of the conversation, shows its actions, its branch with the pull request and what is not committed or pushed, a way to switch the branch of the project folder, the plan of the agent, its workers, subagents and side chats, the terminals of its folder, and the limits of the account. It also opens that folder in Zed. The button above it hides and shows it. In a narrow window it opens over the conversation instead. Choose a worker or a subagent there to follow it in the side panel beside the thread. Right-click it for more, such as deleting a worker that has ended together with its worktree and branch. The row of the thread in the sidebar tells how many of its workers run and whether one waits for you.
4. **Run the commands of the project.** Choose **Add action** in the thread details, or above the conversation while they are hidden, to save a command, such as a dev server or the tests. It runs in a terminal of the thread’s folder. An action can also run automatically in each new worktree, for example to install dependencies.
5. **Review the result.** Open changed files, inspect diffs and commit history, or use the terminal of the thread’s folder. You can edit a file in the side panel, and with **Vim keys in the file editor** under **Settings → Keyboard Shortcuts** you do so as in Vim. Right-click the tab of a file to copy its path, open its changes, reveal it in Finder or close the other files.
6. **Pick up where you left off.** A thread that you settle stays in the sidebar under **Settled**. Look there or in the Command Palette for an earlier thread and continue its conversation. **Delete thread** in the context menu of a row deletes one for good.

### Other screens

| Screen | What it is for |
| --- | --- |
| **Pull Requests**, **Issues** | Read, comment on, and review what is on GitHub, merge a pull request, or add an item to a thread. They need the [GitHub CLI](#optional-tools). |
| **Notes** | Questions and answers that Claude writes about a passage, an answer, or your own text. They come back for review when you are about to forget them. |
| **Skills**, **MCP** | Choose the skills and the MCP servers for new Claude threads of a project, edit the skills, and see the tools of a server with their inputs. |
| **Memory** | Read, search, change, add, and delete what the agents remember: `CLAUDE.md`, `AGENTS.md`, rules, and the notes that Claude keeps, for one project or for all of them. |
| **Dashboard** | The tokens that your threads used, by model and project, and the limits of your accounts. |
| **HC Terminals**, **Resources** | The open terminals of `hc`, and the agent sessions with the processor time and the memory that they use, where you can stop them. |

**Settings → General** has the language of the app: English or Vietnamese. What agents write and read stays as it is.

**Settings → Appearance** has the theme, the fonts, and how much of the desktop shows through the window. The themes are Light, Dark, Graphite, Midnight, and Sand, and you can add your own as a JSON file.

### Without the mouse

`Cmd+/` shows all shortcuts, which you can change there, and the Command Palette (`Cmd+K`) shows them beside its commands. These carry you through a round with several agents:

| Keys | What they do |
| --- | --- |
| `Cmd+Shift+J` | Go to the next thread that waits for you or has news, in any project. |
| `Cmd+Shift+]`, `Cmd+Shift+[` | Go to the next or the previous thread, or to another tab while the focus is in the side panel. |
| `Cmd+Y`, `Cmd+Option+Z` | Allow or deny the request on top. |
| `Page Up`, `Page Down` | Scroll the conversation from the message box, or the changes in the side panel. |
| `Cmd+Shift+G`, `Cmd+Shift+E` | Open the diff or the files. |
| `Cmd+T` | Open a terminal. While the focus is in the side panel, choose what to open there by its letter. |
| `Cmd+D`, `Cmd+Shift+D` | Split the terminal with the focus to the right or down. |
| `Cmd+Return` | Expand the side panel or the details over a list, and restore them. In a message or a comment it sends. |
| `Cmd+Shift+I` | Show or hide the thread details. |
| `Cmd+Option+Left`, `Cmd+Option+Right` | Move the focus between the threads, the message box, the side panel and its terminals. |
| `Cmd+Option+/` | Choose the model and the permissions. |
| `Up`, `Down`, or `k`, `j` | Move through the threads, the pull requests and the issues. `Return` opens one. |

### Accounts of Claude and Codex

**Settings → Providers** lists the accounts that threads run with. Claude and Codex are there from the start and use the program, the sign-in and the settings that the CLIs have on your Mac. For each provider the page shows who is signed in, which version runs, and whether a newer one exists. **Refresh** checks again, **Sign in** runs the sign-in of the CLI in a terminal, and **Update** lets the CLI update itself.

- **Add provider** adds another account of Claude or Codex, with a name, a color, and a config folder of its own such as `~/.claude-personal`. The sign-in and the conversations of the account are stored in that folder, so it cannot be changed later. Leave the folder empty to share the default folder and its sign-in.
- A folder of its own does not have the global instructions, skills, MCP servers, and permissions of the default folder. To use your global instructions with another Claude account, put this line into `CLAUDE.md` in its folder:

  ```text
  @~/.claude/CLAUDE.md
  ```

- In the details of a provider you can set the program it runs, extra arguments, and environment variables, for example the address and the token of an endpoint that speaks the same protocol. A variable is secret unless you say otherwise. Herdsman keeps secret values in the Keychain and does not show them again.
- Under **Models** you hide models from the model picker, mark favorites, change their order, and add a model by its ID.
- **Compaction** is for Claude only. With **Compact first after a long break**, your first message after an hour compacts a conversation of 200,000 tokens or more before Claude gets it, because Claude would have to read all of it again. The message box then shows **Compact first**, which you can turn off to keep the full history. **Compact automatically** sets the size near which Claude compacts by itself, and a line in the context bar of the message box marks that size. With **Prepare in the background**, Claude writes most of the summary ahead while the agent works, so that a thread stops for a shorter time when it compacts. This uses some of your limits.
- A provider that is turned off is not offered for new threads, and its usage is not shown in the status bar. **Remove** deletes the settings of an added provider and keeps its folder and its threads.

To continue a thread with another account or agent, for example when an account reaches its limit, pick one of its models in the model picker of the thread. The new agent gets a record of the conversation so far. A worker with the agent of its coordinator runs with the coordinator's account, and any other worker with the first provider of its agent that is on.

## Run from source on macOS

Install the tools [to run the app](#to-run-the-app) and [to build from source](#to-build-from-source).

From the repository root, install the dependencies and launch Herdsman:

```sh
pnpm install
pnpm tauri dev
```

The desktop dev command and the installed app use the same Herdsman data and terminals. Both honor `HERDSMAN_DATA_DIR` when set. Data created by the former isolated development app stays in its original location.

To work on the frontend by itself, run `pnpm dev` and open `http://localhost:1420/?mock`, which shows it with sample data.

## Testing and packaging

| Command | Purpose |
| --- | --- |
| `pnpm typecheck` | Check TypeScript types |
| `pnpm test` | Run frontend tests |
| `pnpm --dir sidecar test` | Run sidecar tests |
| `cargo test --manifest-path src-tauri/Cargo.toml` | Run Rust backend tests |
| `pnpm build` | Type-check and build the frontend into `dist/` |
| `pnpm build:bundle` | Build `src-tauri/target/release/bundle/macos/Herdsman.app` for manual installation |
| `pnpm build:installer` | Build the macOS DMG installer |

The bundle and installer commands reuse Cargo's build cache and remove the previous bundles before building. Fresh bundles are copied to `release/`. The DMG installer is also available in `src-tauri/target/release/bundle/dmg/` and includes the sidecar JavaScript dependencies. Claude and Codex CLI downloads happen on demand. Install Node.js 24 on the Mac to run agent sessions.

### macOS updates

`pnpm tauri build --bundles app` creates a standalone app in `src-tauri/target/release/bundle/macos/`. Install the first updater-enabled build in Applications. The app looks for a new release when it starts and then each hour, and tells you about it. With **Update automatically** under **Settings → About** it also downloads the release, and **Restart to Update** there or in the status bar installs it. Without it, you start the download yourself. **Check for Updates** looks for one at once.

To publish an update, set the repository secret `TAURI_SIGNING_PRIVATE_KEY` to the key matching the updater public key in `src-tauri/tauri.conf.json`. Set `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` if the key is password-protected. Then push a `vX.Y.Z` tag that is higher than the last one. The release takes its version from the tag, so `tauri.conf.json` does not have to change. The macOS release workflow creates a draft GitHub release for Apple Silicon with a DMG for new users, and the signed app archive and `latest.json` for updates. The Ubuntu release workflow adds the `.deb` package to the same draft. Publish the draft after both builds finish successfully.

## Repository structure

| Directory | Contents |
| --- | --- |
| [`src/`](src/) | React and TypeScript frontend, state stores, and Tauri API bindings |
| [`src-tauri/`](src-tauri/) | Rust backend, Tauri configuration, and SQLite migrations |
| [`sidecar/`](sidecar/) | Node.js process that runs agent sessions |
| [`tests/unit/`](tests/unit/) | Frontend tests using Vitest and React Testing Library |
| [`openspec/`](openspec/) | Specs of how the app behaves, and the changes to them |
