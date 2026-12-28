import { useLayoutEffect, useRef, useState } from 'react';
import { Maximize2, Minimize2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ResizeHandle } from './ResizeHandle';
import { t } from '@/lib/i18n';

/** Width of a drawer at the right side of `area`. The user can drag it, or expand it over the whole area. */
export function useDrawerWidth(label: string, visible: boolean) {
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

  return {
    area,
    width: width || undefined,
    /** The drawer hides all that is under it. */
    covers: width >= areaWidth,
    expanded,
    setExpanded,
    resizeHandle: !expanded && min < areaWidth && (
      <ResizeHandle side="right" label={t('Resize {label}', { label })} value={width} min={min} max={areaWidth}
        className="inset-y-4 left-0 justify-start [&>span]:w-1" onChange={setChosen} onReset={() => setChosen(undefined)} />
    ),
    expandButton: (expanded || width < areaWidth) && (
      <Button variant="ghost" size="icon-sm" className="-mr-1" aria-label={`${expanded ? t('Restore') : t('Expand')} ${label}`}
        title={expanded ? t('Restore panel size') : t('Expand panel')} onClick={() => setExpanded(!expanded)}>
        {expanded ? <Minimize2 aria-hidden="true" /> : <Maximize2 aria-hidden="true" />}
      </Button>
    ),
  };
}
