import { useCallback, useEffect, useMemo, useState } from 'react';
import { isTauri } from '@tauri-apps/api/core';
import { queryOptions, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { Gauge } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { EngineIcon } from '@/components/ui/engine-icon';
import { Meter } from '@/components/ui/meter';
import { Tooltip } from '@/components/ui/tooltip';
import { limitView } from '@/lib/usageFormat';
import type { Provider } from '@/lib/types';
import { isOn, useProviderStore } from '@/stores/useProviderStore';
import { useSessionStore } from '@/stores/useSessionStore';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';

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

/** The limits of one account as `AccountUsage` keeps them in the store. It asks for nothing itself. */
export function useAccountLimits(provider: string) {
  const { isError, data } = useQuery({ ...usageQuery(provider), enabled: false });
  const limits = useSessionStore((s) => s.limits[provider]);
  const [, refreshClock] = useState(0);
  useEffect(() => {
    if (!limits) return;
    const timer = window.setInterval(() => refreshClock((tick) => tick + 1), 60_000);
    return () => window.clearInterval(timer);
  }, [limits]);
  const now = Date.now();
  const snapshot = isError || data === null ? undefined : limits;
  return {
    fiveHour: limitView(snapshot?.five_hour, snapshot?.five_hour?.ts ?? now, now),
    week: limitView(snapshot?.seven_day, snapshot?.seven_day?.ts ?? now, now),
  };
}

function AccountLimits({ provider: { id, engine, name } }: { provider: Provider }) {
  const { fiveHour, week } = useAccountLimits(id);
  const windows = [{ label: t('Session (5h)'), view: fiveHour }, { label: t('Week'), view: week }];
  return (
    <div className="flex flex-col shrink-0 gap-3 py-3 first:pt-0 last:pb-0">
      <div className="flex items-center gap-2 font-medium"><EngineIcon engine={engine} provider={id} tooltip={false} />{name}</div>
      {windows.every(({ view }) => !view) && <span>{t('Usage data unavailable.')}</span>}
      {windows.map(({ label, view }) => view && (
        <div key={label} className="flex flex-col gap-1">
          <div className="flex items-baseline justify-between gap-2">
            <span>{label}</span>
            <span className="tabular-nums text-muted-foreground">{view.text}</span>
          </div>
          <Meter pct={view.pct ?? 0} />
          {view.resetText && <span className="text-xs text-muted-foreground">{t('Resets in {resetText}', { resetText: view.resetText })}</span>}
        </div>
      ))}
    </div>
  );
}

/** One button; hovering shows the limits of each account that is on and whose usage may be read. */
export function AccountUsage() {
  const client = useQueryClient();
  const desktop = isTauri();
  const all = useProviderStore((s) => s.providers);
  const providers = useMemo(() => all.filter((provider) => isOn(provider) && provider.usage), [all]);
  useQueries({
    queries: providers.map(({ id }) => ({ ...usageQuery(id), enabled: desktop })),
  });
  const refresh = useCallback(() => {
    if (desktop) for (const { id } of providers) void client.fetchQuery(usageQuery(id)).catch(() => {});
  }, [client, desktop, providers]);
  useEffect(() => {
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [refresh]);
  if (!providers.length) return null;

  return (
    <Tooltip side="top" align="end" onOpenChange={(open) => { if (open) refresh(); }}
      contentClassName="w-64 rounded-2xl p-0 text-sm"
      content={
        <div className="flex max-h-(--popup-height) flex-col divide-y divide-border overflow-y-auto p-4">
          {providers.map((provider) => <AccountLimits key={provider.id} provider={provider} />)}
        </div>
      }>
      <Button variant="muted" size="icon-sm" className="shrink-0" aria-label={t('Usage')}><Gauge aria-hidden="true" /></Button>
    </Tooltip>
  );
}
