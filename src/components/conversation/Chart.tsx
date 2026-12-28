// ```chart blocks (Vega-Lite) → chart; rendered lazily, shows the source on error.
import { useEffect, useRef, useState } from 'react';
import { CodeBlock } from './CodeBlock';
import { useInView } from './useInView';
import { currentFontSans, useThemeColors } from '@/lib/theme';
import { solidColors } from '@/theme/resolve';
import { cn } from '@/lib/utils';
import { t } from '@/lib/i18n';

export function Chart({ code, className }: { code: string; className?: string }) {
  const [wrapRef, seen] = useInView<HTMLDivElement>();
  const target = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const theme = useThemeColors();
  useEffect(() => {
    if (!seen || !target.current) return;
    let finalize: (() => void) | undefined;
    let alive = true;
    (async () => {
      try {
        const { usermeta, ...spec } = JSON.parse(code);
        // Embed options supplied by the conversation can override the app's options.
        delete usermeta?.embedOptions;
        const { default: embed } = await import('vega-embed');
        if (!alive || !target.current) return;
        const k = solidColors(theme);
        const dark = theme.appearance === 'dark';
        const font = currentFontSans();
        const res = await embed(target.current, { width: 'container', ...spec, usermeta, $schema: spec.$schema ?? 'https://vega.github.io/schema/vega-lite/v6.json' }, {
          ast: true,
          actions: false,
          renderer: 'svg',
          theme: dark ? 'dark' : undefined,
          config: { background: 'transparent', font, mark: { color: k.chart_1 }, range: { category: [k.chart_1, k.chart_2, k.chart_3, k.chart_4, k.chart_5, k.error] }, axisX: { labelAngle: 0, domain: false, ticks: false, labelPadding: 8 },
            axisY: { domain: false, ticks: false, gridDash: [3, 3], labelPadding: 6 },
            view: { stroke: null },
            scale: { bandPaddingInner: 0.45, bandPaddingOuter: 0.25 },
            bar: { cornerRadiusTopLeft: 4, cornerRadiusTopRight: 4 },
            axis: { labelFont: font, titleFont: font, titleFontWeight: 500, labelColor: k.muted_foreground, titleColor: k.muted_foreground, domainColor: k.border, gridColor: k.selected, tickColor: k.border } },
        });
        finalize = () => res.finalize();
      } catch (e) {
        if (alive) setFailed(String((e as Error)?.message ?? e));
      }
    })();
    return () => {
      alive = false;
      finalize?.();
    };
  }, [code, seen, theme]);
  if (failed) {
    return (
      <div>
        <p className="mb-1 text-xs text-st-error">{t('Chart error ({failed}) — showing source', { failed: failed.slice(0, 80) })}</p>
        <CodeBlock code={code} lang="json" />
      </div>
    );
  }
  return (
    <div ref={wrapRef} className={cn('my-2 rounded-xl bg-code p-4', className)} data-testid="chart">
      <div ref={target} className="w-full" />
    </div>
  );
}
