// thin scrollbar with theme-contrasting thumb colors.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { builtinThemes } from '@/theme/catalog';
import { contrast } from '@/theme/color';
import { solidColors } from '@/theme/resolve';

const css = readFileSync(resolve(__dirname, '../../src/styles/globals.css'), 'utf8');

describe('scrollbar', () => {
  it.each(builtinThemes().map((theme) => [theme.id, solidColors(theme)] as const))('%s thumb is seen on every ground, and stronger under the pointer', (_, colors) => {
    for (const ground of ['background', 'surface', 'term_bg']) {
      expect(contrast(colors.scrollbar_thumb, colors[ground])).toBeGreaterThanOrEqual(3);
      expect(contrast(colors.scrollbar_thumb_hover, colors[ground])).toBeGreaterThan(contrast(colors.scrollbar_thumb, colors[ground]));
    }
  });

  it('is thin (≤ 8px) and themed through the tokens', () => {
    const rule = /::-webkit-scrollbar\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
    const width = Number(/width:\s*(\d+)px/.exec(rule)?.[1]);
    const height = Number(/height:\s*(\d+)px/.exec(rule)?.[1]);
    expect(width).toBeLessThanOrEqual(8);
    expect(height).toBeLessThanOrEqual(8);
    expect(css).toMatch(/::-webkit-scrollbar-thumb\s*\{[^}]*var\(--scrollbar-thumb\)/);
    expect(css).toMatch(/::-webkit-scrollbar-button\s*\{[^}]*display:\s*none/);
  });
});
