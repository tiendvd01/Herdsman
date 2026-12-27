import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { MessageList } from '@/components/conversation/MessageList';
import { useSessionStore } from '@/stores/useSessionStore';

vi.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: ({ count }: { count: number }) => ({
    getTotalSize: () => count * 120,
    containerRef: () => {},
    getVirtualItems: () => Array.from({ length: count }, (_, index) => ({ key: index, index, start: index * 120 })),
    scrollToIndex: () => {},
  }),
}));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  useSessionStore.getState().release('session');
  useSessionStore.getState().release('other');
});

it.each(['Claude', 'Codex'])('shows and restores live elapsed time for %s', (agentName) => {
  vi.useFakeTimers();
  const ts = Date.now();
  const store = useSessionStore.getState();
  const start = { type: 'status', state: 'working', kind: null, seq: 1, ts } as const;
  const pause = { ...start, state: 'blocked', kind: 'permission', seq: 2, ts: ts + 2000 } as const;
  const resume = { ...start, seq: 3, ts: ts + 3000 };
  store.applyEvents('session', [start]);
  const open = (id = 'session') => <MessageList sessionId={id} working agentName={agentName} />;
  const view = render(open());
  expect(screen.getByText('Working (0s)')).toBeTruthy();

  act(() => vi.advanceTimersByTime(2000));
  expect(screen.getByText('Working (2s)')).toBeTruthy();
  act(() => store.applyEvents('session', [
    { type: 'delta', message_id: 'message', text: 'Still here', seq: null, ts: Date.now() },
    { type: 'turn_usage', output_tokens: 120, seq: null, ts: Date.now() },
    pause,
  ]));
  expect(screen.getByText('Still here')).toBeTruthy();
  expect(screen.getByText('Waiting for input (2s · ↓ 120 tokens)')).toBeTruthy();
  act(() => vi.advanceTimersByTime(1000));
  expect(screen.getByText('Waiting for input (2s · ↓ 120 tokens)')).toBeTruthy();
  act(() => store.applyEvents('session', [resume]));
  expect(screen.getByText('Working (2s · ↓ 120 tokens)')).toBeTruthy();

  store.applyEvents('other', [{ ...start, ts: Date.now() }]);
  view.rerender(open('other'));
  expect(screen.getByText('Working (0s)')).toBeTruthy();
  view.unmount();
  store.release('session');
  vi.advanceTimersByTime(60_000);
  store.applyEvents('session', [start, pause, resume]);
  render(open());
  expect(screen.getByText('Working (1m 2s)')).toBeTruthy();
  act(() => store.applyEvents('session', [{ type: 'turn_usage', output_tokens: 150, seq: null, ts: Date.now() }]));
  expect(screen.getByText('Working (1m 2s · ↓ 150 tokens)')).toBeTruthy();

  act(() => store.applyEvents('session', [
    { ...pause, seq: 4, ts: Date.now() },
  ]));
  act(() => vi.advanceTimersByTime(10_000));
  expect(screen.getByText('Waiting for input (1m 2s · ↓ 150 tokens)')).toBeTruthy();
  act(() => store.applyEvents('session', [
    { type: 'tool_use', seq: 5, ts: Date.now(), tool_use_id: 'tool', tool: 'Bash', input: { command: 'echo test' } },
    { type: 'turn_end', seq: 6, interrupted: true, ts: Date.now(), duration_ms: 73000 },
    { ...start, state: 'idle', seq: 7, ts: Date.now() },
  ]));
  expect(screen.queryByText(/^Working \(/)).toBeNull();
  expect(screen.getByText(/Worked for 1m 2s · stopped/)).toBeTruthy();
  act(() => store.applyEvents('session', [{ ...start, seq: 8, ts: Date.now() }]));
  expect(screen.getByText('Working (0s)')).toBeTruthy();
});

it('says that it waits while only a background command runs, and counts the next turn on its own', () => {
  vi.useFakeTimers();
  const ts = Date.now();
  const store = useSessionStore.getState();
  const start = { type: 'status', state: 'working', kind: null } as const;
  store.applyEvents('session', [
    { ...start, seq: 1, ts },
    { type: 'turn_end', seq: 2, ts, interrupted: false, duration_ms: 10 },
    { ...start, kind: 'turn_complete', waiting: true, seq: 3, ts },
  ]);
  render(<MessageList sessionId="session" working agentName="Claude" />);
  expect(screen.getByText('Waiting (0s)')).toBeTruthy();
  act(() => vi.advanceTimersByTime(5000));
  expect(screen.getByText('Waiting (5s)')).toBeTruthy();
  act(() => store.applyEvents('session', [{ ...start, seq: 4, ts: Date.now() }]));
  expect(screen.getByText('Working (0s)')).toBeTruthy();
});

it('shows each message time and omits the standalone completion line', () => {
  const promptTime = new Date(2026, 10, 29, 13, 22);
  const replyTime = new Date(2026, 10, 29, 13, 23);
  const finished = new Date(2026, 10, 29, 13, 24);
  useSessionStore.getState().applyEvents('session', [
    { type: 'user_message', seq: 1, ts: promptTime.getTime(), text: 'Work', source: 'app' },
    { type: 'assistant_message', seq: 2, ts: replyTime.getTime(), message_id: 'answer', blocks: [{ kind: 'text', text: 'Result' }] },
    {
      type: 'turn_end', seq: 3, ts: finished.getTime(), interrupted: false, duration_ms: 72000,
    },
  ]);
  render(<MessageList sessionId="session" working={false} agentName="Codex" />);
  const [prompt, reply] = screen.getAllByText(/^1:2[23] PM$/, { selector: 'time' });
  expect(prompt.getAttribute('datetime')).toBe(promptTime.toISOString());
  expect(reply.getAttribute('datetime')).toBe(replyTime.toISOString());
  expect(prompt.closest('[data-align="end"]')?.textContent).toContain('Work');
  expect(reply.closest('[data-align="start"]')?.textContent).toContain('Result');
  expect(screen.queryByText(/Worked for|1:24 PM/)).toBeNull();
});
