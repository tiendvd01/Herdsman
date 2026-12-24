// The sessions of the selected project, with "New session" above them.
import { useEffect, useState, type ReactNode } from 'react';
import { ChevronRight, Plus } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { useDrafts } from '@/components/composer/Composer';
import type { WorktreePull } from '@/components/layout/PullRequests';
import { Button } from '@/components/ui/button';
import { StatusDot } from '@/components/ui/status-dot';
import { showNewSession } from '@/lib/actions';
import { errMsg } from '@/lib/api';
import { useSessionList, useWorktrees } from '@/lib/queries';
import { sessionGroups, sessionPlace, sessionTitle, useNewSessionChats, useSessionOnView } from '@/lib/sessions';
import type { Project, Session } from '@/lib/types';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/useUiStore';
import { NewSessionRow, SessionRow } from './SessionRow';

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
  const startedAt = Math.min(...chats.map((chat) => newSessions[chat]?.startedAt || Infinity));
  const groups = sessionGroups((list.data ?? []).filter(({ project_id, title, created_at }) =>
    project_id === project.id && (title || created_at < startedAt)));
  const withoutRow = onView === null && !rows.includes(current);

  return (
    <>
      <Button data-new-session variant="outline" size="sm" className={cn('shrink-0 justify-start', withoutRow && 'bg-sidebar-accent text-sidebar-accent-foreground')}
        aria-current={withoutRow ? 'page' : undefined} onClick={() => showNewSession(project.id)}>
        <Plus aria-hidden="true" /> New session
      </Button>
      <nav aria-label="Sessions" className="-mx-2 min-h-0 flex-1 overflow-y-auto px-2">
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
          {rows.length > 0 && groups.length > 0 && <li aria-hidden="true" className="mx-2 my-1 h-px bg-sidebar-border/60" />}
          {groups.map(({ session, workers }) => {
            const { id } = session;
            const open = !collapsed[id];
            const waiting = workers.some((worker) => (statuses[worker.id]?.state ?? worker.status) === 'blocked');
            return (
              <li key={id}>
                {row(session, workers.length > 0 && (
                  <>
                    <Button variant="muted" size="icon-sm" className="size-5 shrink-0 [&_svg]:size-3.5"
                      aria-label={`${open ? 'Collapse' : 'Expand'} workers of ${sessionTitle(session)}`}
                      aria-expanded={open} aria-controls={`workers-${id}`} onClick={() => setCollapsed(id, open)}>
                      <ChevronRight aria-hidden="true" className={cn(open && 'rotate-90')} />
                    </Button>
                    {!open && waiting && <StatusDot status="blocked" label="A worker waits for an answer" className="size-2" />}
                  </>
                ))}
                {workers.length > 0 && (
                  <ul id={`workers-${id}`} hidden={!open} aria-label={`Workers of ${sessionTitle(session)}`}
                    className="ml-4 flex flex-col gap-0.5 border-l border-sidebar-border pl-1">
                    {workers.map((worker) => <li key={worker.id}>{row(worker)}</li>)}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      </nav>
    </>
  );
}
