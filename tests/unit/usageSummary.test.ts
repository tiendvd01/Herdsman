import { describe, expect, it } from 'vitest';
import { bucketStarts, providerColors, summarizeUsage } from '@/lib/usageSummary';
import { SERIES } from '@/theme/roles';
import type { UsageRow } from '@/lib/types';

// Local times, so that the test holds in every time zone with whole-hour offsets.
const now = new Date(2026, 11, 25, 15, 40).getTime();
const at = (day: number, hour: number) => new Date(2026, 11, day, hour).getTime();

function row(over: Partial<UsageRow>): UsageRow {
  return {
    hour: at(25, 10), session_id: 's1', project_id: 'p1', project_name: 'herdsman', project_removed: false,
    provider_id: 'claude', engine: 'claude', model: 'opus',
    input_tokens: 0, cache_read_tokens: 0, cache_write_tokens: 0, output_tokens: 0, ...over,
  };
}

describe('summarizeUsage', () => {
  it('buckets the past 24 hours by local hour and the days by local date, empty ones included', () => {
    const rows = [
      row({ hour: at(25, 15), output_tokens: 5 }),
      row({ hour: at(24, 16), output_tokens: 7 }),
      // An hour before the window.
      row({ hour: at(24, 15), output_tokens: 100 }),
    ];
    const hours = summarizeUsage(rows, { period: '24h', provider: null, now });
    expect(hours.hourly).toBe(true);
    expect(hours.buckets).toHaveLength(24);
    expect(hours.buckets[0].start).toBe(at(24, 16));
    expect(hours.buckets.map(({ total }) => total).filter(Boolean)).toEqual([7, 5]);
    expect(hours.totals.processed).toBe(12);

    const week = summarizeUsage([...rows, row({ hour: at(19, 0), output_tokens: 1 }), row({ hour: at(18, 23), output_tokens: 1000 })],
      { period: '7d', provider: null, now });
    expect(week.buckets.map(({ start }) => start)).toEqual(bucketStarts('7d', now));
    expect(week.buckets[0].start).toBe(at(19, 0));
    expect(week.buckets.map(({ total }) => total)).toEqual([1, 0, 0, 0, 0, 107, 5]);
  });

  it('adds up the types of tokens, the cache hit rate and the sessions', () => {
    const summary = summarizeUsage([
      row({ input_tokens: 6000, cache_read_tokens: 50000, cache_write_tokens: 5000, output_tokens: 3000 }),
      row({ session_id: 's2', input_tokens: 4000, cache_read_tokens: 30000, output_tokens: 2000 }),
    ], { period: '7d', provider: null, now });
    expect(summary.totals).toEqual({
      input: 10000, cacheRead: 80000, cacheWrite: 5000, output: 5000, processed: 100000, cacheHitRate: 80000 / 95000, sessions: 2,
    });
    expect(Math.round(summary.totals.cacheHitRate! * 100)).toBe(84);
  });

  it('filters by provider and ranks the models and projects with their shares', () => {
    const rows = [
      row({ model: 'opus', output_tokens: 600 }),
      row({ model: 'sonnet', session_id: 's2', project_id: 'p2', project_name: 'old', project_removed: true, output_tokens: 300 }),
      row({ provider_id: 'personal', model: 'opus', session_id: 's3', project_id: 'p3', project_name: null, output_tokens: 100 }),
      row({ provider_id: 'codex', engine: 'codex', model: 'gpt', hour: at(25, 11), output_tokens: 50 }),
    ];
    const all = summarizeUsage(rows, { period: '7d', provider: null, now });
    expect(all.byModel.map(({ providerId, model, processed, sessions }) => [providerId, model, processed, sessions])).toEqual([
      ['claude', 'opus', 600, 1], ['claude', 'sonnet', 300, 1], ['personal', 'opus', 100, 1], ['codex', 'gpt', 50, 1],
    ]);
    expect(all.byProject.map(({ name, removed, processed, sessions }) => [name, removed, processed, sessions])).toEqual([
      ['herdsman', false, 650, 1], ['old', true, 300, 1], ['Deleted project', false, 100, 1],
    ]);
    expect(all.providers).toEqual(['claude', 'personal', 'codex']);
    expect(all.buckets[all.buckets.length - 1].byProvider).toEqual({ claude: 900, personal: 100, codex: 50 });

    const claude = summarizeUsage(rows, { period: '7d', provider: 'claude', now });
    expect(claude.totals.processed).toBe(900);
    expect(claude.byModel.map(({ model, share }) => [model, Math.round(share * 100)])).toEqual([['opus', 67], ['sonnet', 33]]);
    expect(claude.providers).toEqual(['claude']);
  });

  it('names the busiest bucket, and has none without rows', () => {
    const summary = summarizeUsage([row({ hour: at(23, 9), output_tokens: 9 }), row({ hour: at(24, 9), output_tokens: 4 })],
      { period: '7d', provider: null, now });
    expect(summary.busiest).toEqual({ start: at(23, 0), total: 9 });

    const empty = summarizeUsage([], { period: '30d', provider: null, now });
    expect(empty.buckets).toHaveLength(30);
    expect(empty.busiest).toBeNull();
    expect(empty.totals).toMatchObject({ processed: 0, cacheHitRate: null, sessions: 0 });
    expect(empty.byModel).toEqual([]);
  });
});

describe('providerColors', () => {
  it('gives each provider its own colour, else that of its logo, and never the same one twice', () => {
    const [violet, teal, orange, pink, , sky] = SERIES;
    const colors = providerColors([
      { id: 'claude', engine: 'claude', color: null },
      { id: 'personal', engine: 'claude', color: 3 },
      { id: 'work', engine: 'claude', color: 3 },
      { id: 'codex', engine: 'codex', color: null },
    ], ['codex', 'gone']);
    // Personal took the orange of the Claude logo, and Work the next free one.
    expect(colors.get('personal')).toBe(orange);
    expect(colors.get('work')).toBe(pink);
    expect(colors.get('codex')).toBe(sky);
    expect(colors.get('gone')).toBeOneOf([violet, teal]);
    expect(new Set(colors.values()).size).toBe(5);
    expect([...colors.keys()]).toEqual(['claude', 'personal', 'work', 'codex', 'gone']);
  });

  it('still gives a colour from the seventh provider on', () => {
    const colors = providerColors(Array.from({ length: 8 }, (_, i) => ({ id: `p${i}`, engine: 'claude' as const, color: null })));
    expect([...colors.values()].every((color) => SERIES.includes(color as typeof SERIES[number]))).toBe(true);
  });
});
