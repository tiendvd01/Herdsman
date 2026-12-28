import { useEffect, useState, type CSSProperties } from 'react';
import { highlightTokens, languageForName, type CodeToken } from '@/lib/shiki';

const MAX_CACHED = 500;
const cache = new Map<string, CodeToken[][]>();

async function render(key: string, code: string, lang: string) {
  const hit = cache.get(key);
  if (hit) return hit;
  const lines = await highlightTokens(code, languageForName(lang));
  if (lines) {
    if (cache.size >= MAX_CACHED) cache.delete(cache.keys().next().value!);
    cache.set(key, lines);
  }
  return lines;
}

/** One highlighted line; colours are the theme's `--syntax-*` variables (src/lib/codeTheme.ts). */
export function CodeTokens({ tokens }: { tokens: CodeToken[] }) {
  // A space in a span of its own is lost in the accessible name of a button around the code.
  return tokens.map((token, position) => token.text.trim() ? (
    <span key={position} className="shiki-token" style={token.style as CSSProperties | undefined}>{token.text}</span>
  ) : token.text);
}

/** Code in the colours of its language: plain until they are ready, and where `lang` is missing or unknown. */
export function HighlightedCode({ code, lang }: { code: string; lang?: string }) {
  const key = `${lang}\0${code}`;
  const [highlight, setHighlight] = useState<{ key: string; lines: CodeToken[][] }>();
  const lines = lang ? cache.get(key) ?? (highlight?.key === key ? highlight.lines : undefined) : undefined;
  useEffect(() => {
    if (!lang) return;
    let alive = true;
    render(key, code, lang)
      .then((lines) => alive && lines && setHighlight({ key, lines }))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [key, code, lang]);
  if (!lines) return code;
  return (
    <code>{lines.map((row, index) => (
      <span key={index}>{index > 0 ? '\n' : ''}<CodeTokens tokens={row} /></span>
    ))}</code>
  );
}
