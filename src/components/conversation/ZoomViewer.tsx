// Fullscreen-ish viewer for a diagram or a picture: zoom (buttons, Ctrl/Cmd+wheel, pinch, keys) and drag-to-pan.
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import * as D from '@radix-ui/react-dialog';
import { Minus, Plus, RotateCcw, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { MAX_SCALE, MIN_SCALE, ZOOM_FACTOR, centerOffset, fitScale, zoomAt, type View } from './mermaidZoom';
import { t } from '@/lib/i18n';

type StageProps = {
  title: ReactNode;
  /** Percentages of the real size, and nothing is enlarged to fit. Without it 100% is what fits. */
  realSize?: boolean;
  children: ReactNode;
};

function Stage({ title, realSize, children, onClose }: StageProps & { onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const dims = useRef({ boxW: 0, boxH: 0, w: 0, h: 0, fit: 1, max: MAX_SCALE });
  const [view, setView] = useState<View>({ scale: 1, tx: 0, ty: 0 });
  const viewRef = useRef(view);
  viewRef.current = view;
  const drag = useRef<{ x: number; y: number } | null>(null);
  const [dragging, setDragging] = useState(false);

  const measure = useCallback(() => {
    const b = box.current;
    const h = host.current;
    if (!b || !h) return;
    const boxW = b.clientWidth, boxH = b.clientHeight, w = h.offsetWidth, height = h.offsetHeight;
    const fit = Math.min(fitScale(boxW, boxH, w, height), realSize ? 1 : Infinity);
    dims.current = { boxW, boxH, w, h: height, fit, max: realSize ? MAX_SCALE / fit : MAX_SCALE };
    return dims.current;
  }, [realSize]);

  const reset = useCallback(() => {
    const d = measure();
    if (!d) return;
    setView({ scale: 1, ...centerOffset(d.boxW, d.boxH, d.w, d.h, d.fit) });
  }, [measure]);

  useLayoutEffect(reset, [reset]);

  useEffect(() => {
    if (!box.current || !host.current || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      const prev = dims.current;
      const d = measure();
      if (!d) return;
      // A picture gets its size when it has loaded.
      if (prev.boxW === 0 || d.w !== prev.w || d.h !== prev.h) return reset();
      // Keep the visual center stable when the window resizes.
      const k = d.fit / (prev.fit || 1);
      const v = viewRef.current;
      const cx = prev.boxW / 2, cy = prev.boxH / 2;
      setView({ scale: v.scale, tx: d.boxW / 2 - (cx - v.tx) * k, ty: d.boxH / 2 - (cy - v.ty) * k });
    });
    ro.observe(box.current);
    ro.observe(host.current);
    return () => ro.disconnect();
  }, [measure, reset]);

  const zoom = useCallback((factor: number, cx?: number, cy?: number) => {
    const d = dims.current;
    setView((v) => zoomAt(v, factor, cx ?? d.boxW / 2, cy ?? d.boxH / 2, d.max));
  }, []);

  useEffect(() => {
    const b = box.current;
    if (!b) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) {
        const r = b.getBoundingClientRect();
        zoom(Math.exp(-e.deltaY * 0.01), e.clientX - r.left, e.clientY - r.top);
      } else {
        setView((v) => ({ ...v, tx: v.tx - e.deltaX, ty: v.ty - e.deltaY }));
      }
    };
    // WebKit tells of a pinch with events of its own, Chromium with a wheel that holds Ctrl.
    let pinch = 1;
    const onGesture = (e: Event) => {
      e.preventDefault();
      const { scale, clientX, clientY } = e as Event & { scale: number; clientX: number; clientY: number };
      const r = b.getBoundingClientRect();
      if (e.type === 'gesturechange') zoom(scale / pinch, clientX - r.left, clientY - r.top);
      pinch = scale;
    };
    b.addEventListener('wheel', onWheel, { passive: false });
    b.addEventListener('gesturestart', onGesture);
    b.addEventListener('gesturechange', onGesture);
    return () => {
      b.removeEventListener('wheel', onWheel);
      b.removeEventListener('gesturestart', onGesture);
      b.removeEventListener('gesturechange', onGesture);
    };
  }, [zoom]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    const step = 40;
    if (e.key === '+' || e.key === '=') zoom(ZOOM_FACTOR);
    else if (e.key === '-') zoom(1 / ZOOM_FACTOR);
    else if (e.key === '0') reset();
    else if (e.key === 'ArrowLeft') setView((v) => ({ ...v, tx: v.tx + step }));
    else if (e.key === 'ArrowRight') setView((v) => ({ ...v, tx: v.tx - step }));
    else if (e.key === 'ArrowUp') setView((v) => ({ ...v, ty: v.ty + step }));
    else if (e.key === 'ArrowDown') setView((v) => ({ ...v, ty: v.ty - step }));
    else return;
    e.preventDefault();
  };

  const px = dims.current.fit * view.scale;
  return (
    <>
      <div className="flex items-center justify-between gap-2 py-2 pr-3 pl-6" onKeyDown={onKeyDown}>
        <D.Title className="min-w-0 truncate text-lg font-bold">{title}</D.Title>
        <div className="flex shrink-0 items-center gap-1">
          <Button variant="ghost" size="icon" aria-label={t('Zoom out')} disabled={view.scale <= MIN_SCALE} onClick={() => zoom(1 / ZOOM_FACTOR)}>
            <Minus />
          </Button>
          <span className="w-12 text-center text-xs tabular-nums text-muted-foreground" data-testid="zoom-level">
            {Math.round((realSize ? px : view.scale) * 100)}%
          </span>
          <Button variant="ghost" size="icon" aria-label={t('Zoom in')} disabled={view.scale >= dims.current.max} onClick={() => zoom(ZOOM_FACTOR)}>
            <Plus />
          </Button>
          <Button variant="ghost" size="icon" aria-label={t('Reset zoom')} onClick={reset}>
            <RotateCcw />
          </Button>
          <Button variant="ghost" size="icon" aria-label={t('Close')} onClick={onClose}>
            <X />
          </Button>
        </div>
      </div>
      <div
        ref={box}
        tabIndex={0}
        onKeyDown={onKeyDown}
        className={`relative min-h-0 flex-1 touch-none select-none mx-3 mb-3 overflow-hidden rounded-xl bg-code focus-visible:outline-none focus-visible:after:pointer-events-none focus-visible:after:absolute focus-visible:after:inset-0 focus-visible:after:z-10 focus-visible:after:rounded-xl focus-visible:after:border-2 focus-visible:after:border-ring ${dragging ? 'cursor-grabbing' : 'cursor-grab'}`}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          drag.current = { x: e.clientX, y: e.clientY };
          setDragging(true);
          e.currentTarget.setPointerCapture?.(e.pointerId);
        }}
        onPointerMove={(e) => {
          const p = drag.current;
          if (!p) return;
          const dx = e.clientX - p.x, dy = e.clientY - p.y;
          drag.current = { x: e.clientX, y: e.clientY };
          setView((v) => ({ ...v, tx: v.tx + dx, ty: v.ty + dy }));
        }}
        onPointerUp={() => {
          drag.current = null;
          setDragging(false);
        }}
        onPointerCancel={() => {
          drag.current = null;
          setDragging(false);
        }}
      >
        <div
          ref={host}
          className="absolute left-0 top-0 w-max origin-top-left"
          style={{ transform: `translate(${view.tx}px, ${view.ty}px) scale(${px})` }}
        >
          {children}
        </div>
      </div>
    </>
  );
}

export function ZoomViewer({ open, onOpenChange, onCloseAutoFocus, ...stage }: StageProps & Pick<ComponentProps<typeof D.Content>, 'onCloseAutoFocus'> & {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-50 bg-scrim" />
        <D.Content
          data-testid="zoom-viewer"
          aria-describedby={undefined}
          onCloseAutoFocus={onCloseAutoFocus}
          className="glass fixed inset-x-0 inset-y-4 z-50 mx-auto flex w-4/5 flex-col overflow-hidden rounded-3xl focus:outline-none"
        >
          <Stage {...stage} onClose={() => onOpenChange(false)} />
        </D.Content>
      </D.Portal>
    </Dialog>
  );
}
