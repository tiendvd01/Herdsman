import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AppShell } from '@/components/layout/AppShell';
import { qk } from '@/lib/queries';
import { isDirty, usePanelStore } from '@/stores/usePanelStore';
import { useUpdateStore } from '@/stores/useUpdateStore';
import { fileOnView, resetPanels } from './testPanel';

const native = vi.hoisted(() => ({
  isMac: false,
  invoke: vi.fn(async () => false),
  listen: vi.fn(async (_name: string, _callback: (event: { payload: boolean }) => void) => () => {}),
  onCloseRequested: vi.fn(async (_callback: (event: { preventDefault: () => void }) => void) => () => {}),
  check: vi.fn(),
}));

vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => true, invoke: native.invoke }));
vi.mock('@tauri-apps/api/event', () => ({ listen: native.listen }));
vi.mock('@tauri-apps/api/window', () => ({ getCurrentWindow: () => ({ onCloseRequested: native.onCloseRequested, setBadgeCount: async () => {} }) }));
vi.mock('@tauri-apps/plugin-updater', () => ({ check: native.check }));
vi.mock('@/lib/platform', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/platform')>(),
  get IS_MAC() { return native.isMac; },
}));
vi.mock('@/components/layout/PullRequests', () => ({ usePullRequests: () => ({ unread: 0, projectQuery: { data: [] } }) }));
vi.mock('@/components/layout/Issues', () => ({ IssuesView: () => null, useIssueMentions: () => ({}) }));
vi.mock('@/components/notes/NoteCard', () => ({ useDueNotes: () => 0 }));
vi.mock('@/components/project/ProjectBar', () => ({ ProjectBar: () => null }));
vi.mock('@/components/layout/NavigationRail', () => ({ NavigationRail: () => null }));
vi.mock('@/components/layout/StatusBar', async () => ({
  StatusBar: (await import('@/components/layout/UpdateButton')).UpdateButton,
}));
vi.mock('@/components/layout/Sidebar', () => ({ Sidebar: () => null }));
vi.mock('@/components/session/SessionPane', () => ({ SessionPane: () => null }));
vi.mock('@/components/layout/ZoomIndicator', () => ({ ZoomIndicator: () => null }));
vi.mock('@/components/panels/RightPanel', () => ({ RightPanel: () => null }));
vi.mock('@/lib/zoomShortcuts', () => ({ useZoomEffect: () => {} }));

afterEach(() => {
  cleanup();
  native.isMac = false;
  vi.unstubAllEnvs();
  resetPanels();
  useUpdateStore.setState({ step: 'idle', update: null, error: null });
  vi.clearAllMocks();
});

const file = (sessionId: string) => fileOnView(sessionId)!;

/** Opens a file with unsaved edits in the side panel of a session. */
function edit(sessionId: string, path = 'note.txt') {
  usePanelStore.setState(({ panels }) => ({ panels: { ...panels, [sessionId]: { active: path, tabs: [...panels[sessionId]?.tabs ?? [], {
    kind: 'file', id: path, folder: { projectId: 'p', sessionId }, path, name: path,
    document: { text: 'saved', writable: true }, draft: 'unsaved',
  }] } } }));
}

function renderShell() {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  client.setQueryData(qk.sessionList, []);
  client.setQueryData(qk.sideChats, []);
  render(<QueryClientProvider client={client}><AppShell /></QueryClientProvider>);
}

it('downloads the update and reviews drafts before installing and restarting', async () => {
  vi.stubEnv('PROD', true);
  native.isMac = true;
  const download = vi.fn(async () => {});
  const install = vi.fn(async () => {});
  native.check.mockResolvedValue({ version: '0.1.2', download, install });
  edit('s1');
  renderShell();
  const restart = await screen.findByRole('button', { name: 'Restart to Update' });
  expect(download).toHaveBeenCalledOnce();
  fireEvent.click(restart);
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(install).not.toHaveBeenCalled();
  expect(file('s1').draft).toBe('unsaved');

  fireEvent.click(restart);
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(native.invoke).toHaveBeenCalledWith('exit_after_file_review', { restart: true }));
  expect(native.invoke).toHaveBeenNthCalledWith(1, 'project_file_save', {
    projectId: 'p', sessionId: 's1', path: 'note.txt', baseline: 'saved', text: 'unsaved',
  });
  expect(native.invoke.mock.invocationCallOrder[0]).toBeLessThan(install.mock.invocationCallOrder[0]);
  expect(install.mock.invocationCallOrder[0]).toBeLessThan(native.invoke.mock.invocationCallOrder[1]);
});

it('leaves macOS window closing to the native handler and reviews drafts on quit', () => {
  native.isMac = true;
  edit('s1');
  renderShell();
  expect(native.onCloseRequested).not.toHaveBeenCalled();

  const quit = native.listen.mock.calls.find(([event]) => event === 'review-files-before-quit')?.[1];
  expect(quit).toBeDefined();
  act(() => quit?.({ payload: false }));
  expect(screen.getByRole('button', { name: 'Save' })).toBeTruthy();
  expect(native.invoke).not.toHaveBeenCalled();
});

it('holds a native close request until the drafts of all sessions have been reviewed', async () => {
  edit('s2', 'other.txt');
  edit('s1');
  edit('s1', 'second.txt');
  renderShell();
  const preventDefault = vi.fn();
  const closeRequested = native.onCloseRequested.mock.calls[0][0];
  act(() => closeRequested({ preventDefault }));
  expect(preventDefault).toHaveBeenCalledTimes(1);
  expect(native.invoke).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(file('s1').draft).toBe('unsaved');
  expect(native.invoke).not.toHaveBeenCalled();

  act(() => native.listen.mock.calls[0][1]({ payload: false }));
  expect(screen.getByRole('dialog', { name: 'Save changes to other.txt?' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
  expect(native.invoke).not.toHaveBeenCalled();
  fireEvent.click(within(await screen.findByRole('dialog', { name: 'Save changes to note.txt?' })).getByRole('button', { name: 'Save' }));
  fireEvent.click(within(await screen.findByRole('dialog', { name: 'Save changes to second.txt?' })).getByRole('button', { name: 'Discard' }));
  await waitFor(() => expect(native.invoke).toHaveBeenCalledWith('exit_after_file_review'));
  expect(native.invoke).toHaveBeenNthCalledWith(1, 'project_file_save', {
    projectId: 'p', sessionId: 's1', path: 'note.txt', baseline: 'saved', text: 'unsaved',
  });
  expect(['s1', 's2'].flatMap((view) => usePanelStore.getState().panels[view]!.tabs).some(isDirty)).toBe(false);
});
