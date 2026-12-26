import { beforeEach, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AboutSettingsSection } from '@/components/settings/AboutSettingsSection';
import { Toaster } from '@/components/ui/toast';
import { checkForUpdate, useUpdateStore } from '@/stores/useUpdateStore';
import { useUiStore } from '@/stores/useUiStore';

const native = vi.hoisted(() => ({ check: vi.fn(), invoke: vi.fn(async () => {}) }));
vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => true, invoke: native.invoke }));
vi.mock('@tauri-apps/plugin-updater', () => ({ check: native.check }));
vi.mock('@/lib/platform', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/platform')>(), IS_MAC: true,
}));

const release = (version: string, download = vi.fn(async () => {})) =>
  ({ version, download, install: vi.fn(async () => {}), close: vi.fn(async () => {}) });
const button = (name: string) => screen.findByRole('button', { name });

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('PROD', true);
  useUpdateStore.setState({ step: 'idle', update: null, error: null });
  useUiStore.setState({ autoUpdate: true });
});

function renderAbout() {
  render(<><AboutSettingsSection /><Toaster /></>);
}

it('downloads a new version by itself and restarts only when asked to', async () => {
  const next = release('9.0.0');
  native.check.mockResolvedValue(next);
  renderAbout();
  fireEvent.click(await button('Check for Updates'));
  expect(await screen.findByText('Herdsman v9.0.0 is ready to install.')).toBeTruthy();
  expect(next.install).not.toHaveBeenCalled();
  fireEvent.click(screen.getAllByRole('button', { name: 'Restart to Update' })[0]);
  await waitFor(() => expect(native.invoke).toHaveBeenCalledWith('exit_after_file_review', { restart: true }));
  expect(next.install).toHaveBeenCalledOnce();
});

it('only tells about a new version, and once, while automatic updates are off', async () => {
  renderAbout();
  fireEvent.click(screen.getByRole('switch', { name: 'Update automatically' }));
  expect(JSON.parse(localStorage.getItem('herdsman-ui')!).state.autoUpdate).toBe(false);
  const [first, second] = [release('9.0.1'), release('9.0.1')];
  native.check.mockResolvedValueOnce(first).mockResolvedValueOnce(second);
  await act(checkForUpdate);
  await act(checkForUpdate);
  expect(screen.getAllByText('Herdsman v9.0.1 is available.')).toHaveLength(1);
  expect(first.close).toHaveBeenCalledOnce();
  expect(second.download).not.toHaveBeenCalled();
  fireEvent.click(await button('Update to v9.0.1'));
  expect(await screen.findByText('Herdsman v9.0.1 is ready to install.')).toBeTruthy();
  expect(second.download).toHaveBeenCalledOnce();
});

it('downloads the version it found when automatic updates are turned on', async () => {
  useUiStore.setState({ autoUpdate: false });
  const next = release('9.0.2');
  native.check.mockResolvedValue(next);
  await checkForUpdate();
  renderAbout();
  fireEvent.click(screen.getByRole('switch', { name: 'Update automatically' }));
  await waitFor(() => expect(next.download).toHaveBeenCalledOnce());
});

it('shows why a download failed, and leaves that version to the user', async () => {
  const broken = () => release('9.0.3', vi.fn(async () => { throw 'The signature verification failed'; }));
  const [first, again, fixed] = [broken(), broken(), release('9.0.4')];
  native.check.mockResolvedValueOnce(first).mockResolvedValueOnce(again).mockResolvedValueOnce(fixed);
  renderAbout();
  await act(checkForUpdate);
  expect(screen.getByText('The signature verification failed')).toBeTruthy();
  expect(screen.getByText('Could not download Herdsman v9.0.3: The signature verification failed')).toBeTruthy();
  await act(checkForUpdate);
  expect(again.download).not.toHaveBeenCalled();
  expect(await button('Update to v9.0.3')).toBeTruthy();
  await act(checkForUpdate);
  expect(fixed.download).toHaveBeenCalledOnce();
});

it('tells how a check ended', async () => {
  native.check.mockRejectedValueOnce('No connection').mockResolvedValueOnce(null);
  renderAbout();
  fireEvent.click(await button('Check for Updates'));
  expect(await screen.findByText('No connection')).toBeTruthy();
  fireEvent.click(await button('Check for Updates'));
  expect(await screen.findByText('This is the latest version.')).toBeTruthy();
  expect(screen.queryByText('No connection')).toBeNull();
});

it('offers no updates in a build that cannot install them', () => {
  vi.stubEnv('PROD', false);
  renderAbout();
  expect(screen.getByText('This build does not update itself.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Check for Updates' })).toBeNull();
  expect(screen.queryByRole('switch')).toBeNull();
});
