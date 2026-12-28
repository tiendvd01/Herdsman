import { createContext, useContext, useState, type ReactNode } from 'react';
import { Code, Eye, Play, WrapText } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { HighlightedCode } from './CodeTokens';
import { CopyButton } from './CopyButton';
import { t } from '@/lib/i18n';

/** Runs a command in a terminal of the session. Missing where there is no folder to run it in. */
export const RunCommand = createContext<((command: string) => void) | null>(null);

const SHELL = /^(?:sh|bash|zsh|shell)$/;

/** `preview`: what the code makes. It shows first, and the code on request. */
export function CodeBlock({ code, lang, plain, preview }: { code: string; lang?: string; plain?: boolean; preview?: ReactNode }) {
  const [wrap, setWrap] = useState(true);
  const [source, setSource] = useState(false);
  const run = useContext(RunCommand);
  const previewing = !!preview && !source;
  const button = { variant: 'muted', size: 'xs', className: 'focus-visible:ring-inset focus-visible:ring-offset-0' } as const;
  return (
    <div className="my-2 overflow-hidden rounded-xl bg-code">
      <div className="flex h-8 items-center justify-between gap-2 border-b border-border pl-3 pr-0.5 text-xs text-muted-foreground">
        <span className="truncate font-mono">{lang ?? 'text'}</span>
        <div data-find-ignore="" className="flex shrink-0 items-center">
          {!previewing && (
            <Button {...button} aria-label={t('Wrap lines')} title={t('Wrap lines')} aria-pressed={wrap}
              className={cn(button.className, wrap && 'text-foreground')} onClick={() => setWrap(!wrap)}>
              <WrapText aria-hidden="true" />
            </Button>
          )}
          {run && !plain && SHELL.test(lang ?? '') && code.trim() && (
            <Button {...button} aria-label={t('Run in terminal')} title={t('Run in terminal')} onClick={() => run(code)}>
              <Play aria-hidden="true" /> {t('Run')}
            </Button>
          )}
          {preview && (
            <Button {...button} onClick={() => setSource(!source)}>
              {source ? <><Eye aria-hidden="true" /> {t('Preview')}</> : <><Code aria-hidden="true" /> {t('Source')}</>}
            </Button>
          )}
          <CopyButton what={t('code')} copy={() => navigator.clipboard.writeText(code)} />
        </div>
      </div>
      {previewing ? <div className="px-3 py-2">{preview}</div> : (
        <pre className={`m-0 overflow-x-auto p-3 font-mono text-content-code leading-[1.7] text-foreground ${wrap ? 'whitespace-pre-wrap' : ''}`}>
          <HighlightedCode code={code} lang={plain ? undefined : lang} />
        </pre>
      )}
    </div>
  );
}
