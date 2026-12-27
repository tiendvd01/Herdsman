import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { PropsWithChildren } from 'react';
import { api } from '@/lib/api';
import { useStartScreen } from '@/lib/useStartScreen';
import { testSession } from './testSession';

vi.mock('@/lib/api', () => ({ api: { projectList: vi.fn(), sessionList: vi.fn() } }));

const screen = () => document.getElementById('start-screen');

function start() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  renderHook(useStartScreen, {
    wrapper: ({ children }: PropsWithChildren) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  });
}

beforeEach(() => {
  document.body.innerHTML = '<div id="start-screen"></div>';
  Element.prototype.animate = vi.fn(() => ({ finished: Promise.resolve() })) as never;
  vi.mocked(api.projectList).mockResolvedValue([]);
});

it('stays until the projects and their sessions are there', async () => {
  let answer!: (sessions: ReturnType<typeof testSession>[]) => void;
  vi.mocked(api.sessionList).mockReturnValue(new Promise((resolve) => { answer = resolve; }));
  start();
  await waitFor(() => expect(api.projectList).toHaveBeenCalled());
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(screen()).not.toBeNull();
  answer([testSession()]);
  await waitFor(() => expect(screen()).toBeNull());
});

it('does not hide the app when the sessions cannot be read', async () => {
  vi.mocked(api.sessionList).mockRejectedValue(new Error('locked'));
  start();
  await waitFor(() => expect(screen()).toBeNull());
});
