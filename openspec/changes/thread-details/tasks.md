# Tasks

Run only the tests named in a task, with at most six workers (`vitest --maxWorkers=6`).

## 1. Place and state of the card

- [ ] 1.1 Give the width of the centre in `layoutWidths`, add the size of the card and its limit of 640 px to `layout.ts`, and add `detailsOpen` (saved, true from the start), `detailsOver` (not saved) and `toggleDetails`; verify in `layout.test.ts` the widths at which there is room, and in `uiStore.test.ts` that an older saved state shows the card and that hiding it is kept
- [ ] 1.2 Add an empty `SessionDetails` to `SessionPane` beside the box of the sessions, and as a popover of the button when there is no room; verify in a new `sessionDetails.test.tsx` both places, the new session chat, Esc with the focus back where it was, a press outside, and another session on view
- [ ] 1.3 Add the button with the icon `square-menu` to `ProjectBar` with the space of the side panel after it; verify in `projectBar.test.tsx` its label and state, and that it is missing on other screens and while the panel is maximized
- [ ] 1.4 Add the shortcut `session-details` (Cmd/Ctrl+Shift+I, in `newDefaults`) and the command in the palette; verify in `keyboardShortcuts.test.tsx` that the default is valid and free and that a saved shortcut keeps these keys, and in `commandDialog.test.tsx` the command

## 2. Actions and terminals

- [ ] 2.1 Take running an action out of `ProjectActions` into a hook, and list the actions in the card with their state, edit and add; verify in a new `detailsActions.test.tsx` a run, one that runs already, the word "Failed", a missing folder, and no actions
- [ ] 2.2 List the terminals that belong to no listed action; verify in `detailsActions.test.tsx` a shell, a command from a code block, and a deleted action
- [ ] 2.3 Leave the button out of the title line, and `SetupStrip` out of the session, while the card lies beside it; verify in `sessionPane.test.tsx` and `setupStrip.test.tsx` with the card beside, over and hidden

## 3. Git

- [ ] 3.1 Move the push out of `GitRemoteControls` into a hook, and the choice of the pull request of a branch out of `SessionList` into a function; verify that `gitRemoteControls.test.tsx` and `sessionList.test.tsx` pass unchanged
- [ ] 3.2 Show branch, pull request with its checks, uncommitted changes and commits to push in the card, and give the browser mock a remote status; verify in a new `detailsGit.test.tsx` the scenarios of "The details show the Git state of the folder" and "The details offer to push the branch"

## 4. Plan and limits

- [ ] 4.1 Find the present plan in the log with a pure function, and show it with its count; verify in a new `detailsPlan.test.tsx` the four scenarios of "The details show the plan of the agent"
- [ ] 4.2 Take the windows of an account out of `AccountUsage` into a hook, and show those of the account of the session; verify in `detailsPlan.test.tsx` a second account, the account chosen in the new session chat, and usage that is not read, and that the tests of the status bar pass unchanged

## 5. Agents

- [ ] 5.1 Split `SessionTasks` into the hook, the list, and the pill with the sheet, and move the task that the sheet shows into a store with its opener; verify that `sessionTasks.test.tsx` passes unchanged
- [ ] 5.2 Show workers, subagents, background tasks and side chats in the card, with the buttons of a worker on the line of its title at this width, and keep a follow-up by the ID of its worker; verify in a new `detailsAgents.test.tsx` that each entry shows what it stands for, that a side chat says that it waits, that the sheet opens from the card and gives the focus back, and that a follow-up survives the change of place
- [ ] 5.3 Leave `WorkerStrip`, the pill and `WaitingSideChats` out of the session while the card lies beside it, and keep the requests; verify in `orchestration.test.tsx` and `sideChat.test.tsx` with the card beside, over and hidden, and that a side chat in the panel keeps its own pill

## 6. Words and look

- [ ] 6.1 Describe the card and its button in `README.md` under "Working with Herdsman" and in `.stitch/DESIGN.md`, where the title bar and what stands above the message box are; verify that names and keys are those on the screen, and with `spacingScale.test.ts`

## 7. Integration check

- [ ] 7.1 In WebKit with the `?mock` view, at 1728×947 and 960×600: the card beside, over and hidden, with the side panel closed, dragged and maximized; the button in line with the end of the title line in each; ten project tabs; the same line on view in a long conversation when the card comes and goes; a session with two workers, a subagent, side chats and a request; the new session chat; in Light, Dark and Nord; verify with screenshots
- [ ] 7.2 In the app with a real worktree and Claude Haiku: run and fail an action, change and commit a file, follow a plan with several steps, open a subagent from the card; verify that the card follows within 10 seconds. Push only in the repository that is meant for tests

## Workflow follow-up

- When `worker-visibility-and-control` is archived, its requirement "Active workers are always visible in the coordinator session" has to name the details as a place besides the message box.
- The picture in `README.md` shows the app without the card. Take it again after the merge if the user wants that.
- Archive the change after it is merged.
