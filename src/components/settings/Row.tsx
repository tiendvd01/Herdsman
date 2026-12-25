import type { ReactNode } from 'react';

/** A setting with its hint on the left and its control on the right. */
export function Row({ label, hint, children }: { label: string; hint?: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-t border-border py-3 first:border-t-0 [h3+&]:border-t-0">
      <div className="flex min-w-40 flex-1 flex-col gap-0.5 self-start">
        <span className="text-sm font-semibold">{label}</span>
        {hint ? <span className="text-xs text-muted-foreground">{hint}</span> : null}
      </div>
      <div className="flex max-w-full shrink-0 flex-col items-end gap-2">{children}</div>
    </div>
  );
}
