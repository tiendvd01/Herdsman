---
name: Herdsman
colors:
  background: '#e5e5e4'
  on-background: '#1c1c1a'
  surface: '#fefefd'
  surface-dim: '#e1e1e0'
  surface-bright: '#ffffff'
  surface-container-lowest: '#ffffff'
  surface-container-low: '#fefefd'
  surface-container: '#f4f4f3'
  surface-container-high: '#efefee'
  surface-container-highest: '#e1e1e0'
  surface-variant: '#efefee'
  on-surface: '#1c1c1a'
  on-surface-variant: '#5b5b57'
  inverse-surface: '#161617'
  inverse-on-surface: '#ececea'
  outline: '#1c1c1a'
  outline-variant: '#dbdbda'
  surface-tint: '#1c1c1a'
  primary: '#1c1c1a'
  on-primary: '#ffffff'
  primary-container: '#e1e1e0'
  on-primary-container: '#1c1c1a'
  inverse-primary: '#f2f2ef'
  secondary: '#5b5b57'
  on-secondary: '#ffffff'
  secondary-container: '#e1e1e0'
  on-secondary-container: '#1c1c1a'
  tertiary: '#ffe08a'
  on-tertiary: '#1c1c1a'
  tertiary-container: '#ffe08a'
  on-tertiary-container: '#1c1c1a'
  error: '#a42e26'
  on-error: '#ffffff'
  error-container: '#f8bab3'
  on-error-container: '#1c1c1a'
  success: '#22683a'
  success-container: '#abe3b5'
  info: '#254d9e'
  info-container: '#b3d1fe'
  warning: '#1c1c1a'
  warning-container: '#ffe08a'
typography:
  headline-lg:
    fontFamily: Barlow
    fontSize: 17px
    fontWeight: '800'
    lineHeight: 25.5px
    letterSpacing: '0'
  headline-md:
    fontFamily: Barlow
    fontSize: 15px
    fontWeight: '800'
    lineHeight: 22.5px
    letterSpacing: '0'
  headline-sm:
    fontFamily: Geist
    fontSize: 13px
    fontWeight: '600'
    lineHeight: 19.5px
    letterSpacing: '0'
  body-md:
    fontFamily: Geist
    fontSize: 13px
    fontWeight: '400'
    lineHeight: 19.5px
    letterSpacing: '0'
  body-sm:
    fontFamily: Geist
    fontSize: 12px
    fontWeight: '400'
    lineHeight: 17.4px
    letterSpacing: '0'
  label-md:
    fontFamily: Geist
    fontSize: 13px
    fontWeight: '500'
    lineHeight: 19.5px
    letterSpacing: '0'
  code-md:
    fontFamily: Geist Mono
    fontSize: 12px
    fontWeight: '400'
    lineHeight: 17.4px
    letterSpacing: '0'
rounded:
  sm: 6px
  DEFAULT: 8px
  md: 8px
  lg: 10px
  xl: 14px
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

Herdsman is a dense desktop workbench for running and supervising AI coding
agents across projects and git worktrees. Its look is a soft neobrutalism on
neutral colors: white panels with a dark 1.5px outline float on a light grey
ground, and the gaps between them divide the window. Corners are round and the
one hard shadow is only 2px. Everything is grey, black or white, so that the few
spots of color lead the eye to the state of things.

Three rules carry the look:

1. **An outline** marks a panel or something to use. Text, status chips and quiet rows have none.
2. **The hard shadow** (2px right, 2px down, no blur) marks what to press first (New thread, Allow, Send), the card that waits for an answer, and what floats (menus, dialogs, the palette, toasts). Nothing else has a shadow.
3. **Color** tells a state: blue works, yellow waits for the user, green is done, passed or connected, soft red has failed, and purple is merged. A state always has its color. It also tells apart what is hard to read by shape alone: the logos of agents, file types, the added and deleted lines of git, code, charts and the colors that the user chose for a project or a provider. All else is grey: what is selected, the icons of screens and buttons, and chips without a state.

Spacing follows a compact 3.6px step and type sits at 12 to 13px, so a lot of
information fits on screen. Light and dark themes are both first-class (plus
five more bundled themes); this document describes the default Light theme.
In Dark the outlines are light grey.

## 2. Color Palette & Roles

### Foundation
- **Ground** (#e5e5e4): the window behind the panels, with the title bar and the status bar.
- **Paper** (#fefefd): panels. **White** (#ffffff): cards, controls and floating layers on them.
- **Tint** (#efefee): hovered rows. **Fill** (#e1e1e0): chips without a state, key hints.
- **Here Grey** (#e3e3e2, with an ink outline): where the user is, that is the active screen, the selected row and tab, and the user's own messages. Only the tab of a project is Paper, as the panels below belong to it.
- **Well** (#f4f4f3): code blocks and the tracks of meters.
- **Terminal Black** (#161617) with **Terminal Text** (#ececea): the log regions, dark in every theme but Minimal and Clear Light.

### Lines
- **Ink Outline** (#1c1c1a): 1.5px around panels, controls and the selected row, and under panel headers.
- **Hairline** (#dbdbda): 1px between rows and around quiet cards.

### Text
- **Ink** (#1c1c1a): text, titles, icons, the fill of the main action, focus rings.
- **Quiet Ink** (#5b5b57): descriptions, hints, times, inactive tabs.

### Functional States
All four are fills with Ink text, for robots, chips and meters.

- **Working Blue** (#b3d1fe): an agent, a tool or a check runs. The spinner of a step or a task that runs is #254d9e; one that only loads something has the color of the text around it.
- **Waiting Yellow** (#ffe08a): an agent or somebody else waits for the user, such as a permission, a requested review or an unread mention.
- **Done Green** (#abe3b5): done, passed, approved or connected, and a meter below 80%. The robot of a thread loses it once the user has seen the result.
- **Failed Red** (#f8bab3): something failed, or the button deletes. Error text is #a42e26.
- An idle agent is hollow and dimmed. A sleeping one is the same with closed eyes.
- **Git**: added #22683a on #e6f3e8, deleted #a42e26 on #fbe7e5, changed #223e76 on #d9e8fe.

### Identity
- **Projects**: the letter tile is Fill with an outline. The user can give it teal #74e0d9, orange #fbbb87, pink #fdb0d4, lime #bfd58b, sky #8ed5fe or violet #d3bdfe, with an Ink letter. The colors are the same in every theme. The favicon or logo of a project takes the place of its letter everywhere, also when the project is closed. In the settings of the project the user can choose another picture, or one of the six colors, which shows the letter.
- **Providers**: the mark of an account is the logo of its agent with a dot at its lower right in one of the six project colors and an Ink outline. A provider without a color shows the plain logo, and its name is in the tooltip.
- Engine logos and file icons have their own colors.
- Pull requests: open is green, a draft grey, merged purple and closed red, in lists, thread rows and details. An open issue is green and a closed one purple.

## 3. Typography Rules

### Hierarchy & Weights
- **Barlow** 800 for the titles of screens, threads and panel sections. It has no other weight in the app.
- **Geist** for all other UI text, counts included (semibold 600), and **Geist Mono** for code, paths, branches, the terminal and key hints. All are bundled.
- Titles of screens and threads: 17px. Sections of a panel: 15px.
- Conversation text: 14px. Body and controls: 13px, regular for text and medium 500 for controls. Secondary text, chips and the status bar: 12px.

### Spacing Principles
Text sizes jump in small steps (12 / 13 / 14 / 16 / 18px). Line height is a
consistent 1.45 to 1.5, and titles that wrap in dialogs sit at 1.25.

## 4. Component Stylings

### Buttons
- Main action: Ink fill, white label, outline and hard shadow. A press moves it onto its shadow. One per view.
- New thread: the same with a white fill.
- Others: white with an outline. Quiet ones have neither and get a tint on hover. A pressed toggle is Here Grey with an outline.
- Delete: Failed Red with an outline and the shadow. Permission bypass: Waiting Yellow in its menu, and a yellow icon in the message box.
- Radius 8px, 25 to 32px tall, 16px Lucide icons. Focus shows a 2px Ink ring. Reduced motion is respected.

### Cards & Panels
- A panel is Paper with an ink outline and a 14px radius. Panels lie next to each other on the Ground with 7px gaps, never inside each other. The gap is also the handle to resize them.
- A header is 43px tall and ends in an ink line.
- A quiet card has a 1px hairline and a 10px radius.
- The card that waits for an answer has a Waiting Yellow band with the title, a white body, an ink outline and the hard shadow.
- A question of the thread's own agent is not a card. It has the same band and body, but it sits on the top edge of the message box, 11px narrower on each side and without a shadow, because the box takes the answer. The options are quiet rows with a key hint, and the picked ones are Here Grey with an outline.
- A note that is due for review is a card that waits for an answer: the question is on the white body, the answer comes below it when the user asks for it, and then the main action is Good. A note that is not due is a quiet card that says when it comes back.

### Navigation
- The title bar lies on the Ground and has the open projects as tabs with their logo or letter tile. The selected tab is Paper with an outline. A yellow count says how many threads wait. At its right end, in line with the button that maximizes the side panel, is the one that hides and shows the panel. Only the screen of a project has it. Each of the two is a pressed toggle while it is on. Before it, in line with the right end of the title line of the thread, is the toggle of the thread details, a square with three lines.
- The navigation rail is a panel like the others, so its outline sets it apart from the status bar. At its top are the app icon in an outlined Paper tile and the name of the app, over a line that meets the ones of the other headers. Every screen has a plain icon in Ink. Settings opens a dialog and sits below a hairline with the button that folds the rail. Open, the rail names its groups in Quiet Ink and shows a yellow count of what is unread, or of the notes to review; folded, it shows only the icons, with hairlines between the groups and a yellow dot. The active screen is Here Grey with an outline.
- Settings are a large dialog, and the screen on view stays blurred behind a lighter scrim. On the left are the sections, like the rows of the rail; the header says Settings / the section, so the content has no title of its own.
- The sidebar lists the threads of the project: a robot, the title and the time, and below them the branch and the engine. The selected row is Here Grey with an outline. While workers of a thread run or wait, a third line has a small robot for each in the color of its state, lying over each other with one that waits on top, and says how many there are and how many wait. The robots spread on hover, and more than four lie closer. A thread that only waits for a background task says "Waiting" at the end of its second line. Settled threads are quiet: one line without a robot, with the engine, the title in Quiet Ink and the time.
- The side panel has only the tabs that the user opened, with an icon, the name and a cross. The one on view is Here Grey with an outline, a file that the next one replaces is in italics, and a dot in place of the cross says that edits are not saved. The "+" after them and the list in an empty panel offer the same. An entry that cannot be opened yet is dimmed and says what it needs in place of its key. Files and changes lie on Paper below a thin line of controls, with their tree on the right. A worker has the robot of its state in place of the icon. A side chat has it too, and its first question as the name. While it waits out of view, an outlined pill with the yellow robot says so above the message box of its thread. The terminals of the folder come after the other tabs, with the robot of an action that runs or has failed in place of the icon. While one is on view, two buttons at the right end of the bar split it to the right or down. Terminals that share a tab have hairlines between them, and each has a thin line with its name and a cross; the name of the one with the focus is Ink, the others are Quiet Ink.
- The thread details are a card (280px) at the top right of the thread, below its title line: a panel color with an ink outline, a 10px radius and no shadow, because it lies beside the conversation and moves nothing on top of it. The scroll bar of the conversation is to the right of the card, at the edge of the thread. Where there is no room it floats over the conversation, with the hard shadow. Hairlines set its parts apart: Actions, Git, Plan, Agents, Terminals and Usage, each with a title of a panel section and a count or a name in Quiet Ink at the right. A part without anything to show is left out. A line that leads somewhere gets the tint on hover, and a line that only says something does not. Robots tell the state of actions, workers, subagents and side chats as everywhere else. While the card lies beside the conversation, the action button of the title line and the strips above the message box are not there; what waits for an answer stays above the message box.
- The status bar lies on the Ground and says as much as it can with icons; the words are in the tooltips. On the left, the dot of hc and a robot with a count for the threads that work, that wait for a background task and that wait for the user. On the right, CPU, memory and disk as an icon in Quiet Ink and a percentage, both yellow from 80% and red from 95%, then the buttons for usage and the terminal, then the version in Quiet Ink, with short hairlines between the three.

### Inputs & Forms
- White or Well fill, 1.5px ink outline, 8px radius, a leading search icon, a trailing key hint.
- Switches and checkboxes follow shadcn/ui shapes with Ink for the checked state. The chosen item of a radio group is Here Grey with an outline.

### Status
- **Robots** show the state of a thread or an agent by their color and their eyes: upright eyes on blue work, three dots on blue wait for a background task, round eyes on yellow wait for the user, smiling eyes on green are done, crossed eyes on red have failed, and flat eyes on a hollow, dimmed head rest.
- **Chips** are flat fills without an outline, so they do not look like buttons.
- The issues of a repository are one card, and so are its pull requests: a Well band with the icon of its project, the name and the count folds the card, and the issues or pull requests follow as rows. The icon at the start of the band or of a row turns into its checkbox under the pointer, with the focus, and everywhere while something is selected. The actions for the selection are then on the line of the filters.
- An unread issue or pull request has a bold title and a yellow dot with an outline, the same in every view. In the Inbox its chip says what somebody did last, with who and when. The chip of an unread one has the color of its state, such as yellow for a mention or a requested review and green for an approval, and it is grey once it is read.
- In the Timeline what people wrote is a quiet card and an event is a line. What the user opened it for, such as the comment that mentions them or what is new in a pull request, is a card with a yellow outline and a yellow chip.
- **Ear tags** (an outlined label with a hole at its round end) name the branch or the file that something works on, in headers and cards.
- Usage meters are green on a Well track, yellow from 80% and red from 95%.
- Charts start with blue, then violet, amber and green.
- On the Dashboard a provider has one color in the chart, the legend and the list of models: its own, else the one of its logo (orange for Claude, blue for Codex). These colors are deeper steps of the six project colors, the same in every theme, and a project has the step of the color that the user gave it, else grey. The types of tokens have a color each. The colors are in `SERIES` in `src/lib/usageSummary.ts`. The cards of the Dashboard are quiet cards.

### Motion
- No state jumps. Colors, dimming and arrows change in 150ms, and what a new state brings in fades in (`appear`, 200ms). Only the highlight that follows the arrow keys in a menu moves at once.
- A robot blinks into its next state: the old eyes shut, its color changes, the new eyes open.
- A thread glides to its new place in the sidebar (300ms), also from one group to another. It covers what it passes. A new one fades in, and one that is being settled is dimmed.
- Stop grows out of the resting Send button, and moves aside when a message brings Send back. A project tab opens and closes the place of its robot.
- What opens under a line, such as the details of a tool call or the thinking, grows to its height and shuts again (200ms), and what is below it moves along. Only the files of the Diff tab open at once.
- A message in the corner makes room for itself, and the others close up when it goes.
- While the app starts, its icon stands alone in the middle of the Ground, a fifth of the window high. It fades out (200ms) when the projects and their threads are there.
- With reduced motion all of it changes at once.

### Conversation
- The user's message is a Here Grey bubble with an outline and one tight corner (3px) at the bottom right. The agent's answer is plain text on the panel. A message that the agent does not have yet, and that the user can still cancel, has a dashed outline, no fill and muted text.
- A compaction is a thin muted line across the conversation with its icon and name in the middle.
- Tool calls are quiet cards with a chip for their result, in the color of its state.
- A tool call is named in words, such as "Skill · claude-api" or "codegraph · explore". Its input and an answer in JSON are lists with a field on each line, and an answer in Markdown is drawn. JSON itself shows only deep inside such a list.
- The message box is a white card with an outline. Its Send button is the main action, and Stop looks the same with a square. While it takes an answer, the main action is Next or Send answers, in words.
- A question that has ended is a quiet card: the question in Quiet Ink, and the answer below it in medium weight.

## 5. Layout Principles

### Grid & Structure
Full-window desktop shell, no max width. Columns from left to right: navigation
rail (184px, folded 64px), threads (232px), thread, side panel (600px).
The thread takes the rest, and its conversation stays centered.

### Whitespace Strategy
Base step 3.6px (Tailwind spacing set to 0.225rem). Common paddings are 7px,
11px and 14px. Dense but even.

### Alignment & Visual Balance
Lists and controls are left-aligned; empty states are centered with a title, a
short description and one main action.

### Responsive Behavior & Touch
Desktop-only (Tauri app, at least 960×600). Side panels collapse rather than
reflow. Pointer-first sizing: 25 to 32px controls.

## 6. Design System Notes for Stitch Generation

### Language to Use
"Soft neobrutalism on neutral colors for a dense desktop developer tool; white
rounded panels with a 1.5px ink outline floating on a grey ground; one small
hard shadow for the main action; color only for states (blue works, yellow
waits, green done, red failed, purple merged), grey for all else, also for the selection;
Barlow 800 titles, Geist 13px UI type."

### Color References
Ground #e5e5e4, Paper #fefefd, Tint #efefee, Fill #e1e1e0, Hairline #dbdbda,
Ink #1c1c1a, Quiet Ink #5b5b57, Working Blue #b3d1fe, Waiting Yellow #ffe08a,
Done Green #abe3b5, Failed Red #f8bab3, Here Grey #e3e3e2.

### Component Prompts
- "A navigation rail in a white outlined panel: plain Lucide icons with their names, in groups with quiet headings; the active one is light grey with an ink outline."
- "A thread list in a white outlined panel: robot heads in the color of their state, a title and a time, below them a branch and an engine logo; the selected row is light grey with an outline."
- "A permission card: yellow header band with a robot, a title and an ear tag, a diff on white, an ink Allow button with a 2px hard shadow and an outlined Deny button."

### Incremental Iteration
Change one panel at a time. Before you add an outline, a shadow or a color,
check the three rules in section 1.

## 7. Implementing the Look in Herdsman

| To change | Edit |
| --- | --- |
| Spacing, type scale, radii, the shadow, the `tile` frame of a panel, bar heights | `src/styles/design-tokens.css` |
| Palette for Light or another built-in theme | The file in `src/theme/builtin/`. Roles, and how a theme that does not set one gets it, are in `src/theme/roles.ts`. Run `pnpm theme:gen` afterwards. |
| Buttons, inputs, chips, robots, ear tags, menus, dialogs | The primitives in `src/components/ui/` |
| Title bar, navigation rail, status bar, panel frames | `src/components/project/ProjectBar.tsx` and `src/components/layout/` |
| Thread rows and the thread header | `src/components/session/` |

Use the utilities of the roles, such as `bg-ground`, `border-edge`,
`border-border`, `bg-attention` and `text-muted-foreground`, so that components
follow the active theme. Check a change in Light, Dark and one of the other
themes.
