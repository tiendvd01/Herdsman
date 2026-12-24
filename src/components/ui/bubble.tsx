// Muted Bubble composition adapted from shadcn/ui (MIT), registry/radix-nova/ui/bubble.tsx.
import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';

export function Bubble({ className, align = 'start', ...props }: ComponentProps<'div'> & { align?: 'start' | 'end' }) {
  return (
    <div
      data-slot="bubble"
      data-align={align}
      className={cn('group/bubble relative flex w-fit min-w-0 max-w-[80%] flex-col gap-1 data-[align=end]:self-end', className)}
      {...props}
    />
  );
}

export function BubbleContent({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      data-slot="bubble-content"
      className={cn('w-fit min-w-0 max-w-full border-[1.5px] border-edge rounded-lg bg-selected px-3 py-2 group-data-[align=end]/bubble:rounded-br-[3px] text-sm leading-relaxed wrap-break-word', className)}
      {...props}
    />
  );
}
