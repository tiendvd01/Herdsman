// An HTML page that the agent made. It runs in a frame that reaches neither the app nor the network (src-tauri/src/pages.rs).
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { convertFileSrc } from '@tauri-apps/api/core';
import { Maximize2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTrigger } from '@/components/ui/dialog';
import { fontStack } from '@/lib/fonts';
import { useThemeColors } from '@/lib/theme';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/useUiStore';
import { cssVars } from '@/theme/resolve';
import { openWeb } from './WebLink';
import { t } from '@/lib/i18n';

/** Heights that pages had, so that the conversation does not jump when one comes back into view. */
const heights = new Map<string, number>();

const LOADING = 'herdsman-page-loading:';
/** Pages that were still loading when the app stopped. They share its thread, so one that hangs would stop it again at every start. */
const unfinished = new Set(Object.keys(localStorage).filter((key) => key.startsWith(LOADING)));

function PageFrame({ title, page, height, className, onHeight, onEscape }: {
  title: string;
  page: string;
  height?: number;
  className?: string;
  onHeight?: (height: number) => void;
  onEscape?: () => void;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const theme = useThemeColors();
  const uiFont = useUiStore((s) => s.uiFont);
  const codeFont = useUiStore((s) => s.codeFont);
  const look = useMemo(() => encodeURIComponent(JSON.stringify({
    ...cssVars(theme), 'color-scheme': theme.appearance, '--font-sans': fontStack('ui', uiFont), '--font-mono': fontStack('code', codeFont),
  })), [theme, uiFont, codeFont]);

  // Before the page can run.
  useLayoutEffect(() => {
    function receive({ source, data }: MessageEvent) {
      if (!data || source !== frame.current?.contentWindow) return;
      if (typeof data.height === 'number') onHeight?.(data.height);
      if (data.escape) onEscape?.();
      // Only after a click of the user in the page: its scripts could send something away in a link.
      if (typeof data.link === 'string' && /^https?:\/\//i.test(data.link)
        && document.activeElement === frame.current && navigator.userActivation?.isActive) openWeb(data.link);
    }
    window.addEventListener('message', receive);
    return () => window.removeEventListener('message', receive);
  }, [onHeight, onEscape]);

  const loading = LOADING + page;
  const [held, setHeld] = useState(() => unfinished.has(loading));
  useLayoutEffect(() => {
    if (held) return;
    localStorage.setItem(loading, '1');
    return () => localStorage.removeItem(loading);
  }, [held, loading]);
  if (held) {
    return (
      <div data-find-ignore="" className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm text-muted-foreground">
        <span className="flex-1">{t('This page did not finish loading the last time.')}</span>
        <Button variant="outline" size="xs" onClick={() => {
          unfinished.delete(loading);
          setHeld(false);
        }}>{t('Load page')}</Button>
      </div>
    );
  }
  return (
    <iframe ref={frame} title={title} sandbox="allow-scripts allow-forms" src={`${convertFileSrc(page, 'herdsman-page')}#theme=${look}`}
      className={cn('block w-full', className)} style={{ height }} onLoad={() => localStorage.removeItem(loading)} />
  );
}

export function AgentPage({ title, page }: { title: string; page: string }) {
  const [height, setHeight] = useState(() => heights.get(page) ?? 240);
  const [full, setFull] = useState(false);
  return (
    <figure className="mt-2 overflow-hidden rounded-2xl bg-card">
      <PageFrame title={title} page={page} height={height} onHeight={(value) => {
        const next = Math.min(Math.max(value, 40), 4000);
        heights.set(page, next);
        setHeight(next);
      }} />
      <figcaption className="flex items-center justify-between gap-2 py-1 pl-3 pr-1.5 text-xs text-muted-foreground">
        <span className="min-w-0 truncate">{title}</span>
        <Dialog open={full} onOpenChange={setFull}>
          <DialogTrigger asChild>
            <Button variant="muted" size="icon-sm" aria-label={t('Open full screen')} title={t('Open full screen')}><Maximize2 /></Button>
          </DialogTrigger>
          <DialogContent className="h-full w-[min(1400px,calc(100%-32px))]" bodyClassName="flex-1 gap-3 p-4">
            <DialogHeader title={title} />
            <PageFrame title={title} page={page} className="min-h-0 flex-1 rounded-xl bg-card" onEscape={() => setFull(false)} />
          </DialogContent>
        </Dialog>
      </figcaption>
    </figure>
  );
}
