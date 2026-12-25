// What the Dashboard shows of the hourly token rows of `usage_report`.
import type { Provider, UsageRow } from './types';

export type UsagePeriod = '24h' | '7d' | '30d' | '90d';

export const USAGE_PERIODS: readonly { id: UsagePeriod; label: string; days: number }[] = [
  { id: '24h', label: 'Past 24 hours', days: 1 },
  { id: '7d', label: '7 days', days: 7 },
  { id: '30d', label: '30 days', days: 30 },
  { id: '90d', label: '90 days', days: 90 },
];

const HOUR = 3_600_000;

export interface UsageTokens {
  /** Without cache reads and cache writes. */
  input: number;
  cacheRead: number;
  cacheWrite: number;
  output: number;
}

export interface UsageSummary {
  /** One bucket per local hour of the past 24 hours, or per local day, oldest first. */
  buckets: { start: number; total: number; byProvider: Record<string, number> }[];
  hourly: boolean;
  totals: UsageTokens & { processed: number; cacheHitRate: number | null; sessions: number };
  byModel: { providerId: string; engine: string; model: string; processed: number; share: number; sessions: number }[];
  byProject: { projectId: string; name: string; removed: boolean; processed: number; share: number; sessions: number }[];
  /** The providers with tokens in the period, most tokens first. */
  providers: string[];
  busiest: { start: number; total: number } | null;
}

/** The starts of the buckets of a period, oldest first; the first one is where the period begins. */
export function bucketStarts(period: UsagePeriod, now: number): number[] {
  const date = new Date(now);
  if (period === '24h') {
    date.setMinutes(0, 0, 0);
    return Array.from({ length: 24 }, (_, i) => date.getTime() - (23 - i) * HOUR);
  }
  const days = USAGE_PERIODS.find(({ id }) => id === period)!.days;
  return Array.from({ length: days }, (_, i) =>
    new Date(date.getFullYear(), date.getMonth(), date.getDate() - (days - 1 - i)).getTime());
}

const processedOf = (row: UsageRow) => row.input_tokens + row.cache_read_tokens + row.cache_write_tokens + row.output_tokens;

export function summarizeUsage(rows: readonly UsageRow[], { period, provider, now }: {
  period: UsagePeriod; provider: string | null; now: number;
}): UsageSummary {
  const starts = bucketStarts(period, now);
  const hourly = period === '24h';
  const buckets = starts.map((start) => ({ start, total: 0, byProvider: {} as Record<string, number> }));
  const dayIndex = new Map(starts.map((start, index) => [start, index]));
  // shortcut: rows come in UTC hours, so in a time zone with a half-hour offset the hour across local midnight falls into one day; bucket in SQL by local time if that matters.
  const bucketOf = (hour: number) => {
    if (hourly) {
      const index = Math.floor((hour - starts[0]) / HOUR);
      return index >= 0 && index < buckets.length ? index : -1;
    }
    const date = new Date(hour);
    return dayIndex.get(new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()) ?? -1;
  };

  const totals = { input: 0, cacheRead: 0, cacheWrite: 0, output: 0, processed: 0 };
  const sessions = new Set<string>();
  const models = new Map<string, Omit<UsageSummary['byModel'][number], 'share' | 'sessions'> & { sessions: Set<string> }>();
  const projects = new Map<string, Omit<UsageSummary['byProject'][number], 'share' | 'sessions'> & { sessions: Set<string> }>();
  const providers = new Map<string, number>();
  for (const row of rows) {
    if (provider && row.provider_id !== provider) continue;
    const index = bucketOf(row.hour);
    if (index < 0) continue;
    const processed = processedOf(row);
    const bucket = buckets[index];
    bucket.total += processed;
    bucket.byProvider[row.provider_id] = (bucket.byProvider[row.provider_id] ?? 0) + processed;
    totals.input += row.input_tokens;
    totals.cacheRead += row.cache_read_tokens;
    totals.cacheWrite += row.cache_write_tokens;
    totals.output += row.output_tokens;
    totals.processed += processed;
    sessions.add(row.session_id);
    providers.set(row.provider_id, (providers.get(row.provider_id) ?? 0) + processed);

    const modelKey = `${row.provider_id}\0${row.model}`;
    const model = models.get(modelKey) ?? { providerId: row.provider_id, engine: row.engine, model: row.model, processed: 0, sessions: new Set() };
    model.processed += processed;
    model.sessions.add(row.session_id);
    models.set(modelKey, model);

    const project = projects.get(row.project_id)
      ?? { projectId: row.project_id, name: row.project_name ?? 'Deleted project', removed: row.project_removed, processed: 0, sessions: new Set() };
    project.processed += processed;
    project.sessions.add(row.session_id);
    projects.set(row.project_id, project);
  }

  const ranked = <T extends { processed: number; sessions: Set<string> }>(items: Iterable<T>) => [...items]
    .sort((a, b) => b.processed - a.processed)
    .map((item) => ({ ...item, share: totals.processed ? item.processed / totals.processed : 0, sessions: item.sessions.size }));
  const input = totals.input + totals.cacheRead + totals.cacheWrite;
  const busiest = buckets.reduce<UsageSummary['busiest']>((top, { start, total }) =>
    total > (top?.total ?? 0) ? { start, total } : top, null);
  return {
    buckets,
    hourly,
    totals: { ...totals, cacheHitRate: input ? totals.cacheRead / input : null, sessions: sessions.size },
    byModel: ranked(models.values()),
    byProject: ranked(projects.values()),
    providers: [...providers].sort((a, b) => b[1] - a[1]).map(([id]) => id),
    busiest,
  };
}

/** The hues of the project colours (violet, teal, orange, pink, lime, sky), deep enough for bars in light and dark themes
 *  and apart from each other for colour-blind users too. */
export const SERIES = ['#ae7bfa', '#17b2ad', '#d58a38', '#d24376', '#5f7c10', '#3479cc'] as const;
/** The place in SERIES closest to the logo of an agent. */
const LOGO: Partial<Record<string, number>> = { claude: 2, codex: 5 };

/** A colour per provider, by the whole list so that it stays in each period: its own, else that of its logo, else a free one. */
export function providerColors(providers: readonly Pick<Provider, 'id' | 'engine' | 'color'>[], used: readonly string[] = []): Map<string, string> {
  const taken = new Map<string, number>();
  const claim = (id: string, wish = 0) => {
    const free = SERIES.map((_, i) => (wish + i) % SERIES.length).find((i) => ![...taken.values()].includes(i));
    // shortcut: from the seventh provider on, colours repeat; fold the small ones into "Other" if somebody has that many.
    taken.set(id, free ?? wish);
  };
  for (const { id, color } of providers) if (color) claim(id, color - 1);
  for (const { id, engine } of providers) if (!taken.has(id)) claim(id, LOGO[engine]);
  for (const id of used) if (!taken.has(id)) claim(id);
  const known = providers.map(({ id }) => id);
  return new Map([...known, ...[...taken.keys()].filter((id) => !known.includes(id))].map((id) => [id, SERIES[taken.get(id)!]]));
}
