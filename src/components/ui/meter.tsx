import { levelOf } from '@/lib/usageFormat';
import { cn } from '@/lib/utils';

const LEVEL_FILL = { normal: 'bg-success', warn: 'bg-attention', danger: 'bg-failed' };

/** How full something is, from 0 to 100. The text next to it says the same, so screen readers skip it. */
export function Meter({ pct, fill = LEVEL_FILL[levelOf(pct)], className }: { pct: number; fill?: string; className?: string }) {
  return (
    <span aria-hidden="true" className={cn('block h-2 shrink-0 overflow-hidden rounded-full border border-edge bg-code', className)}>
      {pct > 0 && <span className={cn('block h-full border-r border-edge', fill)} style={{ width: `${Math.min(100, pct)}%` }} />}
    </span>
  );
}
