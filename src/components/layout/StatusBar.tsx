import { AlertTriangle, SquareTerminal } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { StatusDot } from '@/components/ui/status-dot';
import { Tooltip } from '@/components/ui/tooltip';
import { openInRex } from '@/lib/actions';
import { useAppInfo, useSessionList, useSideChats } from '@/lib/queries';
import { cn } from '@/lib/utils';
import { isWaiting, useUiStore } from '@/stores/useUiStore';
import { useUpdateStore } from '@/stores/useUpdateStore';
import { AccountUsage } from './AccountUsage';
import { ResourceUsage } from './ResourceUsage';
import { UpdateButton } from './UpdateButton';
import { version } from '../../../src-tauri/tauri.conf.json';
import { t } from '@/lib/i18n';

const divider = <span aria-hidden="true" className="mx-1 h-3.5 w-px shrink-0 bg-border first:hidden" />;

/** The robot of the state and how many sessions have it; the words are in the tooltip and for screen readers. */
function SessionCount({ status, count, text }: { status: 'working' | 'waiting' | 'blocked'; count: number; text: string }) {
  return (
    <Tooltip side="top" content={text}>
      <span className="inline-flex items-center gap-1.5 tabular-nums appear">
        <StatusDot status={status} label="" />
        <span aria-hidden="true">{count}</span>
        <span className="sr-only">{text}</span>
      </span>
    </Tooltip>
  );
}

export function StatusBar({ folder }: { folder: Parameters<typeof openInRex>[0] }) {
  const { update, step } = useUpdateStore();
  const { data, isError } = useAppInfo();
  const statuses = useUiStore((s) => s.statuses);
  const { data: sessions = [] } = useSessionList();
  const { data: sideChats = [] } = useSideChats();
  const inBackground = [...sessions, ...sideChats].filter((session) => statuses[session.id] && isWaiting(session, statuses[session.id])).length;
  const running = Object.values(statuses).filter(({ state }) => state === 'working').length - inBackground;
  const waiting = Object.values(statuses).filter(({ state }) => state === 'blocked').length;
  const connected = data?.hc_connected;
  const label = isError ? t('hc status unavailable')
    : !data ? t('Checking hc…')
    : connected ? t('hc connected')
    : data.hc_path ? t('hc not connected')
    : t('hc not installed');

  return (
    <footer aria-label={t('App status')} className="shrink-0 text-xs text-foreground">
      <div className="flex h-9 items-center justify-between gap-3 px-4">
        <div className="flex shrink-0 items-center gap-4">
          <Tooltip side="top" align="start" content={
            <span className="flex flex-col gap-0.5">
              <span className="font-semibold">{label}</span>
              {data?.hc_version && <span>{t('Version {replace}', { replace: data.hc_version.replace(/^hc\s+/, '') })}</span>}
              {data?.hc_path && <span className="break-all">{data.hc_path}</span>}
            </span>
          }>
            {/* The dot says the state; the words are in the tooltip and for screen readers. */}
            <span tabIndex={0} aria-live="polite"
              className="inline-flex items-center gap-1.5 rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <span aria-hidden="true" className={cn('size-2 rounded-full transition-colors motion-reduce:transition-none',
                isError || (data && !connected) ? 'bg-failed' : connected ? 'bg-success' : 'bg-st-idle')} />
              <span aria-hidden="true">hc</span>
              <span className="sr-only">{label}</span>
            </span>
          </Tooltip>
          {connected && !isError && running > 0 && <SessionCount status="working" count={running} text={t('{running} running', { running })} />}
          {connected && !isError && inBackground > 0 && <SessionCount status="waiting" count={inBackground} text={t('{inBackground} waiting for a background task', { inBackground })} />}
          {connected && !isError && waiting > 0 && <SessionCount status="blocked" count={waiting} text={t('{waiting} waiting for you', { waiting })} />}
          {data && !data.node_path && (
            <Tooltip content={t('Node.js not found — agents cannot run')}>
              <AlertTriangle className="size-3.5 text-destructive" aria-label={t('Node.js not found')} />
            </Tooltip>
          )}
        </div>
        <div className="flex min-w-0 items-center gap-1">
          <ResourceUsage />
          {divider}
          <AccountUsage />
          <Tooltip side="top" content={t('Terminal')}>
            <Button variant="muted" size="icon-sm" className="shrink-0" aria-label={t('Terminal')} onClick={() => openInRex(folder)}>
              <SquareTerminal aria-hidden="true" />
            </Button>
          </Tooltip>
          {divider}
          <span className="shrink-0 tabular-nums text-muted-foreground">v{version}</span>
          {update && (
            <Tooltip content={step === 'ready' ? t('Herdsman v{version} is ready to install.', { version: update.version }) : t('Herdsman v{version} is available.', { version: update.version })}>
              <UpdateButton variant="ghost" size="xs" className="shrink-0" />
            </Tooltip>
          )}
        </div>
      </div>
    </footer>
  );
}
