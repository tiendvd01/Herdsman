import { levelOf, type UsageLevel } from '@/lib/usageFormat';
import { cn } from '@/lib/utils';

const LEVEL_FILL = { normal: 'bg-success', warn: 'bg-attention', danger: 'bg-failed' };

/** How full something is, from 0 to 100. The text next to it says the same, so screen readers skip it. */
export function Meter({ pct, level = levelOf(pct), fill = LEVEL_FILL[level], mark, className }: {
  pct: number;
  level?: UsageLevel;
  fill?: string;
  /** Where a line stands in the bar, from 0 to 100. */
  mark?: number;
  className?: string;
}) {
  return (
    <span aria-hidden="true" className={cn('relative block h-1.5 shrink-0 overflow-hidden rounded-full bg-selected', className)}>
      {pct > 0 && <span className={cn('block h-full rounded-full', fill)} style={{ width: `${Math.min(100, pct)}%` }} />}
      {mark != null && <span data-mark className="absolute inset-y-0 w-0.5 bg-foreground" style={{ left: `${mark}%` }} />}
    </span>
  );
}
