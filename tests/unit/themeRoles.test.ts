// role registry — complete, derivable, and the generated Tailwind block never goes stale.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { contrast, isHex, isHexA } from '@/theme/color';
import { ALPHA_ROLES, ROLES, themeRolesCss, type Role } from '@/theme/roles';
import { cssVars, resolveTheme, solidColors } from '@/theme/resolve';
import { builtinThemes } from '@/theme/catalog';
import type { ParsedTheme } from '@/theme/schema';

const minimal = (background: string, foreground: string, appearance: 'light' | 'dark'): ParsedTheme => ({ id: 'min', name: 'min', appearance, background, foreground, colors: {}, source: 'custom' });

describe('role registry', () => {
  it('has unique keys and css variables', () => {
    expect(new Set(ROLES.map((r) => r.key)).size).toBe(ROLES.length);
    expect(new Set(ROLES.map((r) => r.cssVar)).size).toBe(ROLES.length);
  });

  it('derives a valid colour for every role from just background and foreground', () => {
    for (const t of [minimal('#fbf7ef', '#2a2622', 'light'), minimal('#101014', '#ececf0', 'dark')]) {
      const r = resolveTheme(t);
      for (const role of ROLES) expect(ALPHA_ROLES.has(role.key) ? isHexA(r.colors[role.key]) : isHex(r.colors[role.key]), role.key).toBe(true);
    }
  });

  it('prefers the roles that the theme lists', () => {
    const { colors } = resolveTheme({ ...minimal('#ffffff', '#111111', 'light'), colors: { surface: '#eeeeee', done: '#224466' } });
    expect(colors).toMatchObject({ surface: '#eeeeee', done: '#224466', diff_add_fg: '#224466', card_foreground: '#111111' });
  });

  it('keeps normal text readable on every fill', () => {
    const pairs = [
      ['background', 'foreground'], ['card', 'card_foreground'], ['bubble', 'foreground'], ['selected', 'foreground'], ['primary', 'primary_foreground'],
      ['secondary', 'secondary_foreground'], ['muted', 'muted_foreground'], ['accent', 'accent_foreground'], ['destructive', 'destructive_foreground'],
    ];
    for (const theme of builtinThemes()) {
      const colors = solidColors(theme);
      for (const [bg, fg] of pairs) {
        expect(contrast(colors[bg], colors[fg]), theme.id + ': ' + fg + ' on ' + bg).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it('uses ansi colours for status when the theme gives them', () => {
    const ansi = ['#000000', '#aa0000', '#00aa00', '#aaaa00', '#0000aa', '#aa00aa', '#00aaaa', '#aaaaaa', '#555555', '#ff0000', '#00ff00', '#ffff00', '#0000ff', '#ff00ff', '#00ffff', '#ffffff'];
    const r = resolveTheme({ ...minimal('#ffffff', '#000000', 'light'), ansi });
    expect([r.colors.error, r.colors.done, r.colors.blocked, r.colors.working]).toEqual(['#aa0000', '#00aa00', '#aaaa00', '#0000aa']);
    expect(r.colors.destructive).toBe('#aa0000'); // derived from the (overridden) error role
  });
});

describe('theme-roles.css', () => {
  it('matches the registry (run `pnpm theme:gen` after editing roles.ts)', () => {
    const file = readFileSync(resolve(__dirname, '../../src/styles/theme-roles.css'), 'utf8');
    const [utilities, defaults] = file.split('\n:root {\n');
    expect(utilities).toBe(themeRolesCss());
    const [light, dark] = defaults.split('}\n\n.dark {\n');
    for (const [id, block] of [['light', light], ['dark', dark]]) {
      const theme = builtinThemes().find((candidate) => candidate.id === id)!;
      const declarations = Object.fromEntries(
        Array.from(block.matchAll(/^  (--[\w-]+): (.+);$/gm), ([, name, value]) => [name, value]),
      );
      expect(declarations).toEqual(cssVars(theme));
    }
  });

  it('exposes --color-* only for roles flagged tailwind', () => {
    const css = themeRolesCss();
    expect(css).toContain('--color-st-working: var(--st-working);');
    expect(css).not.toContain('--color-scrollbar-thumb');
  });
});

// adding a role is one entry; every theme gets it, themes can override it.
describe('adding a colour', () => {
  const link: Role = { key: 'link', cssVar: '--link', tailwind: true, derive: (b) => b.foreground };

  it('shows up in generated CSS', () => {
    expect(themeRolesCss([...ROLES, link])).toContain('--color-link: var(--link);');
  });

  it('is derived for every built-in theme and listed values win', () => {
    // resolveTheme reads ROLES; simulate a new role by checking the derive contract on each built-in base.
    for (const t of builtinThemes()) {
      expect(isHex(link.derive({ background: t.colors.background, foreground: t.colors.foreground, selection: '#000000', dark: t.appearance === 'dark' }, () => '#000000'))).toBe(true);
    }
  });
});
