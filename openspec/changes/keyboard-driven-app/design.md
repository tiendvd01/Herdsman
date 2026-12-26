# Design

## Context

See proposal.md for the motivation. What shapes the approach:

- The app has one list of shortcuts, `shortcuts` in `keyboardShortcuts.ts`. Settings, the hints on buttons and the command palette read it, and `CommandDialog` listens on the window before everything else and runs them. A shortcut needs at least one of Cmd, Ctrl and Option, which also keeps it away from programs that compose letters, such as OpenKey.
- `Cmd+W` already acts on what the user works in: the tab of the side panel that has the focus, or else the session.
- The sidebar is taken out of the page while it is hidden, so the order of its rows cannot be read from there.
- `isDialogOpen` switches the shortcuts off while a dialog is open. The details of a pull request are a Radix dialog too, but lie beside their list and are not modal.
- Tried on 2026-12-26 in a hidden WKWebView with real key events: each of the new combinations reaches the page with the expected code, changes no text in a field, and goes to the menu bar only when the page leaves it.

## Goals / Non-Goals

**Goals:**

- The daily round works without the mouse: thread, answer, changes, terminal, next thread.
- The same keys as in the other tools of the user where they fit, and one rule for which keys a default may use.

**Non-Goals:**

- A key for everything. What is rare stays in the command palette and on the Tab key.
- Sequences of keys, or modes outside of the file editor.

## Decisions

### 1. The defaults

A default is free when neither macOS uses it in every app (system shortcuts, menu bar, Services, editing of text) nor the app has it, where "the app" includes CodeMirror in the file editor. Among the free ones, those that the user knows from Herdr, Ghostty, T3 Code and Zed come first.

| Shortcut | Default | Known from |
| --- | --- | --- |
| Next / Previous Thread or Tab | Cmd+Shift+] / [ | T3 Code (threads), Ghostty and Herdr (tabs) |
| Next Thread Waiting for You | Cmd+Shift+J | – ("jump") |
| Allow / Deny Request | Cmd+Y / Cmd+Option+Z | Zed |
| Choose Model and Permissions | Cmd+Option+/ | Zed |
| Focus Area on the Left / Right | Cmd+Option+Left / Right | Ghostty, Herdr |
| Open Files | Cmd+Shift+E | Zed |
| Open Diff | Cmd+Shift+G | Herdr and Zed of the user |
| Maximize Side Panel | Cmd+Shift+Enter | Ghostty, Herdr |
| New Terminal, Split Right / Down | Cmd+T, Cmd+D / Cmd+Shift+D | Ghostty, Herdr |
| Keyboard Shortcuts | Cmd+/ | Herdr |

Left out for this reason: Cmd+Shift+M for the model as in T3 Code and Cmd+Shift+A for what waits (Services of macOS open a manual page with them), Cmd+Shift+U (the file editor), Cmd+] and Cmd+[ for threads as in Herdr (indent in the file editor).

Two defaults are also keys of the file editor, Cmd+D and Cmd+/. The first one only counts in a terminal, and the second one does not count in the text of a file.

Cmd+Y was on the list of reserved keys, because Ctrl+Y repeats an edit on Windows and Linux. It stays reserved there, and Allow has Ctrl+Shift+Y on these systems.

### 2. New entries in the same list

Each new shortcut is an entry of `shortcuts`, now with a group for Settings, and its ID goes into `newDefaults`. That is the rule that `New Thread` got: when a saved shortcut has the keys, the new one is unassigned. Without it, reading the saved shortcuts would fail on the conflict and drop all of them.

### 3. One pair of keys for threads and tabs

What the pair moves through depends on the focus, as with Cmd+W. T3 Code does the same with its terminals. Alternative: two pairs. It would need four keys, and the free ones left for the second pair are known from nowhere.

### 4. Which session is next

`sessionShelves` in `sessions.ts` gives the two shelves of the sidebar, and both the sidebar and the shortcut use it. Workers that are collapsed are left out, because showing one would open their group. Drafts and settled sessions are left out too: the pair is for the threads that run.

What waits is found in the lists of all projects that the title bar has loaded anyway. The order is that of the lists, and the search starts after the one on view, so that every press goes on and none is skipped. The session and the side chat on view count as seen.

### 5. The shortcut presses the button that is on view

Allow, Deny, the model picker, a split and a tab of the panel are pressed where they are drawn, as the shortcuts for projects and for closing do already. The button knows best whether it is disabled or busy, and nothing can be answered that the user does not see. Alternative: a store with the actions on view. It would repeat this state for no gain.

The conversation is chosen as for "find": the one with the focus, else the one in the centre, else the side chat.

### 6. A request takes the keys only after half a second

A card answers to the keys, and shows them, once it has been on top for 500 ms. Otherwise a press that was meant for the request before, or a second press by mistake, would allow something that the user has not read. Browsers protect their dialogs in the same way.

### 7. Areas

The areas are looked up at the press: the sidebar, the conversation in the centre, the side panel, and each further terminal of its tab. What is hidden or inert does not count, so a maximized panel is next to the sidebar. In the panel the focus goes to the first of these that is on view: the text of a file, or what scrolls it when it can only be read, a terminal or message box, a preview, the tree of files, a search field. Otherwise it goes to the panel itself, where the letters of its empty list and the page keys work.

### 8. Page keys

`CommandDialog` handles them next to the shortcuts, since they have no modifier and no entry in the list. Elements that can be scrolled this way carry `data-page-keys`: the viewport of a conversation, the list of changes, the log. The conversation keeps the place of the reader until the user scrolls, which it learns from the wheel, so the function sends it a wheel event before it scrolls.

### 9. Rows

`navigateChangedFiles` becomes `navigateRows`, with j and k and a selector for the rows, and moves to `src/lib`. The threads and the GitHub lists mark their rows with `data-row`. The GitHub list listens on the document, because after the command palette the focus is on `main`, above the list.

### 10. Details are no dialog

The drawer carries `data-beside`, and `isDialogOpen` passes over it. Alternative: another role. The role is right for assistive technology.

## Risks / Trade-offs

- [The order of the sidebar changes when a turn ends, so "next" can be another thread than a moment ago] → It is always the one that the sidebar shows below. For what needs the user there is Cmd+Shift+J.
- [Cmd+Shift+G means "find previous" in some apps] → The app has no such command, and the user has the key for changes in two other tools. It can be changed.
- [Cmd+Y is easy to press] → It needs Cmd, answers only what is on view for half a second, and shows on the button.
- [A press on a button through the page breaks when the mark on it goes missing] → Each mark has a test that presses the real button.
