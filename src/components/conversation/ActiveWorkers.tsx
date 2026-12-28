// The active workers of a coordinator session with their controls, for the thread details, a word about one that is stuck, and the way back from a worker.
import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowUpRight, ChevronRight, MessageSquare, Square } from 'lucide-react';
import { create } from 'zustand';
import { SidebarContextMenu } from '@/components/layout/SidebarContextMenu';
import { ConfirmDialog } from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { DropdownMenuGroup, DropdownMenuItem, DropdownMenuSeparator } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { StatusDot } from '@/components/ui/status-dot';
import { toast } from '@/components/ui/toast';
import { Tooltip } from '@/components/ui/tooltip';
import { openSession } from '@/lib/actions';
import { api, errMsg } from '@/lib/api';
import { formatElapsed, useElapsed } from '@/lib/elapsed';
import { formatModel } from '@/lib/model';
import { qk } from '@/lib/queries';
import { sessionTitle } from '@/lib/sessions';
import type { OrchestrationWorker, SessionStatus } from '@/lib/types';
import { cn } from '@/lib/utils';
import { usePanelShows } from '@/lib/useLayoutWidths';
import { tabOnView, usePanelStore } from '@/stores/usePanelStore';
import { useProvider } from '@/stores/useProviderStore';
import { AttentionChip } from './WaitingSideChats';
import { OpenWorkerItems, useOpenWorker, workerStatusLabel } from './WorkerActivity';
import { t } from '@/lib/i18n';

const dot: Partial<Record<OrchestrationWorker['state'], SessionStatus>> = {
  blocked: 'blocked', disconnected: 'error', awaiting_report: 'idle',
};

/** The follow-ups that the user writes, by worker: the details can close or change their place meanwhile. */
const useFollowUps = create<Record<string, { id: string; text: string } | undefined>>(() => ({}));

function Elapsed({ since }: { since: number }) {
  return <span className="whitespace-nowrap tabular-nums"> · {formatElapsed(useElapsed(since))}</span>;
}

/** `workers`: only those that have not ended. */
export function ActiveWorkers({ sessionId, workers }: { sessionId: string; workers: OrchestrationWorker[] }) {
  return (
    <ul aria-label={t('Active workers')} className="divide-y divide-border">
      {workers.map((worker) => <ActiveWorker key={worker.id} sessionId={sessionId} worker={worker} />)}
    </ul>
  );
}

function ActiveWorker({ sessionId, worker }: { sessionId: string; worker: OrchestrationWorker }) {
  const { id, title, state, worker_session_id: workerSession } = worker;
  const { name } = useProvider(worker.provider_id, worker.engine);
  const open = useOpenWorker(sessionId, id);
  const draft = useFollowUps((s) => s[id]);
  const setDraft = (next?: { id: string; text: string }) => useFollowUps.setState({ [id]: next });
  const [confirming, setConfirming] = useState(false);
  const messageButton = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const writing = !!draft;
  // Details that open again with an unsent follow-up leave the focus where it is.
  const pressed = useRef(false);
  const followUpChosen = useRef(false);
  useEffect(() => {
    if (writing && pressed.current) input.current?.focus();
    pressed.current = false;
  }, [writing]);

  function writeDraft() {
    if (draft) return input.current?.focus();
    pressed.current = true;
    setDraft({ id: crypto.randomUUID(), text: '' });
  }

  /** The field takes the focus, so it opens after the menu has given the focus back. */
  function onMenuClosed() {
    if (followUpChosen.current) writeDraft();
    followUpChosen.current = false;
  }

  function closeDraft() {
    // Leave the focus alone when the user already moved on while the message was being sent.
    if (input.current?.form?.contains(document.activeElement)) messageButton.current?.focus();
    setDraft(undefined);
  }

  const send = useMutation({
    mutationFn: ({ id: messageId, text }: { id: string; text: string }) =>
      api.sessionPromptQueue(workerSession!, { kind: 'enqueue', message_id: messageId, text: text.trim(), images: [] }),
    onSuccess: (_, sent) => {
      // The list can have moved while this was sent, and the user can write the next one there.
      if (useFollowUps.getState()[id]?.id === sent.id) closeDraft();
      toast(t('Message sent to “{title}”.', { title }));
    },
  });
  const stop = useMutation({
    mutationFn: () => api.orchestrationStopWorker(sessionId, id),
    // The worker can leave this list before the stop settles, so the reason is not shown in its row.
    onError: (error) => toast(errMsg(error), 'error'),
    onSettled: () => setConfirming(false),
  });
  const started = state !== 'starting';

  const row = (
    // The buttons share the line of the title, and the rest goes below it.
    <li className="flex flex-wrap items-center gap-x-2 gap-y-1 px-2 py-1.5 data-menu-open:bg-accent appear">
      <StatusDot status={dot[state] ?? 'working'} label="" className="size-5" />
      {workerSession ? (
        <button type="button" title={t('{title}\nOpen beside', { title })} disabled={open.isPending} onClick={() => open.mutate('beside')}
          className="order-1 flex-1 cursor-pointer truncate rounded-sm text-left text-sm font-semibold hover:underline hover:underline-offset-2 focus-visible:outline-offset-1">
          {title}
        </button>
      ) : <span className="order-1 flex-1 truncate text-sm font-semibold" title={title}>{title}</span>}
      <span className="order-3 basis-full pl-7 text-xs text-muted-foreground">
        {name}{worker.model && ` · ${formatModel(worker.model)}`}{' · '}
        <span className={cn('whitespace-nowrap', state === 'blocked' && 'font-semibold text-st-blocked', state === 'disconnected' && 'font-semibold text-st-error')}>{t(workerStatusLabel[state])}</span>
        {worker.started_at !== null && <Elapsed since={worker.started_at} />}
      </span>
      {worker.note && <p className="order-4 basis-full truncate pl-7 text-xs text-muted-foreground" title={worker.note}>{worker.note}</p>}
      <div className="order-2 -mr-1 flex shrink-0 gap-1 [&>button]:px-1">
        {started && workerSession && (
          <Tooltip content={t('Send a follow-up')}>
            <Button ref={messageButton} size="xs" variant="ghost" aria-expanded={writing} aria-label={t('Message {title}', { title })}
              onClick={draft ? closeDraft : writeDraft}>
              <MessageSquare aria-hidden="true" />
            </Button>
          </Tooltip>
        )}
        {workerSession && (
          <Tooltip content={t('Open as thread')}>
            <Button size="xs" variant="ghost" aria-label={t('Open {title}', { title })} disabled={open.isPending} onClick={() => open.mutate('thread')}>
              <ArrowUpRight aria-hidden="true" />
            </Button>
          </Tooltip>
        )}
        {started && (
          <Tooltip content={t('Stop worker')}>
            <Button size="xs" variant="ghost" aria-label={t('Stop {title}', { title })}
              disabled={stop.isPending} onClick={() => setConfirming(true)}>
              <Square aria-hidden="true" />
            </Button>
          </Tooltip>
        )}
      </div>
      {draft && (
        <form className="order-5 flex basis-full flex-wrap items-center gap-2" onSubmit={(event) => {
          event.preventDefault();
          if (draft.text.trim() && !send.isPending) send.mutate(draft);
        }} onKeyDown={(event) => {
          if (event.key !== 'Escape' || event.nativeEvent.isComposing) return;
          event.stopPropagation();
          closeDraft();
        }}>
          {/* Sending unchanged text again keeps its ID, so the worker cannot receive it twice. */}
          <Input ref={input} className="h-8 min-w-40 flex-1" aria-label={t('Message to {title}', { title })} placeholder={t('Send a follow-up…')}
            value={draft.text} readOnly={send.isPending}
            onChange={(event) => setDraft({ id: crypto.randomUUID(), text: event.target.value })} />
          <Button type="submit" size="sm" disabled={!draft.text.trim() || send.isPending}>{send.isPending ? t('Sending…') : t('Send')}</Button>
          <Button size="sm" variant="ghost" onClick={closeDraft}>{t('Cancel')}</Button>
          {send.error && <p role="alert" className="basis-full text-xs text-destructive">{errMsg(send.error)}</p>}
        </form>
      )}
      <ConfirmDialog open={confirming} onOpenChange={(next) => { if (!stop.isPending) setConfirming(next); }}
        title={t('Stop “{title}”?', { title })}
        description={t('This ends the worker and the background tasks it started. Its worktree, branch and files are kept.')}
        destructive confirmLabel={t('Stop worker')} busy={stop.isPending} onConfirm={() => stop.mutate()} />
    </li>
  );
  if (!workerSession || !started) return row;
  return (
    <SidebarContextMenu label={t('Options for worker {title}', { title })} row={row} onClosed={onMenuClosed}>
      <DropdownMenuGroup>
        <DropdownMenuItem onSelect={() => { followUpChosen.current = true; }}>{t('Send a follow-up')}</DropdownMenuItem>
        <OpenWorkerItems open={open} />
      </DropdownMenuGroup>
      <DropdownMenuSeparator />
      <DropdownMenuItem destructive disabled={stop.isPending} onSelect={() => setConfirming(true)}>{t('Stop worker')}</DropdownMenuItem>
    </SidebarContextMenu>
  );
}

/** Above the message box: a worker is stuck, and neither its agent nor that of the session goes on by itself. */
export function StuckWorkers({ sessionId, workers }: { sessionId: string; workers: OrchestrationWorker[] }) {
  const onView = usePanelStore((s) => tabOnView(s.panels[sessionId]));
  const shows = usePanelShows();
  const stuck = workers.filter(({ state, worker_session_id: id }) =>
    (state === 'awaiting_report' || state === 'disconnected') && !!id && !(shows && id === onView));
  const open = useOpenWorker(sessionId, stuck[0]?.id ?? '');
  if (!stuck.length) return null;
  const [{ state }] = stuck;
  return (
    <AttentionChip status={dot[state]!} onClick={() => open.mutate('beside')}>
      {stuck.length > 1 ? t('{count} workers need you', { count: stuck.length }) : state === 'disconnected' ? t('A worker is disconnected') : t('A worker stopped without a report')}
    </AttentionChip>
  );
}

/** Before the title of a worker: the session that started it, which it leads back to. */
export function CoordinatorCrumb({ sessionId }: { sessionId: string }) {
  const client = useQueryClient();
  const { data } = useQuery({
    queryKey: qk.orchestrationCoordinator(sessionId),
    queryFn: () => api.orchestrationCoordinator(sessionId),
    retry: false,
  });
  const back = useMutation({
    // Read it again: the copy above can hold an old status of the coordinator session.
    mutationFn: async () => {
      const session = await api.orchestrationCoordinator(sessionId);
      if (session) await openSession(client, session);
      else await client.invalidateQueries({ queryKey: qk.orchestrationCoordinator(sessionId) });
    },
    onError: (error) => toast(errMsg(error), 'error'),
  });
  if (!data) return null;
  const title = sessionTitle(data);
  return (
    <nav aria-label={t('Breadcrumb')} className="flex min-w-16 max-w-[40%] shrink-[4] items-center gap-1 text-muted-foreground">
      <button type="button" title={t('Back to “{title}”', { title })} disabled={back.isPending} onClick={() => back.mutate()}
        className="min-w-0 cursor-pointer truncate rounded-sm text-sm font-medium hover:text-foreground hover:underline hover:underline-offset-4 focus-visible:outline-offset-1">
        {title}
      </button>
      <ChevronRight aria-hidden="true" className="size-4 shrink-0" />
    </nav>
  );
}
