import * as React from 'react';
import * as T from '@radix-ui/react-tooltip';
import { Kbd } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export const TooltipProvider = T.Provider;

type TooltipProps = Pick<React.ComponentProps<typeof T.Root>, 'open' | 'onOpenChange' | 'disableHoverableContent'> &
  Pick<React.ComponentProps<typeof T.Content>, 'align' | 'side' | 'sideOffset'> & {
  content: React.ReactNode;
  children: React.ReactNode;
  contentClassName?: string;
};

export function Tooltip({ content, children, side = 'bottom', align, sideOffset = 6, contentClassName, ...rootProps }: TooltipProps) {
  return (
    <T.Root {...rootProps}>
      <T.Trigger asChild>{children}</T.Trigger>
      <T.Portal>
        <T.Content side={side} align={align} sideOffset={sideOffset} collisionPadding={8} className={cn('z-50 max-w-(--popup-width) rounded-sm bg-primary px-2 py-1.5 text-xs text-primary-foreground', contentClassName)}>
          {content}
        </T.Content>
      </T.Portal>
    </T.Root>
  );
}

/** Tooltip text with its keyboard shortcut. */
export function ShortcutHint({ label, kbd }: { label: string; kbd: string }) {
  return (
    <span className="flex items-center gap-2">
      {label}
      <Kbd className="bg-primary-foreground/15 text-primary-foreground">{kbd}</Kbd>
    </span>
  );
}
