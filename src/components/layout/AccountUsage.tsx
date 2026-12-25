import { useEffect, useMemo, useState } from 'react';
import { isTauri } from '@tauri-apps/api/core';
import { queryOptions, useQueries, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { EngineIcon } from '@/components/ui/engine-icon';
import { Meter } from '@/components/ui/meter';
import { Tooltip } from '@/components/ui/tooltip';
import { limitView } from '@/lib/usageFormat';
import { isOn, useProviderStore } from '@/stores/useProviderStore';
import { useSessionStore } from '@/stores/useSessionStore';
import { api } from '@/lib/api';

export const usageQuery = (provider: string) => queryOptions({
  queryKey: ['account-usage', provider],
  queryFn: async () => {
    const snapshot = await api.accountUsage(provider);
    if (snapshot) useSessionStore.getState().applyLimits(provider, snapshot);
    return snapshot ?? null;
  },
  staleTime: 5_000,
  refetchInterval: 30_000,
  retry: false,
});

export function AccountUsage() {
  const client = useQueryClient();
  const desktop = isTauri();
  const all = useProviderStore((s) => s.providers);
  const providers = useMemo(() => all.filter((provider) => isOn(provider) && provider.usage), [all]);
  const usage = useQueries({
    queries: providers.map(({ id }) => ({ ...usageQuery(id), enabled: desktop })),
  });
  useEffect(() => {
    if (!desktop) return;
    const refresh = () => {
      for (const { id } of providers) void client.fetchQuery(usageQuery(id)).catch(() => {});
    };
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [client, desktop, providers]);
  const limits = useSessionStore((s) => s.limits);
  const [, refreshClock] = useState(0);
  useEffect(() => {
    if (!providers.some(({ id }) => limits[id])) return;
    const timer = window.setInterval(() => refreshClock((tick) => tick + 1), 60_000);
    return () => window.clearInterval(timer);
  }, [limits, providers]);
  const now = Date.now();

  return providers.map(({ id, engine, name }, index) => {
    const unavailable = desktop && (usage[index].isError || usage[index].data === null);
    const snapshot = unavailable ? undefined : limits[id];
    const session = limitView(snapshot?.five_hour, snapshot?.five_hour?.ts ?? now, now);
    const week = limitView(snapshot?.seven_day, snapshot?.seven_day?.ts ?? now, now);
    const windows = [
      { label: 'Session (5h)', view: session },
      { label: 'Week', view: week },
    ];
    const summary = (session?.pct ?? -1) > (week?.pct ?? -1) ? `${session?.text} 5h` : `${week?.text ?? '—'} 7d`;
    return (
      <Tooltip key={id} side="top" align="end"
        onOpenChange={(open) => {
          if (open && desktop) void client.fetchQuery(usageQuery(id)).catch(() => {});
        }}
        contentClassName="w-64 rounded-lg border-[1.5px] border-edge bg-popover p-3 text-sm text-popover-foreground shadow-sm"
        content={
          <div className="flex flex-col gap-3">
            <div className="flex items-center gap-2 font-medium"><EngineIcon engine={engine} provider={id} tooltip={false} />{name}</div>
            {windows.every(({ view }) => !view) && <span>Usage data unavailable.</span>}
            {windows.map(({ label, view }) => view && (
              <div key={label} className="flex flex-col gap-1">
                <div className="flex items-baseline justify-between gap-2">
                  <span>{label}</span>
                  <span className="tabular-nums text-muted-foreground">{view.text}</span>
                </div>
                <Meter pct={view.pct ?? 0} />
                {view.resetText && <span className="text-xs text-muted-foreground">Resets in {view.resetText}</span>}
              </div>
            ))}
          </div>
        }>
        <Button variant="ghost" size="xs" className="font-normal hover:bg-background/60" aria-label={`${name} usage ${summary}`}>
          <EngineIcon engine={engine} provider={id} tooltip={false} />
          <span className="tabular-nums">{summary}</span>
        </Button>
      </Tooltip>
    );
  });
}
