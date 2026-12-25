import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { TooltipProvider } from '@/components/ui/tooltip';
import { DashboardView } from '@/components/dashboard/DashboardView';
import { api } from '@/lib/api';
import type { UsageRow } from '@/lib/types';
import { useProviderStore } from '@/stores/useProviderStore';
import { useSessionStore } from '@/stores/useSessionStore';
import { useUiStore } from '@/stores/useUiStore';
import { testProvider, testProviders } from './testSession';

vi.mock('@tauri-apps/api/core', () => ({ isTauri: vi.fn(() => true), invoke: vi.fn() }));
// The chart itself is Vega; the test reads the spec that it gets.
vi.mock('@/components/conversation/Chart', () => ({
  Chart: ({ code }: { code: string }) => {
    const spec = JSON.parse(code);
    return <figure aria-label={spec.description} data-bars={spec.encoding.x.scale.domain.length} data-stack={spec.encoding.color.scale.domain.join(',')} />;
  },
}));

const HOUR = 3_600_000;
const row = (values: Partial<UsageRow> = {}): UsageRow => ({
  hour: Math.floor(Date.now() / HOUR) * HOUR, session_id: 's1', project_id: 'p1', project_name: 'herdsman', project_removed: false,
  provider_id: 'claude', engine: 'claude', model: 'claude-opus-5-5',
  input_tokens: 10_000, cache_read_tokens: 80_000, cache_write_tokens: 5_000, output_tokens: 5_000, ...values,
});
const tokens = (n: number) => ({ input_tokens: n, cache_read_tokens: 0, cache_write_tokens: 0, output_tokens: 0 });

const show = () => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <TooltipProvider delayDuration={0}><DashboardView /></TooltipProvider>
  </QueryClientProvider>,
);
const chart = () => screen.findByRole('figure');
const tile = (label: string) => screen.getByText(label, { selector: 'dt' }).nextElementSibling!.textContent;
const legend = () => within(screen.getByRole('list', { name: 'Providers' })).getAllByRole('listitem').map((item) => item.textContent);
const bodyRows = (table: 'Models' | 'Projects') => within(screen.getByRole('table', { name: table })).getAllByRole('row').slice(1).map((tr) => tr.textContent);

beforeEach(() => {
  useUiStore.setState({ dashboard: { period: '7d', provider: null } });
  useSessionStore.setState({ limits: {} });
  useProviderStore.setState({ providers: testProviders() });
  vi.restoreAllMocks();
  vi.spyOn(api, 'accountUsage').mockResolvedValue(null);
  vi.spyOn(api, 'projectList').mockResolvedValue([]);
});

describe('DashboardView', () => {
  it('opens with 7 days and asks again with a later start for the past 24 hours', async () => {
    const report = vi.spyOn(api, 'usageReport').mockResolvedValue([row()]);
    show();
    expect((await chart()).dataset.bars).toBe('7');
    expect(screen.getByRole('radio', { name: '7 days' }).getAttribute('aria-checked')).toBe('true');
    expect(tile('Tokens processed')).toContain('100,000');
    expect(tile('Cache hit rate')).toBe('84%');
    expect(tile('Sessions')).toBe('1');

    fireEvent.click(screen.getByRole('radio', { name: 'Past 24 hours' }));
    await waitFor(() => expect(report).toHaveBeenCalledTimes(2));
    const [[week], [day]] = report.mock.calls;
    expect(day - week).toBeGreaterThan(5 * 24 * HOUR);
    await waitFor(async () => expect((await chart()).dataset.bars).toBe('24'));
  });

  it('describes the chart with the total and the busiest bucket', async () => {
    vi.spyOn(api, 'usageReport').mockResolvedValue([row(tokens(1_000)), row({ ...tokens(2_500), hour: row().hour - 2 * 24 * HOUR, provider_id: 'codex', engine: 'codex' })]);
    show();
    const figure = await chart();
    expect(figure.getAttribute('aria-label')).toMatch(/3,500 in total; the busiest day was .+ with 2,500\./);
    expect(figure.dataset.stack).toBe('claude,codex');
    expect(legend()).toEqual(['Claude', 'Codex']);
  });

  it('shows one provider only, its limits included', async () => {
    vi.spyOn(api, 'usageReport').mockResolvedValue([row(tokens(1_000)), row({ ...tokens(4_000), provider_id: 'personal', session_id: 's2' })]);
    show();
    await chart();
    expect(screen.getByRole('group', { name: 'Claude limits' })).toBeTruthy();
    fireEvent.change(screen.getByRole('combobox', { name: 'Provider' }), { target: { value: 'personal' } });
    expect(tile('Tokens processed')).toContain('4,000');
    expect((await chart()).dataset.stack).toBe('personal');
    expect(legend()).toEqual(['Personal']);
    expect(bodyRows('Models')).toEqual([expect.stringContaining('Personal')]);
    expect(screen.queryByRole('group', { name: 'Claude limits' })).toBeNull();
    expect(screen.getByRole('group', { name: 'Personal limits' })).toBeTruthy();
  });

  it('breaks the tokens down by model, one row per provider, and by project', async () => {
    vi.spyOn(api, 'usageReport').mockResolvedValue([
      row(tokens(600)),
      row({ ...tokens(300), provider_id: 'personal', session_id: 's2', project_id: 'p3', project_name: 'docs-site', project_removed: true }),
      row({ ...tokens(100), model: 'claude-sonnet-5-5', session_id: 's3', project_id: 'gone', project_name: null }),
    ]);
    show();
    await chart();
    expect(bodyRows('Models')).toEqual([
      expect.stringMatching(/claude-opus-5-5Claude.*60%1$/),
      expect.stringMatching(/claude-opus-5-5Personal.*30%1$/),
      expect.stringMatching(/claude-sonnet-5-5Claude.*10%1$/),
    ]);
    expect(bodyRows('Projects')).toEqual([
      expect.stringMatching(/^herdsman.*60%/),
      expect.stringMatching(/^docs-site\(removed\).*30%/),
      expect.stringMatching(/^Deleted project.*10%/),
    ]);
  });

  it('says when no turn ended in the period', async () => {
    vi.spyOn(api, 'usageReport').mockResolvedValue([]);
    show();
    expect(await screen.findByText('No turn ended in this period.')).toBeTruthy();
    expect(screen.getByText(/count from the turns that end after this update/)).toBeTruthy();
    expect(screen.queryByRole('figure')).toBeNull();
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.getByRole('group', { name: 'Claude limits' })).toBeTruthy();
  });

  it('keeps the period after leaving the screen', async () => {
    vi.spyOn(api, 'usageReport').mockResolvedValue([row()]);
    const { unmount } = show();
    await chart();
    fireEvent.click(screen.getByRole('radio', { name: '30 days' }));
    unmount();
    show();
    expect(screen.getByRole('radio', { name: '30 days' }).getAttribute('aria-checked')).toBe('true');
    expect((await chart()).dataset.bars).toBe('30');
  });

  it('shows the limits of each provider whose usage it may read, and says when they are unavailable', async () => {
    useProviderStore.setState({ providers: testProviders([testProvider({ usage: false })]) });
    vi.spyOn(api, 'usageReport').mockResolvedValue([row({ ...tokens(700), provider_id: 'personal' })]);
    vi.spyOn(api, 'accountUsage').mockImplementation(async (provider) => (provider === 'claude' ? {
      ts: Date.now(),
      limits: { five_hour: { pct: 10, resets_at: null }, seven_day: { pct: 40, resets_at: new Date(Date.now() + 2 * 24 * HOUR + 20_000).toISOString() } },
    } : null));
    show();
    const claude = await screen.findByRole('group', { name: 'Claude limits' });
    await waitFor(() => expect(within(claude).getByText('Week').parentElement!.textContent).toMatch(/40%$/));
    expect(within(claude).getByText('Resets in 2d')).toBeTruthy();
    expect(within(screen.getByRole('group', { name: 'Codex limits' })).getByText('Usage data of Codex unavailable.')).toBeTruthy();
    expect(screen.queryByRole('group', { name: 'Personal limits' })).toBeNull();
    expect(tile('Tokens processed')).toContain('700');
  });
});
