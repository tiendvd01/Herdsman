import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

// Flat, so that it does not look like a button.
const chip = 'bg-secondary text-secondary-foreground';

const badgeVariants = cva('inline-flex h-5 shrink-0 items-center gap-1.5 rounded-sm px-2 text-xs font-medium whitespace-nowrap transition-colors motion-reduce:transition-none [&_svg]:size-3 [&_svg]:shrink-0', {
  variants: {
    variant: {
      default: 'bg-primary text-primary-foreground',
      outline: chip,
      muted: `${chip} font-mono font-normal`,
      success: 'bg-success text-success-foreground',
      info: 'bg-info text-info-foreground',
      warn: 'bg-attention text-attention-foreground',
      danger: 'bg-failed text-failed-foreground',
      merged: 'bg-[color-mix(in_srgb,var(--git-graph-purple)_15%,var(--background))] text-foreground',
    },
  },
  defaultVariants: { variant: 'outline' },
});

export function Badge({ className, variant, ...props }: React.HTMLAttributes<HTMLSpanElement> & VariantProps<typeof badgeVariants>) {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />;
}

/** How many there are, on a tab or a view. `attention` when they need the user. */
export function Count({ attention, className, ...props }: React.HTMLAttributes<HTMLSpanElement> & { attention?: boolean }) {
  return (
    <span className={cn('grid h-5 min-w-5 shrink-0 place-items-center rounded-[7px] border-[1.5px] border-edge px-1 text-xs leading-none font-semibold tabular-nums',
      attention ? 'bg-attention text-attention-foreground' : 'bg-secondary text-secondary-foreground', className)} {...props} />
  );
}
