import { forwardRef, type ComponentProps, type ElementRef } from 'react';
import * as TabsPrimitive from '@radix-ui/react-tabs';
import { cn } from '@/lib/utils';

export const Tabs = TabsPrimitive.Root;
export const TabsContent = TabsPrimitive.Content;

export function TabsList({ className, variant = 'default', ...props }: ComponentProps<typeof TabsPrimitive.List> & { variant?: 'default' | 'line' }) {
  return (
    <TabsPrimitive.List
      data-variant={variant}
      className={cn(
        'group/tabs-list inline-flex h-9 items-center gap-0.5',
        variant === 'line' ? 'gap-1' : 'border-[1.5px] border-edge rounded-md bg-code p-0.5',
        className,
      )}
      {...props}
    />
  );
}

export const TabsTrigger = forwardRef<
  ElementRef<typeof TabsPrimitive.Trigger>,
  ComponentProps<typeof TabsPrimitive.Trigger>
>(function TabsTrigger({ className, ...props }, ref) {
  return (
    <TabsPrimitive.Trigger
      ref={ref}
      className={cn(
        'inline-flex h-6.5 items-center gap-1.5 rounded-sm border-[1.5px] border-transparent px-2 text-xs font-medium text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-selected:border-edge aria-selected:bg-secondary aria-selected:text-secondary-foreground [&_svg]:size-4',
        'group-data-[variant=line]/tabs-list:h-full group-data-[variant=line]/tabs-list:rounded-none group-data-[variant=line]/tabs-list:border-x-0 group-data-[variant=line]/tabs-list:border-t-0 group-data-[variant=line]/tabs-list:border-b-2 group-data-[variant=line]/tabs-list:px-3 group-data-[variant=line]/tabs-list:focus-visible:ring-inset group-data-[variant=line]/tabs-list:aria-selected:border-primary group-data-[variant=line]/tabs-list:aria-selected:bg-transparent',
        className,
      )}
      {...props}
    />
  );
});
