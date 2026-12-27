import { Fragment } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useShallow } from 'zustand/react/shallow';
import { TaskGroupList, useSessionTasks } from '@/components/conversation/SessionTasks';
import { isEndedWorker, WorkerRosterRow } from '@/components/conversation/WorkerActivity';
import { ActiveWorkers } from '@/components/conversation/WorkerStrip';
import { StatusDot } from '@/components/ui/status-dot';
import { useSideChats, workersQuery } from '@/lib/queries';
import type { Session } from '@/lib/types';
import { usePanelStore } from '@/stores/usePanelStore';
import { useSessionStore } from '@/stores/useSessionStore';
import { robotState, useUiStore } from '@/stores/useUiStore';
import { DetailsBlock, DetailsRow, leaveDetails } from './DetailsBlock';

const KIND = 'px-2 pt-2 pb-1 text-xs font-medium text-muted-foreground';

/** The workers, the subagents, the background tasks and the side chats of the session, each kind under its name. */
export function DetailsAgents({ session }: { session: Session }) {
  const { data: workers = [] } = useQuery(workersQuery(session.id));
  const items = useSessionStore((s) => {
    const view = s.sessions[session.id];
    return view?.loaded && !view.closed && !view.error && !view.syncError ? view.items : undefined;
  });
  const { active: activeTasks, groups } = useSessionTasks({ session, items, expanded: true });
  const { data: sideChats = [] } = useSideChats();
  const chats = sideChats.filter(({ side_of }) => side_of === session.id);
  const robots = useUiStore(useShallow((s) => chats.map((chat) => robotState(chat, s.statuses[chat.id], s.viewedCompletions[chat.id]))));

  const activeWorkers = workers.filter(({ finished_at }) => finished_at === null);
  const endedWorkers = workers.filter(isEndedWorker);
  const hasWorkers = activeWorkers.length + endedWorkers.length > 0;
  if (!hasWorkers && !chats.length && !groups.some(({ entries }) => entries.length)) return null;
  const active = activeWorkers.length + activeTasks.length + robots.filter((robot) => ['working', 'waiting', 'blocked'].includes(robot)).length;

  return (
    <DetailsBlock title="Agents" aside={active > 0 && `${active} active`}>
      {hasWorkers && <h3 className={KIND}>Workers</h3>}
      {activeWorkers.length > 0 && <ActiveWorkers sessionId={session.id} workers={activeWorkers} />}
      {endedWorkers.length > 0 && (
        <ul aria-label="Ended workers">
          {endedWorkers.map((worker) => <WorkerRosterRow key={worker.id} sessionId={session.id} worker={worker} />)}
        </ul>
      )}
      {groups.map((group) => group.entries.length > 0 && (
        <Fragment key={group.label}>
          <h3 className={KIND}>{group.label}</h3>
          <TaskGroupList sessionId={session.id} groups={[group]} />
        </Fragment>
      ))}
      {chats.length > 0 && <h3 className={KIND}>Side chats</h3>}
      {chats.length > 0 && (
        <ul aria-label="Side chats">
          {chats.map(({ id, title }, index) => {
            const waits = robots[index] === 'blocked';
            const name = title ?? 'New side chat';
            return (
              <li key={id}>
                <DetailsRow onClick={() => {
                  usePanelStore.getState().openSideChat(session.id, { kind: 'side', id });
                  leaveDetails();
                }}>
                  <StatusDot status={robots[index]} label={waits ? '' : undefined} className="size-5!" />
                  <span className="min-w-0 flex-1 truncate text-left" title={name}>{name}</span>
                  {waits && <>{' '}<span className="shrink-0 text-xs font-semibold">Waits for you</span></>}
                </DetailsRow>
              </li>
            );
          })}
        </ul>
      )}
    </DetailsBlock>
  );
}
