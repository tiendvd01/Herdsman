import type { ReactNode } from 'react';
import { motion } from 'motion/react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { interfaceTransition, useReduceInterfaceMotion } from '@/lib/interfaceMotion';
import type { Disclosure } from './ActivityTrace';
import { t } from '@/lib/i18n';

const CUT = 158;

/** Cuts off a long text until the user wants all of it. `what` names it on the button. */
export function Fold({ text, what, disclosure, children }: {
  text: string;
  what: string;
  disclosure?: Disclosure;
  children: ReactNode;
}) {
  const reduced = useReduceInterfaceMotion();
  // shortcut: counts characters and lines, measure the height if a text gets cut that nearly fits.
  if (!disclosure || (text.length <= 2000 && text.split('\n').length <= 12)) return <>{children}</>;
  const { open, onOpenChange } = disclosure;
  return (
    <div className="flex flex-col">
      <motion.div className={cn('overflow-hidden', !open && 'mask-b-from-70%')} initial={false} animate={{ height: open ? 'auto' : CUT }}
        transition={interfaceTransition(reduced)}>{children}</motion.div>
      <Button variant="ghost" size="xs" className="mt-1 self-end" aria-expanded={!!open} onClick={() => onOpenChange(!open)}>
        {open ? t('Show less') : t('Show full {what}', { what })}
      </Button>
    </div>
  );
}
