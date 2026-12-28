import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Square } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { AgentStatus } from '@/components/panels/SubagentTrace';
import { activityRobot } from '@/components/conversation/ActivityTrace';
import { isActive, useSessionTasks, type Task } from '@/components/conversation/SessionTasks';
import { isEndedWorker, WorkerRosterRow } from '@/components/conversation/WorkerActivity';
import { ActiveWorkers } from '@/components/conversation/ActiveWorkers';
import { ConfirmDialog } from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { StatusDot } from '@/components/ui/status-dot';
import { toast } from '@/components/ui/toast';
import { Tooltip } from '@/components/ui/tooltip';
import { api, errMsg } from '@/lib/api';
import { useSideChats, workersQuery } from '@/lib/queries';
import type { Session } from '@/lib/types';
import { usePanelStore } from '@/stores/usePanelStore';
import { robotState, useUiStore } from '@/stores/useUiStore';
import { DetailsBlock, DetailsRow, leaveDetails } from './DetailsBlock';
import { t } from '@/lib/i18n';

const KIND = 'px-2 pt-2 pb-1 text-xs font-medium text-muted-foreground';

/** The workers, the subagents and the side chats of the session, each kind under its name. */
export function DetailsAgents({ session }: { session: Session }) {
  const { data: workers = [] } = useQuery(workersQuery(session.id));
  const { subagents } = useSessionTasks(session);
  const { data: sideChats = [] } = useSideChats();
  const chats = sideChats.filter(({ side_of }) => side_of === session.id);
  const robots = useUiStore(useShallow((s) => chats.map((chat) => robotState(chat, s.statuses[chat.id], s.viewedCompletions[chat.id]))));

  const activeWorkers = workers.filter(({ finished_at }) => finished_at === null);
  const endedWorkers = workers.filter(isEndedWorker);
  const hasWorkers = activeWorkers.length + endedWorkers.length > 0;
  if (!hasWorkers && !chats.length && !subagents.length) return null;
  const active = activeWorkers.length + subagents.filter(isActive).length + robots.filter((robot) => ['working', 'waiting', 'blocked'].includes(robot)).length;

  return (
    <DetailsBlock title={t('Agents')} aside={active > 0 && t('{active} active', { active })}>
      {hasWorkers && <h3 className={KIND}>{t('Workers')}</h3>}
      {activeWorkers.length > 0 && <ActiveWorkers sessionId={session.id} workers={activeWorkers} />}
      {endedWorkers.length > 0 && (
        <ul aria-label={t('Ended workers')}>
          {endedWorkers.map((worker) => <WorkerRosterRow key={worker.id} sessionId={session.id} worker={worker} />)}
        </ul>
      )}
      {subagents.length > 0 && <h3 className={KIND}>{t('Subagents')}</h3>}
      {subagents.length > 0 && (
        <ul aria-label={t('Subagents')}>
          {subagents.map((task) => <SubagentRow key={task.key} session={session} task={task} />)}
        </ul>
      )}
      {chats.length > 0 && <h3 className={KIND}>{t('Side chats')}</h3>}
      {chats.length > 0 && (
        <ul aria-label={t('Side chats')}>
          {chats.map(({ id, title }, index) => {
            const waits = robots[index] === 'blocked';
            const name = title ?? t('New side chat');
            return (
              <li key={id}>
                <DetailsRow onClick={() => {
                  usePanelStore.getState().openSideChat(session.id, { kind: 'side', id });
                  leaveDetails();
                }}>
                  <StatusDot status={robots[index]} label={waits ? '' : undefined} className="size-5!" />
                  <span className="min-w-0 flex-1 truncate text-left" title={name}>{name}</span>
                  {waits && <>{' '}<AgentStatus status="blocked" /></>}
                </DetailsRow>
              </li>
            );
          })}
        </ul>
      )}
    </DetailsBlock>
  );
}

function SubagentRow({ session, task }: { session: Session; task: Task }) {
  /** As it was when the user pressed the button: Codex can start another turn of it before they confirm. */
  const [confirming, setConfirming] = useState<Task>();
  const stop = useMutation({
    mutationFn: ({ target, terminal, background, turnId }: Task) => api.sessionStopTask(session.id, target, terminal, background, turnId),
    onError: (error) => toast(errMsg(error), 'error'),
    onSettled: () => setConfirming(undefined),
  });
  const stopped = stop.isSuccess && stop.variables.turnId === task.turnId;
  return (
    <li className="flex items-center gap-1 appear">
      <DetailsRow className="flex-1" onClick={() => {
        usePanelStore.getState().openTask(session.id, session.id, task);
        leaveDetails();
      }}>
        <StatusDot status={activityRobot[task.status] ?? 'idle'} label="" className="size-5!" />
        <span className="min-w-0 flex-1 truncate text-left" title={task.label}>{task.label}</span>
        {' '}<AgentStatus status={task.status} />
      </DetailsRow>
      {isActive(task) && (
        <Tooltip content={t('Stop subagent')}>
          {/* A turn of Codex can only be stopped once it is known. */}
          <Button size="xs" variant="ghost" className="mr-1 shrink-0 px-1" aria-label={t('Stop {label}', { label: task.label })}
            disabled={stop.isPending || stopped || (task.agent?.codex && !task.turnId)} onClick={() => setConfirming(task)}>
            <Square aria-hidden="true" />
          </Button>
        </Tooltip>
      )}
      <ConfirmDialog open={!!confirming} onOpenChange={() => { if (!stop.isPending) setConfirming(undefined); }}
        title={t('Stop “{label}”?', { label: task.label })} description={t('This ends the subagent. What it has changed is kept.')}
        destructive confirmLabel={t('Stop subagent')} busy={stop.isPending} onConfirm={() => stop.mutate(confirming!)} />
    </li>
  );
}
