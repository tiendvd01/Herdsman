// The state of a session as a robot of the herd in the app's logo. Its eyes and its colour tell the state.
import { useState } from 'react';
import { cn } from '@/lib/utils';
import type { SessionStatus } from '@/lib/types';

/** A sleeping agent is an idle one whose process ended. A waiting one has ended its turn while its background commands go on. */
export type RobotState = SessionStatus | 'asleep' | 'waiting';

export const HEAD: Record<RobotState, string> = {
  idle: 'fill-background',
  asleep: 'fill-background',
  working: 'fill-info',
  waiting: 'fill-info',
  blocked: 'fill-attention',
  done: 'fill-success',
  error: 'fill-failed',
};

export const EYES: Record<RobotState, { d: string; width: number }> = {
  idle: { d: 'M7.6 14h3M13.4 14h3', width: 1.6 },
  asleep: { d: 'M7.5 12.9q1.6 2.6 3.2 0M13.3 12.9q1.6 2.6 3.2 0', width: 1.6 },
  working: { d: 'M9.2 12.6v2.2M14.8 12.6v2.2', width: 2.4 },
  waiting: { d: 'M8.4 13.7h.01M12 13.7h.01M15.6 13.7h.01', width: 2.2 },
  blocked: { d: 'M9.2 13.7h.01M14.8 13.7h.01', width: 4.2 },
  done: { d: 'M7.5 14.8q1.6-2.8 3.2 0M13.3 14.8q1.6-2.8 3.2 0', width: 1.6 },
  error: { d: 'M7.9 12.4l2.6 2.6m0-2.6l-2.6 2.6M13.5 12.4l2.6 2.6m0-2.6l-2.6 2.6', width: 1.6 },
};

export const STATUS_LABEL: Record<RobotState, string> = {
  idle: 'Idle',
  asleep: 'Asleep',
  working: 'Working',
  waiting: 'Waiting for a background task',
  blocked: 'Waiting for you',
  done: 'Done',
  error: 'Error · can resume',
};

/** It blinks into its next state. An empty `label` hides it from screen readers, for where the text next to it says the same. */
export function StatusDot({ status, className, label = STATUS_LABEL[status] }: { status: RobotState; className?: string; label?: string }) {
  const working = status === 'working';
  // Its last pulse goes on to the end, where the light is full.
  const [pulses, setPulses] = useState(working);
  if (working && !pulses) setPulses(true);
  return (
    <svg viewBox="0 0 24 24" className={cn('size-4.5 shrink-0 transition-opacity duration-300 motion-reduce:transition-none', (status === 'idle' || status === 'asleep') && 'opacity-60', className)}
      {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}>
      <g strokeWidth="1.6" className={cn('stroke-edge transition-[fill] duration-300 motion-reduce:transition-none', HEAD[status])}>
        <path d="M12 7V4" />
        <circle cx="12" cy="3" r="2" className={pulses ? 'hs-pulse' : undefined} onAnimationIteration={() => setPulses(working)} />
        <rect x="2" y="6.6" width="20" height="15" rx="7.2" />
      </g>
      <rect x="5" y="10" width="14" height="7.4" rx="3.7" className="fill-foreground dark:fill-background" />
      {/* All eyes are there, shut but for those of the state: the old ones close, then the new ones open. */}
      <g strokeLinecap="round" fill="none" className="stroke-background dark:stroke-foreground">
        {Object.entries(EYES).map(([state, { d, width }]) => (
          <path key={state} d={d} strokeWidth={width}
            className={cn('origin-[12px_14px] transition-[scale] motion-reduce:transition-none', state === status ? 'delay-100' : 'scale-y-0')} />
        ))}
      </g>
    </svg>
  );
}
