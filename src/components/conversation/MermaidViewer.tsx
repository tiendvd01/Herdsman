import { useLayoutEffect, useRef } from 'react';
import { ZoomViewer } from './ZoomViewer';
import { t } from '@/lib/i18n';

function svgSize(svg: SVGSVGElement): { w: number; h: number } {
  const vb = svg.viewBox?.baseVal;
  if (vb && vb.width > 0 && vb.height > 0) return { w: vb.width, h: vb.height };
  const w = parseFloat(svg.getAttribute('width') ?? '') || svg.getBoundingClientRect().width;
  const h = parseFloat(svg.getAttribute('height') ?? '') || svg.getBoundingClientRect().height;
  return { w, h };
}

/** The diagram at its natural size, which the viewer then scales. */
function Diagram({ svg }: { svg: string }) {
  const host = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const svgEl = host.current?.querySelector('svg');
    if (!svgEl) return;
    const s = svgSize(svgEl);
    svgEl.removeAttribute('style');
    svgEl.setAttribute('width', String(s.w));
    svgEl.setAttribute('height', String(s.h));
  }, [svg]);
  return <div ref={host} dangerouslySetInnerHTML={{ __html: svg }} />;
}

export function MermaidViewer({ svg, open, onOpenChange }: { svg: string; open: boolean; onOpenChange: (o: boolean) => void }) {
  return <ZoomViewer title={t('Mermaid diagram')} open={open} onOpenChange={onOpenChange}><Diagram svg={svg} /></ZoomViewer>;
}
