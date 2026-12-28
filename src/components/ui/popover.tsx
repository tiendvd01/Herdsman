import * as React from 'react';
import * as P from '@radix-ui/react-popover';
import { cn } from '@/lib/utils';

export const Popover = P.Root;
export const PopoverTrigger = P.Trigger;
export const PopoverAnchor = P.Anchor;

export function PopoverContent({ className, align = 'end', sideOffset = 6, children, ...props }: React.ComponentProps<typeof P.Content>) {
  return (
    <P.Portal>
      <P.Content
        align={align}
        sideOffset={sideOffset}
        collisionPadding={8}
        className="glass z-50 rounded-2xl focus:outline-none"
        {...props}
      >
        <div className={cn('max-h-(--popup-height) max-w-(--popup-width) scroll-py-2 overflow-y-auto rounded-2xl p-1.5', className)}>{children}</div>
      </P.Content>
    </P.Portal>
  );
}
