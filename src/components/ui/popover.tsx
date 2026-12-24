import * as React from 'react';
import * as P from '@radix-ui/react-popover';
import { cn } from '@/lib/utils';

export const Popover = P.Root;
export const PopoverTrigger = P.Trigger;
export const PopoverAnchor = P.Anchor;

export function PopoverContent({ className, align = 'end', sideOffset = 6, ...props }: React.ComponentProps<typeof P.Content>) {
  return (
    <P.Portal>
      <P.Content
        align={align}
        sideOffset={sideOffset}
        collisionPadding={8}
        className={cn('z-50 max-h-(--popup-height) max-w-(--popup-width) overflow-y-auto border-[1.5px] border-edge rounded-lg bg-popover text-popover-foreground p-1.5 shadow-sm scroll-py-2 focus:outline-none', className)}
        {...props}
      />
    </P.Portal>
  );
}
