// What the parts of the card "Thread details" are made of.
import { forwardRef, type ReactNode } from 'react';
import { Button, type ButtonProps } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/useUiStore';

/** A part of the details. `aside` stands at the right of its title. */
export function DetailsBlock({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section aria-label={title} className="px-1 pt-1 pb-1.5">
      <div className="flex h-8 items-center justify-between gap-2 px-2">
        <h2 className="font-display text-[15px] font-extrabold">{title}</h2>
        <span className="flex min-w-0 shrink-0 items-center text-xs text-muted-foreground tabular-nums">{aside}</span>
      </div>
      {children}
    </section>
  );
}

/** A line that only says something. A line that leads somewhere is a `DetailsRow`. */
export const detailsLine = 'flex min-h-8 min-w-0 items-center gap-2 px-2 text-sm [&>svg]:size-4 [&>svg]:shrink-0';

/** A line that shows something else when it is pressed. */
export const DetailsRow = forwardRef<HTMLButtonElement, ButtonProps>(({ className, ...props }, ref) => (
  <Button ref={ref} variant="ghost" size="sm" className={cn('w-full min-w-0 justify-start gap-2 px-2 text-sm font-normal', className)} {...props} />
));
DetailsRow.displayName = 'DetailsRow';

/** Something else comes on view: details that lie over the conversation go, and those beside it stay. */
export const leaveDetails = () => useUiStore.getState().setDetailsOver(false);
