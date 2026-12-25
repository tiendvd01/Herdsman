import { useCallback, useEffect, useMemo, useState } from 'react';
import { isTauri } from '@tauri-apps/api/core';
import { queryOptions, useQueries, useQueryClient } from '@tanstack/react-query';
import { Gauge } from 'lucide-react';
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

/** One button; hovering shows the limits of each account that is on and whose usage may be read. */
export function AccountUsage() {
  const client = useQueryClient();
  const desktop = isTauri();
  const all = useProviderStore((s) => s.providers);
  const providers = useMemo(() => all.filter((provider) => isOn(provider) && provider.usage), [all]);
  const usage = useQueries({
    queries: providers.map(({ id }) => ({ ...usageQuery(id), enabled: desktop })),
  });
  const refresh = useCallback(() => {
    if (desktop) for (const { id } of providers) void client.fetchQuery(usageQuery(id)).catch(() => {});
  }, [client, desktop, providers]);
  useEffect(() => {
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [refresh]);
  const limits = useSessionStore((s) => s.limits);
  const [, refreshClock] = useState(0);
  useEffect(() => {
    if (!providers.some(({ id }) => limits[id])) return;
    const timer = window.setInterval(() => refreshClock((tick) => tick + 1), 60_000);
    return () => window.clearInterval(timer);
  }, [limits, providers]);
  if (!providers.length) return null;
  const now = Date.now();

  return (
    <Tooltip side="top" align="end" onOpenChange={(open) => { if (open) refresh(); }}
      contentClassName="max-h-(--radix-tooltip-content-available-height) w-64 overflow-y-auto rounded-lg border-[1.5px] border-edge bg-popover p-3 text-sm text-popover-foreground shadow-sm"
      content={
        <div className="flex flex-col divide-y divide-border">
          {providers.map(({ id, engine, name }, index) => {
            const unavailable = desktop && (usage[index].isError || usage[index].data === null);
            const snapshot = unavailable ? undefined : limits[id];
            const windows = [
              { label: 'Session (5h)', view: limitView(snapshot?.five_hour, snapshot?.five_hour?.ts ?? now, now) },
              { label: 'Week', view: limitView(snapshot?.seven_day, snapshot?.seven_day?.ts ?? now, now) },
            ];
            return (
              <div key={id} className="flex flex-col gap-3 py-3 first:pt-0 last:pb-0">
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
            );
          })}
        </div>
      }>
      <Button variant="muted" size="icon-sm" className="shrink-0 hover:bg-background/60" aria-label="Usage"><Gauge aria-hidden="true" /></Button>
    </Tooltip>
  );
}
