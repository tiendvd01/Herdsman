// THE colour role registry. Every colour the UI uses is declared here once.
//
// To add a colour for ALL themes: add one entry to ROLES (key, cssVar, tailwind, derive), run `pnpm theme:gen`
// (also runs before dev/build/test), then use `bg-<name>` / `text-<name>` / `var(<cssVar>)`. No theme file needs editing:
// themes that don't list the key get `derive(...)`, themes that do keep their value.
//
// Only erasable TypeScript + explicit `.ts` imports: scripts/gen-theme-css.mjs loads this file with plain Node.
import { contrast, mix, withAlpha } from './color.ts';

/** Theme basics every derive rule can build on. */
export interface Base {
  background: string;
  foreground: string;
  selection: string;
  ansi?: string[];
  dark: boolean;
}

export interface Role {
  /** Key in a theme file's `colors` (snake_case). */
  key: string;
  /** CSS custom property set on <html>. */
  cssVar: string;
  /** True → also expose `--color-<tailwind name>` (Tailwind utility); the name is the cssVar without `--`. */
  tailwind: boolean;
  /** Default when the theme doesn't list the key. `c(key)` resolves another role (override or derived). */
  derive: (b: Base, c: (key: string) => string) => string;
}

const status = (idx: number, dark: string, light: string) => (b: Base) => b.ansi?.[idx] ?? (b.dark ? dark : light);

/** The theme's foreground or background, whichever reads better on the fill of `key`. */
const readableOn = (key: string): Role['derive'] => (b, c) =>
  contrast(b.foreground, c(key)) >= contrast(b.background, c(key)) ? b.foreground : b.background;

function ignoredFileForeground(_base: Base, color: (key: string) => string): string {
  const background = color('background');
  const foreground = color('foreground');
  // Rows sit on the panel, muted groups, an accent hover fill, or are selected.
  const backgrounds = [background, color('surface'), color('muted'), color('accent'), color('selected')];
  for (let opacity = 60; opacity < 100; opacity++) {
    const blended = mix(background, foreground, opacity);
    if (backgrounds.every((bg) => contrast(blended, bg) >= 4.5)) return blended;
  }
  return foreground;
}

export const ROLES: Role[] = [
  { key: 'background', cssVar: '--background', tailwind: true, derive: (b) => b.background },
  { key: 'foreground', cssVar: '--foreground', tailwind: true, derive: (b) => b.foreground },
  // The window behind the panels, the outline of panels and controls, and the hard shadow of what is raised.
  { key: 'ground', cssVar: '--ground', tailwind: true, derive: (b) => mix(b.background, b.foreground, b.dark ? 7 : 11) },
  { key: 'edge', cssVar: '--edge', tailwind: true, derive: (b, c) => b.dark ? c('input') : b.foreground },
  { key: 'shade', cssVar: '--shade', tailwind: true, derive: (b, c) => b.dark ? c('shade_primary') : c('edge') },
  { key: 'shade_primary', cssVar: '--shade-primary', tailwind: true, derive: (b) => mix(b.background, b.foreground, 38) },
  { key: 'card', cssVar: '--card', tailwind: true, derive: (_b, c) => c('surface') },
  { key: 'card_foreground', cssVar: '--card-foreground', tailwind: true, derive: (_b, c) => c('foreground') },
  { key: 'popover', cssVar: '--popover', tailwind: true, derive: (_b, c) => c('surface') },
  { key: 'popover_foreground', cssVar: '--popover-foreground', tailwind: true, derive: (_b, c) => c('foreground') },
  // Chips without a state, and key hints.
  { key: 'secondary', cssVar: '--secondary', tailwind: true, derive: (b, c) => mix(c('muted'), b.foreground, 8) },
  { key: 'secondary_foreground', cssVar: '--secondary-foreground', tailwind: true, derive: (_b, c) => c('foreground') },
  { key: 'surface', cssVar: '--surface', tailwind: true, derive: (b) => mix(b.background, b.foreground, 2) },
  { key: 'muted', cssVar: '--muted', tailwind: true, derive: (b) => mix(b.background, b.foreground, 5) },
  { key: 'muted_foreground', cssVar: '--muted-foreground', tailwind: true, derive: (b) => mix(b.background, b.foreground, 55) },
  { key: 'border', cssVar: '--border', tailwind: true, derive: (b) => mix(b.background, b.foreground, 10) },
  { key: 'input', cssVar: '--input', tailwind: true, derive: (b) => mix(b.background, b.foreground, 14) },
  { key: 'ring', cssVar: '--ring', tailwind: true, derive: (b) => mix(b.background, b.foreground, 35) },
  { key: 'primary', cssVar: '--primary', tailwind: true, derive: (b) => b.foreground },
  { key: 'primary_foreground', cssVar: '--primary-foreground', tailwind: true, derive: (b) => b.background },
  { key: 'accent', cssVar: '--accent', tailwind: true, derive: (b) => mix(b.background, b.foreground, 6) },
  { key: 'accent_foreground', cssVar: '--accent-foreground', tailwind: true, derive: (b) => b.foreground },
  { key: 'destructive', cssVar: '--destructive', tailwind: true, derive: (_b, c) => c('error') },
  { key: 'destructive_foreground', cssVar: '--destructive-foreground', tailwind: true, derive: (_b, c) => {
    const fill = c('destructive');
    return contrast('#ffffff', fill) >= contrast('#000000', fill) ? '#ffffff' : '#000000';
  } },
  { key: 'chart_1', cssVar: '--chart-1', tailwind: true, derive: (_b, c) => c('primary') },
  { key: 'chart_2', cssVar: '--chart-2', tailwind: true, derive: (_b, c) => c('working') },
  { key: 'chart_3', cssVar: '--chart-3', tailwind: true, derive: (_b, c) => c('blocked') },
  { key: 'chart_4', cssVar: '--chart-4', tailwind: true, derive: (_b, c) => c('done') },
  { key: 'chart_5', cssVar: '--chart-5', tailwind: true, derive: (_b, c) => c('muted_foreground') },
  { key: 'sidebar', cssVar: '--sidebar', tailwind: true, derive: (_b, c) => c('surface') },
  { key: 'sidebar_foreground', cssVar: '--sidebar-foreground', tailwind: true, derive: (_b, c) => c('foreground') },
  { key: 'sidebar_primary', cssVar: '--sidebar-primary', tailwind: true, derive: (_b, c) => c('primary') },
  { key: 'sidebar_primary_foreground', cssVar: '--sidebar-primary-foreground', tailwind: true, derive: (_b, c) => c('primary_foreground') },
  { key: 'sidebar_accent', cssVar: '--sidebar-accent', tailwind: true, derive: (_b, c) => c('accent') },
  { key: 'sidebar_accent_foreground', cssVar: '--sidebar-accent-foreground', tailwind: true, derive: (_b, c) => c('accent_foreground') },
  { key: 'sidebar_border', cssVar: '--sidebar-border', tailwind: true, derive: (_b, c) => c('border') },
  { key: 'sidebar_ring', cssVar: '--sidebar-ring', tailwind: true, derive: (_b, c) => c('ring') },
  { key: 'code', cssVar: '--code', tailwind: true, derive: (b) => mix(b.background, b.foreground, 3) },
  { key: 'working', cssVar: '--st-working', tailwind: true, derive: status(4, '#60a5fa', '#2563eb') },
  { key: 'blocked', cssVar: '--st-blocked', tailwind: true, derive: status(3, '#fbbf24', '#d97706') },
  { key: 'error', cssVar: '--st-error', tailwind: true, derive: status(1, '#f87171', '#dc2626') },
  { key: 'done', cssVar: '--st-done', tailwind: true, derive: status(2, '#4ade80', '#16a34a') },
  { key: 'idle', cssVar: '--st-idle', tailwind: true, derive: (b) => b.ansi?.[8] ?? mix(b.background, b.foreground, b.dark ? 50 : 22) },
  // Fills for what runs, which is grey, and for what is new for the user: done, waits and failed. `working`, `done`, `blocked` and `error` are the text colours.
  { key: 'info', cssVar: '--info', tailwind: true, derive: (b) => mix(b.background, b.foreground, b.dark ? 85 : 32) },
  { key: 'info_foreground', cssVar: '--info-foreground', tailwind: true, derive: readableOn('info') },
  { key: 'success', cssVar: '--success', tailwind: true, derive: (b, c) => b.dark ? c('done') : '#abe3b5' },
  { key: 'success_foreground', cssVar: '--success-foreground', tailwind: true, derive: readableOn('success') },
  { key: 'attention', cssVar: '--attention', tailwind: true, derive: (b, c) => b.dark ? c('blocked') : '#ffe08a' },
  { key: 'attention_foreground', cssVar: '--attention-foreground', tailwind: true, derive: readableOn('attention') },
  { key: 'failed', cssVar: '--failed', tailwind: true, derive: (b, c) => b.dark ? c('error') : '#f8bab3' },
  { key: 'failed_foreground', cssVar: '--failed-foreground', tailwind: true, derive: readableOn('failed') },
  // Where the user is: the selected row, tab or view, and what they wrote.
  { key: 'selected', cssVar: '--selected', tailwind: true, derive: (b) => mix(b.background, b.foreground, b.dark ? 16 : 12) },
  // The colours that the user can give a project or a provider. Without one it is grey.
  ...['#d3bdfe', '#74e0d9', '#fbbb87', '#fdb0d4', '#bfd58b', '#8ed5fe'].map((color, i): Role => (
    { key: `project_${i + 1}`, cssVar: `--project-${i + 1}`, tailwind: false, derive: () => color })),
  { key: 'project_foreground', cssVar: '--project-foreground', tailwind: true, derive: () => '#1c1c1a' },
  { key: 'warn_icon', cssVar: '--warn-icon', tailwind: true, derive: (_b, c) => c('blocked') },
  { key: 'danger_bg', cssVar: '--danger-bg', tailwind: true, derive: (b, c) => mix(b.background, c('error'), 10) },
  { key: 'diff_add', cssVar: '--diff-add', tailwind: true, derive: (b, c) => mix(b.background, c('done'), 12) },
  { key: 'diff_del', cssVar: '--diff-del', tailwind: true, derive: (b, c) => mix(b.background, c('error'), 12) },
  { key: 'diff_mod', cssVar: '--diff-mod', tailwind: true, derive: (b, c) => b.dark ? mix(b.background, c('working'), 14) : mix(b.background, '#b3d1fe', 50) },
  { key: 'diff_add_fg', cssVar: '--diff-add-fg', tailwind: true, derive: (b, c) => mix(c('done'), b.foreground, 30) },
  { key: 'diff_del_fg', cssVar: '--diff-del-fg', tailwind: true, derive: (b, c) => mix(c('error'), b.foreground, 30) },
  { key: 'diff_mod_fg', cssVar: '--diff-mod-fg', tailwind: true, derive: (b, c) => mix(c('working'), b.foreground, 30) },
  { key: 'git_ignored_fg', cssVar: '--git-ignored-fg', tailwind: true, derive: ignoredFileForeground },
  { key: 'git_graph_blue', cssVar: '--git-graph-blue', tailwind: false, derive: (b) => b.dark ? '#60a5fa' : '#2563eb' },
  { key: 'git_graph_orange', cssVar: '--git-graph-orange', tailwind: false, derive: (b) => b.dark ? '#fb923c' : '#a6530a' },
  { key: 'git_graph_green', cssVar: '--git-graph-green', tailwind: false, derive: (b) => b.dark ? '#4ade80' : '#15803d' },
  { key: 'git_graph_purple', cssVar: '--git-graph-purple', tailwind: false, derive: (b) => b.dark ? '#c084fc' : '#7e22ce' },
  { key: 'git_graph_red', cssVar: '--git-graph-red', tailwind: false, derive: (b) => b.dark ? '#fb7185' : '#be123c' },
  // Syntax colours for code blocks, diffs and the file editor. Defaults lean on the theme's ANSI and status colours.
  { key: 'syntax_keyword', cssVar: '--syntax-keyword', tailwind: false, derive: (b) => b.ansi?.[5] ?? (b.dark ? '#c4a7ff' : '#8250df') },
  { key: 'syntax_operator', cssVar: '--syntax-operator', tailwind: false, derive: (_b, c) => c('syntax_keyword') },
  { key: 'syntax_type', cssVar: '--syntax-type', tailwind: false, derive: (b) => b.ansi?.[6] ?? (b.dark ? '#7dd3fc' : '#0b6e99') },
  { key: 'syntax_function', cssVar: '--syntax-function', tailwind: false, derive: (_b, c) => c('working') },
  { key: 'syntax_property', cssVar: '--syntax-property', tailwind: false, derive: (_b, c) => c('syntax_type') },
  { key: 'syntax_variable', cssVar: '--syntax-variable', tailwind: false, derive: (_b, c) => c('foreground') },
  { key: 'syntax_number', cssVar: '--syntax-number', tailwind: false, derive: (_b, c) => c('blocked') },
  { key: 'syntax_string', cssVar: '--syntax-string', tailwind: false, derive: (_b, c) => c('done') },
  { key: 'syntax_regexp', cssVar: '--syntax-regexp', tailwind: false, derive: (_b, c) => c('syntax_string') },
  { key: 'syntax_escape', cssVar: '--syntax-escape', tailwind: false, derive: (_b, c) => c('syntax_keyword') },
  { key: 'syntax_comment', cssVar: '--syntax-comment', tailwind: false, derive: (_b, c) => c('muted_foreground') },
  { key: 'syntax_heading', cssVar: '--syntax-heading', tailwind: false, derive: (_b, c) => c('syntax_function') },
  { key: 'syntax_tag', cssVar: '--syntax-tag', tailwind: false, derive: (_b, c) => c('error') },
  { key: 'syntax_attribute', cssVar: '--syntax-attribute', tailwind: false, derive: (_b, c) => c('syntax_function') },
  { key: 'syntax_link', cssVar: '--syntax-link', tailwind: false, derive: (_b, c) => c('syntax_string') },
  { key: 'syntax_meta', cssVar: '--syntax-meta', tailwind: false, derive: (_b, c) => c('syntax_keyword') },
  { key: 'syntax_inserted', cssVar: '--syntax-inserted', tailwind: false, derive: (_b, c) => c('diff_add_fg') },
  { key: 'syntax_deleted', cssVar: '--syntax-deleted', tailwind: false, derive: (_b, c) => c('diff_del_fg') },
  // The Log (terminal) stays dark in every theme, so these defaults ignore the theme's own background.
  { key: 'term_bg', cssVar: '--term-bg', tailwind: true, derive: () => '#09090b' },
  { key: 'term_fg', cssVar: '--term-fg', tailwind: true, derive: () => '#d4d4d8' },
  // `#rrggbbaa`: the overlay opacity differs per theme (Light 0.5, Dark 0.7).
  { key: 'scrim', cssVar: '--scrim', tailwind: true, derive: (b) => withAlpha('#000000', b.dark ? 0.7 : 0.5) },
  { key: 'scrollbar_thumb', cssVar: '--scrollbar-thumb', tailwind: false, derive: (b) => mix(b.background, b.foreground, 45) },
  { key: 'scrollbar_thumb_hover', cssVar: '--scrollbar-thumb-hover', tailwind: false, derive: (b) => mix(b.background, b.foreground, 60) },
  { key: 'term_scrollbar_thumb', cssVar: '--term-scrollbar-thumb', tailwind: false, derive: () => '#63636b' },
  { key: 'term_scrollbar_thumb_hover', cssVar: '--term-scrollbar-thumb-hover', tailwind: false, derive: () => '#8b8b93' },
];

export const ROLE_KEYS = new Set(ROLES.map((r) => r.key));

/** Role keys that may carry an alpha channel (`#rrggbbaa`). */
export const ALPHA_ROLES = new Set(['scrim']);

/** The generated Tailwind `@theme inline` block (scripts/gen-theme-css.mjs writes it to src/styles/theme-roles.css). */
export function themeRolesCss(roles: Role[] = ROLES): string {
  const lines = roles.filter((r) => r.tailwind).map((r) => `  --color-${r.cssVar.slice(2)}: var(${r.cssVar});`);
  return `/* GENERATED by scripts/gen-theme-css.mjs from src/theme/roles.ts — do not edit. Run \`pnpm theme:gen\`. */\n@theme inline {\n${lines.join('\n')}\n}\n`;
}

/** The hues of the project colours (violet, teal, orange, pink, lime, sky), deep enough for bars in light and dark themes
 *  and apart from each other for colour-blind users too. */
export const SERIES = ['#ae7bfa', '#17b2ad', '#d58a38', '#d24376', '#5f7c10', '#3479cc'] as const;
