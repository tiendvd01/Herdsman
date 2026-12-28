// a short-lived pill showing the zoom level or text size right after it changes.
import { useEffect, useState } from 'react';
import { contentAtLimit, contentPx, formatZoom, zoomAtLimit } from '@/lib/uiZoom';
import { useUiStore } from '@/stores/useUiStore';
import { t, translated } from '@/lib/i18n';

const SHOW_MS = 1500;

export function ZoomIndicator() {
  const flash = useUiStore((s) => s.zoomFlash);
  const zoom = useUiStore((s) => s.zoom);
  const step = useUiStore((s) => s.contentStep);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (!flash) return;
    setVisible(true);
    const h = setTimeout(() => setVisible(false), SHOW_MS);
    return () => clearTimeout(h);
  }, [flash]);

  if (!flash) return null;
  const limit = flash.kind === 'zoom' ? zoomAtLimit(zoom) : contentAtLimit(step);
  const text = flash.kind === 'zoom' ? t('Zoom {zoom}', { zoom: formatZoom(zoom) }) : t('Text {size}px', { size: contentPx(step) });
  return (
    <div
      role="status"
      aria-live="polite"
      className={`glass pointer-events-none fixed inset-x-0 top-3 z-50 mx-auto w-fit rounded-full px-3 py-1 text-xs font-medium tabular-nums transition-opacity duration-200 motion-reduce:transition-none ${visible ? 'opacity-100' : 'opacity-0'}`}
    >
      {text}
      {limit ? <span className="ml-1 text-muted-foreground">({translated(limit)})</span> : null}
    </div>
  );
}
