import { describe, expect, it } from 'vitest';
import { highlightTokens } from '@/lib/shiki';
import { resolveTheme } from '@/theme/resolve';
import { parseThemeFile } from '@/theme/schema';

describe('code colours follow the app theme', () => {
  it('colours Shiki tokens with the theme syntax variables', async () => {
    const lines = await highlightTokens('// hi\nconst a = "x";', 'typescript');
    const flat = lines!.flat();
    expect(flat.find((t) => t.text.includes('hi'))?.style?.color).toBe('var(--syntax-comment)');
    expect(flat.find((t) => t.text === 'const')?.style?.color).toBe('var(--syntax-keyword)');
    expect(flat.find((t) => t.text === '"x"')?.style?.color).toBe('var(--syntax-string)');
  });

  it('derives syntax roles and lets a theme override them', () => {
    const ansi = Array.from({ length: 16 }, (_, i) => `#0000${i.toString(16)}0`);
    const parsed = parseThemeFile('t.json', JSON.stringify({ background: '#ffffff', foreground: '#000000', ansi, colors: { syntax_keyword: '#123456' } }));
    if (!parsed.ok) throw new Error(parsed.error.message);
    const { colors } = resolveTheme(parsed.theme);
    expect(colors.syntax_keyword).toBe('#123456');
    expect(colors.syntax_operator).toBe('#123456');
    expect(colors.syntax_regexp).toBe(colors.syntax_string);
  });
});
