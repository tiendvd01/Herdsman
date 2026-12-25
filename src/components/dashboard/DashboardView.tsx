// Dashboard: the limits of each provider and the tokens the agents used in a period.
import { useMemo, useState } from 'react';
import { isTauri } from '@tauri-apps/api/core';
import { useQueries, useQuery } from '@tanstack/react-query';
import { ModuleHeader } from '@/components/layout/ModuleHeader';
import { usageQuery } from '@/components/layout/AccountUsage';
import { Chart } from '@/components/conversation/Chart';
import { Empty, EmptyDescription, EmptyHeader } from '@/components/ui/empty';
import { EngineIcon } from '@/components/ui/engine-icon';
import { NativeSelect } from '@/components/ui/input';
import { Meter } from '@/components/ui/meter';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Tooltip } from '@/components/ui/tooltip';
import { api } from '@/lib/api';
import type { Engine, Provider } from '@/lib/types';
import { limitView } from '@/lib/usageFormat';
import { bucketStarts, summarizeUsage, USAGE_PERIODS, type UsagePeriod, type UsageSummary } from '@/lib/usageSummary';
import { isOn, useProviderStore } from '@/stores/useProviderStore';
import { useSessionStore } from '@/stores/useSessionStore';
import { useUiStore } from '@/stores/useUiStore';
import { cn } from '@/lib/utils';

const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
const exact = new Intl.NumberFormat('en');
const percent = (share: number) => `${Math.round(share * 100)}%`;
const HOUR_LABEL = new Intl.DateTimeFormat('en', { weekday: 'short', hour: 'numeric' });
const DAY_LABEL = new Intl.DateTimeFormat('en', { weekday: 'short', month: 'short', day: 'numeric' });
const SEGMENTED = 'inline-flex gap-0.5 rounded-md border-[1.5px] border-edge bg-code p-0.5';
const SEGMENT = 'flex h-7 items-center px-3 text-xs font-medium text-foreground hover:bg-accent aria-checked:font-semibold';

/** A compact number for the eye, the exact one for the pointer and for screen readers. */
function Count({ value }: { value: number }) {
  return (
    <Tooltip content={exact.format(value)} side="top">
      <span className="tabular-nums">
        <span aria-hidden="true">{compact.format(value)}</span>
        <span className="sr-only">{exact.format(value)}</span>
      </span>
    </Tooltip>
  );
}

export function DashboardView() {
  const { period, provider } = useUiStore((s) => s.dashboard);
  const setDashboard = useUiStore((s) => s.setDashboard);
  const providers = useProviderStore((s) => s.providers);
  const report = useQuery({
    queryKey: ['usage-report', period],
    queryFn: () => api.usageReport(bucketStarts(period, Date.now())[0]),
    refetchInterval: 30_000,
  });
  const rows = report.data;
  const summary = useMemo(() => rows && summarizeUsage(rows, { period, provider, now: report.dataUpdatedAt }), [rows, period, provider, report.dataUpdatedAt]);
  const nameOf = (id: string) => providers.find((p) => p.id === id)?.name ?? id;
  const choices = useMemo(() => {
    const used = new Set(rows?.map((row) => row.provider_id));
    const known = providers.filter((p) => isOn(p) || used.has(p.id) || p.id === provider).map((p) => p.id);
    return [...known, ...[...used].filter((id) => !known.includes(id))];
  }, [providers, rows, provider]);

  return (
    <section aria-labelledby="dashboard-title" className="flex min-h-0 min-w-0 flex-1 flex-col">
      <ModuleHeader id="dashboard-title" title="Dashboard" />
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border bg-code px-4 py-2">
        <RadioGroup orientation="horizontal" value={period} onValueChange={(value) => setDashboard({ period: value as UsagePeriod })} aria-label="Period" className={SEGMENTED}>
          {USAGE_PERIODS.map(({ id, label }) => <RadioGroupItem key={id} value={id} className={SEGMENT}>{label}</RadioGroupItem>)}
        </RadioGroup>
        <NativeSelect aria-label="Provider" className="h-8 w-auto max-w-full text-xs font-medium" value={provider ?? ''}
          onChange={(event) => setDashboard({ provider: event.target.value || null })}>
          <option value="">All providers</option>
          {choices.map((id) => <option key={id} value={id}>{nameOf(id)}</option>)}
        </NativeSelect>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4">
        <div className="mx-auto flex max-w-[1320px] flex-col gap-6">
          <Limits providers={providers.filter((p) => isOn(p) && p.usage && (!provider || p.id === provider))} />
          {report.isError && <p role="alert" className="text-sm text-st-error">Could not read the usage: {String((report.error as { message?: string })?.message ?? report.error)}</p>}
          {summary && (summary.totals.sessions === 0
            ? (
              <Empty className="py-8">
                <EmptyHeader>
                  <p className="text-sm font-semibold">No turn ended in this period.</p>
                  <EmptyDescription>Tokens count from the turns that end after this update of Herdsman.</EmptyDescription>
                </EmptyHeader>
              </Empty>
            )
            : <Usage summary={summary} period={period} nameOf={nameOf} order={providers.map(({ id }) => id)} />)}
        </div>
      </div>
    </section>
  );
}

function Limits({ providers }: { providers: Provider[] }) {
  const desktop = isTauri();
  const usage = useQueries({ queries: providers.map(({ id }) => ({ ...usageQuery(id), enabled: desktop })) });
  const limits = useSessionStore((s) => s.limits);
  if (!providers.length) return null;
  const now = Date.now();
  return (
    <section aria-labelledby="dashboard-limits" className="flex flex-col gap-2">
      <h2 id="dashboard-limits" className="text-sm font-semibold">Limits</h2>
      <div className="grid items-start gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {providers.map(({ id, engine, name }, index) => {
          const unavailable = desktop && (usage[index].isError || usage[index].data === null);
          const snapshot = unavailable ? undefined : limits[id];
          const windows = [
            { label: 'Session (5h)', view: limitView(snapshot?.five_hour, snapshot?.five_hour?.ts ?? now, now) },
            { label: 'Week', view: limitView(snapshot?.seven_day, snapshot?.seven_day?.ts ?? now, now) },
          ];
          return (
            <div key={id} role="group" aria-label={`${name} limits`} className="flex flex-col gap-3 rounded-lg border-[1.5px] border-edge p-3 text-sm">
              <div className="flex items-center gap-2 font-medium"><EngineIcon engine={engine} provider={id} tooltip={false} />{name}</div>
              {windows.every(({ view }) => !view) && <span className="text-muted-foreground">Usage data of {name} unavailable.</span>}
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
    </section>
  );
}

const TYPES = [
  { key: 'input', label: 'Uncached input', fill: 'bg-chart-1' },
  { key: 'cacheRead', label: 'Cache reads', fill: 'bg-chart-2' },
  { key: 'cacheWrite', label: 'Cache writes', fill: 'bg-chart-3' },
  { key: 'output', label: 'Output', fill: 'bg-chart-4' },
] as const;

function Usage({ summary, period, nameOf, order }: { summary: UsageSummary; period: UsagePeriod; nameOf: (id: string) => string; order: string[] }) {
  const { totals } = summary;
  const [by, setBy] = useState<'model' | 'project'>('model');
  const label = USAGE_PERIODS.find(({ id }) => id === period)!.label.toLowerCase();
  return (
    <>
      <div className="flex flex-col gap-1">
        <p className="text-sm text-muted-foreground">Tokens processed, {period === '24h' ? label : `past ${label}`}</p>
        <p className="font-display text-3xl font-extrabold"><Count value={totals.processed} /></p>
        <p className="text-sm text-muted-foreground">{totals.sessions === 1 ? '1 session' : `${totals.sessions} sessions`}</p>
      </div>

      <Chart code={JSON.stringify(chartSpec(summary, label, nameOf, order))} />

      <section aria-labelledby="dashboard-totals" className="flex flex-col gap-3">
        <h2 id="dashboard-totals" className="text-sm font-semibold">Totals</h2>
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {[
            { label: 'Tokens processed', value: <Count value={totals.processed} /> },
            ...TYPES.map(({ key, label }) => ({ label, value: <Count value={totals[key]} /> })),
            { label: 'Cache hit rate', value: totals.cacheHitRate == null ? '—' : percent(totals.cacheHitRate) },
          ].map(({ label, value }) => (
            <div key={label} className="flex flex-col gap-1 rounded-lg border-[1.5px] border-edge p-3">
              <dt className="text-xs text-muted-foreground">{label}</dt>
              <dd className="text-lg font-semibold tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
        <div className="flex flex-col gap-2">
          <h3 className="text-xs font-medium text-muted-foreground">Tokens by type</h3>
          <div aria-hidden="true" className="flex h-3 overflow-hidden rounded-full border border-edge bg-code">
            {TYPES.map(({ key, fill }) => totals[key] > 0 && <span key={key} className={fill} style={{ width: `${(totals[key] / totals.processed) * 100}%` }} />)}
          </div>
          <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
            {TYPES.map(({ key, label, fill }) => (
              <li key={key} className="flex items-center gap-1.5">
                <span aria-hidden="true" className={cn('size-2 rounded-full', fill)} />
                {label} <span className="tabular-nums text-muted-foreground">{percent(totals[key] / totals.processed)}</span>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section aria-labelledby="dashboard-breakdown" className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <h2 id="dashboard-breakdown" className="text-sm font-semibold">Breakdown</h2>
          <RadioGroup orientation="horizontal" value={by} onValueChange={(value) => setBy(value as typeof by)} aria-label="Breakdown by" className={SEGMENTED}>
            <RadioGroupItem value="model" className={SEGMENT}>Model</RadioGroupItem>
            <RadioGroupItem value="project" className={SEGMENT}>Project</RadioGroupItem>
          </RadioGroup>
        </div>
        <table className="w-full text-sm">
          <thead className="text-xs text-muted-foreground">
            <tr className="border-b border-border">
              <th scope="col" className="py-2 text-left font-medium">{by === 'model' ? 'Model' : 'Project'}</th>
              <th scope="col" className="w-28 py-2 text-right font-medium">Tokens</th>
              <th scope="col" className="w-28 py-2 text-right font-medium">Share</th>
              <th scope="col" className="w-28 py-2 text-right font-medium">Sessions</th>
            </tr>
          </thead>
          <tbody>
            {(by === 'model' ? summary.byModel : summary.byProject).map((item) => (
              <tr key={'model' in item ? `${item.providerId}\0${item.model}` : item.projectId} className="border-b border-border last:border-0">
                <td className="py-2">
                  {'model' in item
                    ? (
                      <span className="flex min-w-0 items-center gap-2">
                        <EngineIcon engine={item.engine as Engine} provider={item.providerId} />
                        <span className="truncate">{item.model}</span>
                        <span className="shrink-0 text-xs text-muted-foreground">{nameOf(item.providerId)}</span>
                      </span>
                    )
                    : (
                      <span>{item.name}{item.removed && <span className="text-muted-foreground"> (removed)</span>}</span>
                    )}
                </td>
                <td className="py-2 text-right"><Count value={item.processed} /></td>
                <td className="py-2 text-right tabular-nums">{percent(item.share)}</td>
                <td className="py-2 text-right tabular-nums">{item.sessions}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </>
  );
}

/** A Vega-Lite bar per hour or day, stacked by provider; the tooltip of a bar lists every provider in it. */
export function chartSpec({ buckets, hourly, totals, busiest, providers: used }: UsageSummary, label: string, nameOf: (id: string) => string, order: string[]) {
  const when = (start: number) => (hourly ? HOUR_LABEL : DAY_LABEL).format(start);
  const unit = hourly ? 'hour' : 'day';
  // Colours go by the whole provider list, so a provider keeps its colour in a period where another has no tokens.
  const all = [...order, ...used.filter((id) => !order.includes(id))];
  const providers = all.filter((id) => used.includes(id));
  const names = providers.map(nameOf);
  const values = buckets.flatMap(({ start, total, byProvider }) => {
    const each = Object.fromEntries(providers.map((id, i) => [`p${i}`, byProvider[id] ?? 0]));
    return providers.filter((id) => byProvider[id]).map((id) => ({ start, when: when(start), provider: nameOf(id), tokens: byProvider[id], total, ...each,
      label: `${when(start)}, ${nameOf(id)}: ${exact.format(byProvider[id])} tokens` }));
  });
  return {
    description: `Tokens processed per ${unit} by provider, ${label}: ${exact.format(totals.processed)} in total`
      + (busiest ? `; the busiest ${unit} was ${when(busiest.start)} with ${exact.format(busiest.total)}.` : '.'),
    height: 200,
    data: { values },
    mark: { type: 'bar', cornerRadiusTopLeft: 0, cornerRadiusTopRight: 0 },
    encoding: {
      x: {
        field: 'start', type: 'ordinal', title: null, scale: { domain: buckets.map(({ start }) => start) },
        axis: { labelExpr: `timeFormat(datum.value, '${hourly ? '%H:%M' : '%b %-d'}')`, labelOverlap: 'parity', aria: false },
      },
      y: { field: 'tokens', type: 'quantitative', stack: 'zero', title: null, axis: { format: '~s' } },
      color: { field: 'provider', type: 'nominal', title: null, scale: { domain: all.map(nameOf) }, legend: { orient: 'top', values: names } },
      description: { field: 'label' },
      tooltip: [
        { field: 'when', title: hourly ? 'Hour' : 'Day' },
        ...names.map((name, i) => ({ field: `p${i}`, title: name, format: ',' })),
        ...(names.length > 1 ? [{ field: 'total', title: 'Total', format: ',' }] : []),
      ],
    },
  };
}
