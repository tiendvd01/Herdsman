import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import type { Disclosure } from './ActivityTrace';

/** Cuts off a long text until the user wants all of it. `what` names it on the button. */
export function Fold({ text, what, disclosure, children }: {
  text: string;
  what: string;
  disclosure?: Disclosure;
  children: ReactNode;
}) {
  // shortcut: counts characters and lines, measure the height if a text gets cut that nearly fits.
  if (!disclosure || (text.length <= 2000 && text.split('\n').length <= 12)) return <>{children}</>;
  const { open, onOpenChange } = disclosure;
  return (
    <div className="flex flex-col">
      <div className={open ? undefined : 'max-h-44 overflow-hidden mask-b-from-70%'}>{children}</div>
      <Button variant="ghost" size="xs" className="mt-1 self-end" aria-expanded={!!open} onClick={() => onOpenChange(!open)}>
        {open ? 'Show less' : `Show full ${what}`}
      </Button>
    </div>
  );
}
