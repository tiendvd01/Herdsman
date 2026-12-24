import { AlertTriangle, SquareTerminal } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Tooltip } from '@/components/ui/tooltip';
import { openInRex } from '@/lib/actions';
import { useAppInfo } from '@/lib/queries';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/useUiStore';
import { AccountUsage } from './AccountUsage';
import { version } from '../../../src-tauri/tauri.conf.json';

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
        <div className="flex items-center gap-4">
          <span aria-live="polite" className="inline-flex items-center gap-2">
            <span aria-hidden="true" className={cn('size-2 rounded-full',
              isError || (data && !connected) ? 'bg-failed border-[1.5px] border-edge' : connected ? 'bg-foreground' : 'bg-st-idle')} />
            {label}
          </span>
          {connected && !isError && running > 0 && <span>{running} running</span>}
          {connected && !isError && waiting > 0 && <span>{waiting} waiting</span>}
          {data && !data.node_path && (
            <Tooltip content="Node.js not found — agents cannot run">
              <AlertTriangle className="size-3.5 text-destructive" aria-label="Node.js not found" />
            </Tooltip>
          )}
        </div>
        <div className="flex items-center gap-1">
          <span className="tabular-nums">v{version}</span>
          {updateVersion && (
            <Tooltip content={`Herdsman v${updateVersion} is ready to install`}>
              <Button variant="ghost" size="xs" className="hover:bg-background/60" disabled={restarting} onClick={onRestartToUpdate}>
                {restarting ? 'Restarting…' : 'Restart to Update'}
              </Button>
            </Tooltip>
          )}
          <AccountUsage />
          <Button variant="ghost" size="xs" className="hover:bg-background/60" onClick={() => openInRex(folder)}>
            <SquareTerminal data-icon="inline-start" aria-hidden="true" />
            Terminal
          </Button>
        </div>
      </div>
    </footer>
  );
}
