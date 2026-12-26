// The sessions of the selected project, with "New session" above them.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight, Plus } from 'lucide-react';
import { LayoutGroup, motion } from 'motion/react';
import { useShallow } from 'zustand/react/shallow';
import { useDrafts } from '@/components/composer/Composer';
import type { WorktreePull } from '@/components/layout/PullRequests';
import { pullOfBranch } from '@/components/layout/pullState';
import { Count } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { showNewSession } from '@/lib/actions';
import { api, errMsg } from '@/lib/api';
import { useReduceInterfaceMotion } from '@/lib/interfaceMotion';
import { qk, useSessionList, useWorktrees } from '@/lib/queries';
import { sessionPlace, sessionShelves, sessionTime, useNewSessionChats, useSessionOnView } from '@/lib/sessions';
import type { Project, Session } from '@/lib/types';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/useUiStore';
import { NewSessionRow, SessionRow, SettledRow } from './SessionRow';

export type ProjectPulls = { repository?: string; error?: string; stale?: boolean; worktreePulls?: WorktreePull[] };

/** How a row or a header takes its place: it glides there, also from another shelf, and a new one fades in. */
function useGlide() {
  const reduced = useReduceInterfaceMotion();
  // What is there from the start stands still.
  const mounted = useRef(false);
  useEffect(() => { mounted.current = true; }, []);
  return (id: string) => ({
    // In the colour of the sidebar, so that the text of a row does not mix with what it passes.
    className: 'bg-sidebar', layout: 'position', layoutId: id, initial: mounted.current && { opacity: 0 }, animate: { opacity: 1 },
    // Slower than a panel and soft at both ends, as the way to another shelf can be long.
    transition: { duration: reduced ? 0 : 0.3, ease: [0.4, 0, 0.2, 1] },
  } as const);
}
type Glide = ReturnType<typeof useGlide>;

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
  const statuses = useUiStore((s) => s.statuses);
  const [, refreshTimes] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => refreshTimes((tick) => tick + 1), 60_000);
    return () => clearInterval(timer);
  }, []);

  const pullOf = ({ worktree, folder_missing }: Session, branch: string) =>
    project.missing || !worktree || folder_missing ? undefined : pullOfBranch(pulls, branch);
  const row = (session: Session, workers: Session[]) => {
    const place = sessionPlace(session, worktrees);
    return <SessionRow session={session} place={place} pull={pullOf(session, place)} workers={workers}
      onView={onView?.id === session.id || onView?.coordinator_id === session.id} />;
  };
  // The list has a session before its start is over. Until then it shows as its chat, not as a row of its own.
  const startedAt = Math.min(...chats.map((chat) => {
    const start = newSessions[chat];
    // Its session exists only once the agent starts. Naming the branch and fetching can take a while before that.
    return (start?.steps.agent && start.startedAt) || Infinity;
  }));
  // A session whose agent works moves to the Working shelf near the bottom, as in T3 Code, and comes back when it stops.
  const { listed, working } = sessionShelves((list.data ?? []).filter(({ project_id, title, created_at }) =>
    project_id === project.id && (title || created_at < startedAt)), statuses);
  const withoutRow = onView === null && !rows.includes(current);
  const [workingOpen, setWorkingOpen] = useState(true);

  const glide = useGlide();

  const groupItem = ({ session, workers }: (typeof listed)[number]) => <motion.li key={session.id} {...glide(session.id)}>{row(session, workers)}</motion.li>;

  return (
    // A group can open alone, and what is above and below it has to glide too.
    <LayoutGroup>
      <Button data-new-session data-row="" variant="raised" size="sm" className="h-8.5 shrink-0 justify-start px-2"
        aria-current={withoutRow ? 'page' : undefined} onClick={() => showNewSession(project.id)}>
        <Plus aria-hidden="true" /> New thread
      </Button>
      <motion.nav layoutScroll aria-label="Threads" className="-mx-2 flex min-h-0 flex-1 flex-col overflow-y-auto px-2 pb-2 [--robot:--spacing(7)]">
        {list.isPending ? <p role="status" className="p-2 text-xs text-muted-foreground">Loading threads…</p>
          : !list.data ? (
            <div role="alert" className="flex flex-col items-start gap-2 p-2 text-xs text-destructive">
              {errMsg(list.error)}
              <Button variant="outline" size="xs" onClick={() => void list.refetch()}>Retry</Button>
            </div>
          ) : listed.length + working.length + rows.length === 0 && <p className="px-2 py-6 text-center text-xs text-muted-foreground">No threads yet</p>}
        <ul className="flex flex-col gap-0.5">
          {rows.map((chat) => (
            <motion.li key={chat} {...glide(chat)}><NewSessionRow projectId={project.id} chat={chat} onView={chat === onViewChat} /></motion.li>
          ))}
          {rows.length > 0 && listed.length > 0 && <li aria-hidden="true" className="mx-2 my-1 h-px bg-sidebar-border/60" />}
          {listed.map(groupItem)}
        </ul>
        {working.length > 0 && (
          <Shelf label="Working" count={working.length} open={workingOpen} onToggle={() => setWorkingOpen(!workingOpen)}
            list={`working-${project.id}`} className="mt-auto" glide={glide}>
            {workingOpen && working.map(groupItem)}
          </Shelf>
        )}
        <SettledGroup projectId={project.id} onView={onView?.id} place={(session) => sessionPlace(session, worktrees)}
          className={working.length ? undefined : 'mt-auto'} glide={glide} />
      </motion.nav>
    </LayoutGroup>
  );
}

/** A section near the bottom of the sidebar, below the sessions: a header that opens and closes its list. */
function Shelf({ label, count, open, onToggle, list, className, glide, children, after }: {
  label: string;
  count: number;
  open: boolean;
  onToggle: () => void;
  /** The ID of its list. */
  list: string;
  className?: string;
  glide: Glide;
  children: ReactNode;
  /** Below the list. */
  after?: ReactNode;
}) {
  return (
    <div className={cn('flex flex-col gap-0.5 pt-2', className)}>
      <motion.button {...glide(list)} type="button" data-row="" aria-expanded={open} aria-controls={list} onClick={onToggle}
        className="flex h-7 items-center gap-1.5 rounded-md bg-sidebar px-2 text-xs font-medium text-muted-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sidebar-ring">
        <ChevronRight aria-hidden="true" className={cn('size-3.5', open && 'rotate-90')} />
        {label}{' '}
        <Count className="ml-auto">{count}</Count>
      </motion.button>
      <ul id={list} hidden={!open} aria-label={`${label} threads`} className="flex flex-col gap-0.5">{children}</ul>
      {after}
    </div>
  );
}

const SETTLED_PAGE = 10;

/** The settled sessions of the project, newest first, below the list. Collapsed at first. */
function SettledGroup({ projectId, onView, place, className, glide }: { projectId: string; onView?: string; place: (session: Session) => string; className?: string; glide: Glide }) {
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
    <Shelf label="Settled" count={settled.length} open={open} onToggle={() => setOpen(!open)} list={`settled-${projectId}`} className={className} glide={glide}
      after={open && more > 0 && (
        <Button variant="ghost" size="xs" className="self-start" onClick={() => setShown(shown + SETTLED_PAGE)}>Show {more} more</Button>
      )}>
      {open && settled.slice(0, shown).map((session) => (
        <motion.li key={session.id} {...glide(session.id)}><SettledRow session={session} place={place(session)} onView={session.id === onView} /></motion.li>
      ))}
    </Shelf>
  );
}
