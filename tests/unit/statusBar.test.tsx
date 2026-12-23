import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { StatusBar } from '@/components/layout/StatusBar';
import { Toaster } from '@/components/ui/toast';
import { TooltipProvider } from '@/components/ui/tooltip';
import { api } from '@/lib/api';
import { qk } from '@/lib/queries';
import { useUiStore } from '@/stores/useUiStore';
import { version } from '../../src-tauri/tauri.conf.json';

vi.mock('@tauri-apps/api/core', () => ({
  isTauri: () => true,
  invoke: vi.fn(),
}));

it('opens the folder on view in Rex and reports launch errors', async () => {
  const appInfo = vi.spyOn(api, 'appInfo').mockImplementation(() => new Promise(() => {}));
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  const info = { hc_connected: true, hc_path: '/bin/hc', node_path: '/bin/node' };
  const open = vi.spyOn(api, 'openInRex')
    .mockResolvedValueOnce(undefined)
    .mockRejectedValueOnce({ message: 'Could not open the folder in Rex.' });
  render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <StatusBar folder={{ projectId: 'project', sessionId: 'session' }} />
        <Toaster />
      </TooltipProvider>
    </QueryClientProvider>,
  );

  expect(screen.getByText('Checking hc…')).toBeTruthy();
  expect(screen.getByText(`v${version}`)).toBeTruthy();
  act(() => { client.setQueryData(qk.appInfo, { ...info, hc_connected: false, hc_path: null }); });
  expect(await screen.findByText('hc not installed')).toBeTruthy();
  act(() => { client.setQueryData(qk.appInfo, { ...info, hc_connected: false }); });
  expect(await screen.findByText('hc not connected')).toBeTruthy();
  act(() => { client.setQueryData(qk.appInfo, info); });
  expect(await screen.findByText('hc connected')).toBeTruthy();
  expect(screen.queryByText(/^(Development|Production)$/)).toBeNull();
  const button = screen.getByRole('button', { name: 'Terminal' });
  fireEvent.click(button);
  expect(open).toHaveBeenCalledExactlyOnceWith({ projectId: 'project', sessionId: 'session' });
  fireEvent.click(button);
  expect(await screen.findByText('Could not open the folder in Rex.')).toBeTruthy();
  open.mockRestore();
  appInfo.mockRestore();
});

it.each([
  ['one working and one waiting', { a: 'working', b: 'blocked', c: 'idle' }, ['1 running', '1 waiting']],
  ['only waiting', { b: 'blocked' }, ['1 waiting']],
] as const)('counts running and waiting sessions apart: %s', (_, states, expected) => {
  const appInfo = vi.spyOn(api, 'appInfo').mockImplementation(() => new Promise(() => {}));
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  client.setQueryData(qk.appInfo, { hc_connected: true, hc_path: '/bin/hc', node_path: '/bin/node' });
  useUiStore.setState({ statuses: Object.fromEntries(Object.entries(states).map(([id, state]) => [id, { state }])) });
  render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <StatusBar folder={null} />
      </TooltipProvider>
    </QueryClientProvider>,
  );

  expect(screen.getAllByText(/^\d+ (running|waiting)$/).map((node) => node.textContent)).toEqual(expected);
  appInfo.mockRestore();
});
