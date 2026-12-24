import { useEffect, useState } from 'react';
import { isTauri } from '@tauri-apps/api/core';
import { queryOptions, useQueries, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { EngineIcon, ENGINE_LABEL } from '@/components/ui/engine-icon';
import { Tooltip } from '@/components/ui/tooltip';
import { limitView, type UsageLevel } from '@/lib/usageFormat';
import { useSessionStore } from '@/stores/useSessionStore';
import { api } from '@/lib/api';
import type { UsageProvider } from '@/lib/types';

const engines = ['claude', 'codex'] as const;
const usageQuery = (engine: UsageProvider) => queryOptions({
  queryKey: ['account-usage', engine],
  queryFn: async () => {
    const snapshot = await api.accountUsage(engine);
    if (snapshot) useSessionStore.getState().applyLimits(engine, snapshot);
    return snapshot ?? null;
  },
  staleTime: 5_000,
  refetchInterval: 30_000,
  retry: false,
});

const fill: Record<UsageLevel, string> = {
  normal: 'bg-foreground',
  warn: 'border-r border-edge bg-attention',
  danger: 'border-r border-edge bg-failed',
};

export function AccountUsage() {
  const client = useQueryClient();
  const desktop = isTauri();
  const usage = useQueries({
    queries: engines.map((engine) => ({ ...usageQuery(engine), enabled: desktop })),
  });
  useEffect(() => {
    if (!desktop) return;
    const refresh = () => {
      for (const engine of engines) void client.fetchQuery(usageQuery(engine)).catch(() => {});
    };
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [client, desktop]);
  const limits = useSessionStore((s) => s.limits);
  const [, refreshClock] = useState(0);
  useEffect(() => {
    if (!limits.claude && !limits.codex) return;
    const timer = window.setInterval(() => refreshClock((tick) => tick + 1), 60_000);
    return () => window.clearInterval(timer);
  }, [limits]);
  const now = Date.now();
  const providers = engines.map((engine, index) => {
    const unavailable = desktop && (usage[index].isError || usage[index].data === null);
    const snapshot = unavailable ? undefined : limits[engine];
    const session = limitView(snapshot?.five_hour, snapshot?.five_hour?.ts ?? now, now);
    const week = limitView(snapshot?.seven_day, snapshot?.seven_day?.ts ?? now, now);
    const windows = [
      { label: 'Session (5h)', view: session },
      { label: 'Week', view: week },
    ];
    const summary = (session?.pct ?? -1) > (week?.pct ?? -1) ? `${session?.text} 5h` : `${week?.text ?? '—'} 7d`;
    return { engine, windows, summary };
  });

  return providers.map(({ engine, windows, summary }) => {
    const name = ENGINE_LABEL[engine];
    return (
      <Tooltip key={engine} side="top" align="end"
        onOpenChange={(open) => {
          if (open && desktop) void client.fetchQuery(usageQuery(engine)).catch(() => {});
        }}
        contentClassName="w-64 rounded-lg border-[1.5px] border-edge bg-popover p-3 text-sm text-popover-foreground shadow-sm"
        content={
          <div className="flex flex-col gap-3">
            <div className="flex items-center gap-2 font-medium"><EngineIcon engine={engine} tooltip={false} />{name}</div>
            {windows.every(({ view }) => !view) && <span>Usage data unavailable.</span>}
            {windows.map(({ label, view }) => view && (
              <div key={label} className="flex flex-col gap-1">
                <div className="flex items-baseline justify-between gap-2">
                  <span>{label}</span>
                  <span className="tabular-nums text-muted-foreground">{view.text}</span>
                </div>
                <div aria-hidden="true" className="h-2 overflow-hidden rounded-full border border-edge bg-code">
                  <div className={`h-full ${fill[view.level]}`}
                    style={{ width: view.text === '—' ? '0%' : view.text.replace('~', '') }} />
                </div>
                {view.resetText && <span className="text-xs text-muted-foreground">Resets in {view.resetText}</span>}
              </div>
            ))}
          </div>
        }>
        <Button variant="ghost" size="xs" className="font-normal hover:bg-background/60" aria-label={`${name} usage ${summary}`}>
          <EngineIcon engine={engine} tooltip={false} />
          <span className="tabular-nums">{summary}</span>
        </Button>
      </Tooltip>
    );
  });
}
