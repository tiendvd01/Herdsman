// theme file → full colour table (listed value wins, otherwise the role's derive rule).
import { contrast, mix, over, toCss } from './color.ts';
import { ROLES, type Base } from './roles.ts';
import type { ParsedTheme } from './schema.ts';

export interface ResolvedTheme {
  id: string;
  name: string;
  appearance: 'light' | 'dark';
  source: 'builtin' | 'custom';
  ansi?: string[];
  /** Every role key → stored value (`#rrggbb`, or `#rrggbbaa` for `ALPHA_ROLES`). */
  colors: Record<string, string>;
}

export function resolveTheme(t: ParsedTheme): ResolvedTheme {
  const base: Base = {
    background: t.background,
    foreground: t.foreground,
    selection: t.selection ?? mix(t.background, t.foreground, 15),
    ansi: t.ansi,
    dark: t.appearance === 'dark',
  };
  const byKey = new Map(ROLES.map((r) => [r.key, r]));
  const out: Record<string, string> = {};
  const c = (key: string): string => {
    if (out[key] !== undefined) return out[key];
    const listed = t.colors[key];
    if (listed !== undefined) return (out[key] = listed);
    const role = byKey.get(key);
    if (!role) throw new Error(`unknown color role: ${key}`);
    return (out[key] = role.derive(base, c));
  };
  for (const r of ROLES) c(r.key);
  return { id: t.id, name: t.name, appearance: t.appearance, source: t.source, ansi: t.ansi, colors: out };
}

/** CSS custom properties for a resolved theme: `--var → css value`. */
export function cssVars(r: ResolvedTheme): Record<string, string> {
  const vars: Record<string, string> = {};
  for (const role of ROLES) vars[role.cssVar] = toCss(r.colors[role.key]);
  return vars;
}

/** Every role as it looks on the background of the theme, for what cannot draw a see-through colour. */
export function solidColors({ colors }: ResolvedTheme): Record<string, string> {
  return Object.fromEntries(Object.entries(colors).map(([key, value]) => [key, over(value, colors.background)]));
}

const PAIRS: [string, string[]][] = [
  ['foreground', ['background', 'surface', 'muted', 'selected']],
  ['muted_foreground', ['background', 'surface', 'muted', 'selected']],
  ['working', ['background', 'surface', 'muted']],
  ['blocked', ['background', 'surface', 'muted']],
  ['error', ['background', 'surface', 'muted']],
  ['done', ['background', 'surface', 'muted']],
  ['primary_foreground', ['primary']],
  ['diff_add_fg', ['diff_add']],
  ['diff_del_fg', ['diff_del']],
  ['diff_mod_fg', ['diff_mod']],
];

/** Text/background pairs below 4.5:1. */
export function contrastReport(r: ResolvedTheme): { fg: string; bg: string; ratio: number }[] {
  const out: { fg: string; bg: string; ratio: number }[] = [];
  const solid = solidColors(r);
  for (const [fg, bgs] of PAIRS)
    for (const bg of bgs) {
      const ratio = contrast(solid[fg], solid[bg]);
      if (ratio < 4.5) out.push({ fg, bg, ratio: Math.round(ratio * 100) / 100 });
    }
  return out;
}
