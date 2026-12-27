import type { ComponentProps } from 'react';
import { ChevronRight, FileDiff, PanelRight } from 'lucide-react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { SidebarContextMenu } from '@/components/layout/SidebarContextMenu';
import { DropdownMenuGroup, DropdownMenuItem, DropdownMenuSeparator } from '@/components/ui/dropdown-menu';
import { EngineIcon } from '@/components/ui/engine-icon';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Message, MessageContent } from '@/components/ui/message';
import { toast } from '@/components/ui/toast';
import { leaveDetails } from '@/components/session/details/DetailsBlock';
import { openSession, openWorkerThread, requestDelete } from '@/lib/actions';
import { api, errMsg } from '@/lib/api';
import { qk } from '@/lib/queries';
import type { OrchestrationWorker } from '@/lib/types';
import { clockTime } from '@/lib/utils';
import { usePanelStore } from '@/stores/usePanelStore';

export const workerStatusLabel: Record<OrchestrationWorker['state'], string> = {
  starting: 'Setting up',
  delivering: 'Sending task',
  running: 'Running',
  blocked: 'Needs attention',
  awaiting_report: 'Awaiting report',
  disconnected: 'Disconnected',
  succeeded: 'Completed',
  failed: 'Failed',
  stopped: 'Stopped',
};

const BADGE: Partial<Record<OrchestrationWorker['state'], ComponentProps<typeof Badge>['variant']>> = {
  starting: 'info', delivering: 'info', running: 'info', blocked: 'warn', disconnected: 'danger', succeeded: 'success', failed: 'danger',
};

export function useOpenWorker(sessionId: string, dispatchId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (how: 'beside' | 'thread' | 'changes' | 'delete') => {
      const session = await api.orchestrationOpenWorker(sessionId, dispatchId);
      if (how === 'delete') return requestDelete(session, true);
      if (how === 'beside') {
        client.setQueryData(qk.session(session.id), session);
        usePanelStore.getState().openWorker(sessionId, session.id);
      } else if (how === 'thread') await openWorkerThread(client, session);
      else await openSession(client, session);
      leaveDetails();
      if (how === 'changes') usePanelStore.getState().openDiff(session.id);
    },
    onError: (error) => toast(errMsg(error), 'error'),
  });
}

/** The ways to look at a worker, in the context menu of its row. */
export function OpenWorkerItems({ open }: { open: ReturnType<typeof useOpenWorker> }) {
  return (
    <>
      <DropdownMenuItem onSelect={() => open.mutate('beside')}>Open beside</DropdownMenuItem>
      <DropdownMenuItem onSelect={() => open.mutate('thread')}>Open as thread</DropdownMenuItem>
      <DropdownMenuItem onSelect={() => open.mutate('changes')}>View changes</DropdownMenuItem>
    </>
  );
}

/** Whether a worker has ended and still has its thread. Of a deleted one, only the conversation tells. */
export const isEndedWorker = ({ finished_at, worker_session_id }: OrchestrationWorker) => finished_at !== null && !!worker_session_id;

/** `worker`: one that has ended. */
export function WorkerRosterRow({ sessionId, worker }: { sessionId: string; worker: OrchestrationWorker }) {
  const open = useOpenWorker(sessionId, worker.id);
  return (
    <SidebarContextMenu label={`Options for worker ${worker.title}`} row={
      <li className="rounded-md py-0.5 data-menu-open:bg-accent">
        <Button type="button" variant="ghost" size="sm" className="w-full justify-start gap-2 px-2"
          title="Open beside" disabled={open.isPending} onClick={() => open.mutate('beside')}>
          <EngineIcon engine={worker.engine} provider={worker.provider_id} />
          <span className="min-w-0 flex-1 truncate text-left" title={worker.title}>{worker.title}</span>
          <Badge variant={BADGE[worker.state]}>
            {workerStatusLabel[worker.state]}
          </Badge>
        </Button>
        <p className="break-words px-2 pb-1 pl-8 text-xs text-muted-foreground">
          {worker.branch}{worker.note && <> · {worker.note}</>}
        </p>
      </li>
    }>
      <DropdownMenuGroup><OpenWorkerItems open={open} /></DropdownMenuGroup>
      <DropdownMenuSeparator />
      <DropdownMenuItem destructive onSelect={() => open.mutate('delete')}>Delete worker</DropdownMenuItem>
    </SidebarContextMenu>
  );
}

export function WorkerActivity({ sessionId, worker, phase, ts }: {
  sessionId: string;
  worker: OrchestrationWorker;
  phase: 'started' | 'finished';
  ts: number;
}) {
  const open = useOpenWorker(sessionId, worker.id);
  const started = phase === 'started';
  const heading = started ? 'Started worker' : worker.state === 'failed' ? 'Worker failed'
    : worker.state === 'stopped' ? 'Worker stopped' : 'Update from worker';
  return (
    <Message>
      <MessageContent>
        <details className="group/worker hs-opens my-1 overflow-hidden rounded-lg border border-border text-sm" open={started ? undefined : true}>
          <summary className="flex h-10 cursor-pointer list-none items-center gap-2 px-3 hover:bg-accent/50">
            <ChevronRight aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground group-open/worker:rotate-90" />
            <EngineIcon engine={worker.engine} provider={worker.provider_id} />
            <span className="shrink-0 text-muted-foreground">{heading}</span>
            <span className="min-w-0 flex-1 truncate font-semibold" title={worker.title}>{worker.title}</span>
            <time className="shrink-0 text-xs text-muted-foreground" dateTime={new Date(ts).toISOString()}>{clockTime(ts)}</time>
          </summary>
          <div className="flex flex-col gap-2 px-3 pb-3">
            <p className="whitespace-pre-wrap break-words">{started ? worker.spec : worker.result}</p>
            {worker.worker_session_id && (
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" size="xs" disabled={open.isPending} onClick={() => open.mutate('beside')}>
                  <PanelRight data-icon="inline-start" aria-hidden="true" /> Open worker
                </Button>
                {!started && <Button variant="ghost" size="xs" disabled={open.isPending} onClick={() => open.mutate('changes')}>
                  <FileDiff data-icon="inline-start" aria-hidden="true" /> Open diff
                </Button>}
              </div>
            )}
          </div>
        </details>
      </MessageContent>
    </Message>
  );
}
