// Session context usage.
import { useSessionStore } from '@/stores/useSessionStore';
import { Meter } from '@/components/ui/meter';
import { Tooltip } from '@/components/ui/tooltip';
import { clampPct, levelOf } from '@/lib/usageFormat';

export const tokenFormat = new Intl.NumberFormat('en', {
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
  // Without what the model holds, a share is only known for a conversation that has not begun.
  const ctxPct = clampPct(reportedPct ?? (tokens ? limit ? tokens.used / limit * 100 : null : 0));
  const max = limit != null && Number.isFinite(limit) ? tokenFormat.format(limit) : '—';
  const compactsAt = tokens?.compacts_at;
  const mark = compactsAt && limit && compactsAt < limit ? compactsAt / limit * 100 : undefined;
  const level = levelOf(tokens && compactsAt ? tokens.used / compactsAt * 100 : ctxPct);
  const label = [
    ctxPct == null ? 'Context used' : `Context used ${ctxPct}%`,
    `${used} of ${max} tokens`,
    compactsAt && `compacts by itself at about ${tokenFormat.format(compactsAt)}`,
  ].filter(Boolean).join(', ');
  return (
    <div className="flex items-center gap-2 px-1 text-[11px] leading-5 text-muted-foreground">
      <Tooltip side="top" content={<>
        <p>{used} of {max} tokens used.</p>
        {!!compactsAt && <p>Claude compacts by itself at about {tokenFormat.format(compactsAt)} tokens.</p>}
      </>}>
        <span role="status" aria-label={label} data-level={level} className="inline-flex min-w-0 items-center gap-2">
          <span className="shrink-0 whitespace-nowrap tabular-nums">{used} / {max}</span>
          <Meter pct={ctxPct ?? 0} level={level} mark={mark} className="w-20" />
          <span className="shrink-0 tabular-nums">{ctxPct == null ? '—' : `${ctxPct}%`}</span>
        </span>
      </Tooltip>
      {onCompact && level !== 'normal' && (
        <button type="button" aria-label="Compact" title="Compact context"
          className="shrink-0 rounded-full px-2 leading-4 font-medium text-foreground hover:bg-accent disabled:opacity-50"
          disabled={compactDisabled} onClick={onCompact}>
          Compact
        </button>
      )}
    </div>
  );
}
