# Tasks

Run only the tests named in a task, with at most six workers in total (`cargo test -j 6`, `vitest --maxWorkers=6`), and Haiku for the check with a real agent. Name each file for `node --test`. Change every test string that holds an old text, also where the test passes without it.

## 1. Frontend

- [x] 1.1 Give the texts under `src/` their word by the table in design.md: the sidebar with its menus and dialogs, the command palette, the start and wake steps, the message box, the side panel, settings, dashboard, notifications, toasts and the labels of shortcuts, whose IDs stay; verify with `pnpm typecheck` and the tests in `tests/unit/` that hold one of these texts
- [x] 1.2 Give the messages that `devMock.ts` copies from the backend the same words; verify by comparing them with the Rust strings
- [x] 1.3 List what still says "session" in a text under `src/` and check each line against the table; verify that only agent sessions, sessions of Claude or Codex, "Session (5h)" and sample content are left

## 2. Backend

- [x] 2.1 Give the error messages, the title of the export dialog and its file name their word, and leave log lines alone; verify with the tests of the modules that change
- [x] 2.2 Name the conversation `thread` in the result of `project_context` and `thread_id` in that of `create_worktree`, and call a branch without a name `thread-…`; verify with `stdio_mcp_creates_a_worktree_session_in_the_calling_project` and the tests of `branch_name.rs`

## 3. Sidecar

- [x] 3.1 Give the standing instructions, the note of a side chat, the record for a new agent, the descriptions of the tools and the request for a title their word; verify with the contract tests that read them
- [x] 3.2 Give the error messages of `index.mjs`, `eventlog.mjs` and the engines their word, the same as the Rust side where both have the message; verify with the contract tests that hold one of them

## 4. Documentation

- [x] 4.1 Reword `README.md`, `.stitch/DESIGN.md` and the description in `src-tauri/Cargo.toml`, and say in `AGENTS.md` which word belongs where; verify that the README names the buttons as the app does
- [x] 4.2 Correct the labels that the open change `sleep-and-settle-sessions` quotes; verify with `openspec validate` for both changes
- [x] 4.3 Take the screenshot of the README again with the sample project Atlas; verify that it shows "New thread" and that the alternative text describes it

## 5. Integration checks

- [x] 5.1 Look at the sidebar, the row menu, the settle dialog, the command palette with an empty search in a project, the wake steps, Resources, the dashboard and the project settings in the `?mock` view with Playwright, in Light, Dark and Nord; verify with the screenshots that the longer or shorter word breaks no line
- [x] 5.2 Give Haiku the standing instructions and the tools of the sidecar and ask it to open a new thread in a worktree of its own; verify that it calls `create_worktree` and not `worker_start`, and record the result in design.md

## Workflow follow-up

- Archive the change after it is merged. The order among the open changes does not matter.
