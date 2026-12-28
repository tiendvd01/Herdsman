// Dashboard: the limits of each provider and the tokens the agents used in a period.
import { useMemo, type ReactNode } from 'react';
import { isTauri } from '@tauri-apps/api/core';
import { useQueries, useQuery } from '@tanstack/react-query';
import { FolderX } from 'lucide-react';
import { ModuleHeader } from '@/components/layout/ModuleHeader';
import { usageQuery } from '@/components/layout/AccountUsage';
import { Chart } from '@/components/conversation/Chart';
import { ProjectIcon } from '@/components/project/ProjectsView';
import { Empty, EmptyDescription, EmptyHeader } from '@/components/ui/empty';
import { EngineIcon } from '@/components/ui/engine-icon';
import { NativeSelect } from '@/components/ui/input';
import { Meter } from '@/components/ui/meter';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Tooltip } from '@/components/ui/tooltip';
import { TruncatedText } from '@/components/ui/truncated-text';
import { api } from '@/lib/api';
import { savedProjectsQuery } from '@/lib/queries';
import type { Engine, Provider } from '@/lib/types';
import { limitView } from '@/lib/usageFormat';
import { bucketStarts, providerColors, summarizeUsage, USAGE_PERIODS, type UsagePeriod, type UsageSummary } from '@/lib/usageSummary';
import { SERIES } from '@/theme/roles';
import { isOn, useProviderStore } from '@/stores/useProviderStore';
import { useSessionStore } from '@/stores/useSessionStore';
import { useUiStore } from '@/stores/useUiStore';
import { cn } from '@/lib/utils';
import { language, t } from '@/lib/i18n';

const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
const exact = new Intl.NumberFormat('en');
const percent = (share: number) => `${Math.round(share * 100)}%`;
const SEGMENTED = 'inline-flex gap-0.5 rounded-full bg-surface p-0.5';
const SEGMENT = 'flex h-7 items-center px-3 text-xs font-medium text-foreground hover:bg-accent aria-checked:font-semibold';
const CARD = 'flex min-w-0 flex-col gap-3 rounded-2xl bg-card p-4';
const CARD_TITLE = 'text-sm font-semibold';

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

  const { data: projects } = useQuery(savedProjectsQuery);
  const colors = useMemo(() => providerColors(providers, summary?.providers), [providers, summary]);
  const used = !!summary?.totals.sessions;

  return (
    <section aria-labelledby="dashboard-title" className="flex min-h-0 min-w-0 flex-1 flex-col">
      <ModuleHeader id="dashboard-title" title={t('Dashboard')} />
      <div className="flex shrink-0 flex-wrap items-center gap-2 px-4 pb-2">
        <RadioGroup orientation="horizontal" value={period} onValueChange={(value) => setDashboard({ period: value as UsagePeriod })} aria-label={t('Period')} className={SEGMENTED}>
          {USAGE_PERIODS.map(({ id, label }) => <RadioGroupItem key={id} value={id} className={SEGMENT}>{t(label)}</RadioGroupItem>)}
        </RadioGroup>
        <NativeSelect aria-label={t('Provider')} className="h-8 w-auto max-w-full text-xs font-medium [&>select]:rounded-full" value={provider ?? ''}
          onChange={(event) => setDashboard({ provider: event.target.value || null })}>
          <option value="">{t('All providers')}</option>
          {choices.map((id) => <option key={id} value={id}>{nameOf(id)}</option>)}
        </NativeSelect>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pt-2 pb-4">
        <div className="@container mx-auto flex max-w-[1320px] flex-col gap-3">
          {report.isError && <p role="alert" className="text-sm text-st-error">{t('Could not read the usage:')} {String((report.error as { message?: string })?.message ?? report.error)}</p>}
          <div className="flex flex-col gap-3 @3xl:flex-row">
            {summary && (used
              ? <Tokens summary={summary} period={period} nameOf={nameOf} colors={colors} />
              : (
                <Empty className="flex-1 justify-center py-8">
                  <EmptyHeader>
                    <p className="text-sm font-semibold">{t('No turn ended in this period.')}</p>
                    <EmptyDescription>{t('Tokens count from the turns that end after this update of Herdsman.')}</EmptyDescription>
                  </EmptyHeader>
                </Empty>
              ))}
            <Limits providers={providers.filter((p) => isOn(p) && p.usage && (!provider || p.id === provider))} />
          </div>
          {used && <Types totals={summary.totals} />}
          {used && (
            <div className="grid gap-3 @5xl:grid-cols-2">
              <Breakdown title={t('Models')} items={summary.byModel.map((item) => ({
                ...item, key: `${item.providerId}\0${item.model}`, name: item.model, note: nameOf(item.providerId), color: colors.get(item.providerId),
                icon: <EngineIcon engine={item.engine as Engine} provider={item.providerId} />,
              }))} />
              <Breakdown title={t('Projects')} items={summary.byProject.map((item) => {
                const project = projects?.find(({ id }) => id === item.projectId);
                return {
                  ...item, key: item.projectId, note: item.removed && t('(removed)'), color: project?.color ? SERIES[project.color - 1] : undefined,
                  icon: project ? <ProjectIcon project={project} className="size-4" /> : <FolderX aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />,
                };
              })} />
            </div>
          )}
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
    <section aria-labelledby="dashboard-limits" className={cn(CARD, '@3xl:ml-auto @3xl:w-80 @3xl:shrink-0')}>
      <h2 id="dashboard-limits" className={CARD_TITLE}>{t('Limits')}</h2>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(12rem,1fr))] items-start gap-x-6 gap-y-4 text-sm">
        {providers.map(({ id, engine, name }, index) => {
          const unavailable = desktop && (usage[index].isError || usage[index].data === null);
          const snapshot = unavailable ? undefined : limits[id];
          const windows = [
            { label: t('Session (5h)'), view: limitView(snapshot?.five_hour, snapshot?.five_hour?.ts ?? now, now) },
            { label: t('Week'), view: limitView(snapshot?.seven_day, snapshot?.seven_day?.ts ?? now, now) },
          ];
          return (
            <div key={id} role="group" aria-label={t('{name} limits', { name })} className="flex flex-col gap-2">
              <div className="flex items-center gap-2 font-medium"><EngineIcon engine={engine} provider={id} tooltip={false} />{name}</div>
              {windows.every(({ view }) => !view) && <span className="text-xs text-muted-foreground">{t('Usage data of {name} unavailable.', { name })}</span>}
              {windows.map(({ label, view }) => view && (
                <div key={label} className="flex flex-col gap-1">
                  <div className="flex items-baseline gap-2">
                    <span>{label}</span>
                    {view.resetText && <span className="text-xs text-muted-foreground">{t('Resets in {resetText}', { resetText: view.resetText })}</span>}
                    <span className="ml-auto font-medium tabular-nums">{view.text}</span>
                  </div>
                  <Meter pct={view.pct ?? 0} />
                </div>
              ))}
            </div>
          );
        })}
      </div>
    </section>
  );
}

/** The total of the period and its chart. */
function Tokens({ summary, period, nameOf, colors }: { summary: UsageSummary; period: UsagePeriod; nameOf: (id: string) => string; colors: Map<string, string> }) {
  const { totals, providers } = summary;
  const label = t(USAGE_PERIODS.find(({ id }) => id === period)!.label).toLowerCase();
  // The legend and the stacks go by the provider list, so a provider keeps its place in each period.
  const order = [...colors.keys()].filter((id) => providers.includes(id));
  return (
    <section aria-label={t('Tokens')} className={cn(CARD, 'flex-1')}>
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        {/* A grid, so that numbers of two sizes stand on one baseline. */}
        <dl className="grid grid-flow-col grid-rows-[auto_auto] items-baseline gap-x-6">
          {[
            { label: t('Tokens processed'), value: <Count value={totals.processed} />, size: 'text-3xl' },
            { label: t('Threads'), value: exact.format(totals.sessions), size: 'text-xl' },
            { label: t('Cache hit rate'), value: totals.cacheHitRate == null ? '—' : percent(totals.cacheHitRate), size: 'text-xl' },
          ].map(({ label, value, size }) => (
            <div key={label} className="contents">
              <dt className="text-xs text-muted-foreground">{label}</dt>
              <dd className={cn('font-bold', size)}>{value}</dd>
            </div>
          ))}
        </dl>
        <ul aria-label={t('Providers')} className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
          {order.map((id) => <li key={id} className="flex items-center gap-1.5"><Swatch color={colors.get(id)} />{nameOf(id)}</li>)}
        </ul>
      </div>
      <Chart className="my-0 border-0 p-0" code={JSON.stringify(chartSpec(summary, label, nameOf, order, colors))} />
    </section>
  );
}

const Swatch = ({ color }: { color?: string }) => <span aria-hidden="true" className="size-2.5 shrink-0 rounded-[3px]" style={{ background: color }} />;

const TYPES = [
  { key: 'cacheRead', label: 'Cache reads', color: SERIES[1] },
  { key: 'cacheWrite', label: 'Cache writes', color: SERIES[4] },
  { key: 'input', label: 'Uncached input', color: SERIES[3] },
  { key: 'output', label: 'Output', color: SERIES[0] },
] as const;

function Types({ totals }: { totals: UsageSummary['totals'] }) {
  return (
    <section aria-labelledby="dashboard-types" className={CARD}>
      <h2 id="dashboard-types" className={CARD_TITLE}>{t('Tokens by type')}</h2>
      <div aria-hidden="true" className="flex h-3 gap-0.5 overflow-hidden rounded-full">
        {TYPES.map(({ key, color }) => totals[key] > 0 && <span key={key} style={{ width: `${(totals[key] / totals.processed) * 100}%`, background: color }} />)}
      </div>
      <dl className="grid grid-cols-2 gap-3 @2xl:grid-cols-4">
        {TYPES.map(({ key, label, color }) => (
          <div key={key} className="flex flex-col gap-0.5">
            <dt className="flex items-center gap-1.5 text-xs text-muted-foreground"><Swatch color={color} />{t(label)}</dt>
            <dd className="flex items-baseline gap-1.5 text-lg font-semibold">
              <Count value={totals[key]} />
              <span className="text-xs font-normal text-muted-foreground">{percent(totals[key] / totals.processed)}</span>
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

interface BreakdownItem { key: string; icon: ReactNode; name: string; note?: ReactNode; color?: string; processed: number; share: number; sessions: number }

function Breakdown({ title, items }: { title: string; items: BreakdownItem[] }) {
  return (
    <section className={CARD}>
      <h2 className={CARD_TITLE}>{title}</h2>
      <table aria-label={title} className="w-full table-fixed text-sm">
        <thead className="text-xs text-muted-foreground">
          <tr className="border-b border-border">
            <th scope="col" className="pb-2 text-left font-medium">{t('Name')}</th>
            <th scope="col" className="w-18 pb-2 text-right font-medium">{t('Tokens')}</th>
            <th scope="col" className="w-40 pb-2 text-right font-medium">{t('Share')}</th>
            <th scope="col" className="w-18 pb-2 text-right font-medium">{t('Threads')}</th>
          </tr>
        </thead>
        <tbody>
          {items.map(({ key, icon, name, note, color, processed, share, sessions }) => (
            <tr key={key} className="border-b border-border last:border-0">
              <td className="py-2">
                <span className="flex min-w-0 items-center gap-2">
                  {icon}
                  <TruncatedText className="truncate">{name}</TruncatedText>
                  {note && <span className="shrink-0 text-xs text-muted-foreground">{note}</span>}
                </span>
              </td>
              <td className="py-2 text-right"><Count value={processed} /></td>
              <td className="py-2">
                <span className="flex items-center justify-end gap-2 tabular-nums">
                  <span aria-hidden="true" className="h-1.5 w-24 overflow-hidden rounded-full bg-selected">
                    <span className="block h-full rounded-full bg-muted-foreground" style={{ width: percent(share), background: color }} />
                  </span>
                  <span className="w-9 text-right">{percent(share)}</span>
                </span>
              </td>
              <td className="py-2 text-right tabular-nums">{sessions}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

/** A Vega-Lite bar per hour or day, stacked by provider; the tooltip of a bar lists every provider in it. */
export function chartSpec({ buckets, hourly, totals, busiest }: UsageSummary, label: string, nameOf: (id: string) => string, providers: string[], colors: Map<string, string>) {
  const date = new Intl.DateTimeFormat(language(), { weekday: 'short', ...(hourly ? { hour: 'numeric' } : { month: 'short', day: 'numeric' }) });
  const when = (start: number) => date.format(start);
  const unit = hourly ? t('hour') : t('day');
  const values = buckets.flatMap(({ start, total, byProvider }) => {
    const each = Object.fromEntries(providers.map((id, i) => [`p${i}`, byProvider[id] ?? 0]));
    return providers.flatMap((id, rank) => byProvider[id] ? [{ start, when: when(start), provider: id, rank, tokens: byProvider[id], total, ...each,
      label: t('{start}, {id}: {byProvider} tokens', { start: when(start), id: nameOf(id), byProvider: exact.format(byProvider[id]) }) }] : []);
  });
  return {
    description: t('Tokens processed per {unit} by provider, {label}: {processed} in total', { unit, label, processed: exact.format(totals.processed) })
      + (busiest ? t('; the busiest {unit} was {start} with {total}.', { unit, start: when(busiest.start), total: exact.format(busiest.total) }) : '.'),
    height: 200,
    data: { values },
    mark: { type: 'bar', cornerRadiusEnd: 4 },
    encoding: {
      x: {
        field: 'start', type: 'ordinal', title: null, scale: { domain: buckets.map(({ start }) => start), paddingInner: buckets.length > 7 ? 0.35 : 0.6 },
        axis: { labelExpr: `timeFormat(datum.value, '${hourly ? '%H:%M' : language() === 'vi' ? '%-d/%-m' : '%b %-d'}')`, labelOverlap: 'parity', aria: false },
      },
      y: { field: 'tokens', type: 'quantitative', stack: 'zero', title: null, axis: { tickCount: 4, gridColor: 'var(--border)', labelExpr: "replace(replace(format(datum.value, '~s'), 'k', 'K'), 'G', 'B')" } },
      color: { field: 'provider', type: 'nominal', scale: { domain: providers, range: providers.map((id) => colors.get(id)) }, legend: null },
      order: { field: 'rank', type: 'quantitative' },
      description: { field: 'label' },
      tooltip: [
        { field: 'when', title: hourly ? t('Hour') : t('Day') },
        ...providers.map((id, i) => ({ field: `p${i}`, title: nameOf(id), format: ',' })),
        ...(providers.length > 1 ? [{ field: 'total', title: t('Total'), format: ',' }] : []),
      ],
    },
  };
}
