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
  const info = { hc_connected: true, hc_version: 'hc 0.1.23', hc_path: '/bin/hc', node_path: '/bin/node' };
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
  const hc = (await screen.findByText('hc connected')).parentElement!;
  // Only "hc" and the dot show; the state and the version are in the tooltip.
  expect(hc.querySelector('[aria-hidden="true"]:not(:empty)')?.textContent).toBe('hc');
  fireEvent.focus(hc);
  expect((await screen.findByRole('tooltip')).textContent).toBe('hc connectedVersion 0.1.23/bin/hc');
  fireEvent.blur(hc);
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
  ['one working and one waiting', { a: 'working', b: 'blocked', c: 'idle' }, ['1 running', '1 waiting for you']],
  ['only waiting', { b: 'blocked' }, ['1 waiting for you']],
  ['one working and one with a background task', { a: 'working', background: 'working' }, ['1 running', '1 waiting for a background task']],
] as const)('counts running and waiting sessions apart: %s', (_, states, expected) => {
  const appInfo = vi.spyOn(api, 'appInfo').mockImplementation(() => new Promise(() => {}));
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  client.setQueryData(qk.appInfo, { hc_connected: true, hc_path: '/bin/hc', node_path: '/bin/node' });
  client.setQueryData(qk.sessionList, [{ id: 'background', status: 'working', waiting: true }]);
  client.setQueryData(qk.sideChats, []);
  useUiStore.setState({ statuses: Object.fromEntries(Object.entries(states).map(([id, state]) => [id, { state }])) });
  render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <StatusBar folder={null} />
      </TooltipProvider>
    </QueryClientProvider>,
  );

  expect(screen.getAllByText(/^\d+ (running|waiting .+)$/).map((node) => node.textContent)).toEqual(expected);
  appInfo.mockRestore();
});

it('shows CPU, memory and disk in short, with their bars on hover, and opens Resources on click', async () => {
  const appInfo = vi.spyOn(api, 'appInfo').mockImplementation(() => new Promise(() => {}));
  const usage = vi.spyOn(api, 'systemUsage').mockResolvedValue({
    cpu_percent: 12.4, logical_cpus: 8, used_memory_bytes: 6 * 1024 ** 3, total_memory_bytes: 16 * 1024 ** 3,
    disk_available_bytes: 128 * 1024 ** 3, disk_total_bytes: 512 * 1024 ** 3,
  });
  useUiStore.setState({ screen: 'projects' });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TooltipProvider>
        <StatusBar folder={null} />
      </TooltipProvider>
    </QueryClientProvider>,
  );

  const button = await screen.findByRole('button', { name: 'Resources: CPU 12%, Memory 38%, Disk 75%' });
  expect(button.textContent).toBe('12%38%75%');
  expect(button.querySelectorAll('svg')).toHaveLength(3);
  fireEvent.focus(button);
  const tooltip = await screen.findByRole('tooltip');
  expect(tooltip.textContent).toBe('CPU12%8 logical CPUsMemory38%6.0 GiB / 16.0 GiBDisk75%128.0 GiB free of 512.0 GiB');
  expect(document.querySelectorAll('[data-state] [style*="width"]')).toHaveLength(3);
  fireEvent.click(button);
  expect(useUiStore.getState().screen).toBe('processes');
  usage.mockRestore();
  appInfo.mockRestore();
});

it('marks a share that runs high: yellow from 80%, red from 95%', async () => {
  const appInfo = vi.spyOn(api, 'appInfo').mockImplementation(() => new Promise(() => {}));
  const usage = vi.spyOn(api, 'systemUsage').mockResolvedValue({
    cpu_percent: 79, logical_cpus: 8, used_memory_bytes: 80, total_memory_bytes: 100, disk_available_bytes: 5, disk_total_bytes: 100,
  });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TooltipProvider>
        <StatusBar folder={null} />
      </TooltipProvider>
    </QueryClientProvider>,
  );

  expect((await screen.findByText('79%')).className).not.toMatch(/text-st-/);
  expect(screen.getByText('80%').className).toContain('text-st-blocked');
  expect(screen.getByText('95%').className).toContain('text-st-error');
  usage.mockRestore();
  appInfo.mockRestore();
});
