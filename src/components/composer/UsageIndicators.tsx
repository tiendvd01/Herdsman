// Session context usage.
import { useSessionStore } from '@/stores/useSessionStore';
import { clampPct, levelOf } from '@/lib/usageFormat';

const tokenFormat = new Intl.NumberFormat('en', {
  notation: 'compact',
  maximumFractionDigits: 2,
});

export function UsageIndicators({ sessionId, contextWindow, onCompact, compactDisabled }: {
  sessionId: string;
  contextWindow?: number;
  onCompact?: () => void;
  compactDisabled?: boolean;
}) {
  const reportedPct = useSessionStore((s) => s.sessions[sessionId]?.ctxPct);
  const tokens = useSessionStore((s) => s.sessions[sessionId]?.contextTokens);
  const used = tokens && Number.isFinite(tokens.used) ? tokenFormat.format(tokens.used) : '—';
  const limit = tokens?.max ?? contextWindow;
  const ctxPct = clampPct(reportedPct ?? (tokens && limit ? tokens.used / limit * 100 : 0)) ?? 0;
  const max = limit != null && Number.isFinite(limit) ? tokenFormat.format(limit) : '—';
  const label = `Context used ${ctxPct}%`;
  const level = levelOf(ctxPct);
  return (
    <div className="flex items-center gap-2 px-1 text-[11px] leading-5 text-muted-foreground">
      <span role="status" aria-label={`${label}, ${used} of ${max} tokens`} data-level={level}
        className="inline-flex min-w-0 items-center gap-2">
        <span className="shrink-0 whitespace-nowrap tabular-nums">{used} / {max}</span>
        <span aria-hidden="true" className="h-2 w-20 shrink-0 overflow-hidden rounded-full border border-edge bg-code">
          <span className="block h-full bg-foreground" style={{ width: `${ctxPct}%` }} />
        </span>
        <span className="shrink-0 tabular-nums">{ctxPct}%</span>
      </span>
      {onCompact && level !== 'normal' && (
        <button type="button" aria-label="Compact" title="Compact context"
          className="shrink-0 rounded-sm border-[1.5px] border-edge px-1.5 leading-4 font-medium text-foreground hover:bg-accent disabled:opacity-50"
          disabled={compactDisabled} onClick={onCompact}>
          Compact
        </button>
      )}
    </div>
  );
}
