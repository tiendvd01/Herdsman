import { AlertTriangle, SquareTerminal } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { StatusDot } from '@/components/ui/status-dot';
import { Tooltip } from '@/components/ui/tooltip';
import { openInRex } from '@/lib/actions';
import { useAppInfo } from '@/lib/queries';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/useUiStore';
import { AccountUsage } from './AccountUsage';
import { ResourceUsage } from './ResourceUsage';
import { version } from '../../../src-tauri/tauri.conf.json';

const divider = <span aria-hidden="true" className="mx-1 h-3.5 w-px shrink-0 bg-edge/30 first:hidden" />;

/** The robot of the state and how many sessions have it; the words are in the tooltip and for screen readers. */
function SessionCount({ status, count, text }: { status: 'working' | 'blocked'; count: number; text: string }) {
  return (
    <Tooltip side="top" content={text}>
      <span className="inline-flex items-center gap-1.5 tabular-nums">
        <StatusDot status={status} label="" />
        <span aria-hidden="true">{count}</span>
        <span className="sr-only">{text}</span>
      </span>
    </Tooltip>
  );
}

export function StatusBar({ folder, updateVersion, restarting, onRestartToUpdate }: {
  folder: Parameters<typeof openInRex>[0];
  updateVersion?: string;
  restarting?: boolean;
  onRestartToUpdate?: () => void;
}) {
  const { data, isError } = useAppInfo();
  const statuses = useUiStore((s) => s.statuses);
  const running = Object.values(statuses).filter(({ state }) => state === 'working').length;
  const waiting = Object.values(statuses).filter(({ state }) => state === 'blocked').length;
  const connected = data?.hc_connected;
  const label = isError ? 'hc status unavailable'
    : !data ? 'Checking hc…'
    : connected ? 'hc connected'
    : data.hc_path ? 'hc not connected'
    : 'hc not installed';

  return (
    <footer aria-label="App status" className="shrink-0 text-xs text-foreground">
      <div className="flex h-9 items-center justify-between gap-3 px-4">
        <div className="flex shrink-0 items-center gap-4">
          <Tooltip side="top" align="start" content={
            <span className="flex flex-col gap-0.5">
              <span className="font-semibold">{label}</span>
              {data?.hc_version && <span>Version {data.hc_version.replace(/^hc\s+/, '')}</span>}
              {data?.hc_path && <span className="break-all">{data.hc_path}</span>}
            </span>
          }>
            {/* The dot says the state; the words are in the tooltip and for screen readers. */}
            <span tabIndex={0} aria-live="polite"
              className="inline-flex items-center gap-1.5 rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <span aria-hidden="true" className={cn('size-2.5 rounded-full border-[1.5px] border-edge',
                isError || (data && !connected) ? 'bg-failed' : connected ? 'bg-success' : 'bg-st-idle')} />
              <span aria-hidden="true">hc</span>
              <span className="sr-only">{label}</span>
            </span>
          </Tooltip>
          {connected && !isError && running > 0 && <SessionCount status="working" count={running} text={`${running} running`} />}
          {connected && !isError && waiting > 0 && <SessionCount status="blocked" count={waiting} text={`${waiting} waiting`} />}
          {data && !data.node_path && (
            <Tooltip content="Node.js not found — agents cannot run">
              <AlertTriangle className="size-3.5 text-destructive" aria-label="Node.js not found" />
            </Tooltip>
          )}
        </div>
        <div className="flex min-w-0 items-center gap-1">
          <ResourceUsage />
          {divider}
          <AccountUsage />
          <Tooltip side="top" content="Terminal">
            <Button variant="muted" size="icon-sm" className="shrink-0 hover:bg-background/60" aria-label="Terminal" onClick={() => openInRex(folder)}>
              <SquareTerminal aria-hidden="true" />
            </Button>
          </Tooltip>
          {divider}
          <span className="shrink-0 tabular-nums text-muted-foreground">v{version}</span>
          {updateVersion && (
            <Tooltip content={`Herdsman v${updateVersion} is ready to install`}>
              <Button variant="ghost" size="xs" className="shrink-0 hover:bg-background/60" disabled={restarting} onClick={onRestartToUpdate}>
                {restarting ? 'Restarting…' : 'Restart to Update'}
              </Button>
            </Tooltip>
          )}
        </div>
      </div>
    </footer>
  );
}
