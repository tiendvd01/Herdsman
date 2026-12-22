---
name: Herdsman
colors:
  background: '#e7e9f2'
  on-background: '#22273a'
  surface: '#ebedf5'
  surface-dim: '#dce0ec'
  surface-bright: '#ebedf5'
  surface-container-lowest: '#ffffff'
  surface-container-low: '#ebedf5'
  surface-container: '#e7e9f2'
  surface-container-high: '#e0e3ef'
  surface-container-highest: '#dce0ec'
  surface-variant: '#dce0ec'
  on-surface: '#22273a'
  on-surface-variant: '#505972'
  inverse-surface: '#09090b'
  inverse-on-surface: '#d4d4d8'
  outline: '#737a93'
  outline-variant: '#c6cadb'
  surface-tint: '#4b438f'
  primary: '#4b438f'
  on-primary: '#ffffff'
  primary-container: '#d8dcf0'
  on-primary-container: '#282650'
  inverse-primary: '#c6bfff'
  secondary: '#505972'
  on-secondary: '#ffffff'
  secondary-container: '#dce0ec'
  on-secondary-container: '#22273a'
  tertiary: '#254d9e'
  on-tertiary: '#ffffff'
  tertiary-container: '#d8dcf0'
  on-tertiary-container: '#254d9e'
  error: '#a72442'
  on-error: '#ffffff'
  error-container: '#fef2f2'
  on-error-container: '#a72442'
  success: '#206044'
  warning: '#805015'
  warning-container: '#fffbeb'
typography:
  headline-lg:
    fontFamily: Geist
    fontSize: 18px
    fontWeight: '600'
    lineHeight: 27px
    letterSpacing: -0.025em
  headline-md:
    fontFamily: Geist
    fontSize: 16px
    fontWeight: '600'
    lineHeight: 24px
    letterSpacing: -0.01em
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
  sm: 2.4px
  DEFAULT: 4px
  md: 3.2px
  lg: 4px
  xl: 5.6px
  full: 9999px
spacing:
  unit: 3.6px
  xs: 3.6px
  sm: 7.2px
  md: 14.4px
  lg: 21.6px
  xl: 28.8px
  gutter: 7.2px
  margin-desktop: 14.4px
---

# Design System: Herdsman

## 1. Visual Theme & Atmosphere

Herdsman is a dense, calm desktop workbench for running and supervising AI coding
agents across projects and git worktrees. The canvas is a cool, lavender-tinted
grey (#e7e9f2) with panels a half-step lighter (#ebedf5); hierarchy comes from
hairline borders and small tonal steps rather than shadows. The mood is quiet
and tool-like, closer to an IDE than a marketing site: nothing floats, nothing
glows, and the only saturated color is a deep indigo reserved for primary
actions and focus.

The layout is a multi-pane desktop shell: a narrow navigation rail, a project
and workspace tree, a central workspace with session tabs, and a collapsible
right inspector panel, all closed off by a slim status bar. Spacing follows a
compact 3.6px step and type sits at 12 to 13px, so a lot of information fits
on screen without feeling crowded. Light and dark themes are both first-class
(plus several bundled themes); this document describes the default Light theme.

## 2. Color Palette & Roles

### Primary Foundation
- **Lavender Mist Canvas** (#e7e9f2): app background and the central workspace area.
- **Soft Panel Grey** (#ebedf5): sidebars, top bars, cards, popovers.
- **Muted Slate Wash** (#dce0ec): selected nav item, hover fills, chips, secondary buttons.
- **Code Tint** (#e0e3ef): inline code and code blocks.
- **Terminal Black** (#09090b) with **Zinc Text** (#d4d4d8): the embedded terminal and log regions, dark in every theme.

### Accent & Interactive
- **Deep Indigo** (#4b438f): primary buttons, focus rings, active highlights, search-match highlight. White text on top.
- **Pale Periwinkle** (#d8dcf0) with **Midnight Indigo** text (#282650): accent fills such as hovered menu items.
- **Steel Outline** (#737a93): input outlines. **Hairline Border** (#c6cadb): every pane divider and card edge.

### Typography & Text Hierarchy
- **Ink Navy** (#22273a): primary text and headings.
- **Slate Secondary** (#505972): descriptions, hints, inactive labels, idle status.

### Functional States
- **Working Blue** (#254d9e): an agent session is running.
- **Done Green** (#206044): finished session; diff additions use #15803d on #f0fdf4.
- **Blocked Amber** (#805015): waiting for input; warning banners use #92400e text on #fffbeb with a #ae8043 border.
- **Error Crimson** (#a72442): errors and destructive actions; danger banners sit on #fef2f2; diff deletions use #b91c1c on #fef2f2.

## 3. Typography Rules

### Hierarchy & Weights
- Family: **Geist** for all UI text, a clean neo-grotesk with a technical, precise feel; **Geist Mono** for code, paths, terminal and keyboard hints. Both are bundled locally.
- Empty-state and page titles: 18px, semibold 600, tight tracking (-0.025em).
- Section headings: 13px semibold.
- Body / default UI: 13px regular, 1.5 line height.
- Secondary text, badges, status bar: 12px regular.
- Buttons and nav labels: 13px medium 500.

### Spacing Principles
Text sizes jump in small steps (12 / 13 / 14 / 16 / 18px). Headings tighten
letter spacing slightly; body text keeps default tracking. Line height is a
consistent 1.45 to 1.5.

## 4. Component Stylings

### Buttons
- Primary: Deep Indigo fill, white 13px medium label, about 32px tall, 14px horizontal padding, subtly squared 3 to 4px corners, optional leading 16px Lucide icon.
- Secondary: Muted Slate Wash fill with Ink Navy text. Ghost: transparent, fills with Muted Slate Wash on hover.
- Icon buttons: 28 to 32px square, ghost style, thin-stroke Lucide icons in Slate Secondary.
- Transitions are 150ms color changes only; reduced-motion is respected. Focus shows a 2px Deep Indigo outline.

### Cards & Panels
- Flat Soft Panel Grey surfaces, 1px Hairline Border, 4px corners, no drop shadows.
- Empty/placeholder boxes use a dashed hairline border with centered Slate Secondary text.

### Navigation
- Left navigation rail (about 170px): vertical list of icon + label items (Projects, Pull Requests, Issue Mentions, Notes, Skills, MCP, Process Manager, Settings). The active item gets a Muted Slate Wash rounded fill.
- Project tree column: search field at the top with a ⌘K hint chip, "Projects" header with a + action, collapsible project rows with nested workspace rows (branch icon or checkbox).
- Workspace header: 44px top bar with sidebar toggles; session tabs are small rounded pills with a close button.
- Right inspector panel: icon tab strip (tree, agents, branch, history) plus an expand button.
- Status bar: 32px strip at the bottom with connection dot, version, usage indicators, and a Terminal toggle.

### Inputs & Forms
- Search/text inputs: 1px Hairline Border, 4px corners, transparent fill, leading search icon, trailing keyboard-shortcut chip in Geist Mono.
- Switches, radio groups and selects follow shadcn/ui shapes with Deep Indigo for the checked state.

### Agent Session Components
- Session tabs and tree rows carry a small status dot/color (Working Blue, Blocked Amber, Done Green, Error Crimson).
- The composer sits at the bottom of a session: multi-line input with mode and model switchers as compact ghost dropdowns.

## 5. Layout Principles

### Grid & Structure
Full-window desktop shell, no max width. Columns from left to right: navigation
rail, project tree (about 255px), flexible workspace, right inspector (about
340px). Every column divides with a single hairline border.

### Whitespace Strategy
Base step 3.6px (Tailwind spacing set to 0.225rem). Common paddings are 7px,
11px and 14px; panel edges use about 14 to 16px. Dense but even.

### Alignment & Visual Balance
Lists and controls are left-aligned; empty states are centered both ways with
a title, a short description and one primary button.

### Responsive Behavior & Touch
Desktop-only (Tauri app, about 1280px and wider). Side panels collapse rather
than reflow. Pointer-first sizing: 28 to 32px controls.

## 6. Design System Notes for Stitch Generation

### Language to Use
"Calm, dense desktop developer tool; cool lavender-grey surfaces; hairline
borders instead of shadows; one deep indigo accent; Geist 13px UI type; IDE-like
multi-pane layout."

### Color References
Lavender Mist Canvas #e7e9f2, Soft Panel Grey #ebedf5, Muted Slate Wash #dce0ec,
Hairline Border #c6cadb, Ink Navy #22273a, Slate Secondary #505972, Deep Indigo
#4b438f, Error Crimson #a72442.

### Component Prompts
- "A left navigation rail on Soft Panel Grey with Lucide icons and 13px Geist labels; the active item has a Muted Slate Wash rounded background."
- "A centered empty state on Lavender Mist Canvas: 18px semibold Ink Navy title, 13px Slate Secondary description, and a Deep Indigo button with a plus icon."
- "An agent session view: pill-shaped session tabs with status dots, a chat transcript, and a bottom composer with mode and model dropdowns."

### Incremental Iteration
Keep the flat, bordered look and the single accent color. Change one pane at a
time and keep the 3.6px spacing step and 12 to 13px type.

## 7. Implementing the Workspace in Herdsman

Use the original Workspace screen (`13111888643399130028`) as the reference
for the app's current layout.

| To change | Edit |
| --- | --- |
| Shared spacing, type scale, corner radii, and toolbar height | `src/styles/design-tokens.css`. The `shell-bar` token aligns the workspace toolbar, window drag regions, and inspector. |
| Palette for Light or another built-in theme | The corresponding file in `src/theme/builtin/`. Semantic roles are declared in `src/theme/roles.ts`. |
| Workspace toolbar in empty and populated views | `src/components/workspace/WorkspaceToolbar.tsx`. |
| Session, file, and diff tabs | `src/components/workspace/WorkspaceTab.tsx`. The frame, selected state, trigger, and close button are shared. |
| Workspace rows in the project tree | `src/components/workspace/WorkspaceTreeItem.tsx`. The selected row uses a sidebar accent fill and a leading primary marker. Pull request badges align under the workspace name. |
| Buttons, input fields, badges, or empty states | Their shared primitives in `src/components/ui/`. |

Use semantic color utilities such as `bg-surface`, `border-border` and
`text-muted-foreground` so that components follow the active theme. When a
style changes in Stitch, apply it to the corresponding token or component above
and check the affected Workspace states in Light and Dark.
