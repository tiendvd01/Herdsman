import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { isTauri } from '@tauri-apps/api/core';
import type { ReactNode } from 'react';
import { TooltipProvider } from '@/components/ui/tooltip';
import { AccountUsage } from '@/components/layout/AccountUsage';
import { UsageIndicators } from '@/components/composer/UsageIndicators';
import { useProviderStore } from '@/stores/useProviderStore';
import { useSessionStore } from '@/stores/useSessionStore';
import type { AgentEvent } from '@/lib/types';
import { api } from '@/lib/api';
import { testProvider, testProviders } from './testSession';

vi.mock('@tauri-apps/api/core', () => ({ isTauri: vi.fn(() => false), invoke: vi.fn() }));

const snap = (ts: number, context_pct: number | null, limits: unknown) => ({ seq: ts, ts, type: 'usage_snapshot', context_pct, limits }) as Extract<AgentEvent, { type: 'usage_snapshot' }>;
const show = (props: Partial<React.ComponentProps<typeof UsageIndicators>> = {}) =>
  render(<TooltipProvider delayDuration={0}><UsageIndicators sessionId="s1" {...props} /></TooltipProvider>);
const future = (h: number) => new Date(Date.now() + h * 3600e3).toISOString();
const showAccount = (children?: ReactNode) => {
  const client = new QueryClient();
  render(<QueryClientProvider client={client}>
    <TooltipProvider delayDuration={0}>{children}<AccountUsage /></TooltipProvider>
  </QueryClientProvider>);
  return client;
};

beforeEach(() => {
  useSessionStore.setState({ sessions: {}, limits: {} });
  useProviderStore.setState(useProviderStore.getInitialState(), true);
});

describe('UsageIndicators', () => {
  it('shows the context window while waiting for token usage', () => {
    show({ contextWindow: 1_000_000 });
    expect(screen.getByText('— / 1M')).toBeTruthy();
    act(() => useSessionStore.getState().applyEvents('s1', [{
      ...snap(1, 25, null), context_tokens: { used: 100_000, max: 400_000 },
    }]));
    expect(screen.getByText('100K / 400K')).toBeTruthy();
  });

  it('shows 0% context usage for a new session', async () => {
    show({ contextWindow: 200_000 });
    expect(screen.getByRole('status', { name: /^Context used 0%/ })).toBeTruthy();
    expect(screen.getByText('0%')).toBeTruthy();
    expect(screen.queryByText(/5h/)).toBeNull();
    expect(screen.getByText('— / 200K')).toBeTruthy();
  });

  it('shows context percentage and updates the bar through the usage stages', async () => {
    useSessionStore.getState().applyEvents('s1', [snap(1, 42, null)]);
    show();
    const indicator = screen.getByRole('status', { name: /^Context used 42%/ });
    expect(indicator.getAttribute('data-level')).toBe('normal');
    expect(screen.getByText('42%')).toBeTruthy();
    act(() => useSessionStore.getState().applyEvents('s1', [{
      ...snap(2, 89, null), context_tokens: { used: 800_000, max: 1_000_000 },
    }]));
    expect(screen.getByText('800K / 1M')).toBeTruthy();
    expect(indicator.querySelector<HTMLElement>('[style]')?.style.width).toBe('80%');
    expect(indicator.getAttribute('data-level')).toBe('warn');
    act(() => useSessionStore.getState().applyEvents('s1', [snap(3, 95, null)]));
    expect(indicator.getAttribute('data-level')).toBe('danger');
    expect(screen.getByText('95%')).toBeTruthy();
    act(() => useSessionStore.getState().applyEvents('s1', [{
      ...snap(4, null, null), context_tokens: null,
    }]));
    expect(screen.getByText('— / —')).toBeTruthy();
  });

  it('keeps used tokens and updates the denominator when switching models', () => {
    useSessionStore.getState().applyEvents('s1', [{
      ...snap(1, 50, null), context_tokens: { used: 100_000, max: 200_000 },
    }]);
    show({ contextWindow: 500_000 });
    expect(screen.getByText('100K / 200K')).toBeTruthy();
    act(() => useSessionStore.getState().applyEvents('s1', [{
      type: 'model_changed', model: 'new-model', previous: null, seq: 2, ts: 2,
    }]));
    expect(screen.getByText('100K / 500K')).toBeTruthy();
    expect(screen.getByRole('status', { name: /^Context used 20%/ })).toBeTruthy();
  });

  it('measures against the model, and marks and warns where Claude compacts by itself', async () => {
    const onCompact = vi.fn();
    show({ onCompact });
    const indicator = screen.getByRole('status');
    const context = (seq: number, context_tokens: object) => act(() => useSessionStore.getState().applyEvents('s1', [
      { ...snap(seq, null, null), context_tokens } as AgentEvent,
    ]));
    for (const [seq, used, text, level] of [[1, 120_000, '120K / 1M12%', 'normal'], [2, 310_000, '310K / 1M31%', 'warn'], [3, 356_000, '356K / 1M36%', 'danger']] as const) {
      context(seq, { used, max: 1_000_000, compacts_at: 367_000 });
      expect(indicator.textContent).toBe(text);
      expect(indicator.getAttribute('data-level')).toBe(level);
      expect(indicator.querySelector<HTMLElement>('[data-mark]')?.style.left).toBe('36.7%');
      expect(!!screen.queryByRole('button', { name: 'Compact' })).toBe(level !== 'normal');
    }
    expect(indicator.getAttribute('aria-label')).toBe('Context used 36%, 356K of 1M tokens, compacts by itself at about 367K');
    fireEvent.pointerMove(indicator, { pointerType: 'mouse' });
    expect((await screen.findByRole('tooltip')).textContent).toBe('356K of 1M tokens used.Claude compacts by itself at about 367K tokens.');

    // Claude does not compact by itself.
    context(4, { used: 356_000, max: 1_000_000, compacts_at: null });
    expect(indicator.getAttribute('data-level')).toBe('normal');
    expect(indicator.querySelector('[data-mark]')).toBeNull();
    expect(screen.getByRole('tooltip').textContent).toBe('356K of 1M tokens used.');
  });

  it('shows no share while the agent does not know what the model holds', () => {
    useSessionStore.getState().applyEvents('s1', [{ ...snap(1, null, null), context_tokens: { used: 356_000, max: null, compacts_at: 367_000 } }]);
    show();
    expect(screen.getByRole('status').textContent).toBe('356K / ——');
    expect(screen.getByRole('status').getAttribute('data-level')).toBe('danger');
  });

  it('keeps only context in chat, and lists the limits of every account under Usage in the status bar', async () => {
    useSessionStore.getState().applyEvents('s1', [snap(Date.now(), 42.3, null)]);
    useSessionStore.getState().applyLimits('claude', { ts: Date.now(), limits: {
      five_hour: { pct: 83, resets_at: future(2) },
      seven_day: { pct: 96, resets_at: future(72) },
    } });
    useSessionStore.getState().applyLimits('codex', { ts: Date.now(), limits: {
      five_hour: { pct: 41, resets_at: future(3) },
    } });
    showAccount(<UsageIndicators sessionId="s1" />);
    expect(screen.getByRole('status', { name: /^Context used 42%/ }).getAttribute('data-level')).toBe('normal');
    expect(screen.queryByText('83%')).toBeNull();
    const usage = screen.getByRole('button', { name: 'Usage' });
    expect(usage.textContent).toBe('');
    fireEvent.focus(usage);
    expect((await screen.findByRole('tooltip')).textContent)
      .toMatch(/^ClaudeSession \(5h\)83%Resets in 2hWeek96%Resets in .+CodexSession \(5h\)41%Resets in 3h$/);
    fireEvent.blur(usage);
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('shows the limits when hovering Usage', async () => {
    useSessionStore.getState().applyLimits('claude', { ts: Date.now(), limits: {
      seven_day: { pct: 18, resets_at: null },
    } });
    showAccount();
    fireEvent.pointerMove(screen.getByRole('button', { name: 'Usage' }), { pointerType: 'mouse' });
    expect((await screen.findByRole('tooltip')).textContent).toContain('Week18%');
  });

  it('updates the limits while Usage shows them', async () => {
    showAccount();
    expect(screen.getAllByRole('button')).toHaveLength(1);
    fireEvent.focus(screen.getByRole('button', { name: 'Usage' }));
    expect((await screen.findByRole('tooltip')).textContent).toBe('ClaudeUsage data unavailable.CodexUsage data unavailable.');
    for (const pct of [0, 100]) {
      act(() => useSessionStore.getState().applyLimits('claude', { ts: Date.now() + pct, limits: {
        seven_day: { pct, resets_at: null },
      } }));
      expect(screen.getByRole('tooltip').textContent).toBe(`ClaudeWeek${pct}%CodexUsage data unavailable.`);
    }
  });

  it('shows each provider that is on and whose usage may be read, and asks only for those', async () => {
    vi.mocked(isTauri).mockReturnValue(true);
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const seven_day = (pct: number) => ({ ts: Date.now(), limits: { seven_day: { pct, resets_at: future(2) } } });
    const request = vi.spyOn(api, 'accountUsage').mockImplementation(async (provider) => seven_day(provider === 'personal' ? 10 : 90));
    const tooltip = () => screen.getByRole('tooltip');
    const accounts = () => within(tooltip()).getAllByRole('img').map((icon) => icon.getAttribute('aria-label'));
    try {
      // Without the two from the start, whose limits were the only ones that kept the clock going.
      useProviderStore.setState({ providers: testProviders([testProvider(), testProvider({ id: 'quiet', name: 'Quiet', usage: false })], { enabled: false }, { enabled: false }) });
      const client = showAccount();
      fireEvent.focus(screen.getByRole('button', { name: 'Usage' }));
      await waitFor(() => expect(tooltip().textContent).toBe('PersonalWeek10%Resets in 2h'));
      expect(accounts()).toEqual(['Personal']);
      expect(request.mock.calls).toEqual([['personal']]);
      expect(within(tooltip()).getByRole('img').querySelector<HTMLElement>('span')?.style.background).toBe('var(--project-1)');
      // From here on no answer comes, so only the clock can change what it says.
      const answer = request.getMockImplementation()!;
      request.mockReturnValue(new Promise(() => {}));
      await act(() => vi.advanceTimersByTimeAsync(61 * 60_000));
      expect(tooltip().textContent).toMatch(/Resets in 59m/);
      request.mockImplementation(answer);

      act(() => useProviderStore.setState({ providers: testProviders() }));
      // The answer of Personal is an hour old by now.
      await waitFor(() => expect(tooltip().textContent).toMatch(/^ClaudeWeek90%.*PersonalWeek~10%.*CodexWeek90%/));
      expect(accounts()).toEqual(['Claude', 'Personal', 'Codex']);

      request.mockClear();
      act(() => useProviderStore.setState({ providers: testProviders([testProvider({ usage: false })], {}, { enabled: false }) }));
      expect(accounts()).toEqual(['Claude']);
      client.setQueryData(['account-usage', 'claude'], null, { updatedAt: Date.now() - 6000 });
      fireEvent.focus(window);
      expect(request.mock.calls).toEqual([['claude']]);

      act(() => useProviderStore.setState({ providers: testProviders([], { usage: false }, { enabled: false }) }));
      expect(screen.queryByRole('button', { name: 'Usage' })).toBeNull();
    } finally {
      vi.useRealTimers();
      request.mockRestore();
      vi.mocked(isTauri).mockReturnValue(false);
    }
  });

  it('offers Compact at the context warning threshold', () => {
    const onCompact = vi.fn();
    useSessionStore.getState().applyEvents('s1', [snap(1, 79, null)]);
    show({ onCompact });
    expect(screen.queryByRole('button', { name: 'Compact' })).toBeNull();
    fireEvent.click(screen.getByRole('status'));
    expect(onCompact).not.toHaveBeenCalled();
  });

  it('fires Compact from the context indicator when usage is high', () => {
    const onCompact = vi.fn();
    useSessionStore.getState().applyEvents('s1', [snap(1, 80, null)]);
    const { rerender } = show({ onCompact });
    fireEvent.click(screen.getByRole('button', { name: 'Compact' }));
    expect(onCompact).toHaveBeenCalledOnce();
    rerender(<TooltipProvider><UsageIndicators sessionId="s1" onCompact={onCompact} compactDisabled /></TooltipProvider>);
    expect((screen.getByRole('button', { name: 'Compact' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('limits lấy snapshot mới nhất, không bị event cũ ghi đè', () => {
    const st = useSessionStore.getState();
    st.applyLimits('claude', { ts: 2000, limits: { five_hour: { pct: 50, resets_at: null } } });
    st.applyLimits('claude', { ts: 1000, limits: { five_hour: { pct: 10, resets_at: null } } });
    expect(useSessionStore.getState().limits.claude?.five_hour?.pct).toBe(50);
  });

  it('keeps account usage when a reopened session replays a quota snapshot and accepts the next window', () => {
    const st = useSessionStore.getState();
    const resets_at = '2026-12-01T00:00:00Z';
    st.applyLimits('codex', { ts: 1000, limits: { five_hour: { pct: 58, resets_at } } });
    st.applyEvents('reopened', [{
      ...snap(2000, null, { five_hour: { pct: 74, resets_at } }), provider: 'codex',
    }]);
    expect(useSessionStore.getState().limits.codex?.five_hour?.pct).toBe(58);
    st.applyLimits('codex', { ts: 3000, limits: {
      five_hour: { pct: 4, resets_at: '2026-12-01T05:00:00Z' },
    } });
    expect(useSessionStore.getState().limits.codex?.five_hour?.pct).toBe(4);
  });

  it.each(['missing', 'error'])('shows unavailable after an account probe reports %s', async (failure) => {
    vi.mocked(isTauri).mockReturnValue(true);
    const snapshot = { ts: Date.now(), limits: { seven_day: { pct: 22, resets_at: null } } };
    const request = vi.spyOn(api, 'accountUsage').mockImplementation(async (engine) =>
      engine === 'claude' ? snapshot : null);
    try {
      const client = showAccount(<UsageIndicators sessionId="s1" />);
      fireEvent.focus(screen.getByRole('button', { name: 'Usage' }));
      await waitFor(() => expect(screen.getByRole('tooltip').textContent).toBe('ClaudeWeek22%CodexUsage data unavailable.'));
      request.mockImplementation(async (engine) => {
        if (engine === 'claude' && failure === 'error') throw new Error('probe failed');
        return null;
      });
      await act(async () => { await client.invalidateQueries({ queryKey: ['account-usage', 'claude'] }); });
      await waitFor(() => expect(screen.getByRole('tooltip').textContent).toBe('ClaudeUsage data unavailable.CodexUsage data unavailable.'));
      expect(screen.getByRole('status', { name: /^Context used/ })).toBeTruthy();
    } finally {
      request.mockRestore();
      vi.mocked(isTauri).mockReturnValue(false);
    }
  });

  it('refreshes account limits on open and window focus and merges partial poll results', async () => {
    vi.mocked(isTauri).mockReturnValue(true);
    const now = Date.now();
    const request = vi.spyOn(api, 'accountUsage')
      .mockResolvedValueOnce(null).mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ ts: now - 10, limits: {
        five_hour: { pct: 15, resets_at: null }, seven_day: { pct: 22, resets_at: null },
      } })
      .mockResolvedValue(null);
    try {
      const client = showAccount(<UsageIndicators sessionId="s1" />);
      await act(async () => {});
      expect(request.mock.calls).toEqual([['claude'], ['codex']]);
      const state = useSessionStore.getState();
      act(() => {
        state.applyEvents('s1', [snap(1, 40, null)]);
        state.applyLimits('claude', { ts: now, limits: { five_hour: { pct: 38, resets_at: null } } });
      });
      client.setQueryData(['account-usage', 'claude'], null, { updatedAt: Date.now() - 6000 });
      fireEvent.focus(screen.getByRole('button', { name: 'Usage' }));
      // The newer five hours stay, and the week comes from the answer.
      await waitFor(() => expect(screen.getByRole('tooltip').textContent).toMatch(/^ClaudeSession \(5h\)38%Week22%/));
      expect(request.mock.calls).toEqual([['claude'], ['codex'], ['claude']]);
      expect(screen.getByRole('status', { name: /^Context used 40%/ })).toBeTruthy();
      client.setQueryData(['account-usage', 'codex'], null, { updatedAt: Date.now() - 6000 });
      fireEvent.focus(window);
      expect(request.mock.calls).toEqual([['claude'], ['codex'], ['claude'], ['codex']]);
    } finally {
      request.mockRestore();
      vi.mocked(isTauri).mockReturnValue(false);
    }
  });
});
