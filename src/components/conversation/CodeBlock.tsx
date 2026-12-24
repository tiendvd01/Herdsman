import { useEffect, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { toast } from '@/components/ui/toast';
import { highlightTokens, languageForName, type CodeToken } from '@/lib/shiki';
import { CodeTokens } from './CodeTokens';

const cache = new Map<string, CodeToken[][]>();

async function render(key: string, code: string, lang: string) {
  const hit = cache.get(key);
  if (hit) return hit;
  const lines = await highlightTokens(code, languageForName(lang));
  if (lines) cache.set(key, lines);
  return lines;
}

export function CodeBlock({ code, lang, plain }: { code: string; lang?: string; plain?: boolean }) {
  const key = `${lang}\0${code}`;
  const [highlight, setHighlight] = useState<{ key: string; lines: CodeToken[][] }>();
  const lines = lang && !plain
    ? cache.get(key) ?? (highlight?.key === key ? highlight.lines : undefined)
    : undefined;
  const [copyState, setCopyState] = useState<'idle' | 'pending' | 'copied'>('idle');
  useEffect(() => {
    if (copyState !== 'copied') return;
    const timer = window.setTimeout(() => setCopyState('idle'), 1200);
    return () => window.clearTimeout(timer);
  }, [copyState]);

  async function copyCode() {
    if (copyState === 'pending') return;
    setCopyState('pending');
    try {
      await navigator.clipboard.writeText(code);
      setCopyState('copied');
    } catch {
      setCopyState('idle');
      toast('Could not copy code. Try again.', 'error');
    }
  }
  useEffect(() => {
    if (plain || !lang) return;
    let alive = true;
    render(key, code, lang)
      .then((lines) => alive && lines && setHighlight({ key, lines }))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [key, code, lang, plain]);
  return (
    <div className="group relative my-2 overflow-hidden rounded-lg border border-border bg-code">
      <div className="flex h-8 items-center justify-between border-b border-border px-3 text-xs text-muted-foreground">
        <span className="font-mono">{lang ?? 'text'}</span>
        <Button variant="ghost" size="xs"
          className="opacity-0 group-hover:opacity-100 focus:opacity-100 focus-visible:ring-inset focus-visible:ring-offset-0"
          onClick={() => void copyCode()} aria-disabled={copyState === 'pending'} aria-label="Copy code">
          {copyState === 'pending' ? <Spinner label="Copying" /> : copyState === 'copied' ? <Check data-icon="inline-start" /> : <Copy data-icon="inline-start" />}
          <span aria-live="polite">{copyState === 'pending' ? 'Copying…' : copyState === 'copied' ? 'Copied' : 'Copy'}</span>
        </Button>
      </div>
      <pre className="m-0 overflow-x-auto p-3 font-mono text-content-code leading-[1.7] text-foreground">
        {lines ? (
          <code>{lines.map((row, index) => (
            <span key={index}>{index > 0 ? '\n' : ''}<CodeTokens tokens={row} /></span>
          ))}</code>
        ) : code}
      </pre>
    </div>
  );
}
