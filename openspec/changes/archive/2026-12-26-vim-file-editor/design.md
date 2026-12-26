# Design

## Context

See proposal.md for the motivation. What shapes the approach, tried on 2026-12-26 with real keys in WebKit, on a copy of the app:

- The editor of a file is CodeMirror 6. The package `@replit/codemirror-vim` works with the installed versions as it is, and adds 39 KB compressed. Motions, visual mode, undo, macros and `:` commands need nothing else.
- With only the package, four things of the app are in its way. The app listens for its shortcuts on the window before the editor does, and on macOS seven of them also answer to Ctrl. Esc in normal mode restores a maximized panel. CodeMirror and WebKit edit text with Ctrl+H, Ctrl+K and Ctrl+T, also in normal mode. A read-only file is not editable in the DOM, so it never gets the focus.
- OpenKey rewrites keys before an app gets them, and remembers for each app whether it is on. On the Mac of the user it is off in Zed and Ghostty and on in Herdsman, because messages are written there. Its engine, built from its source and asked with the options of that Mac, answers `w` with `ư`, and the second `d` of `dd` with an empty character, two Backspaces and `đ`. The package reads such a letter as the key `a`: `w` does not move and `dd` deletes nothing, both start insert mode, and what the user presses next is written into the file.
- macOS keeps keys from such programs while secure input is on, as it is in a password field. Apple's technical note TN2150 says that this holds for all apps, also while the process that turned it on is in the background, and asks to turn it off then.

## Goals / Non-Goals

**Goals:**

- What Vim users press without thinking does what they expect, or nothing. It never opens a dialog and never changes text by surprise.
- With the setting off, the editor is as before.

**Non-Goals:**

- Being Neovim: no plugins, no configuration file, no own language server features.
- Vim keys for other text fields.

## Decisions

### 1. The package in the editor that is there

`vimMode.ts` beside `FileEditor.tsx` holds everything about Vim and gives one extension, which comes first in the list of the editor. The tab, the draft, the refresh while an agent writes, the undo history and the question about unsaved edits stay what they are.

The commands and mappings of the package are the same for all editors, so they are defined once, when the module loads. An editor says through a facet what saving and closing mean in it. `FileEditor` keeps these two functions in one ref, which its Save button and Cmd+S use too.

Alternatives: Neovim in a terminal tab works today, but the app does not know its files, so closing the tab would lose edits without a question. A drawn Neovim (`--embed`) would mean a second editor with its own rendering. Own keymaps would be Vim only in name.

### 2. Secure input while keys are commands

A small plugin of the editor knows when its text has the focus and is not in insert mode, and tells the backend with `secure_input`. The backend calls `EnableSecureEventInput` or `DisableSecureEventInput`. macOS counts these calls, so it makes one only when the state changes. WebKit does the same for a password field.

It has to end when the app is no longer in front, or no app on the Mac composes letters any more. The plugin follows the focus and blur events of the text. The backend also ends it when the window loses the focus and when the page loads, for a page that was reloaded or has crashed in the meantime.

Alternatives:

- Working out the pressed key from what OpenKey sends. Tried with 40,000 random lines of Vim keys and its real engine: `}` and `W` both arrive as `Ư`, and `]` and `w` as `ư`, so it cannot be right.
- Leaving it to the user, who would have to switch OpenKey with every change between a message and a file.
- Keeping the focus in a hidden password field in normal mode. It needs no backend, but copying, pasting, the mouse and the cursor would all have to be passed on.

### 3. The aliases with Ctrl give way, in the function that finds them

`matchShortcut` leaves out the Ctrl aliases when the key comes from a terminal or from an editor with Vim keys, which has the attribute `data-vim`. It still finds the shortcut whose own keys these are, so a shortcut that the user moved to Ctrl works everywhere. On other systems Ctrl is the only modifier of the app, and nothing changes.

Terminals are included because it is the same fault: Ctrl+P in a shell opened Quick Open. Alternative: stop the keys in the editor. That comes too late, since the app listens first.

### 4. The panel hands its focus on to the text

The panel takes the focus for what the user opens. An effect after that one gives it to the text of a file with Vim keys, once the file is loaded, when it is on the panel itself or on its tabs. From the tree and from everything outside of the panel it takes nothing, so the rules for a session that comes on view stay as they are.

### 5. Small things in `vimMode.ts`

- Ctrl+H, Ctrl+K and Ctrl+T do nothing outside of insert mode.
- What is written in insert mode is one step for `u`, with the change of the command that started it. CodeMirror starts a new step after a pause, a new line and every change of the cursor, so that `ciw`, a word and `u` left nothing where the old word had been. Changes in insert mode are passed on as those of a composition, which its history always adds to the change before.
- In visual line mode the selection ends where its last line ends. CodeMirror would scroll there and hide the start of all lines, so a scroll handler only follows the line up and down.
- The clipboard gets what goes into no named register, by wrapping the function of the package that fills the registers. This is what `clipboard=unnamedplus` does in Neovim and what Zed does.
- A read-only file is editable in the DOM with Vim keys on. Its state is read-only, which the package respects.
- The cursor does not blink, and the colors are those of the app: the selection is that of all other text.
- The panels of CodeMirror have a z-index above all dialogs, so the line with the mode showed through Settings, as the search field of a file did before. The editor now is a stacking context of its own.

## Risks / Trade-offs

- [Secure input was not tried with a person typing through OpenKey] → The mechanism is Apple's, and reports about OpenKey say that it blocks it. The setting is off from the start, and tasks.md names the check that is left for the user.
- [While a file is in normal mode with the focus, other programs that listen to keys, such as text expanders, get none either] → Only then, and never in insert mode.
- [`jk` after a syllable such as "to" becomes a tone mark while OpenKey is on in insert mode] → Esc and Ctrl+[ work there.
- [Registers, macros and the last search are shared by all files] → As in Vim.
- [Turning the setting on or off builds the editor of the open file again, so its undo history starts anew] → The draft stays, and nobody does this often.
- [Seven aliases with Ctrl no longer work from a terminal] → Cmd works everywhere, and the shell gets its own keys back.
