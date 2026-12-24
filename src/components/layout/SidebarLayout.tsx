import type { ComponentPropsWithoutRef } from 'react';
import { cn } from '@/lib/utils';

export function SidebarLayout({ children, className, ...props }: ComponentPropsWithoutRef<'aside'>) {
  return (
    <aside
      {...props}
      className={cn(
        'tile flex h-full shrink-0 flex-col bg-sidebar px-2 text-sidebar-foreground',
        className,
      )}
    >
      {children}
    </aside>
  );
}
