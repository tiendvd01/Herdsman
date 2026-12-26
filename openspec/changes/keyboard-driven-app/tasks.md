# Tasks

Run only the tests named in a task, with at most six workers (`vitest --maxWorkers=6`).

## 1. The list of shortcuts

- [x] 1.1 Add the new entries with their groups to `shortcuts`, their IDs to `newDefaults`, signs for the arrows and Enter to the labels, and keep Cmd+Y free on macOS only; verify in `keyboardShortcuts.test.tsx` that the defaults are valid on macOS and elsewhere, that they have no conflict, and that a saved shortcut keeps its keys while the new one is unassigned
- [x] 1.2 Show the groups in Settings, and open Settings at this section with Cmd+/, except in the text of a file; verify in `keyboardShortcuts.test.tsx` and `settingsView.test.tsx`

## 2. Threads

- [x] 2.1 Move the shelves of the sidebar into `sessionShelves`, and go to the next and previous session with it; verify in `sessionList.test.tsx` that the sidebar lists as before, and in a new `threadShortcuts.test.tsx` the order, both ends, collapsed workers, a new session chat on view, and the focus in the message box
- [x] 2.2 Go to the next session or side chat that waits or has news; verify in `threadShortcuts.test.tsx` another project, three that wait, a side chat, and nothing to go to

## 3. Requests

- [x] 3.1 Give the request on top its keys after half a second, in the session or the side chat with the focus; verify in `permissionCard.test.tsx` the keys on the buttons, the half second and the answer that is sent, in `workerSessionView.test.tsx` that the request on top has them and then the next one, and in `threadShortcuts.test.tsx` that only a session on view is answered

## 4. Focus and reading

- [x] 4.1 Move the focus between the areas; verify in `sidebarShortcuts.test.ts` the way through sidebar, message box, panel and two terminals, and a hidden area
- [x] 4.2 Scroll with the page keys; verify in `sidebarShortcuts.test.ts` the message box, a long message, the panel, and fields that keep the keys
- [x] 4.3 Open the model picker with its shortcut and give the focus back; verify in `modelSwitcher.test.tsx`

## 5. Side panel

- [x] 5.1 Open files, diff and terminal, split, maximize, and go through the tabs; verify in `sidePanel.test.tsx` each with the focus after it, that Cmd+D does nothing outside of a terminal, and that nothing happens on another screen
- [x] 5.2 Lead from the search field of the files into the tree with the down arrow; verify in `fileTreeSearch.test.tsx`

## 6. Lists

- [x] 6.1 Turn `navigateChangedFiles` into `navigateRows` and use it for the threads; verify in `sessionList.test.tsx` and `settledGroup.test.tsx` with a session, the groups and j and k
- [x] 6.2 Use it for pull requests and issues, also without a focus; verify in `issueMentions.test.tsx` the first row, the details and the search field
- [x] 6.3 Let the shortcuts work beside open details; verify in `sidebarShortcuts.test.ts`

## 7. Command palette and README

- [x] 7.1 Add the commands with their keys to the palette; verify in `commandDialog.test.tsx`
- [x] 7.2 Describe the keys of the daily round in `README.md`; verify that names and keys are those of Settings

## 8. Integration check

- [x] 8.1 In WebKit with the `?mock` view, without the mouse: next thread, what waits, allow, page keys, diff, files, terminal, split, maximize, back to the message box, model, palette, Settings, and the lists of threads and issues, also around a file with Vim keys; look at the card, Settings and the rows in Light, Dark and Nord; verify with screenshots and with `spacingScale.test.ts`

## Workflow follow-up

- Archive the change after it is merged.
