// The Settled group below the list of sessions: settled sessions, newest first, ten at a time.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { CloseSessionDialog } from '@/components/session/CloseSessionDialog';
import { Sidebar } from '@/components/layout/Sidebar';
import { SessionList } from '@/components/session/SessionList';
import { TooltipProvider } from '@/components/ui/tooltip';
import { api } from '@/lib/api';
import { qk } from '@/lib/queries';
import type { Project, Session } from '@/lib/types';
import { usePanelStore } from '@/stores/usePanelStore';
import { useUiStore } from '@/stores/useUiStore';
import { testSession } from './testSession';

vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => true }));
vi.mock('@/lib/api', () => ({
  api: { projectList: vi.fn(), sessionList: vi.fn(), sideChatList: async () => [], historyStored: vi.fn(), worktreeList: vi.fn(), sessionResume: vi.fn(), sessionClose: vi.fn(),
    projectSettingsGet: vi.fn(async () => null) },
  errMsg: String,
  errCode: () => undefined,
}));

const project = { id: 'p1', name: 'Project', path: '/project' } as Project;
let listed: Session[];
let settled: Session[];
let client: QueryClient;

beforeAll(() => {
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
});

beforeEach(() => {
  listed = [testSession({ id: 'open', title: 'Open task', created_at: 100 })];
  // Twelve settled sessions; the newest is "Old task 12".
  settled = Array.from({ length: 12 }, (_, index) =>
    testSession({ id: `s${index + 1}`, title: `Old task ${index + 1}`, listed: false, status: 'done', created_at: index + 1 }));
  vi.mocked(api.projectList).mockResolvedValue([project]);
  vi.mocked(api.sessionList).mockImplementation(async () => listed);
  vi.mocked(api.worktreeList).mockResolvedValue([]);
  // History also has the listed sessions, which the group leaves out.
  vi.mocked(api.historyStored).mockImplementation(async (_, projectId) =>
    [...listed, ...settled].filter((session) => session.project_id === projectId).map((session) => ({ session, project_name: 'Project', snippet: null })));
  useUiStore.setState({ projectId: 'p1', screen: 'projects', sessionByProject: { p1: 'open' }, statuses: {}, newSessions: {}, newSessionChats: {} });
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(qk.projects, [project]);
});

function renderList() {
  render(<QueryClientProvider client={client}><TooltipProvider><SessionList project={project} /></TooltipProvider></QueryClientProvider>);
}

const group = () => screen.findByRole('button', { name: /^Settled \d+$/ });
const titles = () => within(screen.getByRole('list', { name: 'Settled threads' })).queryAllByRole('button')
  .filter((button) => !button.hasAttribute('data-unsettle-session')).map((button) => button.textContent);
const refresh = () => act(async () => { await client.invalidateQueries({ queryKey: qk.allSessions }); });

it('shows the number of settled sessions, collapsed, and ten of them at a time, newest first', async () => {
  renderList();
  const toggle = await group();
  expect(toggle.textContent).toBe('Settled 12');
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  expect(screen.queryByText('Old task 12')).toBeNull();
  // It is a button, so the keyboard opens it too.
  expect(toggle.tagName).toBe('BUTTON');

  fireEvent.click(toggle);
  expect(toggle.getAttribute('aria-expanded')).toBe('true');
  expect(titles()).toEqual(Array.from({ length: 10 }, (_, index) => `Old task ${12 - index}`));
  fireEvent.click(screen.getByRole('button', { name: 'Show 2 more' }));
  expect(titles()).toHaveLength(12);
  expect(screen.queryByRole('button', { name: /more$/ })).toBeNull();
  expect(screen.getByRole('button', { name: /^Open task/ })).toBeTruthy();
});

it('leads from the last session into the group with the arrow keys', async () => {
  render(<QueryClientProvider client={client}><TooltipProvider><Sidebar /></TooltipProvider></QueryClientProvider>);
  const header = await group();
  (await screen.findByRole('button', { name: /^Open task/ })).focus();
  const down = () => fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
  down();
  expect(document.activeElement).toBe(header);
  // Enter on a button is a click.
  fireEvent.click(header);
  down();
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Old task 12' }));
});

it('shows a settled session when it is chosen, and leaves it settled', async () => {
  renderList();
  fireEvent.click(await group());
  fireEvent.click(screen.getByRole('button', { name: 'Old task 3' }));
  await vi.waitFor(() => expect(useUiStore.getState().sessionByProject.p1).toBe('s3'));
  expect(screen.getByRole('button', { name: 'Old task 3' }).getAttribute('aria-current')).toBe('page');
  expect(titles()).toContain('Old task 3');
});

it('names the branch of a settled session only when it ran in a worktree', async () => {
  settled = [testSession({ id: 's1', title: 'In a worktree', listed: false, worktree: true, branch: 'fix/login' }),
    testSession({ id: 's2', title: 'In the folder', listed: false })];
  renderList();
  fireEvent.click(await group());
  expect(document.querySelector('[data-settled-id="s1"]')!.textContent).toContain('fix/login');
  expect(document.querySelector('[data-settled-id="s2"]')!.textContent).not.toContain('Project folder');
});

it('follows a session that is settled and one that is continued', async () => {
  renderList();
  fireEvent.click(await group());
  // The open one is settled.
  const [open] = listed;
  listed = [];
  settled = [...settled, { ...open, listed: false, created_at: 200 }];
  await refresh();
  expect((await group()).textContent).toBe('Settled 13');
  expect(titles()[0]).toBe('Open task');
  // A message continues "Old task 12", which is in the list again.
  listed = [{ ...settled[11], listed: true }];
  settled = settled.filter(({ id }) => id !== 's12');
  await refresh();
  expect((await group()).textContent).toBe('Settled 12');
  expect(titles()).not.toContain('Old task 12');
  expect(screen.getByRole('button', { name: /^Old task 12/ })).toBeTruthy();
});

it('brings a settled session back to the list with its Unsettle button', async () => {
  vi.mocked(api.sessionResume).mockImplementation(async (id) => {
    const session = { ...settled.find((item) => item.id === id)!, listed: true };
    listed = [...listed, session];
    settled = settled.filter((item) => item.id !== id);
    return session;
  });
  renderList();
  fireEvent.click(await group());
  fireEvent.click(screen.getByRole('button', { name: 'Unsettle thread Old task 12' }));
  await vi.waitFor(async () => expect((await group()).textContent).toBe('Settled 11'));
  expect(api.sessionResume).toHaveBeenCalledExactlyOnceWith('s12');
  expect(titles()).not.toContain('Old task 12');
  expect(screen.getByRole('button', { name: /^Old task 12/ })).toBeTruthy();
});

it('deletes a settled session from its context menu, also when a side chat of it is open', async () => {
  vi.mocked(api.sessionClose).mockImplementation(async (id) => {
    settled = settled.filter((item) => item.id !== id);
    return null;
  });
  usePanelStore.setState({ panels: { s12: { tabs: [{ kind: 'side', id: 'side-1' }], active: 'side-1' } } });
  // What its agent said last is old.
  useUiStore.setState({ statuses: { s12: { state: 'working' } } });
  renderList();
  render(<QueryClientProvider client={client}><CloseSessionDialog /></QueryClientProvider>);
  fireEvent.click(await group());
  fireEvent.contextMenu(screen.getByRole('button', { name: 'Old task 12' }));
  const menu = within(await screen.findByRole('menu', { name: 'Options for thread Old task 12' }));
  expect(menu.getAllByRole('menuitem').map(({ textContent }) => textContent)).toEqual(['View log', 'Rename', 'Delete thread']);
  fireEvent.click(menu.getByRole('menuitem', { name: 'Delete thread' }));
  const dialog = within(await screen.findByRole('alertdialog', { name: 'Delete “Old task 12”?' }));
  expect(dialog.queryByText(/will be stopped/)).toBeNull();
  fireEvent.click(dialog.getByRole('button', { name: 'Delete thread' }));
  await vi.waitFor(async () => expect((await group()).textContent).toBe('Settled 11'));
  // The backend ends the side chat with it.
  expect(api.sessionClose).toHaveBeenCalledExactlyOnceWith('s12', { delete_session: true });
});

it('has no group when nothing is settled', async () => {
  settled = [];
  renderList();
  await screen.findByRole('button', { name: /^Open task/ });
  await act(async () => {});
  expect(screen.queryByRole('button', { name: /^Settled \d+$/ })).toBeNull();
});

it('shows every agent that a session ran with, once and oldest first, and leaves out one that never ran', async () => {
  listed = [testSession({
    id: 'open', title: 'Open task', engine: 'codex', provider_id: 'codex',
    earlier_threads: [
      { engine: 'claude', provider_id: 'claude', engine_session_id: 'c1' },
      // Another account of an agent that is already shown, and one of the current agent.
      { engine: 'claude', provider_id: 'personal', engine_session_id: 'p1' },
      { engine: 'codex', provider_id: 'work', engine_session_id: 'w1' },
      { engine: 'echo', provider_id: 'echo', engine_session_id: null },
    ],
  })];
  renderList();
  await screen.findByRole('button', { name: /^Open task/ });
  const row = document.querySelector('[data-session-id="open"]')!;
  expect([...row.querySelectorAll('[data-engine]')].map((icon) => icon.getAttribute('aria-label'))).toEqual(['Claude', 'Codex']);
});

it('moves a session whose agent works to the Working shelf, and back to the list when it stops', async () => {
  listed = [testSession({ id: 'open', title: 'Open task', created_at: 100 }), testSession({ id: 'busy', title: 'Busy task', status: 'working', created_at: 50 })];
  renderList();
  const shelf = await screen.findByRole('list', { name: 'Working threads' });
  expect(within(shelf).getByRole('button', { name: /^Busy task/ })).toBeTruthy();
  expect(screen.getAllByRole('button', { name: /^Busy task/ })).toHaveLength(1);
  expect(screen.getByRole('button', { name: /^Working \d+$/ }).textContent).toBe('Working 1');
  act(() => useUiStore.getState().setStatus('busy', { state: 'idle' }));
  expect(screen.queryByRole('list', { name: 'Working threads' })).toBeNull();
  expect(screen.getByRole('button', { name: /^Busy task/ })).toBeTruthy();
});
