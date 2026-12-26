# Tasks

Run only the tests named in a task, with at most six workers (`vitest --maxWorkers=6`, `cargo test -j 6`).

## 1. Keys that the app takes

- [x] 1.1 Leave out the Ctrl aliases in `matchShortcut` on macOS when the key comes from a terminal or from an element with `data-vim`, and keep the shortcuts whose own keys these are; verify in `keyboardShortcuts.test.tsx` for a terminal, an editor with Vim keys, the message box, and a shortcut that the user set to Ctrl
- [x] 1.2 Leave Esc to a file with Vim keys while the panel is maximized; verify in `sidePanel.test.tsx` that Esc in it keeps the panel maximized and that Esc on the panel still restores it

## 2. Secure input

- [x] 2.1 Add `secure_input.rs` with the command `secure_input`, which calls macOS only when the state changes, and end it when the main window loses the focus and when its page loads; verify with a Rust test that turning it on twice and off once leaves macOS as it was, and with `cargo check`
- [x] 2.2 Add `secureInput` to `api.ts`; verify with `pnpm typecheck`

## 3. The editor

- [x] 3.1 Add `@replit/codemirror-vim`; verify that `pnpm-lock.yaml` gains only this package and its engine
- [x] 3.2 Write `vimMode.ts` as design.md describes it: the commands that save and close, `jk`, the clipboard, secure input, the three keys of macOS, the scrolling of visual line mode, and the colors; put it into `FileEditor` behind the field `vimMode` of the UI store, which is saved and off from the start; verify in a new `vimFileEditor.test.tsx` the scenarios of "The editor has the modes of Vim" except the wide file, all of "Commands save and close a file", a named register, when secure input goes on and off, and that nothing of this happens with the setting off
- [x] 3.3 Give the focus of the panel or of its tabs to the text of a file with Vim keys, once it is loaded; verify in `sidePanel.test.tsx` for a file that is opened, for the tab that follows a closed one, for a file chosen in the tree, and for a session that comes on view

## 4. The setting

- [x] 4.1 Add the switch "Vim keys in the file editor" above the list of shortcuts, with a hint that names `jk` and `:w`; verify in `keyboardShortcuts.test.tsx` that it turns the field on and off, and in `vimFileEditor.test.tsx` that an open file with unsaved edits follows at once and keeps them
- [x] 4.2 Describe it in `README.md` under "Working with Herdsman"; verify that the text names the setting as the page does

## 5. Integration check

- [x] 5.1 In WebKit with the `?mock` view: Quick Open and then `j`, `:q` from one file to the next, `:q` with "Cancel", `ciw`, `V` on a line wider than the editor, Ctrl+O, Ctrl+P, Ctrl+N and Ctrl+K in the file and in a terminal, Cmd+S, and Esc in a maximized panel; look at normal, insert and visual mode and at the setting in Light, Dark and Nord; verify with the screenshots and with `spacingScale.test.ts`
- [x] 5.2 In a real WKWebView with the real command: secure input is on in normal mode with the focus, and off in insert mode, in the search prompt, after the editor loses the focus, and after the page loads again; verify by asking macOS after each step

## Workflow follow-up

- Only the user can type through OpenKey: `w`, `dd` and `cw` in normal mode with Vietnamese on, then a Vietnamese word in insert mode and in the message box.
- Archive the change after it is merged.
