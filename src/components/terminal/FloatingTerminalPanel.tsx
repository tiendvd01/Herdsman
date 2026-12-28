import { useEffect, useRef, type PointerEvent } from 'react';
import { GripHorizontal, Minus, Plus, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import TerminalView from './TerminalView';
import { t } from '@/lib/i18n';

export interface PanelPosition {
  left: number;
  top: number;
}

export function FloatingTerminalPanel({ terminal, terminals, position, onMove, onHide, onSelect, onCreate, onClose, closing,
  creating, error, loading }: {
  terminal?: string;
  terminals: string[];
  position?: PanelPosition;
  onMove: (position: PanelPosition) => void;
  onHide: () => void;
  onSelect: (address: string) => void;
  onCreate: () => void;
  onClose: (address: string) => void;
  closing: boolean;
  creating: boolean;
  error?: string;
  loading: boolean;
}) {
  const panel = useRef<HTMLElement>(null);
  const drag = useRef<{ id: number; x: number; y: number }>();

  useEffect(() => {
    const element = panel.current;
    if (!element) return;

    function minimizeOnEscape(event: KeyboardEvent) {
      if (event.isComposing || (event.key !== 'Escape' && event.code !== 'Escape')) return;
      if (event.target instanceof Element && event.target.closest('[role="search"]')) return;
      event.preventDefault();
      event.stopPropagation();
      onHide();
    }

    // Handle Escape before xterm's textarea sends it to the shell.
    element.addEventListener('keydown', minimizeOnEscape, true);
    return () => element.removeEventListener('keydown', minimizeOnEscape, true);
  }, [onHide]);

  function startDrag(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || !panel.current) return;
    const { left, top } = panel.current.getBoundingClientRect();
    drag.current = { id: event.pointerId, x: event.clientX - left, y: event.clientY - top };
    event.currentTarget.setPointerCapture(event.pointerId);
    event.preventDefault();
  }

  return (
    <section ref={panel} aria-label={t('Floating terminal')} id="floating-terminal-panel"
      className="glass fixed z-40 flex h-[min(28rem,calc(100dvh-6rem))] w-[min(48rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-2xl text-foreground"
      style={position ? {
        left: `clamp(0px, ${position.left}px, max(0px, calc(100vw - min(48rem, 100vw - 2rem))))`,
        top: `clamp(0px, ${position.top}px, max(0px, calc(100dvh - min(28rem, 100dvh - 6rem) - 2rem)))`,
      } : { right: '1rem', bottom: '3rem' }}>
      <header className="flex min-w-0 shrink-0 items-center gap-1 pr-2">
        <div className="flex h-9 shrink-0 cursor-grab touch-none select-none items-center px-3 active:cursor-grabbing"
          title={t('Drag terminal panel')}
          onPointerDown={startDrag}
          onPointerMove={(event) => {
            if (drag.current?.id === event.pointerId) {
              onMove({ left: event.clientX - drag.current.x, top: event.clientY - drag.current.y });
            }
          }}
          onLostPointerCapture={() => { drag.current = undefined; }}>
          <GripHorizontal aria-hidden="true" className="size-4 text-muted-foreground" />
        </div>
        <div role="group" aria-label={t('Terminal tabs')} className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto py-0.5">
          {terminals.map((address, index) => (
            <div key={address} className={cn('flex shrink-0 items-center rounded-full pr-0.5', address === terminal && 'bg-selected')}>
              <Button size="xs" className="focus-visible:ring-inset" variant={address === terminal ? 'ghost' : 'muted'}
                aria-pressed={address === terminal} onClick={() => onSelect(address)}>
                {t('Terminal {index}', { index: index + 1 })}
              </Button>
              <Button size="xs" variant="muted" className="size-6 px-0 focus-visible:ring-inset" disabled={closing}
                aria-label={t('Close Terminal {index}', { index: index + 1 })} onClick={() => onClose(address)}>
                <X aria-hidden="true" />
              </Button>
            </div>
          ))}
        </div>
        <Button size="icon-sm" variant="muted" aria-label={t('New terminal')} title={t('New terminal')}
          disabled={creating} onClick={onCreate}><Plus aria-hidden="true" /></Button>
        <Button size="icon-sm" variant="muted" aria-label={t('Minimize Terminal')} aria-keyshortcuts="Escape" title={t('Minimize Terminal (Esc)')} onClick={onHide}><Minus aria-hidden="true" /></Button>
      </header>
      {error && <p role="status" className="p-2 text-destructive">{error}</p>}
      {terminal ? (
        <div className="mx-2 mb-2 flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg bg-term-bg">
          <TerminalView key={terminal} address={terminal} live />
        </div>
      ) : (
        <p className="p-3 text-muted-foreground">{loading ? t('Loading terminals…') : t('Select + to start a shell.')}</p>
      )}
    </section>
  );
}
