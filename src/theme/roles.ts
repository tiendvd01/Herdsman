// THE colour role registry. Every colour the UI uses is declared here once.
//
// To add a colour for ALL themes: add one entry to ROLES (key, cssVar, tailwind, derive), run `pnpm theme:gen`
// (also runs before dev/build/test), then use `bg-<name>` / `text-<name>` / `var(<cssVar>)`. No theme file needs editing:
// themes that don't list the key get `derive(...)`, themes that do keep their value.
//
// Only erasable TypeScript + explicit `.ts` imports: scripts/gen-theme-css.mjs loads this file with plain Node.
import { contrast, mix, over, withAlpha } from './color.ts';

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

/** A colour of macOS, unless the theme brings its own ANSI colours. */
const system = (idx: number, dark: string, light: string) => (b: Base) => b.ansi?.[idx] ?? (b.dark ? dark : light);

/** The text colour of the theme with little cover, so that the glass or the window shows through. */
const ink = (dark: number, light: number) => (b: Base) => withAlpha(b.foreground, b.dark ? dark : light);

/** Text on a strong fill. White stays on blue and red, as in macOS. */
const readable = (fill: string) => (contrast('#ffffff', fill) >= 3 ? '#ffffff' : '#1d1d1f');

function ignoredFileForeground(_base: Base, color: (key: string) => string): string {
  const background = color('background');
  const foreground = color('foreground');
  // Rows sit on the panel, muted groups, an accent hover fill, or are selected.
  const backgrounds = [background, ...['surface', 'muted', 'accent', 'selected'].map((key) => over(color(key), background))];
  for (let opacity = 60; opacity < 100; opacity++) {
    const blended = mix(background, foreground, opacity);
    if (backgrounds.every((bg) => contrast(blended, bg) >= 4.5)) return blended;
  }
  return foreground;
}

export const ROLES: Role[] = [
  { key: 'background', cssVar: '--background', tailwind: true, derive: (b) => b.background },
  { key: 'foreground', cssVar: '--foreground', tailwind: true, derive: (b) => b.foreground },
  // The tint of the window over the desktop, and of the glass that floats on it. The dense one is for glass that WebKit blurs itself.
  { key: 'ground', cssVar: '--ground', tailwind: true, derive: (b) => withAlpha(b.background, b.dark ? 0.66 : 0.72) },
  { key: 'pane', cssVar: '--pane', tailwind: false, derive: (b) => withAlpha(b.background, 0) },
  { key: 'pane_dense', cssVar: '--pane-dense', tailwind: false, derive: (b) => withAlpha(b.background, b.dark ? 0.7 : 0.62) },
  // What the agent did, and what the user wrote. They lie on the window without glass.
  { key: 'card', cssVar: '--card', tailwind: true, derive: (b) => b.dark ? withAlpha(b.foreground, 0.08) : '#ffffff6b' },
  { key: 'card_foreground', cssVar: '--card-foreground', tailwind: true, derive: (_b, c) => c('foreground') },
  { key: 'bubble', cssVar: '--bubble', tailwind: true, derive: (b) => b.dark ? withAlpha(b.foreground, 0.14) : '#ffffff9e' },
  // Fills on the glass, from the quietest to the strongest. A hovered row is accent, a control surface, a chip without a state or a key hint secondary.
  { key: 'muted', cssVar: '--muted', tailwind: true, derive: ink(0.06, 0.05) },
  { key: 'accent', cssVar: '--accent', tailwind: true, derive: ink(0.08, 0.06) },
  { key: 'accent_foreground', cssVar: '--accent-foreground', tailwind: true, derive: (_b, c) => c('foreground') },
  { key: 'surface', cssVar: '--surface', tailwind: true, derive: ink(0.09, 0.07) },
  { key: 'secondary', cssVar: '--secondary', tailwind: true, derive: ink(0.12, 0.1) },
  { key: 'secondary_foreground', cssVar: '--secondary-foreground', tailwind: true, derive: (_b, c) => c('foreground') },
  // Where the user is: the selected row, tab or view.
  { key: 'selected', cssVar: '--selected', tailwind: true, derive: ink(0.14, 0.12) },
  { key: 'muted_foreground', cssVar: '--muted-foreground', tailwind: true, derive: (b) => mix(b.background, b.foreground, b.dark ? 72 : 70) },
  { key: 'border', cssVar: '--border', tailwind: true, derive: ink(0.1, 0.1) },
  // A recess in the glass, for code and logs.
  { key: 'code', cssVar: '--code', tailwind: true, derive: (b) => withAlpha('#000000', b.dark ? 0.2 : 0.045) },
  { key: 'term_bg', cssVar: '--term-bg', tailwind: true, derive: (b) => withAlpha('#000000', b.dark ? 0.3 : 0.06) },
  { key: 'term_fg', cssVar: '--term-fg', tailwind: true, derive: (_b, c) => c('foreground') },
  // The main action, which is lit from above, and its hue for icons and focus rings.
  { key: 'primary', cssVar: '--primary', tailwind: true, derive: () => '#0061d3' },
  { key: 'primary_top', cssVar: '--primary-top', tailwind: true, derive: (_b, c) => mix(c('primary'), '#ffffff', 16) },
  { key: 'primary_foreground', cssVar: '--primary-foreground', tailwind: true, derive: (_b, c) => readable(c('primary')) },
  { key: 'tint', cssVar: '--tint', tailwind: true, derive: (b, c) => contrast(c('primary'), b.background) >= 4.5 ? c('primary') : mix(c('primary'), b.foreground, 55) },
  { key: 'ring', cssVar: '--ring', tailwind: true, derive: (_b, c) => c('tint') },
  { key: 'destructive', cssVar: '--destructive', tailwind: true, derive: (_b, c) => c('error') },
  { key: 'destructive_foreground', cssVar: '--destructive-foreground', tailwind: true, derive: (_b, c) => readable(c('destructive')) },
  // The system colours for what runs, is done, waits for the user and failed, and below them their colours for text.
  { key: 'info', cssVar: '--info', tailwind: true, derive: system(4, '#0091ff', '#0088ff') },
  { key: 'info_foreground', cssVar: '--info-foreground', tailwind: true, derive: (_b, c) => readable(c('info')) },
  { key: 'success', cssVar: '--success', tailwind: true, derive: system(2, '#30d158', '#34c759') },
  { key: 'success_foreground', cssVar: '--success-foreground', tailwind: true, derive: (_b, c) => readable(c('success')) },
  { key: 'attention', cssVar: '--attention', tailwind: true, derive: system(3, '#ffd600', '#ffcc00') },
  { key: 'attention_foreground', cssVar: '--attention-foreground', tailwind: true, derive: (_b, c) => readable(c('attention')) },
  { key: 'failed', cssVar: '--failed', tailwind: true, derive: system(1, '#ff4245', '#ff383c') },
  { key: 'failed_foreground', cssVar: '--failed-foreground', tailwind: true, derive: (_b, c) => readable(c('failed')) },
  { key: 'working', cssVar: '--st-working', tailwind: true, derive: system(4, '#6bbcff', '#0060c2') },
  { key: 'blocked', cssVar: '--st-blocked', tailwind: true, derive: system(3, '#ffd600', '#7a5600') },
  { key: 'error', cssVar: '--st-error', tailwind: true, derive: system(1, '#ff8587', '#b01016') },
  { key: 'done', cssVar: '--st-done', tailwind: true, derive: system(2, '#4fdc72', '#0f6428') },
  { key: 'idle', cssVar: '--st-idle', tailwind: true, derive: ink(0.2, 0.22) },
  { key: 'warn_icon', cssVar: '--warn-icon', tailwind: true, derive: (_b, c) => c('blocked') },
  { key: 'chart_1', cssVar: '--chart-1', tailwind: true, derive: (b) => b.dark ? '#3ba7ff' : '#0088ff' },
  { key: 'chart_2', cssVar: '--chart-2', tailwind: true, derive: (b) => b.dark ? '#a78bfa' : '#6155f5' },
  { key: 'chart_3', cssVar: '--chart-3', tailwind: true, derive: (b) => b.dark ? '#ff9230' : '#c25e00' },
  { key: 'chart_4', cssVar: '--chart-4', tailwind: true, derive: (b) => b.dark ? '#30d158' : '#1f8a3f' },
  { key: 'chart_5', cssVar: '--chart-5', tailwind: true, derive: (_b, c) => c('muted_foreground') },
  // The colours that the user can give a project or a provider. Without one it is grey.
  ...['#d3bdfe', '#74e0d9', '#fbbb87', '#fdb0d4', '#bfd58b', '#8ed5fe'].map((color, i): Role => (
    { key: `project_${i + 1}`, cssVar: `--project-${i + 1}`, tailwind: false, derive: () => color })),
  { key: 'project_foreground', cssVar: '--project-foreground', tailwind: true, derive: () => '#1c1c1a' },
  { key: 'danger_bg', cssVar: '--danger-bg', tailwind: true, derive: (_b, c) => withAlpha(c('failed'), 0.16) },
  { key: 'diff_add', cssVar: '--diff-add', tailwind: true, derive: (_b, c) => withAlpha(c('success'), 0.17) },
  { key: 'diff_del', cssVar: '--diff-del', tailwind: true, derive: (_b, c) => withAlpha(c('failed'), 0.17) },
  { key: 'diff_mod', cssVar: '--diff-mod', tailwind: true, derive: (_b, c) => withAlpha(c('info'), 0.17) },
  { key: 'diff_add_fg', cssVar: '--diff-add-fg', tailwind: true, derive: (_b, c) => c('done') },
  { key: 'diff_del_fg', cssVar: '--diff-del-fg', tailwind: true, derive: (_b, c) => c('error') },
  { key: 'diff_mod_fg', cssVar: '--diff-mod-fg', tailwind: true, derive: (_b, c) => c('working') },
  { key: 'git_ignored_fg', cssVar: '--git-ignored-fg', tailwind: true, derive: ignoredFileForeground },
  { key: 'git_graph_blue', cssVar: '--git-graph-blue', tailwind: false, derive: (b) => b.dark ? '#3ba7ff' : '#0070e0' },
  { key: 'git_graph_orange', cssVar: '--git-graph-orange', tailwind: false, derive: (b) => b.dark ? '#ff9230' : '#a84f00' },
  { key: 'git_graph_green', cssVar: '--git-graph-green', tailwind: false, derive: (b) => b.dark ? '#30d158' : '#1b7f39' },
  { key: 'git_graph_purple', cssVar: '--git-graph-purple', tailwind: false, derive: (b) => b.dark ? '#e26bf5' : '#9b1fb8' },
  { key: 'git_graph_red', cssVar: '--git-graph-red', tailwind: false, derive: (b) => b.dark ? '#ff6b6e' : '#c4161b' },
  // Syntax colours for code blocks, diffs and the file editor: those of Xcode, or the ANSI colours of the theme.
  { key: 'syntax_keyword', cssVar: '--syntax-keyword', tailwind: false, derive: system(5, '#ff7ab2', '#9b2393') },
  { key: 'syntax_operator', cssVar: '--syntax-operator', tailwind: false, derive: (_b, c) => c('syntax_keyword') },
  { key: 'syntax_type', cssVar: '--syntax-type', tailwind: false, derive: system(6, '#6bdfff', '#0b4f79') },
  { key: 'syntax_function', cssVar: '--syntax-function', tailwind: false, derive: system(4, '#7fd3c0', '#326d74') },
  { key: 'syntax_property', cssVar: '--syntax-property', tailwind: false, derive: system(6, '#7fd3c0', '#326d74') },
  { key: 'syntax_variable', cssVar: '--syntax-variable', tailwind: false, derive: (_b, c) => c('foreground') },
  { key: 'syntax_number', cssVar: '--syntax-number', tailwind: false, derive: system(3, '#d9c97c', '#1c00cf') },
  { key: 'syntax_string', cssVar: '--syntax-string', tailwind: false, derive: system(2, '#ff8a7a', '#c41a16') },
  { key: 'syntax_regexp', cssVar: '--syntax-regexp', tailwind: false, derive: (_b, c) => c('syntax_string') },
  { key: 'syntax_escape', cssVar: '--syntax-escape', tailwind: false, derive: (_b, c) => c('syntax_keyword') },
  { key: 'syntax_comment', cssVar: '--syntax-comment', tailwind: false, derive: (_b, c) => c('muted_foreground') },
  { key: 'syntax_heading', cssVar: '--syntax-heading', tailwind: false, derive: (_b, c) => c('syntax_function') },
  { key: 'syntax_tag', cssVar: '--syntax-tag', tailwind: false, derive: system(1, '#ff7ab2', '#9b2393') },
  { key: 'syntax_attribute', cssVar: '--syntax-attribute', tailwind: false, derive: system(4, '#d0a8ff', '#643820') },
  { key: 'syntax_link', cssVar: '--syntax-link', tailwind: false, derive: (_b, c) => c('syntax_string') },
  { key: 'syntax_meta', cssVar: '--syntax-meta', tailwind: false, derive: (_b, c) => c('syntax_keyword') },
  { key: 'syntax_inserted', cssVar: '--syntax-inserted', tailwind: false, derive: (_b, c) => c('diff_add_fg') },
  { key: 'syntax_deleted', cssVar: '--syntax-deleted', tailwind: false, derive: (_b, c) => c('diff_del_fg') },
  { key: 'scrim', cssVar: '--scrim', tailwind: true, derive: (b) => withAlpha('#000000', b.dark ? 0.36 : 0.16) },
  { key: 'scrollbar_thumb', cssVar: '--scrollbar-thumb', tailwind: false, derive: ink(0.24, 0.24) },
  { key: 'scrollbar_thumb_hover', cssVar: '--scrollbar-thumb-hover', tailwind: false, derive: ink(0.45, 0.45) },
];

export const ROLE_KEYS = new Set(ROLES.map((r) => r.key));

/** Role keys that may carry an alpha channel (`#rrggbbaa`): fills, not text or lines. */
export const ALPHA_ROLES = new Set(['ground', 'pane', 'pane_dense', 'card', 'bubble', 'surface', 'muted', 'accent', 'secondary', 'selected', 'border', 'code', 'term_bg',
  'idle', 'danger_bg', 'diff_add', 'diff_del', 'diff_mod', 'scrim', 'scrollbar_thumb', 'scrollbar_thumb_hover']);

/** The generated Tailwind `@theme inline` block (scripts/gen-theme-css.mjs writes it to src/styles/theme-roles.css). */
export function themeRolesCss(roles: Role[] = ROLES): string {
  const lines = roles.filter((r) => r.tailwind).map((r) => `  --color-${r.cssVar.slice(2)}: var(${r.cssVar});`);
  return `/* GENERATED by scripts/gen-theme-css.mjs from src/theme/roles.ts — do not edit. Run \`pnpm theme:gen\`. */\n@theme inline {\n${lines.join('\n')}\n}\n`;
}

/** The hues of the project colours (violet, teal, orange, pink, lime, sky), deep enough for bars in light and dark themes
 *  and apart from each other for colour-blind users too. */
export const SERIES = ['#ae7bfa', '#17b2ad', '#d58a38', '#d24376', '#5f7c10', '#3479cc'] as const;
