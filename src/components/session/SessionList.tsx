// The sessions of the selected project, with "New session" above them.
import { useEffect, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight, Plus } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { useDrafts } from '@/components/composer/Composer';
import type { WorktreePull } from '@/components/layout/PullRequests';
import { Count } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { StatusDot } from '@/components/ui/status-dot';
import { showNewSession } from '@/lib/actions';
import { api, errMsg } from '@/lib/api';
import { qk, useSessionList, useWorktrees } from '@/lib/queries';
import { sessionGroups, sessionPlace, sessionTime, sessionTitle, useNewSessionChats, useSessionOnView } from '@/lib/sessions';
import type { Project, Session } from '@/lib/types';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/useUiStore';
import { NewSessionRow, SessionRow, SettledRow } from './SessionRow';

/** The line from the robot of a coordinator to the one of a worker. The last worker ends it. */
const ELBOW = `relative before:absolute before:-top-1 before:-left-1.25 before:h-7 before:w-2.5 before:rounded-bl-md before:border-b-[1.5px] before:border-l-[1.5px] before:border-edge
  not-last:after:absolute not-last:after:-top-1 not-last:after:bottom-0 not-last:after:-left-1.25 not-last:after:border-l-[1.5px] not-last:after:border-edge`;

export type ProjectPulls = { repository?: string; error?: string; stale?: boolean; worktreePulls?: WorktreePull[] };

export function SessionList({ project, pulls }: { project: Project; pulls?: ProjectPulls }) {
  const list = useSessionList();
  const { data: worktrees } = useWorktrees(project.id);
  const onView = useSessionOnView(project.id);
  const { chats, current } = useNewSessionChats(project.id);
  const newSessions = useUiStore((s) => s.newSessions);
  const drafts = useDrafts(useShallow((all) => chats.filter((chat) => all.has(chat))));
  // The chat on view keeps the row it had when it came on view, so that no row appears while the user writes.
  const onViewChat = onView === null ? current : undefined;
  const [arrival, setArrival] = useState({ chat: onViewChat, row: !!onViewChat && drafts.includes(onViewChat) });
  if (arrival.chat !== onViewChat) setArrival({ chat: onViewChat, row: !!onViewChat && drafts.includes(onViewChat) });
  const rows = chats.filter((chat) => (chat === onViewChat ? arrival.row : drafts.includes(chat)));
  const collapsed = useUiStore((s) => s.collapsed);
  const statuses = useUiStore((s) => s.statuses);
  const { setCollapsed } = useUiStore.getState();
  const [, refreshTimes] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => refreshTimes((tick) => tick + 1), 60_000);
    return () => clearInterval(timer);
  }, []);
  const coordinator = onView?.coordinator_id;
  useEffect(() => {
    if (coordinator) setCollapsed(coordinator, false);
  }, [coordinator, onView?.id, setCollapsed]);

  const repository = !project.missing && (!pulls?.error || pulls.stale) ? pulls?.repository : undefined;
  function pullOf({ worktree, folder_missing }: Session, branch: string) {
    if (!repository || !worktree || folder_missing) return;
    const [pull] = (pulls?.worktreePulls ?? []).filter(({ headRefName }) => headRefName === branch)
      .sort((a, b) => Number(b.state === 'OPEN') - Number(a.state === 'OPEN') || b.number - a.number);
    return pull && { ...pull, repository };
  }
  const row = (session: Session, toggle?: ReactNode) => {
    const place = sessionPlace(session, worktrees);
    return <SessionRow session={session} place={place} pull={pullOf(session, place)} onView={onView?.id === session.id} toggle={toggle} />;
  };
  // The list has a session before its start is over. Until then it shows as its chat, not as a row of its own.
  const startedAt = Math.min(...chats.map((chat) => {
    const start = newSessions[chat];
    // Its session exists only once the agent starts. Naming the branch and fetching can take a while before that.
    return (start?.steps.agent && start.startedAt) || Infinity;
  }));
  const groups = sessionGroups((list.data ?? []).filter(({ project_id, title, created_at }) =>
    project_id === project.id && (title || created_at < startedAt)));
  const withoutRow = onView === null && !rows.includes(current);
  // A session whose agent works moves to the Working shelf near the bottom, as in T3 Code, and comes back when it stops.
  const working = groups.filter(({ session }) => (statuses[session.id]?.state ?? session.status) === 'working');
  const listedGroups = groups.filter((group) => !working.includes(group));
  const [workingOpen, setWorkingOpen] = useState(true);

  function groupItem({ session, workers }: (typeof groups)[number]) {
    const { id } = session;
    const open = !collapsed[id];
    const states = workers.map((worker) => statuses[worker.id]?.state ?? worker.status);
    const waiting = states.includes('blocked');
    // One that waits for an answer is still in the middle of its task.
    const active = states.filter((state) => state === 'working' || state === 'blocked').length;
    const activeLabel = `${active} active worker${active === 1 ? '' : 's'}`;
    return (
      <li key={id}>
        {row(session, workers.length > 0 && (
          <>
            <Button variant="muted" size="icon-sm" className="size-5 shrink-0 focus-visible:ring-inset focus-visible:ring-offset-0 [&_svg]:size-3.5"
              aria-label={`${open ? 'Collapse' : 'Expand'} workers of ${sessionTitle(session)}`}
              aria-expanded={open} aria-controls={`workers-${id}`} onClick={() => setCollapsed(id, open)}>
              <ChevronRight aria-hidden="true" className={cn(open && 'rotate-90')} />
            </Button>
            {!open && waiting && <StatusDot status="blocked" label="A worker waits for an answer" />}
            {active > 0 && (
              <Count title={activeLabel} className="bg-info text-info-foreground">
                <span aria-hidden="true">{active}</span>
                <span className="sr-only">{activeLabel}</span>
              </Count>
            )}
          </>
        ))}
        {workers.length > 0 && (
          <ul id={`workers-${id}`} hidden={!open} aria-label={`Workers of ${sessionTitle(session)}`}
            className="my-0.5 ml-6 flex flex-col gap-0.5 pl-1 [--robot:--spacing(6)]">
            {workers.map((worker) => <li key={worker.id} className={ELBOW}>{row(worker)}</li>)}
          </ul>
        )}
      </li>
    );
  }

  return (
    <>
      <Button data-new-session variant="raised" size="sm" className="h-8.5 shrink-0 justify-start px-2"
        aria-current={withoutRow ? 'page' : undefined} onClick={() => showNewSession(project.id)}>
        <Plus aria-hidden="true" /> New session
      </Button>
      <nav aria-label="Sessions" className="-mx-2 flex min-h-0 flex-1 flex-col overflow-y-auto px-2 pb-2 [--robot:--spacing(7)]">
        {list.isPending ? <p role="status" className="p-2 text-xs text-muted-foreground">Loading sessions…</p>
          : !list.data ? (
            <div role="alert" className="flex flex-col items-start gap-2 p-2 text-xs text-destructive">
              {errMsg(list.error)}
              <Button variant="outline" size="xs" onClick={() => void list.refetch()}>Retry</Button>
            </div>
          ) : groups.length + rows.length === 0 && <p className="px-2 py-6 text-center text-xs text-muted-foreground">No sessions yet</p>}
        <ul className="flex flex-col gap-0.5">
          {rows.map((chat) => (
            <li key={chat}><NewSessionRow projectId={project.id} chat={chat} onView={chat === onViewChat} /></li>
          ))}
          {rows.length > 0 && listedGroups.length > 0 && <li aria-hidden="true" className="mx-2 my-1 h-px bg-sidebar-border/60" />}
          {listedGroups.map(groupItem)}
        </ul>
        {working.length > 0 && (
          <Shelf label="Working" count={working.length} open={workingOpen} onToggle={() => setWorkingOpen(!workingOpen)}
            list={`working-${project.id}`} className="mt-auto">
            {workingOpen && working.map(groupItem)}
          </Shelf>
        )}
        <SettledGroup projectId={project.id} onView={onView?.id} place={(session) => sessionPlace(session, worktrees)}
          className={working.length ? undefined : 'mt-auto'} />
      </nav>
    </>
  );
}

/** A section near the bottom of the sidebar, below the sessions: a header that opens and closes its list. */
function Shelf({ label, count, open, onToggle, list, className, children, after }: {
  label: string;
  count: number;
  open: boolean;
  onToggle: () => void;
  /** The ID of its list. */
  list: string;
  className?: string;
  children: ReactNode;
  /** Below the list. */
  after?: ReactNode;
}) {
  return (
    <div className={cn('flex flex-col gap-0.5 pt-2', className)}>
      <button type="button" aria-expanded={open} aria-controls={list} onClick={onToggle}
        className="flex h-7 items-center gap-1.5 rounded-md px-2 text-xs font-medium text-muted-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sidebar-ring">
        <ChevronRight aria-hidden="true" className={cn('size-3.5', open && 'rotate-90')} />
        {label}{' '}
        <Count className="ml-auto">{count}</Count>
      </button>
      <ul id={list} hidden={!open} aria-label={`${label} sessions`} className="flex flex-col gap-0.5">{children}</ul>
      {after}
    </div>
  );
}

const SETTLED_PAGE = 10;

/** The settled sessions of the project, newest first, below the list. Collapsed at first. */
function SettledGroup({ projectId, onView, place, className }: { projectId: string; onView?: string; place: (session: Session) => string; className?: string }) {
  const { data: settled = [] } = useQuery({
    queryKey: [...qk.historySessions, projectId, 'browse'],
    queryFn: () => api.historyStored('', projectId),
    select: (entries) => entries.map(({ session }) => session).filter(({ listed }) => !listed)
      .sort((a, b) => sessionTime(b) - sessionTime(a)),
  });
  const [open, setOpen] = useState(false);
  const [shown, setShown] = useState(SETTLED_PAGE);
  if (!settled.length) return null;
  const more = Math.min(SETTLED_PAGE, settled.length - shown);
  return (
    <Shelf label="Settled" count={settled.length} open={open} onToggle={() => setOpen(!open)} list={`settled-${projectId}`} className={className}
      after={open && more > 0 && (
        <Button variant="ghost" size="xs" className="self-start" onClick={() => setShown(shown + SETTLED_PAGE)}>Show {more} more</Button>
      )}>
      {open && settled.slice(0, shown).map((session) => (
        <li key={session.id}><SettledRow session={session} place={place(session)} onView={session.id === onView} /></li>
      ))}
    </Shelf>
  );
}
