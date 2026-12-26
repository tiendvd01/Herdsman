import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AccountUsage } from '@/components/layout/AccountUsage';
import { DetailsPlan } from '@/components/session/details/DetailsPlan';
import { DetailsUsage } from '@/components/session/details/DetailsUsage';
import { TooltipProvider } from '@/components/ui/tooltip';
import { api } from '@/lib/api';
import { currentPlan } from '@/lib/currentPlan';
import type { ActivityStep, Provider } from '@/lib/types';
import { useProviderStore } from '@/stores/useProviderStore';
import { useSessionStore, type Item } from '@/stores/useSessionStore';
import { testProvider, testProviders } from './testSession';

vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => true, invoke: vi.fn() }));

const steps = (total: number, done: number): ActivityStep[] => Array.from({ length: total }, (_, index) => ({
  step: `Step ${index + 1}`, status: index < done ? 'completed' : index === done ? 'inProgress' : 'pending',
}));
const list = (steps?: ActivityStep[]): Item => ({ kind: 'activity', key: 'list', activity: 'checklist', sections: [], steps, ts: 0 });
const user = (source = 'app'): Item => ({ kind: 'user', key: 'user', text: 'Go on', images: [], source, ts: 0 });
const end: Item = { kind: 'turn_end', key: 'end', interrupted: false, ts: 0 };
const says: Item = { kind: 'assistant', key: 'says', blocks: [], ts: 0 };
const open = steps(5, 3);
const done = steps(5, 5);

describe('currentPlan', () => {
  it.each<[string, Item[] | undefined, ActivityStep[] | undefined]>([
    ['no log', undefined, undefined],
    ['no list', [user(), says, end], undefined],
    ['the last list', [user(), list(done), list(open), says], open],
    ['a list without steps', [user(), list(open), list([]), list()], open],
    ['open steps after their turn', [user(), list(open), end], open],
    ['open steps while the next turn runs', [user(), list(open), end, user(), says], open],
    ['a later turn that ended without a list', [user(), list(open), end, user(), says, end], undefined],
    ['a later turn that ended with a list', [user(), list(done), end, user(), list(open), end], open],
    ['steps that are all done', [user(), list(done), end], done],
    ['a message after steps that are all done', [user(), list(done), end, user()], undefined],
    ['a message that steers the running turn', [user(), list(open), user('steer'), says], open],
    ['the end of a turn that was steered', [user(), list(open), user('steer'), says, end], open],
    ['a later turn that was steered and ended', [user(), list(open), end, user(), user('steer'), end], undefined],
  ])('%s', (_, items, expected) => expect(currentPlan(items)).toBe(expected));
});

describe('DetailsPlan', () => {
  const show = (...items: Item[]) => act(() => {
    useSessionStore.getState().applyEvents('s1', []);
    useSessionStore.setState((s) => { s.sessions.s1.items = items; });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    cleanup();
    useSessionStore.setState({ sessions: {} });
  });

  it('counts the steps that are done, names the state of each, and goes with the plan', () => {
    const { container } = render(<DetailsPlan sessionId="s1" />);
    expect(container.innerHTML).toBe('');
    show(user(), list(steps(5, 2)));
    const plan = screen.getByRole('region', { name: 'Plan' });
    expect(within(plan).getByText('2 / 5')).toBeTruthy();
    show(user(), list(open));
    expect(within(plan).getByText('3 / 5')).toBeTruthy();
    const rows = within(plan).getAllByRole('listitem');
    expect(rows.map((row) => within(row).getByRole('img').getAttribute('aria-label'))).toEqual(['Done', 'Done', 'Done', 'In progress', 'Pending']);
    expect(rows.map((row) => row.className.includes('font-semibold'))).toEqual([false, false, false, true, false]);
    show(user(), list(done), end, user());
    expect(container.innerHTML).toBe('');
  });

  it('scrolls a long list by itself to the step in progress, and only when that changes', () => {
    // 24px for a step, and seven steps in view.
    vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function (this: HTMLElement) {
      return [...this.parentElement!.children].indexOf(this) * 24;
    });
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(24);
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(168);
    render(<DetailsPlan sessionId="s1" />);
    show(user(), list(steps(20, 11)));
    const box = screen.getByRole('list');
    expect(box.className).toMatch(/max-h-.*overflow-y-auto/);
    expect(box.tabIndex).toBe(0);
    expect(box.scrollTop).toBe(11 * 24 - 72);
    box.scrollTop = 0;
    show(user(), list(steps(20, 11)), says);
    expect(box.scrollTop).toBe(0);
    show(user(), list(steps(20, 12)));
    expect(box.scrollTop).toBe(12 * 24 - 72);
  });
});

describe('DetailsUsage', () => {
  const now = Date.now();
  const at = (minutes: number) => new Date(now + minutes * 60_000).toISOString();
  const limits = (provider: string, five: number, week: number) => useSessionStore.getState().applyLimits(provider, {
    ts: now, limits: { five_hour: { pct: five, resets_at: at(130) }, seven_day: { pct: week, resets_at: at(3 * 1440) } },
  });
  let client: QueryClient;
  const card = (provider: Provider) => <QueryClientProvider client={client}><DetailsUsage provider={provider} /></QueryClientProvider>;
  const [claude, personal, codex] = testProviders();
  const usage = () => screen.queryByRole('region', { name: 'Usage' });

  beforeEach(() => {
    vi.useFakeTimers({ now });
    client = new QueryClient();
    useSessionStore.setState({ limits: {} });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('names the account, shows its own limits, follows another provider and the clock, and asks for nothing', () => {
    const request = vi.spyOn(api, 'accountUsage');
    limits('claude', 11, 12);
    limits('personal', 42, 85);
    limits('codex', 7, 8);
    const { rerender } = render(card(personal));
    expect(usage()!.textContent).toBe('UsagePersonal5 hoursResets in 2h 10m42%WeekResets in 3d85%');
    expect([...usage()!.querySelectorAll<HTMLElement>('[style]')].map(({ style }) => style.width)).toEqual(['42%', '85%']);
    act(() => { vi.advanceTimersByTime(10 * 60_000); });
    expect(usage()!.textContent).toContain('5 hoursResets in 2h42%');
    rerender(card(codex));
    expect(usage()!.textContent).toMatch(/^UsageCodex.*7%.*8%$/);
    rerender(card(claude));
    expect(usage()!.textContent).toMatch(/^UsageClaude.*11%.*12%$/);
    expect(request).not.toHaveBeenCalled();
  });

  it('shows only a window with data', () => {
    useSessionStore.getState().applyLimits('codex', { ts: now, limits: { five_hour: { pct: null, resets_at: null }, seven_day: { pct: 0, resets_at: null } } });
    render(card(codex));
    expect(usage()!.textContent).toBe('UsageCodexWeek0%');
  });

  it('shows nothing without data, and for an account that is off, removed or not read', () => {
    const { container, rerender } = render(card(personal));
    expect(container.innerHTML).toBe('');
    act(() => limits('personal', 42, 85));
    expect(usage()).toBeTruthy();
    for (const change of [{ enabled: false }, { removed: true }, { usage: false }]) {
      rerender(card(testProvider(change)));
      expect(container.innerHTML).toBe('');
    }
    rerender(card(personal));
    act(() => {
      client.setQueryData(['account-usage', 'personal'], null);
      vi.advanceTimersByTime(1);
    });
    expect(container.innerHTML).toBe('');
  });

  it('reads what the status bar asks for, which shows the same', async () => {
    vi.useRealTimers();
    const request = vi.spyOn(api, 'accountUsage').mockResolvedValue({ ts: now, limits: { seven_day: { pct: 33, resets_at: null } } });
    useProviderStore.setState({ providers: [personal] });
    render(<QueryClientProvider client={client}><TooltipProvider><AccountUsage /><DetailsUsage provider={personal} /></TooltipProvider></QueryClientProvider>);
    expect((await screen.findByRole('region', { name: 'Usage' })).textContent).toBe('UsagePersonalWeek33%');
    fireEvent.focus(screen.getByRole('button', { name: 'Usage' }));
    expect((await screen.findByRole('tooltip')).textContent).toBe('PersonalWeek33%');
    expect(request.mock.calls).toEqual([['personal']]);
  });
});
