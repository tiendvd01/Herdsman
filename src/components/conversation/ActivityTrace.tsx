import { useId, type ReactNode } from 'react';
import { Activity, ChevronDown, CircleAlert, CircleStop } from 'lucide-react';
import { Kept } from '@/components/ui/kept';
import { Trace, TraceIcon, TraceLine, TraceTitle } from '@/components/ui/trace';
import type { ActivityStatus, SessionStatus } from '@/lib/types';
import type { Item, SessionView } from '@/stores/useSessionStore';
import { cn } from '@/lib/utils';
import type { ActivityRow } from './conversationRows';
import { t, type Text } from '@/lib/i18n';

export type Disclosure = { open?: boolean; onOpenChange: (open: boolean) => void };

export const activityStatusLabel = {
  idle: 'Idle',
  pending: 'Pending',
  blocked: 'Waiting for input',
  running: 'In progress',
  completed: 'Completed',
  failed: 'Failed',
  stopped: 'Stopped',
  unknown: 'Status unknown',
} as const satisfies Record<ActivityStatus, Text>;

/** The same for an agent, in the words that the workers and the side chats have too. */
export const agentStatusLabel: Record<ActivityStatus, Text> = { ...activityStatusLabel, running: 'Running', blocked: 'Waits for you' };

export const stepCount = (steps: number) => steps === 1 ? t('1 step') : t('{steps} steps', { steps });

/** The robot of an agent in each state; the idle one where there is none. */
export const activityRobot: Partial<Record<ActivityStatus, SessionStatus>> = { running: 'working', blocked: 'blocked', completed: 'done', failed: 'error' };

/** The calls that wait for the user. A subagent's request names its own tool, so the call that started the subagent waits too. */
export function waitingCalls(session?: SessionView) {
  const ids = new Set<string>();
  for (const { tool_use_id } of session?.pending ?? []) {
    for (let id = tool_use_id; id && !ids.has(id); id = session?.childTools?.[id]) ids.add(id);
  }
  return ids;
}

export function stepStatus(item: Item, active: boolean, ended: boolean, waiting?: ReadonlySet<string>): ActivityStatus {
  const unresolved = ended || !active ? 'unknown' : 'running';
  switch (item.kind) {
    case 'tool':
      if (item.shell?.permission === 'denied' || item.shell?.permission === 'cancelled') return 'stopped';
      switch (item.shell?.status) {
        case 'success': return 'completed';
        case 'failed': return 'failed';
        case 'declined':
        case 'interrupted': return 'stopped';
      }
      // The call of a command in the background has a result while the command still runs.
      if (active && !ended && item.shell?.background && item.shell.status === 'running') return 'running';
      if (item.result) {
        const { status, is_error } = item.result;
        if (status === 'Denied' || status === 'Interrupted') return 'stopped';
        if (status === 'Status unknown') return 'unknown';
        return is_error ? 'failed' : 'completed';
      }
      if (item.shell?.permission === 'waiting') return ended ? 'unknown' : 'pending';
      if (item.shell?.status === 'unknown') return 'unknown';
      if (!ended && waiting?.has(item.tool_use_id)) return 'blocked';
      return unresolved;
    case 'activity_status':
      return ended && (item.status === 'running' || item.status === 'pending') ? 'unknown' : item.status;
    case 'activity':
      if (item.complete || (item.steps?.length && item.steps.every((step) => step.status === 'completed'))) return 'completed';
      return unresolved;
    case 'assistant':
      return 'completed';
    default:
      return 'unknown';
  }
}

export function ActivityTrace({ row, statuses, disclosure, children }: {
  row: ActivityRow;
  statuses: readonly ActivityStatus[];
  disclosure: Disclosure;
  children: ReactNode;
}) {
  const id = useId();
  const running = statuses.includes('running') && !row.closed;
  const failed = statuses.includes('failed') || row.end?.failed;
  const stopped = statuses.includes('stopped') || row.end?.interrupted;
  const open = disclosure.open ?? true;
  const Icon = failed ? CircleAlert : stopped ? CircleStop : Activity;
  const labels = [running && t('In progress'), failed && t('Failed'), stopped && t('Stopped')].filter(Boolean);
  return (
    <Trace className="gap-0">
      <button type="button" className="cursor-pointer py-1.5" aria-expanded={open} aria-controls={id}
        onClick={() => disclosure.onOpenChange(!open)}>
        <TraceLine status={running ? 'running' : undefined}>
          <TraceIcon><Icon /></TraceIcon>
          <TraceTitle>{t('Activity ·')} {stepCount(row.steps.length)}</TraceTitle>
          {labels.length > 0 && <span className={cn('-ml-1', failed && 'text-destructive')}>· {labels.join(' · ')}</span>}
          <TraceIcon><ChevronDown className={cn(open && 'rotate-180')} /></TraceIcon>
        </TraceLine>
      </button>
      <div id={id} className="hs-opens" data-open={open || undefined}>
        <Kept open={open}><ol aria-label={t('Activity steps')} className="divide-y divide-border overflow-hidden rounded-2xl bg-card">{children}</ol></Kept>
      </div>
    </Trace>
  );
}
