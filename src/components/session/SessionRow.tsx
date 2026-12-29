// A session in the sidebar: a robot that tells its state, its title over where it works, and its time or how long it has worked.
import { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useShallow } from 'zustand/react/shallow';
import { Archive, ArchiveRestore, Folder, GitBranch, SquarePen, X } from 'lucide-react';
import { openOriginal, type WorktreePull } from '@/components/layout/PullRequests';
import { PULL_COLOR, PULL_STATE } from '@/components/layout/pullState';
import { Button } from '@/components/ui/button';
import { EngineIcon } from '@/components/ui/engine-icon';
import { Spinner } from '@/components/ui/spinner';
import { toast } from '@/components/ui/toast';
import { StatusDot, type RobotState } from '@/components/ui/status-dot';
import { TruncatedText } from '@/components/ui/truncated-text';
import { useDrafts } from '@/components/composer/Composer';
import { discardDraft, listSession, openSession, requestClose, showNewSession } from '@/lib/actions';
import { api, errMsg } from '@/lib/api';
import { formatElapsed, useElapsed } from '@/lib/elapsed';
import { withoutImageMarks } from '@/lib/imageMarks';
import { sessionTime, sessionTitle, useWaitingSideChats } from '@/lib/sessions';
import type { Session } from '@/lib/types';
import { cn, timeAgo, timeShort } from '@/lib/utils';
import { chatProvider, useProviderStore } from '@/stores/useProviderStore';
import { isWaiting, NEW_SESSION, robotState, useUiStore } from '@/stores/useUiStore';
import { placeIcon, usePlace } from './PlacePicker';
import { SessionMenu } from './SessionMenu';
import { t } from '@/lib/i18n';

// The first column is the place of the robot. The list sets its width.
const rowClass = (onView: boolean) => cn('group/row relative grid cursor-pointer select-none grid-cols-[var(--robot)_minmax(0,1fr)] gap-x-2 gap-y-0.5 rounded-lg px-2 py-1.5 transition *:col-start-2 motion-reduce:transition-none hover:bg-muted data-menu-open:bg-accent',
  onView && 'bg-selected hover:bg-selected data-menu-open:bg-selected');
const titleClass = (onView: boolean) => cn('flex h-full min-w-0 flex-1 items-center rounded-sm text-left text-sm focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring',
  onView ? 'font-semibold' : 'font-medium');
// Stays in the title button, after the title, so that the name of the button ends with the state.
const ROBOT = 'absolute top-1/2 left-2 size-(--robot) -translate-y-1/2';
const BUSY = cn(ROBOT, 'p-1.5 text-muted-foreground');
const CLOSE = 'size-5 opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100 focus-visible:ring-inset focus-visible:ring-offset-0 disabled:opacity-0 [&_svg]:size-3';
const TIME = 'pointer-events-none whitespace-nowrap text-xs text-muted-foreground tabular-nums transition-opacity motion-reduce:transition-none';
const SECOND_LINE = 'flex h-4 items-center gap-1.5 text-xs text-muted-foreground';

const lastStates = new Map<string, RobotState>();
/** Another shelf makes the row anew: its robot goes on from the state it had, and so still blinks into the next one. */
function useShownState(id: string, state: RobotState) {
  const [shown, setShown] = useState(() => lastStates.get(id) ?? state);
  useEffect(() => {
    lastStates.set(id, state);
    setShown(state);
  }, [id, state]);
  return shown;
}

/** On its own, so that only this text renders each second. */
function WorkingTime({ since, waiting, className }: { since: number; waiting: boolean; className: string }) {
  return <span className={cn(className, 'appear')}><span className="sr-only">{waiting ? t('Waiting for') : t('Working for')} </span>{formatElapsed(useElapsed(since))}</span>;
}

export function SessionRow({ session, place, pull, onView, workers }: {
  session: Session;
  place: string;
  /** The pull request of the branch, with the repository to open it in. */
  pull?: WorktreePull & { repository: string };
  /** Also while one of its workers is. */
  onView: boolean;
  /** The sessions that it started, which have no row of their own. */
  workers: Session[];
}) {
  const qc = useQueryClient();
  const live = useUiStore((s) => s.statuses[session.id]);
  const viewed = useUiStore((s) => s.viewedCompletions[session.id]);
  const closing = useUiStore((s) => !!s.closing[session.id]);
  const title = sessionTitle(session);
  const time = sessionTime(session);
  const asksAside = useWaitingSideChats(session.id).length > 0;
  const workerStates = useUiStore(useShallow((s) => workers.map((worker) =>
    isWaiting(worker, s.statuses[worker.id]) ? 'waiting' : s.statuses[worker.id]?.state ?? worker.status)));
  const workerWaits = workerStates.includes('blocked');
  const state = asksAside || workerWaits ? 'blocked' : robotState(session, live, viewed);
  const shownState = useShownState(session.id, state);
  const waiting = isWaiting(session, live);
  const workingSince = (live?.state ?? session.status) === 'working' ? session.working_since : null;
  const timeClass = cn(TIME, !closing && 'group-hover/row:opacity-0 group-has-[[data-close-session]:focus-visible]/row:opacity-0');
  const PlaceIcon = session.worktree ? GitBranch : Folder;
  const pullState = pull && PULL_STATE[pull.state === 'OPEN' && pull.isDraft ? 'DRAFT' : pull.state];
  const select = () => useUiStore.getState().showSession(session.project_id, session.id);

  return (
    <SessionMenu session={session} onView={onView} row={
      <div data-session-id={session.id}
        className={cn(rowClass(onView), closing && 'opacity-60')}
        onClick={(event) => { if (!(event.target as Element).closest('button')) select(); }}>
        <div className="flex h-5 items-center gap-1">
          <button type="button" data-row="" aria-current={onView ? 'page' : undefined} onClick={select} className={titleClass(onView)}>
            <TruncatedText className="min-w-0 flex-1 truncate">{title}</TruncatedText>
            {' '}
            {closing ? <Spinner label={t('Settling thread')} className={BUSY} />
              : <StatusDot status={shownState} label={state === 'idle' ? '' : live?.state === 'blocked' ? undefined : asksAside ? t('A side chat waits for you') : workerWaits ? t('A worker waits for you') : undefined} className={ROBOT} />}
          </button>
          <span className="grid shrink-0 items-center justify-items-end *:col-start-1 *:row-start-1">
            {/* A transparent element still lies over the button, so the time must let the clicks through. */}
            {workingSince ? <WorkingTime key={String(waiting)} since={workingSince} waiting={waiting} className={timeClass} /> : (
              <time dateTime={new Date(time).toISOString()} className={timeClass}>
                <span aria-hidden="true">{timeShort(time)}</span>
                <span className="sr-only">{timeAgo(time)}</span>
              </time>
            )}
            <Button data-close-session variant="muted" size="icon-sm" disabled={closing} aria-label={t('Settle thread {title}', { title })} title={t('Settle thread')}
              className={CLOSE} onClick={() => requestClose(qc, session)}>
              <Archive />
            </Button>
          </span>
        </div>
        <div className={SECOND_LINE}>
          <PlaceIcon aria-hidden="true" className="size-3 shrink-0" />
          <TruncatedText className="min-w-0 flex-1 truncate">{place}</TruncatedText>
          {waiting && <span aria-hidden="true" className="shrink-0 appear">{t('Waiting')}</span>}
          {pull && pullState && (
            <button type="button" aria-label={t('Open pull request #{number} on GitHub · {label}', { number: pull.number, label: t(pullState.label) })}
              title={t('{label} pull request #{number}', { label: t(pullState.label), number: pull.number })}
              className={cn('flex shrink-0 cursor-pointer items-center gap-0.5 rounded-sm tabular-nums hover:underline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring', PULL_COLOR[pullState.label])}
              onClick={() => void openOriginal(pull.repository, pull.number)}>
              <pullState.icon aria-hidden="true" className="size-3" />{pull.number}
            </button>
          )}
          <SessionAgents session={session} />
        </div>
        <WorkersLine workers={workers} states={workerStates} />
      </div>
    } />
  );
}

/** The workers that work or wait: their robots lie over each other, one that waits on top, and spread on hover. */
function WorkersLine({ workers, states }: { workers: Session[]; states: RobotState[] }) {
  const active = workers.flatMap((worker, index) => ['working', 'waiting', 'blocked'].includes(states[index]) ? [{ worker, state: states[index] }] : [])
    .sort((a, b) => Number(a.state === 'blocked') - Number(b.state === 'blocked'));
  if (!active.length) return null;
  const waiting = active.filter(({ state }) => state === 'blocked').length;
  const count = active.length === 1 ? t('1 worker') : t('{count} workers', { count: active.length });
  const verb = waiting === 1 ? t('waits') : t('wait');
  return (
    <div className={cn(SECOND_LINE, 'group/workers appear')} title={active.map(({ worker, state }) => `${sessionTitle(worker)}: ${state === 'blocked' ? t('waits for you') : state === 'waiting' ? t('waits for a background task') : t('working')}`).join('\n')}>
      <span aria-hidden="true" className="flex shrink-0">
        {active.map(({ worker, state }) => <StatusDot key={worker.id} status={state} label=""
          className={cn('size-4! transition-[margin] motion-reduce:transition-none',
            // Many of them lie closer, so that the text next to them keeps its room.
            active.length > 4 ? 'not-first:-ml-3 group-hover/workers:not-first:-ml-1' : 'not-first:-ml-2 group-hover/workers:not-first:ml-0.5')} />)}
      </span>
      <span className="min-w-0 truncate">
        {waiting === active.length ? <span className="font-semibold text-foreground">{count} {verb}</span>
          : <>{count}{waiting > 0 && <> · <span className="font-semibold text-foreground">{waiting} {verb}</span></>}</>}
      </span>
    </div>
  );
}

/** The agents of a session, oldest first: the ones it left fold behind the current one and open on hover. */
function SessionAgents({ session }: { session: Session }) {
  // One icon per agent: the accounts of an agent are not told apart here.
  const earlier = [...new Set(session.earlier_threads
    .filter((thread) => thread.engine_session_id && thread.engine !== session.engine).map((thread) => thread.engine))];
  return (
    <span className="group/agents flex shrink-0 items-center gap-0.5">
      {earlier.map((engine) => (
        <span key={engine} className="flex w-1.5 overflow-x-clip transition-[width] group-hover/agents:w-3 motion-reduce:transition-none">
          <EngineIcon engine={engine} className="size-3" />
        </span>
      ))}
      <EngineIcon engine={session.engine} provider={session.provider_id} className="size-3" />
    </span>
  );
}

/** A settled session, on one quiet line: choosing it shows it, and a message in it brings it back to the list. */
export function SettledRow({ session, place, onView }: { session: Session; place: string; onView: boolean }) {
  const qc = useQueryClient();
  const time = sessionTime(session);
  const select = () => void openSession(qc, session).catch((error) => toast(errMsg(error), 'error'));
  // The same start as a message in it: the agent comes back, in a worktree made again if it was deleted.
  const unsettle = useMutation({
    mutationFn: async () => listSession(qc, await api.sessionResume(session.id)),
    onError: (error) => toast(errMsg(error), 'error'),
  });
  const title = sessionTitle(session);
  return (
    <SessionMenu session={session} onView={onView} row={
      <div data-settled-id={session.id} className={cn(rowClass(onView), 'flex h-7 items-center gap-1.5 py-0')}
        onClick={(event) => { if (!(event.target as Element).closest('button')) select(); }}>
        {/* At least as wide as the arrow of the header, so that the titles line up with its label. */}
        <span className="flex min-w-3.5 shrink-0 justify-center"><SessionAgents session={session} /></span>
        <button type="button" data-row="" aria-current={onView ? 'page' : undefined} onClick={select}
          className={cn(titleClass(onView), !onView && 'font-normal text-muted-foreground group-hover/row:text-foreground')}>
          <TruncatedText className="min-w-0 flex-1 truncate">{title}</TruncatedText>
        </button>
        {session.worktree && (
          <span title={place} className="shrink-0 text-muted-foreground">
            <GitBranch aria-hidden="true" className="size-3" />
            <span className="sr-only">{place}</span>
          </span>
        )}
        <span className="grid shrink-0 items-center justify-items-end *:col-start-1 *:row-start-1">
          <time dateTime={new Date(time).toISOString()} className={cn(TIME,
            unsettle.isPending ? 'opacity-0' : 'group-hover/row:opacity-0 group-has-[[data-unsettle-session]:focus-visible]/row:opacity-0')}>
            <span aria-hidden="true">{timeShort(time)}</span>
            <span className="sr-only">{timeAgo(time)}</span>
          </time>
          <Button data-unsettle-session variant="muted" size="icon-sm" disabled={unsettle.isPending} aria-label={t('Unsettle thread {title}', { title })} title={t('Unsettle thread')}
            className={cn(CLOSE, unsettle.isPending && 'opacity-100 disabled:opacity-100')} onClick={() => unsettle.mutate()}>
            {unsettle.isPending ? <Spinner label={t('Unsettling thread')} /> : <ArchiveRestore />}
          </Button>
        </span>
      </div>
    } />
  );
}

/** Names a draft after the first line of its message, or after what it attaches. */
function draftTitle(draft?: { text: string; images: unknown[] }) {
  const line = withoutImageMarks(draft?.text ?? '').trim().split('\n', 1)[0].trim();
  const count = draft?.images.length ?? 0;
  return line ? line.slice(0, 80) : count ? count === 1 ? t('1 attachment') : t('{count} attachments', { count }) : t('New thread');
}

/** The row of a draft: a new session chat with a message that was not sent. Where it runs is above its message. */
export function NewSessionRow({ projectId, chat, onView }: { projectId: string; chat: string; onView: boolean }) {
  const { provider: chosen, place, startedAt, error } = useUiStore((s) => s.newSessions[chat]) ?? NEW_SESSION;
  const provider = chatProvider(useProviderStore((s) => s.providers), chosen, useUiStore((s) => s.lastProviders[projectId]));
  const title = useDrafts((drafts) => draftTitle(drafts.get(chat)));
  const { choice, label, tree } = usePlace(projectId, place, false);
  const PlaceIcon = placeIcon(choice);
  const starting = startedAt > 0;
  const select = () => showNewSession(projectId, chat);

  return (
    <div className={rowClass(onView)}
      onClick={(event) => { if (!(event.target as Element).closest('button')) select(); }}>
      <div className={SECOND_LINE}>
        <SquarePen aria-hidden="true" className={cn(ROBOT, 'p-1.5')} />
        <PlaceIcon aria-hidden="true" className="size-3 shrink-0" />
        {/* The other rows name a worktree by its branch too. */}
        <TruncatedText className="min-w-0 flex-1 truncate">{tree?.branch ?? label}</TruncatedText>
        <EngineIcon engine={provider.engine} provider={provider.id} className="size-3" />
        <Button variant="muted" size="icon-sm" disabled={starting} aria-label={t('Discard draft {title}', { title })} title={t('Discard draft')}
          className={cn(CLOSE, '-my-0.5')} onClick={() => discardDraft(projectId, chat)}>
          <X />
        </Button>
      </div>
      <div className="flex h-5 items-center">
        <button type="button" data-row="" aria-current={onView ? 'page' : undefined} onClick={select} className={titleClass(onView)}>
          <TruncatedText className="min-w-0 flex-1 truncate">{title}</TruncatedText>
          <span className="sr-only">{t(', unsent draft')}</span>
          {starting ? <Spinner label={t('Starting')} /> : error && <StatusDot status="error" label={t('Could not start')} />}
        </button>
      </div>
    </div>
  );
}
