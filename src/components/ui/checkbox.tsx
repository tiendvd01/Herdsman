import * as React from 'react';
import { cn } from '@/lib/utils';

// The marks are drawn, because those of the system are blue.
const box = [
  'grid size-4.5 shrink-0 cursor-pointer appearance-none place-items-center rounded-[5px] border-[1.5px] border-edge bg-surface text-primary-foreground',
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50',
  'checked:bg-primary checked:before:h-1.5 checked:before:w-2.5 checked:before:-translate-y-px checked:before:-rotate-45 checked:before:border-b-2 checked:before:border-l-2 checked:before:border-current checked:before:content-[""]',
  'indeterminate:bg-primary indeterminate:before:h-0.5 indeterminate:before:w-2.5 indeterminate:before:bg-current indeterminate:before:content-[""]',
  'forced-colors:appearance-auto forced-colors:before:hidden',
].join(' ');

export const Checkbox = React.forwardRef<HTMLInputElement, Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type'>>(({ className, ...props }, ref) => (
  <input ref={ref} type="checkbox" className={cn(box, className)} {...props} />
));
Checkbox.displayName = 'Checkbox';

/** The box of a task in Markdown. It only shows its state. */
export function TaskBox({ checked }: { checked?: boolean }) {
  return <Checkbox checked={checked} disabled className="inline-grid cursor-default align-text-bottom disabled:opacity-100" />;
}
