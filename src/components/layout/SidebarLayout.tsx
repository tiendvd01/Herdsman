import type { ComponentPropsWithoutRef } from 'react';
import { cn } from '@/lib/utils';

type Props = ComponentPropsWithoutRef<'aside'> & { as?: 'aside' | 'nav' };

export function SidebarLayout({ as: Panel = 'aside', children, className, ...props }: Props) {
  return (
    <Panel
      {...props}
      className={cn(
        'flex h-full shrink-0 flex-col border-r border-sidebar-border bg-sidebar px-2 text-sidebar-foreground',
        className,
      )}
    >
      {children}
    </Panel>
  );
}
