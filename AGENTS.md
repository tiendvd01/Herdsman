# Repository Guidelines

## Project Structure

Herdsman is a Tauri desktop app. The React and TypeScript frontend lives in `src/`. Feature components are under `src/components/`, shared primitives under `src/components/ui/`, state under `src/stores/`, and frontend API bindings in `src/lib/api.ts`. The Rust backend lives in `src-tauri/src/`, with SQLite migrations in `src-tauri/migrations/`. The Node.js agent sidecar lives in `sidecar/src/`. Static web assets are in `public/`.

## Build and Development

Install workspace dependencies with `pnpm install`.

- `pnpm dev` starts the Vite frontend.
- `pnpm tauri dev` runs the desktop app with the Rust backend.
- `pnpm typecheck` checks TypeScript. `pnpm build` checks TypeScript and builds the frontend.
- `pnpm build:installer` bundles the macOS DMG.

## Coding Style

Use two-space indentation in TypeScript and JavaScript and follow the surrounding Rust style. Name React component files in PascalCase, hooks with a `use` prefix, and Rust modules and functions in snake_case. Use the existing `@/` frontend import alias and shared UI primitives. Keep Tauri command signatures and their frontend bindings in sync when changing the API.

## Words in the App

In every text that the user or an agent reads, a conversation is a thread, and a session is a run of Claude or Codex, as in “Stop agent session?”. The code, the database, stored IDs and the specs call the conversation a session. Give a new text the word of the app and a new name in the code the word of the code. See the spec `vocabulary`.

The app speaks English and Vietnamese. Write each text that the user reads in English as `t('The text with a {value}', { value })` from `@/lib/i18n`, and add its Vietnamese text to `src/lib/vi.ts`: a text without one is a type error. Call `t` while rendering, not in a constant of a module; give a table of texts the type `Text` and call `t` where they are shown. Use `rich` for values that are elements, and `translated` for a text that is only known at run time, such as a message of the backend: add its Vietnamese text too. Write whole sentences, not parts to put together. What an agent reads stays English.

## Testing

Run `pnpm test` for Vitest and React Testing Library tests in `tests/unit/`. Use `*.test.ts` or `*.test.tsx` filenames. Run `pnpm --dir sidecar test` for Node.js tests in `sidecar/test/`, including `*.contract.test.mjs` files. Run `cargo test --manifest-path src-tauri/Cargo.toml` for Rust tests. Cover the behavior your change affects, including regressions at the frontend, backend, or sidecar boundary as applicable.

Run only the tests related to your change, not a full suite each time: full runs are slow and take a lot of the machine. Name the files or filter by test name, for example `pnpm exec vitest run tests/unit/<file>`, `node --test sidecar/test/<file>` or `cargo test --manifest-path src-tauri/Cargo.toml <test name>`. Run a full suite only when asked.

## Commits and Pull Requests

Use short imperative commit subjects, such as “Add session history side panel.” In pull requests, explain the user-facing change and list the checks you ran. Link related issues when available and include screenshots for visible UI changes.

## Versions

A release is a tag `vX.Y.Z`, and the build takes its version from the tag. Before you name or tag a version, read what changed since the last one with `git log $(git describe --tags --abbrev=0)..HEAD`, open the pull requests whose title does not make it clear, and take the highest level that any change reaches:

- **Major** (`X`): the update takes something away or asks the user to act. A feature or setting is removed without a replacement, saved threads, settings or accounts are lost or must be set up again, the app needs a newer macOS, Node.js or `hc`, or the installed app cannot update itself to it.
- **Minor** (`Y`): the user can do something new or finds something changed. A new feature, setting, screen, shortcut or provider, a redesign, a changed default, or a migration that keeps the data.
- **Patch** (`Z`): the app does the same things, only better. Bug fixes, speed, small corrections of look or text, and work that the user does not see, such as refactoring, tests, docs and CI.

Raise that number by one and set the ones after it to 0: after `v1.1.10`, a new setting gives `v1.2.0` and only fixes give `v1.1.11`. When a change sits between two levels, take the higher one. Tell the user the version with the change that decided it, and push the tag only when they ask. If nothing changed for the app, such as docs only, no release is needed.

## Worktrees

A git worktree of this project builds its own Rust `target/` and installs its own `node_modules`, which take several gigabytes. Work in the main checkout unless a worktree is really needed. When you create one, remove it with `git worktree remove` as soon as its work is merged or dropped, in the same task.

## Code Navigation

If `.codegraph/` exists at the repository root, use `codegraph_explore` or `codegraph explore "<symbol or question>"` before text search or file reads when locating or understanding code. If the index is absent, use normal repository search.

## Cross-Feature Changes

If a change could affect features beyond the requested scope (shared flows, API or schema, existing data, or other paths such as sessions in a worktree versus the project folder), stop and ask the user to confirm before editing. Briefly state the impact and the options.
