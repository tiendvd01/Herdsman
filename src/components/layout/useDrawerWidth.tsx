import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Maximize2, Minimize2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { EXPAND_KEY, inPageOf, onExpandKey } from '@/lib/expandKey';
import { shortcutLabel } from '@/lib/keyboardShortcuts';
import { ResizeHandle } from './ResizeHandle';
import { t } from '@/lib/i18n';

/**
 * Width of a drawer at the right side of `area`. The user can drag it, or expand it over the whole area.
 * With `onClose`, Esc and a press outside of the drawer close it. A row that opens another item in it has `data-drawer-trigger`.
 */
export function useDrawerWidth(label: string, visible: boolean, onClose?: () => void) {
  const area = useRef<HTMLDivElement>(null);
  const [areaWidth, setAreaWidth] = useState(0);
  const [chosen, setChosen] = useState<number>();
  const [expanded, setExpanded] = useState(false);
  const min = Math.min(480, areaWidth);
  const standard = areaWidth < 768 ? areaWidth : Math.min(720, Math.round(areaWidth * 0.6));
  const width = expanded ? areaWidth : Math.min(areaWidth, Math.max(min, chosen ?? standard));

  useLayoutEffect(() => {
    const element = area.current;
    if (!element) return;
    const measure = () => setAreaWidth(element.clientWidth);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [visible]);

  const canExpand = expanded || width < areaWidth;
  const latest = useRef({ canExpand, onClose });
  latest.current = { canExpand, onClose };
  useEffect(() => {
    if (!visible) return;
    const removeExpandKey = onExpandKey(area, () => { if (latest.current.canExpand) setExpanded((value) => !value); });
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented && !event.isComposing && inPageOf(area.current, event)) latest.current.onClose?.();
    };
    const press = (event: PointerEvent) => {
      const target = event.target as Element;
      if (inPageOf(area.current, event) && !area.current?.contains(target) && !target.closest('[data-drawer-trigger]')) latest.current.onClose?.();
    };
    // After the editor, where Esc also ends a search or the insert mode of Vim.
    window.addEventListener('keydown', escape);
    window.addEventListener('pointerdown', press);
    return () => {
      removeExpandKey();
      window.removeEventListener('keydown', escape);
      window.removeEventListener('pointerdown', press);
      // The next item opens beside the list again.
      setExpanded(false);
    };
  }, [visible]);

  return {
    area,
    width: width || undefined,
    /** The drawer hides all that is under it. */
    covers: width >= areaWidth,
    resizeHandle: !expanded && min < areaWidth && (
      <ResizeHandle side="right" label={t('Resize {label}', { label })} value={width} min={min} max={areaWidth}
        className="inset-y-4 left-0 justify-start [&>span]:w-1" onChange={setChosen} onReset={() => setChosen(undefined)} />
    ),
    expandButton: canExpand && (
      <Button variant="ghost" size="icon-sm" className="-mr-1" aria-label={`${expanded ? t('Restore') : t('Expand')} ${label}`}
        title={`${expanded ? t('Restore panel size') : t('Expand panel')} (${shortcutLabel(EXPAND_KEY)})`} aria-keyshortcuts={shortcutLabel(EXPAND_KEY, true)}
        onClick={() => setExpanded(!expanded)}>
        {expanded ? <Minimize2 aria-hidden="true" /> : <Maximize2 aria-hidden="true" />}
      </Button>
    ),
  };
}
