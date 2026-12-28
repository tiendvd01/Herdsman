// The state of a session as a robot of the herd in the app's logo, a head of glass with a dark visor. Its eyes and its colour tell the state.
import { useId, useState } from 'react';
import { t, type Text } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import type { SessionStatus } from '@/lib/types';

/** A sleeping agent is an idle one whose process ended. A waiting one has ended its turn while its background commands go on. */
export type RobotState = SessionStatus | 'asleep' | 'waiting';

export const HEAD: Record<RobotState, string> = {
  idle: 'fill-st-idle',
  asleep: 'fill-st-idle',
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

export const STATUS_LABEL: Record<RobotState, Text> = {
  idle: 'Idle',
  asleep: 'Asleep',
  working: 'Working',
  waiting: 'Waiting for a background task',
  blocked: 'Waiting for you',
  done: 'Done',
  error: 'Error · can resume',
};

/** It blinks into its next state. An empty `label` hides it from screen readers, for where the text next to it says the same. */
export function StatusDot({ status, className, label = t(STATUS_LABEL[status]) }: { status: RobotState; className?: string; label?: string }) {
  const working = status === 'working';
  // Its last pulse goes on to the end, where the light is full. The blink lasts as long, so that it does not stop halfway while the eyes shut.
  const [pulses, setPulses] = useState(working);
  if (working && !pulses) setPulses(true);
  const id = useId();
  const head = { x: 1, y: 2.4, width: 22, height: 19.2, rx: 8.6 };
  return (
    <svg viewBox="0 0 24 24" className={cn('size-4.5 shrink-0', className)}
      {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}>
      <defs>
        <radialGradient id={`${id}light`} cx=".5" cy="0" r=".95">
          <stop stopColor="#fff" stopOpacity=".62" /><stop offset=".5" stopColor="#fff" stopOpacity=".08" /><stop offset="1" stopColor="#000" stopOpacity=".2" />
        </radialGradient>
        <linearGradient id={`${id}rim`} x2="0" y2="1">
          <stop stopColor="#fff" stopOpacity=".9" /><stop offset=".45" stopColor="#fff" stopOpacity=".12" /><stop offset="1" stopColor="#fff" stopOpacity=".42" />
        </linearGradient>
      </defs>
      <rect {...head} className={cn('transition-[fill] duration-300 motion-reduce:transition-none', HEAD[status])} />
      <g className={cn((status === 'idle' || status === 'asleep') && 'opacity-35')}>
        <rect {...head} fill={`url(#${id}light)`} className={pulses ? 'hs-pulse' : undefined} onAnimationIteration={() => setPulses(working)} />
      </g>
      <rect x="1.45" y="2.85" width="21.1" height="18.3" rx="8.15" fill="none" stroke={`url(#${id}rim)`} strokeWidth=".9" />
      <rect x="4.3" y="7.4" width="15.4" height="9" rx="4.5" className="fill-black/62" />
      {/* All eyes are there, shut but for those of the state: the old ones close, then the new ones open. */}
      <g strokeLinecap="round" fill="none" transform="translate(0 -1.9)" className="stroke-white/90">
        {Object.entries(EYES).map(([state, { d, width }]) => (
          <path key={state} d={d} strokeWidth={width}
            className={cn('origin-[12px_14px] transition-[scale] motion-reduce:transition-none', state === status ? 'delay-100' : 'scale-y-0',
              state === 'working' && pulses && 'hs-eyes')} />
        ))}
      </g>
    </svg>
  );
}
