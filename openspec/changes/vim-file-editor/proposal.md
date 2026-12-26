# Proposal

## Why

The side panel can edit files, but only with the keys of a plain text field. Someone who works with Vim keys everywhere else, as in Zed or Neovim, loses their habits here: `dd` types two letters, and for a small change it is quicker to leave the app.

## What Changes

- **Vim keys** is a new setting under Settings → Keyboard Shortcuts, off from the start. With it, the editor of a file has the modes, motions, operators, registers, macros, search and substitution of Vim, and names its mode below the text.
- `jk` leaves insert mode. `:w` saves, `:q` closes the tab with the question about unsaved edits, `:q!` closes it without them, and `:wq` or `:x` does both. What is yanked or deleted is on the clipboard too.
- A file that the user opens takes the keys at once, so that Quick Open and `:q` lead from file to file without the mouse.
- In normal and visual mode a key is the key that the user pressed, also while a program for Vietnamese input such as OpenKey is on. In insert mode, and everywhere else in the app, that program works as before.
- In a file with Vim keys and in a terminal, Ctrl no longer stands for Cmd: Ctrl+O, Ctrl+P, Ctrl+N and Ctrl+K belong to Vim and to the shell. Until now they opened Add Project, Quick Open, a new thread and the command palette, also from a shell.
- Esc in a file with Vim keys no longer restores a maximized side panel.

Not in this change: Vim keys in the message box, in diffs and in the editor of an action, plugins or a `.vimrc`, surrounds, `p` from the clipboard (Cmd+V pastes it), and keys to move between the panel and the conversation. Neovim itself runs in a terminal of the side panel, as before.

## Capabilities

### New Capabilities

- `file-editor`: how the user edits the text of a file in the side panel. For now it holds the Vim keys: the setting, the modes, the commands that save and close, the clipboard, the focus, and what a program for composed letters gets.

### Modified Capabilities

- `keyboard-shortcuts`: Ctrl does not stand for Cmd in a terminal and in a file with Vim keys.
- `side-panel`: Esc keeps its meaning in a file with Vim keys while the panel is maximized.

## Impact

- Frontend: `FileEditor.tsx` with a new `vimMode.ts` beside it, `matchShortcut` in `keyboardShortcuts.ts`, the focus and Esc in `RightPanel.tsx`, a switch in `KeyboardShortcutsSection.tsx`, one saved field in `useUiStore.ts`.
- Backend: a command `secure_input` that calls two functions of macOS, and the end of it when the window loses the focus or the page loads again.
- README: the setting.
- New dependency: `@replit/codemirror-vim` 6.4 with its engine `@replit/codemirror-vim-core`, both MIT, 39 KB compressed. The packages that it needs are already there. No new crate.
