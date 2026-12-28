import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Activity, Bot, TriangleAlert } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { ConfirmDialog } from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia } from '@/components/ui/empty';
import { Spinner } from '@/components/ui/spinner';
import { toast } from '@/components/ui/toast';
import { openSession } from '@/lib/actions';
import { api, errMsg, type ManagedProcess } from '@/lib/api';
import { qk } from '@/lib/queries';
import { sessionPlace } from '@/lib/sessions';
import { ModuleHeader } from './ModuleHeader';
import { formatBytes, ResourceMeters, useSystemUsage } from './ResourceUsage';
import { t } from '@/lib/i18n';

const processKey = ['managed-processes'] as const;
const groups = [
  { title: 'Agent sessions', Icon: Bot, matches: (p: ManagedProcess) => !p.leftover },
  { title: 'Leftover agent processes', Icon: TriangleAlert, matches: (p: ManagedProcess) => p.leftover },
] as const;

function formatPercent(percent: number | null) {
  if (percent == null) return '—';
  return percent > 0 && percent < 0.1 ? '<0.1%' : `${percent.toFixed(1)}%`;
}

/** What the processes of one agent session take of the whole machine. */
function sessionShare({ usage }: ManagedProcess, totalMemory: number) {
  const cpu = usage.flatMap(({ cpu_percent }) => cpu_percent ?? []);
  const memory = usage.reduce((sum, process) => sum + process.memory_bytes, 0);
  return {
    cpu: cpu.length ? cpu.reduce((sum, value) => sum + value, 0) : null,
    memory: usage.length && totalMemory ? memory / totalMemory * 100 : null,
    memoryBytes: usage.length ? memory : null,
  };
}

/** The Resources screen: the whole machine, then the share of each agent session. */
export function ProcessManager() {
  const client = useQueryClient();
  const system = useSystemUsage(3000);
  const processes = useQuery({
    queryKey: processKey,
    queryFn: api.managedProcessList,
    refetchInterval: 3000,
    retry: false,
  });
  const [target, setTarget] = useState<ManagedProcess>();
  const stopButton = useRef<HTMLButtonElement | null>(null);
  const content = useRef<HTMLDivElement>(null);
  const stop = useMutation({
    mutationFn: (p: ManagedProcess) => api.managedProcessStop(p.address, p.created_ms),
    onSuccess: async (_, p) => {
      await client.cancelQueries({ queryKey: processKey });
      client.setQueryData<NonNullable<typeof processes.data>>(processKey, (snapshot) => snapshot && ({
        ...snapshot,
        processes: snapshot.processes.filter((row) => row.address !== p.address || row.created_ms !== p.created_ms),
      }));
      setTarget(undefined);
      if (p.session) void client.invalidateQueries({ queryKey: qk.allSessions });
    },
    onError: (error) => toast(errMsg(error), 'error'),
    onSettled: () => client.invalidateQueries({ queryKey: processKey }),
  });

  const rows = processes.data?.processes ?? [];
  const totalMemory = processes.data?.total_memory_bytes ?? 0;

  return (
    <section aria-labelledby="resources-title" className="flex min-h-0 flex-1 flex-col">
      <ModuleHeader id="resources-title" title={t('Resources')} />
      <div ref={content} tabIndex={-1} className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 pt-1 pb-4 outline-none">
        {system.data && (
          <section aria-label={t('System')} className="rounded-2xl bg-card p-4">
            <ResourceMeters usage={system.data} className="grid gap-6 sm:grid-cols-3" />
          </section>
        )}
        {processes.isPending && <Spinner label={t('Loading processes')} className="m-auto text-muted-foreground" />}
        {processes.isError && <Alert variant="destructive"><AlertDescription>{errMsg(processes.error)}</AlertDescription></Alert>}
        {processes.isSuccess && rows.length === 0 && (
          <Empty className="m-auto">
            <EmptyHeader>
              <EmptyMedia><Activity aria-hidden="true" /></EmptyMedia>
              <EmptyDescription>{t('No agent sessions are running.')}</EmptyDescription>
            </EmptyHeader>
          </Empty>
        )}
        {groups.map(({ title, Icon, matches }) => {
          const entries = rows.filter(matches);
          if (!entries.length) return null;
          return (
            <section key={title} aria-label={t(title)} className="rounded-2xl bg-card">
              <h2 className="flex items-center gap-2 px-4 pt-3 pb-1 text-sm font-semibold">
                {t(title)}
                <Badge><Icon aria-hidden="true" />{entries.length}</Badge>
              </h2>
              <ul className="divide-y divide-border">
                {entries.map((p) => {
                  const share = sessionShare(p, totalMemory);
                  return (
                    <li key={`${p.address}:${p.created_ms}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2">
                      <div className="flex min-w-40 flex-1 flex-col">
                        <span className="truncate text-sm font-medium">{p.name}</span>
                        <span className="truncate text-xs text-muted-foreground" title={p.cwd}>
                          {[p.project, p.session && sessionPlace(p.session)].filter(Boolean).join(' · ') || p.cwd}
                        </span>
                      </div>
                      <span className="w-24 font-mono text-xs tabular-nums">{t('CPU {cpu}', { cpu: formatPercent(share.cpu) })}</span>
                      <span className="w-28 font-mono text-xs tabular-nums" title={share.memoryBytes == null ? undefined : formatBytes(share.memoryBytes)}>
                        {t('Memory {memory}', { memory: formatPercent(share.memory) })}
                      </span>
                      {p.session && !p.leftover && (
                        <Button size="sm" variant="ghost" onClick={() => {
                          void openSession(client, p.session!).catch((error) => toast(errMsg(error), 'error'));
                        }}>{t('Open thread')}</Button>
                      )}
                      <Button size="sm" variant="outline" aria-label={t('Stop {name}', { name: p.name })}
                        disabled={stop.isPending || processes.isError}
                        onClick={(event) => {
                          stopButton.current = event.currentTarget;
                          setTarget(p);
                        }}>{t('Stop session')}</Button>
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })}
      </div>
      <ConfirmDialog open={!!target} onOpenChange={(open) => { if (!open && !stop.isPending) setTarget(undefined); }}
        title={t('Stop agent session?')} description={target && t('Stop {name} and any work running in this session?', { name: target.name })}
        destructive confirmLabel={t('Stop session')} busy={stop.isPending}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          const button = stopButton.current;
          if (button?.isConnected && !button.disabled) button.focus();
          else content.current?.focus();
        }}
        onConfirm={() => { if (target) stop.mutate(target); }} />
    </section>
  );
}
