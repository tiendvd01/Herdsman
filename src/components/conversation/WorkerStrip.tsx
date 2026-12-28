// Active workers of a coordinator session: always in view above its message box, with their controls.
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
import { useProvider } from '@/stores/useProviderStore';
import { COLUMN } from './MessageList';
import { OpenWorkerItems, useOpenWorker, workerStatusLabel } from './WorkerActivity';

const WORKER_LIMIT = 10; // Same limit as `reserve` in orchestration.rs.

const dot: Partial<Record<OrchestrationWorker['state'], SessionStatus>> = {
  blocked: 'blocked', disconnected: 'error', awaiting_report: 'idle',
};

const actionLabel = 'hidden @[36rem]:inline';

/** The follow-ups that the user writes, by worker: the list can move between the conversation and the details meanwhile. */
const useFollowUps = create<Record<string, { id: string; text: string } | undefined>>(() => ({}));

function Elapsed({ since }: { since: number }) {
  return <span className="tabular-nums"> · {formatElapsed(useElapsed(since))}</span>;
}

export function WorkerStrip({ sessionId, workers }: { sessionId: string; workers: OrchestrationWorker[] }) {
  const active = workers.filter(({ finished_at }) => finished_at === null);
  if (!active.length) return null;
  return (
    <section aria-label="Active workers" className={`${COLUMN} pb-2 appear`}>
      {/* In a thread that is not on view the system would still draw the glass. */}
      <div className="glass in-[.invisible]:before:hidden overflow-clip rounded-2xl">
        <div className="flex h-9 items-center justify-between px-3">
          <span className="text-sm font-semibold">Workers</span>
          <span className="text-xs text-muted-foreground">{active.length} / {WORKER_LIMIT} active</span>
        </div>
        <div className="max-h-56 overflow-y-auto border-t border-border"><ActiveWorkers sessionId={sessionId} workers={active} /></div>
      </div>
    </section>
  );
}

/** `workers`: only those that have not ended. */
export function ActiveWorkers({ sessionId, workers }: { sessionId: string; workers: OrchestrationWorker[] }) {
  return (
    <ul aria-label="Active workers" className="@container divide-y divide-border">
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
  // The details over the conversation show the same worker again: only the list with the pressed button takes the focus.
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
      toast(`Message sent to “${title}”.`);
    },
  });
  const stop = useMutation({
    mutationFn: () => api.orchestrationStopWorker(sessionId, id),
    // The worker can leave this list before the stop settles, so the reason is not shown in its row.
    onError: (error) => toast(errMsg(error), 'error'),
    onSettled: () => setConfirming(false),
  });
  const needsUser = state === 'blocked' || state === 'disconnected';
  const started = state !== 'starting';

  const row = (
    // Too narrow for the buttons beside the text, they share the line of the title and the rest goes below it.
    <li className="flex flex-wrap items-center gap-x-2 gap-y-1 px-2 py-1.5 data-menu-open:bg-accent @[20rem]:pl-3 appear">
      <StatusDot status={dot[state] ?? 'working'} label="" className="size-6" />
      <div className="contents min-w-40 flex-1 @[20rem]:block">
        <div className="contents flex-wrap items-baseline gap-x-2 text-sm @[20rem]:flex">
          {workerSession ? (
            <button type="button" title={`${title}\nOpen beside`} disabled={open.isPending} onClick={() => open.mutate('beside')}
              className="order-1 max-w-full flex-1 cursor-pointer truncate rounded-sm text-left font-semibold hover:underline hover:underline-offset-2 focus-visible:outline-offset-1 @[20rem]:flex-initial">
              {title}
            </button>
          ) : <span className="order-1 max-w-full flex-1 truncate font-semibold @[20rem]:flex-initial" title={title}>{title}</span>}
          <span className="order-3 basis-full pl-8 text-xs text-muted-foreground @[20rem]:basis-auto @[20rem]:pl-0">
            {name}{worker.model && ` · ${formatModel(worker.model)}`}{' · '}
            <span className={cn(needsUser && 'font-semibold text-foreground')}>{workerStatusLabel[state]}</span>
            {worker.started_at !== null && <Elapsed since={worker.started_at} />}
          </span>
        </div>
        {worker.note && <p className="order-4 basis-full truncate pl-8 text-xs text-muted-foreground @[20rem]:pl-0" title={worker.note}>{worker.note}</p>}
      </div>
      <div className="order-2 flex shrink-0 gap-1 @max-[20rem]:-mr-1 @max-[20rem]:[&>button]:px-1">
        {started && workerSession && (
          <Tooltip content="Send a follow-up">
            <Button ref={messageButton} size="xs" variant="ghost" aria-expanded={writing} aria-label={`Message ${title}`}
              onClick={draft ? closeDraft : writeDraft}>
              <MessageSquare aria-hidden="true" /> <span className={actionLabel}>Message</span>
            </Button>
          </Tooltip>
        )}
        {workerSession && (
          <Tooltip content="Open as thread">
            <Button size="xs" variant="ghost" aria-label={`Open ${title}`} disabled={open.isPending} onClick={() => open.mutate('thread')}>
              <ArrowUpRight aria-hidden="true" /> <span className={actionLabel}>Open</span>
            </Button>
          </Tooltip>
        )}
        {started && (
          <Tooltip content="Stop worker">
            <Button size="xs" variant="ghost" aria-label={`Stop ${title}`}
              disabled={stop.isPending} onClick={() => setConfirming(true)}>
              <Square aria-hidden="true" /> <span className={actionLabel}>{stop.isPending ? 'Stopping…' : 'Stop'}</span>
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
          <Input ref={input} className="h-8 min-w-40 flex-1" aria-label={`Message to ${title}`} placeholder="Send a follow-up…"
            value={draft.text} readOnly={send.isPending}
            onChange={(event) => setDraft({ id: crypto.randomUUID(), text: event.target.value })} />
          <Button type="submit" size="sm" disabled={!draft.text.trim() || send.isPending}>{send.isPending ? 'Sending…' : 'Send'}</Button>
          <Button size="sm" variant="ghost" onClick={closeDraft}>Cancel</Button>
          {send.error && <p role="alert" className="basis-full text-xs text-destructive">{errMsg(send.error)}</p>}
        </form>
      )}
      <ConfirmDialog open={confirming} onOpenChange={(next) => { if (!stop.isPending) setConfirming(next); }}
        title={`Stop “${title}”?`}
        description="This ends the worker and the background tasks it started. Its worktree, branch and files are kept."
        destructive confirmLabel="Stop worker" busy={stop.isPending} onConfirm={() => stop.mutate()} />
    </li>
  );
  if (!workerSession || !started) return row;
  return (
    <SidebarContextMenu label={`Options for worker ${title}`} row={row} onClosed={onMenuClosed}>
      <DropdownMenuGroup>
        <DropdownMenuItem onSelect={() => { followUpChosen.current = true; }}>Send a follow-up</DropdownMenuItem>
        <OpenWorkerItems open={open} />
      </DropdownMenuGroup>
      <DropdownMenuSeparator />
      <DropdownMenuItem destructive disabled={stop.isPending} onSelect={() => setConfirming(true)}>Stop worker</DropdownMenuItem>
    </SidebarContextMenu>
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
    <nav aria-label="Breadcrumb" className="flex min-w-16 max-w-[40%] shrink-[4] items-center gap-1 text-muted-foreground">
      <button type="button" title={`Back to “${title}”`} disabled={back.isPending} onClick={() => back.mutate()}
        className="min-w-0 cursor-pointer truncate rounded-sm text-sm font-medium hover:text-foreground hover:underline hover:underline-offset-4 focus-visible:outline-offset-1">
        {title}
      </button>
      <ChevronRight aria-hidden="true" className="size-4 shrink-0" />
    </nav>
  );
}
