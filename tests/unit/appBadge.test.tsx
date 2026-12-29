import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { PropsWithChildren } from 'react';
import { qk } from '@/lib/queries';
import { useAppBadge } from '@/lib/useAppBadge';
import { useUiStore } from '@/stores/useUiStore';
import { testSession } from './testSession';

const setBadgeCount = vi.hoisted(() => vi.fn(async (_count?: number) => {}));
vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => true, invoke: vi.fn() }));
vi.mock('@tauri-apps/api/window', () => ({ getCurrentWindow: () => ({ setBadgeCount }) }));

const finished = testSession({ id: 'finished', status: 'idle', completion_seq: 4 });

function mount(unread: number) {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  client.setQueryData(qk.sessionList, [
    finished,
    testSession({ id: 'asks', status: 'blocked' }),
    testSession({ id: 'failed', status: 'error' }),
    testSession({ id: 'works', status: 'working' }),
    testSession({ id: 'idle' }),
    testSession({ id: 'worker', coordinator_id: 'idle', completion_seq: 4 }),
  ]);
  client.setQueryData(qk.sideChats, [testSession({ id: 'aside', status: 'blocked', side_of: 'idle' })]);
  return renderHook(({ unread }) => useAppBadge(unread), {
    initialProps: { unread },
    wrapper: ({ children }: PropsWithChildren) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  useUiStore.setState({ statuses: {}, viewedCompletions: {}, closing: {} });
});

it('counts the threads that wait for the user or have news, and what is unread from GitHub', () => {
  const { rerender } = mount(2);
  expect(setBadgeCount).toHaveBeenLastCalledWith(6);

  act(() => useUiStore.getState().acknowledgeCompletion(finished));
  expect(setBadgeCount).toHaveBeenLastCalledWith(5);
  act(() => useUiStore.getState().setStatus('asks', { state: 'working', project_id: 'p1' }));
  expect(setBadgeCount).toHaveBeenLastCalledWith(4);
  rerender({ unread: 0 });
  expect(setBadgeCount).toHaveBeenLastCalledWith(2);
});

it('takes the number away when nothing is left', () => {
  mount(0);
  act(() => useUiStore.setState({ closing: { finished: true, asks: true, failed: true, aside: true } }));
  expect(setBadgeCount).toHaveBeenLastCalledWith(undefined);
});
