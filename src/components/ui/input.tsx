import * as React from 'react';
import { ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils';

export const field =
  'w-full rounded-md border-[1.5px] border-input bg-code px-3 text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50';

export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(({ className, ...props }, ref) => (
  <input ref={ref} className={cn(field, 'h-9 text-sm', className)} {...props} />
));
Input.displayName = 'Input';

export function Label({ className, ...props }: React.LabelHTMLAttributes<HTMLLabelElement>) {
  return <label className={cn('text-sm font-medium text-foreground', className)} {...props} />;
}

export const NativeSelect = React.forwardRef<HTMLSelectElement, React.SelectHTMLAttributes<HTMLSelectElement>>(({ className, ...props }, ref) => (
  <span className={cn('relative block h-9 w-full text-sm', className)}>
    {/* WebKit draws its own corners and arrow on a select. */}
    <select ref={ref} className={cn(field, 'peer h-full appearance-none text-ellipsis bg-surface pr-8 hover:bg-accent')} {...props} />
    <ChevronDown aria-hidden="true" className="pointer-events-none absolute top-1/2 right-3 size-3.5 -translate-y-1/2 text-muted-foreground peer-disabled:opacity-50" />
  </span>
));
NativeSelect.displayName = 'NativeSelect';
