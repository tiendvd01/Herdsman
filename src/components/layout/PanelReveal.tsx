import type { ReactNode } from 'react';
import { AnimatePresence, motion, useIsPresent } from 'motion/react';
import { interfaceTransition, useReduceInterfaceMotion } from '@/lib/interfaceMotion';
import { cn } from '@/lib/utils';

interface PanelRevealProps {
  width: number;
  side: 'left' | 'right';
  splitter: ReactNode;
  children: ReactNode;
}

export function PanelReveal(props: PanelRevealProps) {
  const reduced = useReduceInterfaceMotion();
  return (
    <AnimatePresence initial={false}>
      {props.width > 0 && <PanelColumn key="column" {...props} reduced={reduced} />}
    </AnimatePresence>
  );
}

function PanelColumn({ width, side, splitter, children, reduced }: PanelRevealProps & { reduced: boolean }) {
  const present = useIsPresent();
  return (
    <motion.div
      data-panel-column={side}
      className="relative h-full shrink-0"
      {...(!present && { inert: '' })}
      aria-hidden={!present || undefined}
      // Animate the visible fraction so resizing can update the base width directly.
      style={{ width: `calc(var(--panel-reveal, 1) * ${width}px)` }}
      initial={{ '--panel-reveal': reduced ? 1 : 0 }}
      animate={{ '--panel-reveal': 1 }}
      exit={{ '--panel-reveal': 0, transition: interfaceTransition(reduced, true) }}
      transition={interfaceTransition(reduced)}
    >
      <div className="flex h-full overflow-clip" style={{ justifyContent: side === 'right' ? 'flex-end' : 'flex-start' }}>
        {/* The width includes the ground between the panel and the next one, where the splitter is. */}
        <div className={cn('flex h-full shrink-0', side === 'left' ? 'pr-2' : 'pl-2')} style={{ width }}>{children}</div>
      </div>
      {present && splitter}
    </motion.div>
  );
}
