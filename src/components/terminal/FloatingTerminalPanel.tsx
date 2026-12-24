import { useEffect, useRef, type PointerEvent } from 'react';
import { GripHorizontal, Minus, Plus, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import TerminalView from './TerminalView';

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
    <section ref={panel} aria-label="Floating terminal" id="floating-terminal-panel"
      className="fixed z-40 flex h-[min(28rem,calc(100dvh-6rem))] w-[min(48rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-xl border-[1.5px] border-edge bg-background text-foreground shadow-sm"
      style={position ? {
        left: `clamp(0px, ${position.left}px, max(0px, calc(100vw - min(48rem, 100vw - 2rem))))`,
        top: `clamp(0px, ${position.top}px, max(0px, calc(100dvh - min(28rem, 100dvh - 6rem) - 2rem)))`,
      } : { right: '1rem', bottom: '3rem' }}>
      <header className="flex min-w-0 shrink-0 items-center gap-1 border-b-[1.5px] border-edge pr-2">
        <div className="flex h-9 shrink-0 cursor-grab touch-none select-none items-center px-3 active:cursor-grabbing"
          title="Drag terminal panel"
          onPointerDown={startDrag}
          onPointerMove={(event) => {
            if (drag.current?.id === event.pointerId) {
              onMove({ left: event.clientX - drag.current.x, top: event.clientY - drag.current.y });
            }
          }}
          onLostPointerCapture={() => { drag.current = undefined; }}>
          <GripHorizontal aria-hidden="true" className="size-4 text-muted-foreground" />
        </div>
        <div role="group" aria-label="Terminal tabs" className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto py-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {terminals.map((address, index) => (
            <div key={address} className={cn('flex shrink-0 items-center rounded-md border-[1.5px] border-transparent', address === terminal && 'border-edge bg-secondary')}>
              <Button size="xs" className="h-6 border-0 focus-visible:ring-inset focus-visible:ring-offset-0" variant={address === terminal ? 'ghost' : 'muted'}
                aria-pressed={address === terminal} onClick={() => onSelect(address)}>
                Terminal {index + 1}
              </Button>
              <Button size="xs" variant="muted" className="size-6 px-0 focus-visible:ring-inset focus-visible:ring-offset-0" disabled={closing}
                aria-label={`Close Terminal ${index + 1}`} onClick={() => onClose(address)}>
                <X aria-hidden="true" />
              </Button>
            </div>
          ))}
        </div>
        <Button size="icon-sm" variant="muted" aria-label="New terminal" title="New terminal"
          disabled={creating} onClick={onCreate}><Plus aria-hidden="true" /></Button>
        <Button size="icon-sm" variant="muted" aria-label="Minimize Terminal" aria-keyshortcuts="Escape" title="Minimize Terminal (Esc)" onClick={onHide}><Minus aria-hidden="true" /></Button>
      </header>
      {error && <p role="status" className="p-2 text-destructive">{error}</p>}
      {terminal ? <TerminalView key={terminal} address={terminal} live /> : (
        <p className="p-3 text-muted-foreground">{loading ? 'Loading terminals…' : 'Select + to start a shell.'}</p>
      )}
    </section>
  );
}
