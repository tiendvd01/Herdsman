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

## Testing

Run `pnpm test` for Vitest and React Testing Library tests in `tests/unit/`. Use `*.test.ts` or `*.test.tsx` filenames. Run `pnpm --dir sidecar test` for Node.js tests in `sidecar/test/`, including `*.contract.test.mjs` files. Run `cargo test --manifest-path src-tauri/Cargo.toml` for Rust tests. Cover the behavior your change affects, including regressions at the frontend, backend, or sidecar boundary as applicable.

Run only the tests related to your change, not a full suite each time: full runs are slow and take a lot of the machine. Name the files or filter by test name, for example `pnpm exec vitest run tests/unit/<file>`, `node --test sidecar/test/<file>` or `cargo test --manifest-path src-tauri/Cargo.toml <test name>`. Run a full suite only when asked.

## Commits and Pull Requests

Use short imperative commit subjects, such as “Add session history side panel.” In pull requests, explain the user-facing change and list the checks you ran. Link related issues when available and include screenshots for visible UI changes.

## Worktrees

A git worktree of this project builds its own Rust `target/` and installs its own `node_modules`, which take several gigabytes. Work in the main checkout unless a worktree is really needed. When you create one, remove it with `git worktree remove` as soon as its work is merged or dropped, in the same task.

## Code Navigation

If `.codegraph/` exists at the repository root, use `codegraph_explore` or `codegraph explore "<symbol or question>"` before text search or file reads when locating or understanding code. If the index is absent, use normal repository search.

## Cross-Feature Changes

If a change could affect features beyond the requested scope (shared flows, API or schema, existing data, or other paths such as sessions in a worktree versus the project folder), stop and ask the user to confirm before editing. Briefly state the impact and the options.
