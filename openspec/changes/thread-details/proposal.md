# Proposal

## Why

What the user wants to know about a session while its agent works is spread over the window. The changes and the push are in the Diff tab, the checks of the pull request on another screen, the plan scrolls away with the conversation, and workers, subagents and side chats pile up above the message box. Measured on 2026-12-26 in a window of 1728×947 with two workers, a subagent, two side chats and a request: the conversation has 296 of 831 px left. T3 Code has a card for this, "Thread details", which the user has there and wants in Herdsman too.

## What Changes

- **Thread details**: a card at the top right of the centre with what belongs to the session on view:
  - its actions, each with a click to run it, its state, and a way to add and edit;
  - Git: the branch, its pull request with the checks, the uncommitted files and lines, and the commits to push with a button for it;
  - the plan of the agent with its progress;
  - its agents: workers, subagents, background tasks and side chats;
  - the other terminals of its folder;
  - the limits of the account that it uses.
- What has nothing to show is left out. The new session chat has the card too, for the project folder.
- A button in the title bar, above the right end of the centre, and Cmd+Shift+I open and close it.
- With enough room the card lies beside the conversation, which gets narrower. Without it, the card opens over the conversation until the user presses Esc or clicks elsewhere.
- While the card lies beside the conversation, it takes the place of the action button in the title line and of what stands above the message box: the setup of the worktree, the active workers, the summary of tasks, and side chats that wait. Otherwise all of these are where they are today. Requests that wait for an answer always stay above the message box.

Not in this change, although T3 Code has it: choosing and ordering the blocks, closing the card for one session only, committing and opening pull requests from it, and context and machine load, which Herdsman shows at the message box and in the status bar. The branch below the message box, "Open in Zed" and the way back to a coordinator stay where they are.

## Capabilities

### New Capabilities

- `session-details`: the card with the details of the session on view: what it shows, where it lies, how it opens and closes, and what it takes the place of.

### Modified Capabilities

- `project-actions`: the title line offers the actions only while the details do not lie beside the session.
- `side-chats`: a side chat that waits shows in the details instead of above the message box while they lie beside the session.

## Impact

- Frontend only. A new component for the card, and changes where its parts come from: `SessionPane.tsx`, `ProjectBar.tsx`, `SessionView.tsx`, `SessionTasks.tsx`, `WorkerStrip.tsx`, `SetupStrip.tsx`, `WaitingSideChats.tsx`, `ProjectActions.tsx`, `GitRemoteControls.tsx`, `DiffPanel.tsx`, `SessionList.tsx`, `layout.ts`, `useUiStore.ts`, `keyboardShortcuts.ts` and `CommandDialog.tsx`.
- Git: while the card is on view, the app reads the uncommitted changes of the folder every 5 seconds, as it does today while the Diff tab is open. One read took 62 to 86 ms in four repositories with 778 to 4537 files.
- No migration, no new dependency, no change in the backend or the sidecar.
- `worker-visibility-and-control` is not archived, so `worker-supervision` is no main spec yet. It says that active workers are listed next to the message box. When it is archived, that sentence has to name the details as well.
