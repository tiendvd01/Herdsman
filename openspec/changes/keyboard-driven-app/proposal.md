# Proposal

## Why

The app has shortcuts for its windows, but the daily round with several agents still needs the mouse: go to a thread, read, answer or approve, look at the changes, go to the next thread. Measured on 2026-12-26: from the message box, Allow is 10 presses of Shift+Tab away and the list of threads 31, and no key scrolls the conversation.

## What Changes

- **Threads**: Cmd+Shift+] and Cmd+Shift+[ go to the next and the previous thread, or to the next and the previous tab while the focus is in the side panel. Cmd+Shift+J goes to the next thread that waits for the user or has news, in any project.
- **Requests**: Cmd+Y allows and Cmd+Option+Z denies the request on top. The keys are on its buttons.
- **Focus**: Cmd+Option+Left and Cmd+Option+Right move between the threads, the message box, the side panel and the terminals of a split tab. Cmd+Option+/ opens the model picker with the permissions.
- **Reading**: Page Up and Page Down scroll the conversation from the message box, and the changes from the side panel.
- **Side panel**: Cmd+Shift+E opens the files, Cmd+Shift+G the diff, Cmd+T a new terminal. Cmd+D and Cmd+Shift+D split the terminal that has the focus. Cmd+Shift+Return maximizes the panel.
- **Lists**: the arrow keys, and j and k, move through the threads, the pull requests and the issues.
- **Finding the keys**: Cmd+/ shows all shortcuts, which Settings now lists in groups. The command palette has the new commands with their keys.
- The shortcuts also work while the details of a pull request or an issue are open. Until now nearly all of them, the command palette included, did nothing there.

The defaults keep clear of the keys that macOS uses in every app and of those that the app has already. All new shortcuts can be changed in Settings, and those that the user set before keep their keys.

Not in this change: a Vim mode outside of the file editor, keys for each screen (the command palette opens them), a way back to the last thread, numbers for threads, a key to reopen a closed tab, and changing the fixed keys (Enter, Esc, Option+1 to 9, the page and arrow keys).

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `keyboard-shortcuts`: the new shortcuts, the page keys, which keys a default may use, and that details beside a list do not switch the shortcuts off.
- `agent-requests`: keys for Allow and Deny.
- `session-list`: moving through the list with the keyboard.
- `github-integration`: the same for pull requests and issues.
- `command-palette`: the commands for a thread and its side panel.

## Impact

- Frontend only. The list of shortcuts and what they do: `keyboardShortcuts.ts`, `CommandDialog.tsx`, `actions.ts`, `sessions.ts`, `sidebarShortcuts.ts`.
- Small additions where the keys act: `PermissionCard.tsx`, `SessionView.tsx`, `SessionList.tsx`, `SessionRow.tsx`, `GitHubListLayout.tsx`, `GitHubDetailDrawer.tsx`, `RightPanel.tsx`, `DiffPanel.tsx`, `SessionLog.tsx`, `FileTree.tsx`, `ModelPicker.tsx`, and the section in Settings.
- README: the keys of the daily round.
- No migration, no new dependency, no change in the backend or the sidecar.
