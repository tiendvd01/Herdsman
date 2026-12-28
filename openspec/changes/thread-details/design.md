# Design

## Context

See proposal.md for the motivation. What shapes the approach:

- Nearly all that the card shows is read already, by parts that show it one at a time: `ProjectActions`, `GitRemoteControls`, `DiffPanel`, `WorkerStrip`, `SessionTasks`, `SetupStrip`, `WaitingSideChats`, `AccountUsage`, and the list of pull requests that `AppShell` keeps fresh. The queries are shared by their keys.
- The conversation is up to 1368 px wide and fills the centre, unlike the 768 px of T3 Code. The messages of the user are at its right edge, so a card over it covers them.
- All sessions that were on view stay mounted and laid out, so that they keep their place. A width that only holds for the one on view would make them jump.
- `layoutWidths` gives the widths of the sidebar and the side panel for a window, and both the components and the store use it.
- The sheet of a subagent or a background task (`TaskSheet` in `SessionTasks`) lies over the lower part of the conversation and measures it.

The user saw and approved this picture of the card on 2026-12-26, drawn over the running app, and chose the icon of the button (`square-menu` of Lucide):

```
title bar   [project tabs] [+]                          [=]        [side panel]
+--------------------------------------------------------+ +-----------------+
| Title  (branch)  ...                                   | | side panel      |
+--------------------------------------------------------+ |                 |
|                        [own message] | Actions       + | |                 |
| answer of the agent                  |  Dev server  Running               |
|                                      |  Tests          | |                 |
|                                      |-----------------| |                 |
|                                      | Git             | |                 |
|                                      |  feature/login  | |                 |
|                                      |  #101 Title  CI | |                 |
|                                      |  12 files +340 -52                 |
|                                      |  2 commits to push [Push]          |
|                                      |-----------------| |                 |
| [request: Allow  Deny]               | Plan      3 / 5 | |                 |
| [message box]                        | Agents, Terminals, Usage           |
+--------------------------------------------------------+ +-----------------+
```

## Goals / Non-Goals

**Goals:**

- One card for the centre, built from the parts that exist, which show the same wherever they are.
- Nothing is harder to reach than today while the card is closed.

**Non-Goals:**

- Blocks that the user can choose or order, and a choice for each session. T3 Code has both. They can come when somebody misses them.
- An area of its own for the shortcuts that move the focus. The Tab key goes through the card.
- New Git actions. The card pushes in the cases in which the Diff tab does.

## Decisions

### 1. One card in `SessionPane`, beside the box of the sessions

`SessionDetails` stands next to the box that holds the sessions and the new session chat, in a row. The box gets narrower, and with it every session in it, whether on view or not. The message box, the requests and the sheet of a task lie in this box, so they stay in line with the messages and never lie under the card.

Tried on 2026-12-26 in a conversation of 7849 px: when its column lost 292 px at once and got them back, the row at the top and its offset stayed the same within 1 px, at three places, and the end stayed at the end. So the card comes and goes without an animation of its width, which would lay out a long conversation in every frame.

Alternative: a card inside each `SessionView`, and one more in `NewSessionChat`. It would mount the card once for each session that was on view.

### 2. The width decides where the card lies

`layoutWidths` also gives the width of the centre. The card is 280 px wide with a gap of 12 px. It lies beside the conversation when 640 px are left for this one, the same limit as in T3 Code. In a window of 1728 px with the rail folded and a sidebar of 240 px, that is the case until the side panel is about 480 px wide.

The store has `detailsOpen`, which is saved and true from the start, for the card beside the session, and `detailsOver`, which is not saved, for the one over it. `toggleDetails` changes the one that counts at the present width. The button, the shortcut and the palette all call it.

### 3. Over the conversation it is a popover of its button

Without room the same `SessionDetails` is the content of a popover whose trigger is the button in the title bar, moved down below the title line. Radix then does the focus, Esc and the press outside. It carries `data-beside`, the mark from `keyboard-driven-app` that keeps the shortcuts working. Each entry that leads elsewhere sets `detailsOver` to false, which does nothing while the card lies beside.

### 4. What moves, and only beside the session

While the card lies beside the session, `SessionPane` leaves out `ProjectActions`, and `SessionView` leaves out `SetupStrip`, `WorkerStrip`, the pill of `SessionTasks` and `WaitingSideChats`. In the popover the card shows the same as well, but nothing moves: it is there for a moment, and a conversation that jumps below it would be worse than a worker that shows twice. A side chat in the side panel keeps its own strips, because the card belongs to the session in the centre.

In the window of the proposal this gives the conversation 498 px of height in place of 296.

### 5. Actions first, then Git

Both have a height that hardly changes, so what the user presses there stays in its place while the plan and the agents below get longer and shorter. An action finds its state in the labels of the terminals of the folder (`herdsman.action`, `herdsman.exit`), as the tabs do. The name of the action runs it. `project_action_run` already gives back the terminal of a command that still runs, so one click does the right thing in both cases. The state beside it is a button of its own, because a failed action can be run again or looked at.

"Terminals" lists what is left: shells, commands from code blocks, and those of an action that was deleted. So no terminal is in the card twice, and none is missing.

### 6. The sheet of a task stays in the conversation

Replaced: a subagent and a background command now have a tab in the side panel, and the sheet and the pill are gone. See the specs `side-panel` and `session-status`.

`SessionTasks` is split: a hook collects the tasks, a list shows them, and the pill, the card and the sheet use these. Which task the sheet shows moves from its state into a small store with the session and the button that opened it. So the card can open it, it lies over the conversation only, and Esc gives the focus back to the entry in the card. A press in the card does not close the sheet, like one in the conversation.

### 7. Workers look the same in both places

The rows of `WorkerStrip` move as they are. At the width of the card their buttons show only icons, which the strip does already in a narrow window. Tried at 277 px: the buttons take a line of their own, and a worker is 94 to 110 px high. So below that width they stand at the end of the line with the title. A follow-up that the user writes is kept by the ID of the worker, because the row can change its place meanwhile.

### 8. Git reads what the Diff tab reads

- The uncommitted changes come from the query of the Diff tab, every 5 seconds while one of them is on view. One read starts four Git processes and took 62 to 86 ms in four repositories with 778 to 4537 files. A lighter command of its own would be a second truth beside the Diff tab for no gain at this cost.
- Branch and push state come from `useGitRemoteStatus`, every 15 seconds. The conditions for a push move from `GitRemoteControls` into a hook that both use.
- The pull request comes from the list that `AppShell` refreshes each minute, read from the cache as `ConversationLink` does. The choice among several for one branch moves from `SessionList` into a function that both use. The card also applies it to a branch in the project folder.

The card shows what is not committed, not all that the branch changed: that is what the user has to act on, and the pull request leads to the rest.

### 9. The plan is the last list of steps in the log

Claude and Codex both report their list as an `activity` item of the kind `checklist`, a new one for each turn. The card takes the last one, going back from the end, and stops at a turn that ended without one. So an abandoned list goes, a list does not blink at the start of a turn, and only the last turns are read. The function is pure and gets a test for each scenario of the spec. The list shows up to seven steps and then scrolls.

### 10. Limits come from the status bar

`AccountUsage` in the status bar asks for the limits of every account that is on, every 30 seconds, and puts them into the store. The card only reads them, for the provider of the session or the one chosen in the new session chat. What `AccountUsage` does with them moves into a hook that both use.

### 11. The button follows the end of the centre

In the title bar the button is followed by an empty space as wide as the side panel, less the button of the panel. This space is part of the bar, so project tabs shrink and scroll before it instead of lying under the button, and the window can be moved with it. It changes its width together with the panel. Alternative: the button at the end of the title line, where the action button was. It would need no space in the title bar, but the user drew it in the bar.

### 12. Cmd+Shift+I

Free by the rule of `keyboard-driven-app`: neither macOS nor the app has a use for it, and the I stands for information. Cmd+I selects the surrounding syntax in the file editor. T3 Code has Cmd+Shift+B for the same card, but a Service of macOS sends a file by Bluetooth with it when the path of one is selected, and paths are what a conversation is full of. The ID `session-details` goes into `newDefaults`, so a saved shortcut keeps its keys.

## Risks / Trade-offs

- [Something that the user opens from the card opens the side panel, and that can take the room of the card] → The card is back as soon as there is room. The width of the panel is the choice of the user, and the app keeps it.
- [Moving parts change their place with the width of the window, so a list can be above the message box one moment and in the card the next] → One rule for all of them, and one function that decides it.
- [Git runs every 5 seconds as long as the app is on view, also while nobody looks at the Diff tab] → Measured above. The reads stop while the window is hidden, as for every query of the app.
- [In a low window the agents can be below the end of the card] → What waits for the user still shows: requests above the message box, and the session and its project marked in the sidebar and in the title bar.
- [The card is on from the start, so the app looks different after the update] → One press on its button hides it for good.
