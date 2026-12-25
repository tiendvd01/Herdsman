import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { Code, Eye, Play, WrapText } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { highlightTokens, languageForName, type CodeToken } from '@/lib/shiki';
import { cn } from '@/lib/utils';
import { CodeTokens } from './CodeTokens';
import { CopyButton } from './CopyButton';

/** Runs a command in a terminal of the session. Missing where there is no folder to run it in. */
export const RunCommand = createContext<((command: string) => void) | null>(null);

const SHELL = /^(?:sh|bash|zsh|shell)$/;

const cache = new Map<string, CodeToken[][]>();

async function render(key: string, code: string, lang: string) {
  const hit = cache.get(key);
  if (hit) return hit;
  const lines = await highlightTokens(code, languageForName(lang));
  if (lines) cache.set(key, lines);
  return lines;
}

/** `preview`: what the code makes. It shows first, and the code on request. */
export function CodeBlock({ code, lang, plain, preview }: { code: string; lang?: string; plain?: boolean; preview?: ReactNode }) {
  const key = `${lang}\0${code}`;
  const [highlight, setHighlight] = useState<{ key: string; lines: CodeToken[][] }>();
  const lines = lang && !plain
    ? cache.get(key) ?? (highlight?.key === key ? highlight.lines : undefined)
    : undefined;
  const [wrap, setWrap] = useState(true);
  const [source, setSource] = useState(false);
  const run = useContext(RunCommand);
  const previewing = !!preview && !source;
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
  const button = { variant: 'muted', size: 'xs', className: 'focus-visible:ring-inset focus-visible:ring-offset-0' } as const;
  return (
    <div className="my-2 overflow-hidden rounded-lg border border-border bg-code">
      <div className="flex h-8 items-center justify-between gap-2 border-b border-border pl-3 pr-0.5 text-xs text-muted-foreground">
        <span className="truncate font-mono">{lang ?? 'text'}</span>
        <div data-find-ignore="" className="flex shrink-0 items-center">
          {!previewing && (
            <Button {...button} aria-label="Wrap lines" title="Wrap lines" aria-pressed={wrap}
              className={cn(button.className, wrap && 'text-foreground')} onClick={() => setWrap(!wrap)}>
              <WrapText aria-hidden="true" />
            </Button>
          )}
          {run && !plain && SHELL.test(lang ?? '') && code.trim() && (
            <Button {...button} aria-label="Run in terminal" title="Run in terminal" onClick={() => run(code)}>
              <Play aria-hidden="true" /> Run
            </Button>
          )}
          {preview && (
            <Button {...button} onClick={() => setSource(!source)}>
              {source ? <><Eye aria-hidden="true" /> Preview</> : <><Code aria-hidden="true" /> Source</>}
            </Button>
          )}
          <CopyButton what="code" copy={() => navigator.clipboard.writeText(code)} />
        </div>
      </div>
      {previewing ? <div className="bg-background px-3 py-2">{preview}</div> : (
        <pre className={`m-0 overflow-x-auto p-3 font-mono text-content-code leading-[1.7] text-foreground ${wrap ? 'whitespace-pre-wrap' : ''}`}>
          {lines ? (
            <code>{lines.map((row, index) => (
              <span key={index}>{index > 0 ? '\n' : ''}<CodeTokens tokens={row} /></span>
            ))}</code>
          ) : code}
        </pre>
      )}
    </div>
  );
}
