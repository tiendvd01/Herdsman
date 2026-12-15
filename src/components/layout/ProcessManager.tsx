import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Activity, Bot, Cpu, MemoryStick, RefreshCw, Terminal, TriangleAlert } from 'lucide-react';
import { ConfirmDialog } from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia } from '@/components/ui/empty';
import { Input } from '@/components/ui/input';
import { Spinner } from '@/components/ui/spinner';
import { toast } from '@/components/ui/toast';
import { openStoredSession } from '@/lib/actions';
import { api, errMsg, type ManagedProcess, type ProcessUsage } from '@/lib/api';
import { qk } from '@/lib/queries';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/useUiStore';
import { ModuleHeader } from './ModuleHeader';

const processKey = ['managed-processes'] as const;
const processFilters = ['Running', 'Ended', 'All'] as const;

const groups = [
  { title: 'Agent sessions', Icon: Bot, tone: 'info', matches: (p: ManagedProcess) => !p.leftover && p.kind === 'session' },
  { title: 'Terminals', Icon: Terminal, tone: 'success', matches: (p: ManagedProcess) => !p.leftover && p.kind !== 'session' },
  { title: 'Leftovers', Icon: TriangleAlert, tone: 'warn', matches: (p: ManagedProcess) => p.leftover },
] as const;

const metrics = {
  CPU: { Icon: Cpu, text: 'text-git-rename-fg', fill: 'bg-st-working', surface: 'border-st-working/30 bg-st-working/10' },
  Memory: { Icon: MemoryStick, text: 'text-diff-add-fg', fill: 'bg-st-done', surface: 'border-st-done/30 bg-diff-add' },
};

const kindLabels = {
  session: 'Agent session',
  terminal: 'Workspace terminal',
  'floating-terminal': 'Floating terminal',
};

function sumUsage(usage: ProcessUsage[]) {
  return usage.reduce((total, process) => ({
    cpu: total.cpu + (process.cpu_percent ?? 0),
    memory: total.memory + process.memory_bytes,
    cpuSamples: total.cpuSamples + Number(process.cpu_percent != null),
  }), { cpu: 0, memory: 0, cpuSamples: 0 });
}

function formatPercent(percent: number | null) {
  if (percent == null) return '—';
  return percent > 0 && percent < 0.1 ? '<0.1%' : `${percent.toFixed(1)}%`;
}

function formatMemory(bytes: number) {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GiB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MiB`;
  return `${Math.round(bytes / 1024)} KiB`;
}

function UsageSummary({ rows, logicalCpus, totalMemory }: {
  rows: ManagedProcess[];
  logicalCpus: number;
  totalMemory: number;
}) {
  const usage = rows.flatMap((row) => row.usage);
  const measured = rows.filter((row) => row.usage.length > 0).length;
  const total = sumUsage(usage);
  const cpu = logicalCpus && (total.cpuSamples || !rows.length) ? total.cpu : null;
  const memory = measured || !rows.length ? total.memory : null;
  const memoryShare = totalMemory > 0 && memory != null ? memory / totalMemory * 100 : null;

  return (
    <section aria-label="Total resource usage" className="flex flex-col gap-2 rounded-lg border border-border bg-surface p-3">
      <h2 className="text-sm font-medium">Total resource usage</h2>
      <div className="grid grid-cols-2 gap-3">
        <UsageMeter label="CPU" value={cpu}
          detail={logicalCpus > 0 ? `of total CPU · ${logicalCpus} logical CPUs` : 'CPU capacity unavailable'} />
        <UsageMeter label="Memory" value={memoryShare}
          detail={memory != null && totalMemory > 0 ? `${formatMemory(memory)} / ${formatMemory(totalMemory)}` : 'Memory usage unavailable'} />
      </div>
      {(measured < rows.length || total.cpuSamples < usage.length) && (
        <p className="text-xs text-warn-fg">
          Partial measurements · {measured} of {rows.length} runtimes sampled
          {total.cpuSamples < usage.length && ` · CPU available for ${total.cpuSamples} of ${usage.length} processes`}
        </p>
      )}
    </section>
  );
}

function UsageMeter({ label, value, detail }: { label: keyof typeof metrics; value: number | null; detail: string }) {
  const { Icon, text, fill, surface } = metrics[label];
  return (
    <div className={cn('flex min-w-0 flex-col gap-2 rounded-md border p-2', surface)}>
      <div className={cn('flex flex-wrap items-center justify-between gap-x-2 text-xs', text)}>
        <span className="inline-flex items-center gap-1.5 font-medium"><Icon className="size-4" aria-hidden="true" />{label}</span>
        <span className="font-mono text-sm font-semibold tabular-nums">{formatPercent(value)}</span>
      </div>
      <div aria-hidden="true" className="h-1.5 overflow-hidden rounded-full bg-background/75">
        <div className={cn('h-full rounded-full', fill)} style={{ width: `${Math.min(100, Math.max(0, value ?? 0))}%` }} />
      </div>
      <p className="text-xs text-muted-foreground">{detail}</p>
    </div>
  );
}

function RuntimeUsage({ usage, pid, launchCommand }: {
  usage: ProcessUsage[];
  pid: number | null;
  launchCommand: string | null;
}) {
  const total = sumUsage(usage);
  const root = usage.find((process) => process.pid === pid);
  const children = usage.filter((process) => process.pid !== pid);
  return (
    <div className="flex basis-full flex-col gap-2">
      <div className="flex flex-wrap gap-2">
        <Badge variant="info"><Cpu aria-hidden="true" />CPU <span className="font-mono tabular-nums">{formatPercent(total.cpuSamples ? total.cpu : null)}</span></Badge>
        <Badge variant="success"><MemoryStick aria-hidden="true" />Memory <span className="font-mono tabular-nums">{usage.length ? formatMemory(total.memory) : '—'}</span></Badge>
      </div>
      {!root?.command && launchCommand && <span className="text-xs text-muted-foreground">Launch command</span>}
      <ProcessCommand command={root?.command ?? launchCommand} />
      {children.length > 0 && (
        <details className="text-xs text-muted-foreground">
          <summary className="cursor-pointer">{usage.length} processes</summary>
          <ul className="mt-2 flex flex-col gap-2 border-l border-border pl-3">
            {usage.map((process) => (
              <li key={process.pid} className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <span className="min-w-0 flex-1 break-all text-foreground">{process.name} · PID {process.pid}</span>
                <span className={cn("font-mono tabular-nums", metrics.CPU.text)}>CPU {formatPercent(process.cpu_percent)}</span>
                <span className={cn("font-mono tabular-nums", metrics.Memory.text)}>Memory {formatMemory(process.memory_bytes)}</span>
                {process.pid !== pid && <ProcessCommand command={process.command} />}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

function ProcessCommand({ command }: { command: string | null }) {
  return command
    ? <code className="block min-w-0 basis-full whitespace-pre-wrap break-all rounded-md border border-border bg-code px-2 py-1 font-mono text-xs text-foreground">{command}</code>
    : <span className="basis-full text-xs text-muted-foreground">Command unavailable</span>;
}

export function ProcessManager() {
  const client = useQueryClient();
  const processes = useQuery({
    queryKey: processKey,
    queryFn: api.managedProcessList,
    refetchInterval: 3000,
    retry: false,
  });
  const names = useUiStore((s) => s.workspaceTerminalNames);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<(typeof processFilters)[number]>('Running');
  const [target, setTarget] = useState<ManagedProcess>();
  const stopButton = useRef<HTMLButtonElement | null>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const nameFor = (p: ManagedProcess) => names[p.address] || p.name;
  const stop = useMutation({
    mutationFn: (p: ManagedProcess) => api.managedProcessStop(p.address, p.created_ms),
    onSuccess: async (_, p) => {
      await client.cancelQueries({ queryKey: processKey });
      client.setQueryData<NonNullable<typeof processes.data>>(processKey, (snapshot) => snapshot && ({
        ...snapshot,
        processes: snapshot.processes.filter((row) => row.address !== p.address || row.created_ms !== p.created_ms),
      }));
      setTarget(undefined);
      if (p.kind === 'terminal') {
        useUiStore.getState().setWorkspaceTerminalName(p.address);
        if (p.workspace) void client.invalidateQueries({ queryKey: qk.workspaceTerminals(p.workspace.id) });
      }
      if (p.session) void client.invalidateQueries({ queryKey: qk.sessions(p.session.workspace_id) });
    },
    onError: (error) => toast(errMsg(error), 'error'),
    onSettled: () => client.invalidateQueries({ queryKey: processKey }),
  });

  const query = search.trim().toLowerCase();
  const allRows = processes.data?.processes ?? [];
  const running = allRows.filter((p) => p.state === 'live');
  const filteredRows = allRows.filter((p) => filter === 'All' || (p.state === 'live') === (filter === 'Running'));
  const rows = filteredRows.filter((p) => !query || [
    nameFor(p), p.project, p.workspace?.name, p.workspace?.branch, p.state, p.reason,
    kindLabels[p.kind], p.address, p.cwd, p.pid?.toString(), p.command, p.launch_command,
  ].some((value) => value?.toLowerCase().includes(query)) || p.usage.some((process) =>
    process.name.toLowerCase().includes(query) || process.command?.toLowerCase().includes(query)
    || String(process.pid).includes(query)));

  return (
    <section aria-labelledby="process-manager-title" className="flex min-h-0 flex-1 flex-col">
      <ModuleHeader id="process-manager-title" title="Process Manager" />
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border px-4 py-3">
        <Input ref={searchInput} aria-label="Search processes" placeholder="Search processes…" value={search}
          className="min-w-36 max-w-sm flex-1" onChange={(event) => setSearch(event.target.value)} />
        <div role="group" aria-label="Process status" className="flex gap-0.5 rounded-md border border-border bg-muted p-0.5">
          {processFilters.map((value) => (
            <Button key={value} size="xs" variant={filter === value ? 'outline' : 'muted'}
              aria-pressed={filter === value} onClick={() => setFilter(value)}>{value}</Button>
          ))}
        </div>
        <Button variant="outline" size="icon-sm" aria-label="Refresh processes" title="Refresh processes"
          disabled={processes.isFetching} onClick={() => void processes.refetch()}>
          <RefreshCw aria-hidden="true" />
        </Button>
        {processes.data && <span className="ml-auto text-xs text-muted-foreground">{running.length} running · {allRows.length - running.length} ended</span>}
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4">
        {processes.isPending && <Spinner label="Loading processes" className="text-muted-foreground" />}
        {processes.isError && <p role="alert" className="mb-3 text-sm text-destructive">{errMsg(processes.error)}</p>}
        {processes.data && (
          <UsageSummary rows={running} logicalCpus={processes.data.logical_cpus} totalMemory={processes.data.total_memory_bytes} />
        )}
        {processes.isSuccess && rows.length === 0 && (
          <Empty>
            <EmptyHeader>
              <EmptyMedia><Activity aria-hidden="true" /></EmptyMedia>
              <EmptyDescription>{query ? 'No matching processes.' : {
                Running: 'No Herdsman processes are running.',
                Ended: 'No ended Herdsman processes.',
                All: 'No Herdsman processes found.',
              }[filter]}</EmptyDescription>
            </EmptyHeader>
          </Empty>
        )}
        <div className="flex flex-col gap-4">
          {groups.map(({ title, Icon, tone, matches }) => {
            const entries = rows.filter(matches);
            if (!entries.length) return null;
            return (
              <section key={title} aria-label={title} className="flex flex-col gap-2">
                <h2 className="flex items-center gap-2 text-sm font-medium">
                  <Badge variant={tone}><Icon aria-hidden="true" />{entries.length}</Badge>
                  {title}
                </h2>
                <ul className="divide-y divide-border rounded-lg border border-border bg-surface">
                  {entries.map((p) => (
                    <li key={`${p.address}:${p.created_ms}`} className="flex flex-wrap items-center gap-3 px-3 py-2 even:bg-muted/30">
                      <div className="flex min-w-40 flex-1 flex-col gap-1">
                        <div className="flex min-w-0 flex-wrap items-center gap-2">
                          <span className="break-all text-sm font-medium">{nameFor(p)}</span>
                          <Badge variant={tone}>{kindLabels[p.kind]}</Badge>
                          {p.state === 'live'
                            ? filter === 'All' && <Badge variant="success">Running</Badge>
                            : <Badge variant={p.state === 'finished' && !p.exit_code ? 'outline' : 'warn'} className="capitalize">
                              {p.state}{p.exit_code != null && ` · exit ${p.exit_code}`}
                            </Badge>}
                        </div>
                        <p className="truncate text-xs text-muted-foreground" title={p.cwd}>
                          {[p.project, p.workspace?.name || p.workspace?.branch, p.cwd].filter(Boolean).join(' · ')}
                        </p>
                        <p className="truncate font-mono text-xs text-muted-foreground">
                          {[p.address, p.pid != null && `PID ${p.pid}`, p.command].filter(Boolean).join(' · ')}
                        </p>
                        {p.state !== 'live' && (p.created_ms != null || p.reason) && (
                          <p className="break-words text-xs text-muted-foreground">
                            {[p.created_ms != null && `Started ${new Date(p.created_ms).toLocaleString()}`, p.reason].filter(Boolean).join(' · ')}
                          </p>
                        )}
                      </div>
                      {p.session && p.workspace && !p.leftover && (
                        <Button size="sm" variant="ghost" onClick={() => {
                          if (!p.session || !p.workspace) return;
                          useUiStore.getState().setScreen('projects');
                          void openStoredSession(client, { session: p.session, workspace: p.workspace });
                        }}>Open session</Button>
                      )}
                      {p.state === 'live' && (
                        <Button size="sm" variant="outline" aria-label={`Stop ${nameFor(p)}`}
                          disabled={stop.isPending || processes.isError}
                          onClick={(event) => {
                            stopButton.current = event.currentTarget;
                            setTarget(p);
                          }}>Stop</Button>
                      )}
                      {p.state === 'live'
                        ? <RuntimeUsage usage={p.usage} pid={p.pid} launchCommand={p.launch_command} />
                        : p.launch_command && <ProcessCommand command={p.launch_command} />}
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
      </div>
      <ConfirmDialog open={!!target} onOpenChange={(open) => { if (!open && !stop.isPending) setTarget(undefined); }}
        title="Stop process?" description={target && `Stop ${nameFor(target)} and any work running inside it?`}
        destructive confirmLabel="Stop process" busy={stop.isPending}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          const button = stopButton.current;
          if (button?.isConnected && !button.disabled) button.focus();
          else searchInput.current?.focus();
        }}
        onConfirm={() => { if (target) stop.mutate(target); }} />
    </section>
  );
}
