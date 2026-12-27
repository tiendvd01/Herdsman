// The actions of the project and the other terminals of the folder in the card "Thread details".
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { DetailsActions } from '@/components/session/details/DetailsActions';
import { DetailsTerminals } from '@/components/session/details/DetailsTerminals';
import { api, type TerminalRef } from '@/lib/api';
import { qk } from '@/lib/queries';
import type { Folder, ProjectAction } from '@/lib/types';
import { usePanelStore } from '@/stores/usePanelStore';
import { useUiStore } from '@/stores/useUiStore';

vi.mock('@/lib/api', () => ({
  api: { projectActionList: vi.fn(), projectActionRun: vi.fn(), folderTerminalList: vi.fn(), openInZed: vi.fn(async () => {}) },
  errMsg: String,
}));

const SETUP: ProjectAction = { id: 'setup', name: 'Worktree setup', command: 'pnpm install', on_worktree_create: true };
const DEV: ProjectAction = { id: 'dev', name: 'Dev server', command: 'pnpm dev', on_worktree_create: false };
const TESTS: ProjectAction = { id: 'tests', name: 'Tests', command: 'pnpm test', on_worktree_create: false };
const FOLDER: Folder = { projectId: 'p1', sessionId: 's1', path: '/worktrees/login' };
let terminals: TerminalRef[];

const terminal = (address: string, action?: string, name?: string, exit?: string): TerminalRef => ({ address, state: 'live', labels: {
  ...(action && { 'herdsman.action': action }), ...(name && { 'herdsman.action_name': name }), ...(exit && { 'herdsman.exit': exit }),
} });

beforeEach(() => {
  vi.clearAllMocks();
  terminals = [];
  vi.mocked(api.projectActionList).mockResolvedValue([SETUP, DEV, TESTS]);
  vi.mocked(api.folderTerminalList).mockImplementation(async () => [...terminals]);
  vi.mocked(api.projectActionRun).mockImplementation(async (_, id) => {
    const running = terminals.find(({ labels }) => labels?.['herdsman.action'] === id && !labels['herdsman.exit']);
    if (running) return running;
    const started = terminal(`new-${id}`, id, id);
    terminals.push(started);
    return started;
  });
  usePanelStore.setState({ panels: {} });
  useUiStore.setState({ terminalNames: {}, lastActions: {}, selectedTerminals: {}, rightOpen: false, detailsOver: true });
});

function show(folder: Folder | null = FOLDER) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <DetailsActions projectId="p1" folder={folder} />
      {folder && <DetailsTerminals projectId="p1" folder={folder} />}
    </QueryClientProvider>,
  );
  return client;
}

const press = async (name: string) => fireEvent.click(await screen.findByRole('button', { name }));
const shown = (address: string) => waitFor(() => expect(useUiStore.getState())
  .toMatchObject({ rightOpen: true, detailsOver: false, selectedTerminals: { [FOLDER.path]: address } }));

it('runs an action, shows its terminal and says that it runs', async () => {
  show();
  await press('Run Dev server');
  await shown('new-dev');
  expect(api.projectActionRun).toHaveBeenCalledWith(FOLDER, 'dev');
  expect(useUiStore.getState().lastActions).toEqual({ p1: 'dev' });
  expect((await screen.findByRole('button', { name: 'Show the terminal of Dev server, running' })).textContent).toBe('Running');
  expect(screen.queryByRole('region', { name: 'Terminals' })).toBeNull();
});

it('shows the terminal of an action that already runs', async () => {
  terminals = [terminal('t1', 'dev', 'Dev server')];
  show();
  await screen.findByRole('button', { name: 'Show the terminal of Dev server, running' });
  await press('Run Dev server');
  await shown('t1');
  expect(terminals).toHaveLength(1);
});

it('shows the output of the last run that failed, and the name runs it again', async () => {
  terminals = [terminal('t1', 'tests', 'Tests', '0'), terminal('t2', 'tests', 'Tests', '1')];
  show();
  await press('Show the terminal of Tests, failed');
  await shown('t2');
  expect(api.projectActionRun).not.toHaveBeenCalled();
  await press('Run Tests');
  await shown('new-tests');
  expect(await screen.findByRole('button', { name: 'Show the terminal of Tests, running' })).toBeTruthy();
});

it('says that the worktree setup runs, and then that it has failed', async () => {
  terminals = [terminal('t1', 'setup', 'Worktree setup')];
  const client = show();
  expect(await screen.findByRole('button', { name: 'Show the terminal of Worktree setup, running' })).toBeTruthy();
  terminals = [terminal('t1', 'setup', 'Worktree setup', '7')];
  await act(() => client.invalidateQueries({ queryKey: qk.folderTerminals(FOLDER.path) }));
  expect(await screen.findByRole('button', { name: 'Show the terminal of Worktree setup, failed' })).toBeTruthy();
});

it('runs nothing while the folder is missing, but lets the user edit', async () => {
  show(null);
  expect((await screen.findByRole<HTMLButtonElement>('button', { name: 'Run Dev server' })).disabled).toBe(true);
  expect(api.folderTerminalList).not.toHaveBeenCalled();
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Edit Dev server' }).disabled).toBe(false);
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Open in Zed' }).disabled).toBe(true);
});

it('opens the folder in Zed, and names the shortcut', async () => {
  show();
  const zed = await screen.findByRole('button', { name: 'Open in Zed' });
  expect(zed.getAttribute('aria-keyshortcuts')).toBeTruthy();
  fireEvent.click(zed);
  expect(api.openInZed).toHaveBeenCalledExactlyOnceWith(FOLDER);
  expect(useUiStore.getState().detailsOver).toBe(false);
});

it('offers to add an action while the project has none', async () => {
  vi.mocked(api.projectActionList).mockResolvedValue([]);
  show();
  fireEvent.click(await screen.findByRole('button', { name: 'Add action' }));
  expect(screen.getByRole('dialog', { name: 'Add action' })).toBeTruthy();
});

it('lists the terminals that belong to no action, and shows the chosen one', async () => {
  terminals = [
    terminal('t1', 'dev', 'Dev server'), terminal('t2'), terminal('t3', 'code-1', 'cargo test', '101'), terminal('t4', 'deleted', 'Old server'),
  ];
  show();
  const rows = within(await screen.findByRole('region', { name: 'Terminals' })).getAllByRole('button');
  expect(rows.map((row) => row.title)).toEqual(['Terminal 2', 'cargo test', 'Old server']);
  expect(rows.map((row) => row.lastElementChild?.textContent)).toEqual(['Terminal 2', 'Failed', 'Running']);
  fireEvent.click(rows[1]);
  await shown('t3');
  expect(usePanelStore.getState().panels.s1?.terminal).toBeTruthy();
});
