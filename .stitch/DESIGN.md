---
name: Herdsman
colors:
  background: '#f9f9fb'
  on-background: '#1d1d1f'
  surface: '#f9f9fb'
  surface-dim: '#e3e3e5'
  surface-bright: '#ffffff'
  surface-container-lowest: '#ffffff'
  surface-container-low: '#eeeef0'
  surface-container: '#eaeaec'
  surface-container-high: '#e3e3e5'
  surface-container-highest: '#dfdfe1'
  surface-variant: '#eeeef0'
  on-surface: '#1d1d1f'
  on-surface-variant: '#565658'
  inverse-surface: '#1c1c1e'
  inverse-on-surface: '#eeeeef'
  outline: '#e3e3e5'
  outline-variant: '#e3e3e5'
  surface-tint: '#0061d3'
  primary: '#0061d3'
  on-primary: '#ffffff'
  primary-container: '#1a7de8'
  on-primary-container: '#ffffff'
  inverse-primary: '#85c9ff'
  secondary: '#565658'
  on-secondary: '#ffffff'
  secondary-container: '#e3e3e5'
  on-secondary-container: '#1d1d1f'
  tertiary: '#ffcc00'
  on-tertiary: '#1d1d1f'
  tertiary-container: '#ffcc00'
  on-tertiary-container: '#1d1d1f'
  error: '#b01016'
  on-error: '#ffffff'
  error-container: '#ff383c'
  on-error-container: '#ffffff'
  success: '#0f6428'
  success-container: '#34c759'
  info: '#0060c2'
  info-container: '#0088ff'
  warning: '#7a5600'
  warning-container: '#ffcc00'
typography:
  headline-lg:
    fontFamily: SF Pro
    fontSize: 16px
    fontWeight: '700'
    lineHeight: 24px
    letterSpacing: '0'
  headline-md:
    fontFamily: SF Pro
    fontSize: 13px
    fontWeight: '600'
    lineHeight: 19.5px
    letterSpacing: '0'
  body-md:
    fontFamily: SF Pro
    fontSize: 13px
    fontWeight: '400'
    lineHeight: 19.5px
    letterSpacing: '0'
  body-sm:
    fontFamily: SF Pro
    fontSize: 12px
    fontWeight: '400'
    lineHeight: 17.4px
    letterSpacing: '0'
  label-md:
    fontFamily: SF Pro
    fontSize: 13px
    fontWeight: '500'
    lineHeight: 19.5px
    letterSpacing: '0'
  code-md:
    fontFamily: SF Mono
    fontSize: 12px
    fontWeight: '400'
    lineHeight: 17.4px
    letterSpacing: '0'
rounded:
  sm: 6.6px
  DEFAULT: 11px
  md: 8.8px
  lg: 11px
  xl: 15px
  2xl: 18px
  3xl: 24px
  full: 9999px
spacing:
  unit: 3.6px
  xs: 3.6px
  sm: 7.2px
  md: 14.4px
  lg: 21.6px
  xl: 28.8px
  gutter: 7.2px
  margin-desktop: 7.2px
---

# Design System: Herdsman

## 1. Visual Theme & Atmosphere

Herdsman is a dense desktop workbench for running and supervising AI coding agents across projects and git worktrees.
Its look is Liquid Glass, as in macOS 26. The window lets the desktop through, blurred and tinted. The content lies on it, and what controls the content floats above as glass, which bends the light at its rim and takes on the colours behind it.

Four rules carry the look:

1. **Two layers.** The conversation, lists, cards and code are content and lie on the window. Side panels, tabs, toolbar buttons, the message box, cards that wait for an answer, menus, dialogs and drawers control it and are glass. Content scrolls below the glass.
2. **Never glass on glass.** On a panel of glass, controls and rows are fills: see-through ink, from quiet to strong.
3. **No outlines.** Space, fills and concentric corners part things. A hairline only parts the rows of a list.
4. **Color tells a state**: blue works, yellow waits for the user, green is done, passed or connected, red has failed, purple is merged. A state always has its color, the same in every theme. Color also tells apart what is hard to read by shape alone: the logos of agents, file types, the lines of git, code, charts, and the colors that the user chose for a project or a provider. The main action and the icon of the current place have the accent of the theme. All else is neutral.

Spacing follows a compact 3.6px step and type sits at 12 to 13px, so a lot of information fits on screen.

## 2. Themes, Colors & Roles

There are five built-in themes, and the user can add files of their own. A theme is a tint of the window (`ground`), a tint of the glass (`pane`) and an accent (`primary`, `primary_top`, `tint`). The states never change with it. The user can set the transparency of the window in Settings → Appearance, which replaces that of `ground` in every theme, and the blur of the desktop behind it.

| Theme | Look |
| --- | --- |
| **Dark** (default for dark) | neutral, blue accent |
| **Graphite** | nearly black, white main action |
| **Midnight** | indigo window and accent |
| **Light** (default for light) | neutral, blue accent |
| **Sand** | cream window, black main action |

The colors are the system colors of macOS 26, read with `NSColor`:

| State | Fill, dark / light | Text, dark / light |
| --- | --- | --- |
| Works | #0091ff / #0088ff | #85c9ff / #0060c2 |
| Waits for the user | #ffd600 / #ffcc00 | #ffd600 / #7a5600 |
| Done, passed, connected | #30d158 / #34c759 | #6be38a / #0f6428 |
| Failed, deletes | #ff4245 / #ff383c | #ffa0a2 / #b01016 |
| Merged | purple | #e26bf5 / #9b1fb8 |

### Fills
From quiet to strong: `muted`, `accent` (a hovered row), `surface` (a control or a field), `secondary` (a chip without a state, a key hint), `selected` (where the user is: the active screen, the selected row and tab). On the window, `card` holds what the agent did and `bubble` what the user wrote. `code` and `term_bg` are recesses for code and logs. All of them are see-through, so they are not stacked without need, and what sticks over scrolling content blurs what is below it.

### Text
`foreground` for text and icons, `muted_foreground` for descriptions, hints, times and inactive tabs. Every pair of text and ground has at least 4.5:1, measured in a picture of the window over the wallpaper, not only on paper.

### Identity
- **Projects**: the letter tile is neutral. The user can give it teal, orange, pink, lime, sky or violet, with a dark letter, the same in every theme. The favicon or logo of a project takes the place of its letter everywhere, also when the project is closed. In the settings of the project the user can choose another picture, or one of the six colors, which shows the letter.
- **Providers**: the mark of an account is the logo of its agent with a dot at its lower right in one of the six project colors. A provider without a color shows the plain logo, and its name is in the tooltip.
- Engine logos and file icons have their own colors. Code has the colors of Xcode.
- Pull requests: open is green, a draft grey, merged purple and closed red, in lists, thread rows and details. An open issue is green and a closed one purple.

## 3. Typography Rules

- The font of the system, **SF Pro**, for all UI text, and **SF Mono** for code, paths, branches and the terminal. Geist is bundled as a choice.
- Titles of screens and threads: 16px bold. Sections of a panel: 13px semibold.
- Conversation text: 14px. Body and controls: 13px, regular for text and medium 500 for controls. Secondary text, chips and the status bar: 12px.
- Text sizes jump in small steps (12 / 13 / 14 / 16 / 18px). Line height is 1.45 to 1.5, and titles that wrap in dialogs sit at 1.25.

## 4. Component Stylings

### Glass
- The class `glass` with a radius, or `tile` for a panel of the window. From macOS 26 it is the material of the system, which bends, blurs and darkens by itself (`-apple-visual-effect`). On an older macOS and in a browser WebKit blurs below a denser tint. With "Reduce transparency" it is solid.
- A soft shadow lifts it, and its upper rim catches the light.
- Radii: panels of the window 18px, dialogs, waiting cards and the message box 24px, popups and cards 18px, code 15px, rows 11px. Buttons, tabs, chips and search fields are capsules. Inner corners are concentric with outer ones.

### Buttons
- Main action: a capsule in the accent, lit from above, with a soft glow. One per view.
- On glass, the others are a fill (`outline`, `raised`) or nothing until the pointer comes (`ghost`, `muted`). A pressed toggle is a stronger fill.
- Over content a button is glass itself and mostly round. A toggle that is on has its icon in the accent.
- Delete: red. Permission bypass: yellow in its menu, and a yellow icon in the message box.
- 25 to 32px tall, 16px Lucide icons. A press shrinks the button a little. Focus shows a 2px ring in the accent.

### Cards
- What the agent did, such as a tool call, a repository or a tile of the Dashboard, is a `card` fill without an outline.
- The card that waits for Allow or Deny is glass with a yellow rim and a faint warm light at its top left, the yellow robot, the title in the text color, and Allow as the main action.
- A question of the thread's own agent sits on the top edge of the message box, because the box takes the answer. It has the plain rim of glass; the yellow robot and the warm light say that it waits. The options are quiet rows with a key hint, and the picked ones are a stronger fill.
- A note that is due for review is a card that waits for an answer. A note that is not due is a quiet card that says when it comes back.

### Navigation
- The title bar (50px) has the open projects as tabs in one capsule of glass, with their logo or letter tile. The selected tab is a fill. A yellow count says how many threads wait. At its right end are two round buttons of glass, for the thread details and the side panel.
- The navigation rail is a panel of glass with the icon and the name of the app at its top. Settings opens a dialog and sits at the bottom with the button that folds the rail. Open, the rail names its groups and shows a yellow count of what is unread, or of the notes to review; folded, it shows only the icons and a yellow dot. The active screen is a fill with its icon in the accent.
- Settings are a large dialog of glass. On the left are the sections, like the rows of the rail; the header says Settings / the section, so the content has no title of its own. The content is in groups, like the System Settings of macOS.
- The sidebar lists the threads of the project: a robot, the title and the time, and below them the branch and the engine. The selected row is a fill. While workers of a thread run or wait, a third line has a small robot for each in the color of its state, lying over each other with one that waits on top, and says how many there are and how many wait. The robots spread on hover, and more than four lie closer. A thread that only waits for a background task says "Waiting" at the end of its second line. Settled threads are quiet: one line without a robot.
- The side panel is a panel of glass with only the tabs that the user opened. The one on view is a fill, a file that the next one replaces is in italics, and a dot in place of the cross says that edits are not saved. The "+" after them and the list in an empty panel offer the same. An entry that cannot be opened yet is dimmed and says what it needs in place of its key. A worker has the robot of its state in place of the icon, and so have a subagent and a side chat, with its first question as the name. A command in the background has the icon of a terminal. The terminals of the folder come after the other tabs, with the robot of an action that runs or has failed in place of the icon. Terminals that share a tab have hairlines between them, and each has a thin line with its name and a cross.
- The thread details are a panel of glass (280px) at the top right of the thread. The conversation passes below it, and its scroll bar is at the edge of the window. Where there is no room it opens over the conversation. Its parts are Actions, Git, Plan, Agents, Terminals and Usage, each with a title and a count or a name in quiet text at the right. A part without anything to show is left out. Workers, subagents and side chats have the same rows: a robot in the color of the state, the name, and the state at the right in the same words. While it lies beside the conversation, the action button of the title line and the setup of the worktree above the message box are not there; what waits for an answer, and the chip for a side chat that waits or a worker that is stuck, stay above the message box.
- The status bar lies on the window and says as much as it can with icons; the words are in the tooltips.

### Inputs & Forms
- A fill without an outline, a leading search icon, a trailing key hint. Search fields are capsules.
- Switches are those of macOS, with the accent when they are on. The chosen item of a group is a fill inside a capsule.

### Status
- **Robots** show the state of a thread or an agent: a head of glass in the color of the state, with a dark visor and the eyes. Upright eyes on blue work, three dots on blue wait for a background task, round eyes on yellow wait for the user, smiling eyes on green are done, crossed eyes on red have failed. Flat eyes on clear glass rest, and closed ones sleep. The eyes tell the state without the color.
- **Chips** are tinted capsules with text of the same hue, so they do not look like buttons.
- The issues of a repository are one card, and so are its pull requests: a quiet head with the icon of its project, the name and the count folds the card, and the rows follow. The icon at the start of the head or of a row turns into its checkbox under the pointer, with the focus, and everywhere while something is selected. The actions for the selection are then on the line of the filters.
- An unread issue or pull request has a bold title and a yellow dot. In the Inbox its chip says what somebody did last, with who and when, in the color of its state while it is unread.
- In the Timeline what people wrote is a quiet fill and an event is a line. What the user opened it for has a yellow rim and a yellow chip.
- Usage meters are green, yellow from 80% and red from 95%.
- On the Dashboard a provider has one color in the chart, the legend and the list of models: its own, else the one of its logo. The colors are in `SERIES` in `src/theme/roles.ts`.

### Motion
- No state jumps. Colors, dimming and arrows change in 150ms, and what a new state brings in fades in (`appear`, 200ms). Only the highlight that follows the arrow keys in a menu moves at once.
- A robot blinks into its next state: the old eyes shut, its color changes, the new eyes open. While it works, its light pulses and it blinks slowly, once every three seconds.
- A thread glides to its new place in the sidebar (300ms), also from one group to another. A new one fades in, and one that is being settled is dimmed.
- Stop grows out of the resting Send button, and moves aside when a message brings Send back. A project tab opens and closes the place of its robot.
- What opens under a line, such as the details of a tool call or the thinking, grows to its height and shuts again (200ms), and what is below it moves along. Only the files of the Diff tab open at once.
- A message in the corner makes room for itself, and the others close up when it goes.
- While the app starts, its icon stands alone in the middle of the window, a fifth of it high. It fades out (200ms) when the projects and their threads are there.
- With reduced motion all of it changes at once.

### Conversation
- It has no panel. It fades out below the title line and passes below the message box, the waiting cards and the strips above it.
- The user's message is a bubble with one tight corner at the bottom right. The agent's answer is plain text on the window.
- A compaction is a thin muted line across the conversation with its icon and name in the middle.
- A tool call is named in words, such as "Skill · claude-api" or "codegraph · explore", with a chip for its result. Its input and an answer in JSON are lists with a field on each line, and an answer in Markdown is drawn. JSON itself shows only deep inside such a list.
- The message box is glass. Its Send button is the main action, and Stop looks the same with a square. While it takes an answer, the main action is Next or Send answers, in words.
- A question that has ended is a quiet card: the question in quiet text, and the answer below it in medium weight.

## 5. Layout Principles

Full-window desktop shell, no max width. Columns from left to right: navigation rail (184px, folded 61px), threads (232px), thread, side panel (600px). Panels stand 7px from each other and from the edge of the window. The thread takes the rest, and its conversation stays centered.

Base step 3.6px (Tailwind spacing set to 0.225rem). Common paddings are 7px, 11px and 14px. Lists and controls are left-aligned; empty states are centered with a title, a short description and one main action, without a box.

Desktop-only (Tauri app, at least 960×600). Side panels collapse rather than reflow. Pointer-first sizing: 25 to 32px controls.

## 6. Design System Notes for Stitch Generation

"Liquid Glass for a dense desktop developer tool, as in macOS 26: a window that shows the blurred desktop, content without panels on it, and floating panels, capsules and round buttons of glass above; no outlines; see-through neutral fills on the glass; system colors only for states (blue works, yellow waits, green done, red failed, purple merged); SF Pro 13px."

Change one panel at a time. Before you add glass, an outline or a color, check the four rules in section 1.

## 7. Implementing the Look in Herdsman

| To change | Edit |
| --- | --- |
| The glass (`glass`, `tile`), the main action (`lit`), spacing, type scale, radii, bar heights | `src/styles/design-tokens.css` |
| The glass behind the window | `src-tauri/src/glass.rs` |
| A built-in theme | Its file in `src/theme/builtin/`. Roles, and how a theme that does not set one gets it, are in `src/theme/roles.ts`. Run `pnpm theme:gen` afterwards. |
| Buttons, inputs, chips, robots, menus, dialogs | The primitives in `src/components/ui/` |
| Title bar, navigation rail, status bar, panels | `src/components/project/ProjectBar.tsx` and `src/components/layout/` |
| Thread rows and the thread header | `src/components/session/` |

- The system fills the whole layer of an element with glass, so `glass` puts it on a layer of its own. An element with `glass` must not scroll itself, and must not lie in one with a mask, a filter or a lasting opacity.
- Use the utilities of the roles, such as `bg-card`, `bg-selected` and `text-muted-foreground`, so that components follow the theme. For what cannot draw a see-through color, such as Mermaid or a chart, take `solidColors`.
- Chrome cannot show this glass. Check a change in the app or in a see-through window of WebKit (`?mock=clear`), in Dark, Light and one more theme, over a dark and a light wallpaper.
