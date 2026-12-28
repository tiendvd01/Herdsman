// Built-in palettes resolve into CSS colors and meet the app's contrast targets.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { builtinThemes } from '@/theme/catalog';
import { contrast, over } from '@/theme/color';
import { contrastReport, solidColors } from '@/theme/resolve';

const byId = (id: string) => builtinThemes().find((t) => t.id === id)!;

describe('built-in themes', () => {
  it.each(builtinThemes().map((theme) => theme.id))('%s distinguishes ignored files while keeping them legible', (id) => {
    const theme = byId(id);
    const colors = solidColors(theme);
    expect(contrast(colors.git_ignored_fg, colors.foreground)).toBeGreaterThanOrEqual(1.2);
    for (const background of [colors.background, colors.surface, colors.muted, colors.accent, colors.selected]) {
      expect(contrast(colors.git_ignored_fg, background)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it.each(builtinThemes().map((theme) => theme.id))('%s resolves five distinct Git Graph colors with visible contrast', (id) => {
    const colors = solidColors(byId(id));
    const palette = Object.entries(colors).filter(([key]) => key.startsWith('git_graph_')).map(([, color]) => color);
    expect(new Set(palette).size).toBe(5);
    for (const color of palette) {
      expect(contrast(color, colors.background)).toBeGreaterThanOrEqual(3);
      expect(contrast(color, colors.surface)).toBeGreaterThanOrEqual(3);
    }
  });

  it.each(builtinThemes().map((theme) => theme.id))('%s keeps code readable in a recess and on the lines of a diff', (id) => {
    const theme = byId(id);
    const colors = solidColors(theme);
    for (const line of ['code', 'diff_add', 'diff_del', 'diff_mod']) {
      const ground = over(theme.colors[line], line === 'code' ? colors.background : colors.code);
      for (const role of Object.keys(colors).filter((key) => key.startsWith('syntax_') || key === 'muted_foreground')) {
        expect(contrast(colors[role], ground), `${role} on ${line}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it('classifies every built-in theme', () => {
    expect(builtinThemes().map((t) => [t.id, t.appearance])).toEqual([
      ['light', 'light'], ['sand', 'light'], ['dark', 'dark'], ['graphite', 'dark'], ['midnight', 'dark'],
    ]);
  });

  it.each(builtinThemes().map((theme) => theme.id))('%s meets text, focus, and field contrast targets', (id) => {
    const theme = byId(id);
    const colors = solidColors(theme);
    expect(contrastReport(theme)).toEqual([]);
    for (const background of ['background', 'surface', 'muted', 'accent', 'code']) {
      expect(contrast(colors.ring, colors[background]), `ring on ${background}`).toBeGreaterThanOrEqual(3);
      for (const role of ['foreground', 'muted_foreground', 'tint', 'working', 'blocked', 'error', 'done']) {
        expect(contrast(colors[role], colors[background]), `${role} on ${background}`).toBeGreaterThanOrEqual(4.5);
      }
    }
    expect(contrast(colors.primary_foreground, colors.primary)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(colors.destructive_foreground, colors.destructive)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(colors.destructive, colors.danger_bg)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(colors.accent_foreground, colors.accent)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(colors.term_fg, colors.term_bg)).toBeGreaterThanOrEqual(4.5);
  });
});

describe('no hand-typed colours outside theme files', () => {
  const allowed = [/src[\\/]theme[\\/]builtin[\\/]/, /devMock\.ts$/, /theme-roles\.css$/, /design-tokens\.css$/, /src[\\/]theme[\\/]roles\.ts$/, /src[\\/]theme[\\/]color\.ts$/];
  const files: string[] = [];
  const walk = (d: string) => {
    for (const f of readdirSync(d)) {
      const p = join(d, f);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(tsx?|css)$/.test(f)) files.push(p);
    }
  };
  walk(resolve(__dirname, '../../src'));

  it('finds none in src/', () => {
    const hits: string[] = [];
    for (const f of files) {
      if (allowed.some((a) => a.test(f))) continue;
      const text = readFileSync(f, 'utf8');
      const m = text.match(/#[0-9a-fA-F]{6}\b|rgba?\(/g);
      if (m) hits.push(`${f}: ${m.slice(0, 3).join(', ')}`);
    }
    expect(hits).toEqual([]);
  });
});
