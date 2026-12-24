// The terminals of a folder in the side panel: all its sessions and the new session chat share them.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { emit } from '@tauri-apps/api/event';
import { mockIPC } from '@tauri-apps/api/mocks';
import { CommandDialog } from '@/components/command/CommandDialog';
import { RightPanel } from '@/components/panels/RightPanel';
import { SessionPane } from '@/components/session/SessionPane';
import { Toaster } from '@/components/ui/toast';
import { TooltipProvider } from '@/components/ui/tooltip';
import { api, type TerminalRef } from '@/lib/api';
import { useBackendEvents } from '@/lib/events';
import { IS_MAC } from '@/lib/platform';
import { qk } from '@/lib/queries';
import type { Folder, FolderRef } from '@/lib/types';
import { useUiStore } from '@/stores/useUiStore';
import { testSession } from './testSession';

vi.mock('@/lib/api', () => ({
  api: {
    projectList: vi.fn(async () => []),
    sessionList: vi.fn(async () => []),
    worktreeList: vi.fn(async () => []),
    agentTree: vi.fn(async () => null),
    historyClaudeRunning: vi.fn(async () => []),
    folderTerminalList: vi.fn(),
    folderTerminalCreate: vi.fn(),
    folderTerminalStop: vi.fn(),
    projectActionList: vi.fn(async () => []),
    projectActionRun: vi.fn(),
  },
  errMsg: String,
}));
vi.mock('@/components/conversation/SessionView', () => ({
  SessionView: ({ session }: { session: { id: string } }) => <div data-testid={`session-view-${session.id}`} />,
}));
vi.mock('@/components/session/NewSessionChat', () => ({ NewSessionChat: () => <div>New session chat</div> }));
vi.mock('@/components/terminal/TerminalView', () => ({
  default: ({ address }: { address: string }) => <div>Connected to {address}</div>,
}));

const PROJECT = '/project';
const WORKTREE = '/worktrees/fix-login';
const pathOf = (folder: FolderRef) => (folder as Folder).path;
const folder = (sessionId?: string, path = PROJECT) => ({ projectId: 'p1', ...(sessionId && { sessionId }), path });

function renderPane() {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  client.setQueryData(qk.projects, [{ id: 'p1', name: 'Project', path: PROJECT }]);
  client.setQueryData(qk.sessionList, [
    testSession({ id: 's1', title: 'First' }),
    testSession({ id: 's2', title: 'Second' }),
    testSession({ id: 's3', title: 'Third', work_dir: WORKTREE, worktree: true, branch: 'fix-login' }),
  ]);
  client.setQueryData(qk.worktrees('p1'), [{ path: WORKTREE, branch: 'fix-login' }]);
  render(
    <QueryClientProvider client={client}>
      <TooltipProvider><SessionPane /><RightPanel /><CommandDialog /><Toaster /></TooltipProvider>
    </QueryClientProvider>,
  );
  return client;
}

const showSession = (id: string | null) => act(() => { useUiStore.getState().showSession('p1', id); });
const region = () => screen.getByRole('region', { name: 'Terminal panel' });
const panel = () => within(region());
async function createTerminal() {
  const create = await panel().findByRole<HTMLButtonElement>('button', { name: 'Create terminal' });
  await waitFor(() => expect(create.disabled).toBe(false));
  fireEvent.click(create);
}

beforeEach(() => {
  vi.clearAllMocks();
  const terminals = new Map<string, TerminalRef[]>();
  let next = 1;
  vi.mocked(api.folderTerminalList).mockImplementation(async (folder) => [...terminals.get(pathOf(folder)) ?? []]);
  vi.mocked(api.folderTerminalCreate).mockImplementation(async (folder) => {
    const path = pathOf(folder);
    const terminal = { address: `t${next++}`, state: 'live' };
    terminals.set(path, [...terminals.get(path) ?? [], terminal]);
    return terminal;
  });
  vi.mocked(api.folderTerminalStop).mockImplementation(async (folder, address) => {
    const path = pathOf(folder);
    terminals.set(path, (terminals.get(path) ?? []).filter((terminal) => terminal.address !== address));
  });
  useUiStore.setState({
    projectId: 'p1', sessionByProject: { p1: 's1' }, rightOpen: true, rightTab: 'agents', screen: 'projects',
    terminalsOpen: false, terminalNames: {}, selectedTerminals: {}, lastActions: {}, statuses: {}, closeRequest: null, closing: {},
  });
});

describe('terminals of the folder on view', () => {
  it('keeps the session on view while terminals open, switch and collapse', async () => {
    renderPane();
    const session = screen.getByTestId('session-view-s1');
    expect(api.folderTerminalCreate).not.toHaveBeenCalled();
    await createTerminal();
    const first = await panel().findByRole('tab', { name: 'Terminal 1' });
    expect(vi.mocked(api.folderTerminalCreate).mock.calls[0][0]).toEqual(folder('s1'));
    const connection = await panel().findByText('Connected to t1');
    expect(screen.getByTestId('session-view-s1')).toBe(session);
    expect(session.closest('[inert]')).toBeNull();

    fireEvent.click(panel().getByRole('button', { name: 'New terminal' }));
    expect(await panel().findByRole('tab', { name: 'Terminal 2', selected: true })).toBeTruthy();
    expect(await panel().findByText('Connected to t2')).toBeTruthy();
    expect(api.folderTerminalCreate).toHaveBeenCalledTimes(2);
    expect(connection.closest('[role="tabpanel"][hidden]')).toBeTruthy();

    fireEvent.mouseDown(first, { button: 0 });
    expect(connection.closest('[role="tabpanel"][hidden]')).toBeNull();
    const toggle = panel().getByRole('button', { name: 'Terminal', expanded: true });
    fireEvent.click(toggle);
    expect(panel().getByRole('tab', { name: 'Terminal 1', selected: true })).toBe(first);
    const second = panel().getByRole('tab', { name: 'Terminal 2' });
    expect(connection.closest('[hidden]')).toBeTruthy();
    expect(api.folderTerminalStop).not.toHaveBeenCalled();

    fireEvent.mouseDown(second, { button: 0 });
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(panel().getByRole('tab', { name: 'Terminal 2', selected: true })).toBe(second);
    fireEvent.click(toggle);
    fireEvent.click(second);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    fireEvent.mouseDown(first, { button: 0 });
    expect(panel().getByText('Connected to t1')).toBe(connection);

    const close = panel().getByRole('button', { name: 'Delete Terminal 1' });
    act(() => close.focus());
    fireEvent.keyDown(close, { ...(IS_MAC ? { metaKey: true } : { ctrlKey: true }), code: 'KeyW' });
    await waitFor(() => expect(panel().queryByText('Connected to t1')).toBeNull());
    expect(panel().getByRole('tab', { name: 'Terminal 1', selected: true }).getAttribute('title')).toBe('t2');
    expect(api.folderTerminalStop).toHaveBeenCalledExactlyOnceWith(folder('s1'), 't1');
    expect(useUiStore.getState().closeRequest).toBeNull();
  });

  it('brings the tab of a new terminal into view', async () => {
    const shown = vi.fn();
    Element.prototype.scrollIntoView = function () { shown(this.textContent); };
    renderPane();
    await createTerminal();
    await panel().findByRole('tab', { name: 'Terminal 1' });
    fireEvent.click(panel().getByRole('button', { name: 'New terminal' }));
    await panel().findByRole('tab', { name: 'Terminal 2', selected: true });
    expect(shown).toHaveBeenLastCalledWith('Terminal 2');
  });

  it('shows the same terminals in every session of a folder and in the new session chat', async () => {
    renderPane();
    await createTerminal();
    const connection = await panel().findByText('Connected to t1');

    showSession('s2');
    expect(panel().getByText('Connected to t1')).toBe(connection);
    showSession(null);
    expect(screen.getByText('New session chat')).toBeTruthy();
    expect(panel().getByText('Connected to t1')).toBe(connection);
    fireEvent.click(panel().getByRole('button', { name: 'New terminal' }));
    expect(await panel().findByText('Connected to t2')).toBeTruthy();
    expect(vi.mocked(api.folderTerminalCreate).mock.calls[1][0]).toEqual(folder());

    showSession('s1');
    expect(panel().getAllByRole('tab').map((tab) => tab.title)).toEqual(['t1', 't2']);
    expect(api.folderTerminalStop).not.toHaveBeenCalled();
  });

  it('runs an action in the folder on view and tells on its tab how it went', async () => {
    const action = { id: 'dev', name: 'Dev server', command: 'pnpm dev', on_worktree_create: false };
    const terminal = (exit?: string) => ({ address: 'a1', state: 'live', labels: {
      'herdsman.action': 'dev', 'herdsman.action_name': 'Dev server', ...(exit && { 'herdsman.exit': exit }),
    } });
    vi.mocked(api.projectActionList).mockResolvedValue([action]);
    vi.mocked(api.folderTerminalList).mockResolvedValue([{ address: 't1', state: 'live' }, terminal()]);
    vi.mocked(api.projectActionRun).mockResolvedValue(terminal());
    useUiStore.setState({ rightOpen: false });
    const client = renderPane();
    fireEvent.click(await screen.findByRole('button', { name: 'Run Dev server' }));
    await waitFor(region);
    expect(await panel().findByRole('tab', { name: 'Running Dev server', selected: true })).toBeTruthy();
    expect(vi.mocked(api.projectActionRun)).toHaveBeenLastCalledWith(folder('s1'), 'dev');
    expect(await panel().findByText('Connected to a1')).toBeTruthy();
    expect(panel().getByRole('tab', { name: 'Terminal 1', selected: false })).toBeTruthy();

    const ended = (exit: string) => act(() => { client.setQueryData(qk.folderTerminals(PROJECT), [{ address: 't1', state: 'live' }, terminal(exit)]); });
    ended('1');
    expect(await panel().findByRole('tab', { name: 'Failed Dev server', selected: true })).toBeTruthy();
    for (const exit of ['0', '130']) {
      ended(exit);
      expect(await panel().findByRole('tab', { name: 'Dev server', selected: true })).toBeTruthy();
    }

    // The new session chat has no session, so the action runs in the project folder.
    showSession(null);
    fireEvent.click(screen.getByRole('button', { name: 'Run Dev server' }));
    await waitFor(() => expect(vi.mocked(api.projectActionRun)).toHaveBeenLastCalledWith(folder(), 'dev'));
    showSession('s3');
    fireEvent.click(screen.getByRole('button', { name: 'Run Dev server' }));
    await waitFor(() => expect(vi.mocked(api.projectActionRun)).toHaveBeenLastCalledWith(folder('s3', WORKTREE), 'dev'));
  });

  it('keeps the terminals of a worktree apart, and Neovim out of both lists', async () => {
    vi.mocked(api.folderTerminalList).mockImplementation(async (folder) => pathOf(folder) === PROJECT ? [
      { address: 'existing', state: 'live' },
      { address: 'nvim', state: 'live', labels: { 'herdsman.nvim_socket': '/tmp/nvim' } },
    ] : []);
    vi.mocked(api.folderTerminalCreate).mockResolvedValueOnce({ address: 'worktree-shell', state: 'live' });
    renderPane();
    expect((await panel().findAllByRole('tab')).map((tab) => tab.title)).toEqual(['existing']);

    showSession('s3');
    expect(screen.queryByTitle('existing')).toBeNull();
    expect(api.folderTerminalCreate).not.toHaveBeenCalled();
    await createTerminal();
    await waitFor(() => expect(vi.mocked(api.folderTerminalCreate).mock.calls[0]?.[0]).toEqual(folder('s3', WORKTREE)));
    expect(api.folderTerminalStop).not.toHaveBeenCalled();
  });

  it('keeps the terminal renderer mounted while another screen is open', async () => {
    useUiStore.setState({ terminalsOpen: true });
    vi.mocked(api.folderTerminalList).mockResolvedValue([
      { address: 't1', state: 'live' },
      { address: 't2', state: 'live' },
    ]);
    renderPane();
    const second = await screen.findByRole('tab', { name: 'Terminal 2' });
    fireEvent.mouseDown(second, { button: 0 });
    const connection = await screen.findByText('Connected to t2');

    act(() => useUiStore.getState().setScreen('settings'));
    expect(screen.getByText('Connected to t2')).toBe(connection);
    expect(connection.closest('[role="tabpanel"][hidden]')).toBeTruthy();

    act(() => useUiStore.getState().setScreen('projects'));
    expect(screen.getByRole('tab', { name: 'Terminal 2', selected: true })).toBe(second);
    expect(screen.getByText('Connected to t2')).toBe(connection);
    expect(connection.closest('[role="tabpanel"][hidden]')).toBeNull();
  });

  it.each([
    ['shell exit', 'terminals:changed', { folder: PROJECT }],
    ['hc failure', 'hc:connection', { connected: false }],
  ])('removes a terminal after %s', async (reason, event, payload) => {
    mockIPC(() => null, { shouldMockEvents: true });
    useUiStore.setState({ terminalsOpen: true });
    const list = vi.mocked(api.folderTerminalList);
    list.mockResolvedValue([{ address: 't1', state: 'live' }]);
    const client = renderPane();
    renderHook(useBackendEvents, {
      wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
    });
    expect(await screen.findByText('Connected to t1')).toBeTruthy();

    if (reason === 'shell exit') list.mockResolvedValue([]);
    else list.mockRejectedValue(new Error('hc is unavailable'));
    await act(() => emit(event, payload));

    await waitFor(() => expect(screen.queryByRole('tab', { name: 'Terminal 1' })).toBeNull());
    expect(api.folderTerminalStop).not.toHaveBeenCalled();
  });

  it('reveals, collapses, and reopens the terminals with Command+J', async () => {
    useUiStore.setState({ rightOpen: false, terminalsOpen: true });
    vi.mocked(api.folderTerminalList).mockResolvedValue([{ address: 't1', state: 'live' }]);
    renderPane();
    const shortcut = { metaKey: true, code: 'KeyJ', key: 'j' };
    fireEvent.keyDown(document.body, { ...shortcut, metaKey: false, ctrlKey: true });
    expect(useUiStore.getState().rightOpen).toBe(false);
    fireEvent.keyDown(document.body, shortcut);
    const connection = await screen.findByText('Connected to t1');
    expect(connection.closest('[hidden]')).toBeNull();
    fireEvent.keyDown(connection, { ...shortcut, repeat: true });
    expect(connection.closest('[hidden]')).toBeNull();
    fireEvent.keyDown(connection, shortcut);
    expect(connection.closest('[hidden]')).toBeTruthy();
    expect(useUiStore.getState().rightOpen).toBe(true);
    fireEvent.keyDown(document.body, shortcut);
    expect(connection.closest('[hidden]')).toBeNull();
  });

  it('keeps the panel open and allows retry when the first shell fails to start', async () => {
    vi.mocked(api.folderTerminalCreate).mockRejectedValueOnce(new Error('Shell unavailable'));
    renderPane();
    fireEvent.click(panel().getByRole('button', { name: 'Terminal', expanded: false }));
    await createTerminal();
    expect(await panel().findByText('Error: Shell unavailable')).toBeTruthy();
    expect(panel().getByRole('button', { name: 'Terminal', expanded: true })).toBeTruthy();
    expect(api.folderTerminalCreate).toHaveBeenCalledTimes(1);
    fireEvent.click(panel().getByRole('button', { name: 'Create terminal' }));
    expect(await panel().findByText('Connected to t1')).toBeTruthy();
  });

  it('resizes the terminal vertically and restores its height after expanding', async () => {
    renderPane();
    const toggle = panel().getByRole('button', { name: 'Terminal', expanded: false });
    fireEvent.click(toggle);
    await createTerminal();
    await panel().findByText('Connected to t1');
    const handle = panel().getByRole('separator', { name: 'Resize terminal panel' });
    const { style } = region();
    const initialHeight = parseFloat(style.height);
    fireEvent.pointerDown(handle, { button: 0, clientY: 400, pointerId: 1 });
    fireEvent.pointerMove(handle, { clientY: 350, pointerId: 1 });
    fireEvent.pointerUp(handle, { pointerId: 1 });
    expect(parseFloat(style.height)).toBeGreaterThan(initialHeight);
    fireEvent.keyDown(handle, { key: 'ArrowDown' });
    const adjustedHeight = style.height;
    expect(parseFloat(adjustedHeight)).toBeLessThan(initialHeight + 50);
    fireEvent.click(toggle);
    expect(style.height).toBe('');
    expect(panel().queryByRole('separator')).toBeNull();
    fireEvent.click(toggle);
    expect(style.height).toBe(adjustedHeight);
  });

  it('offers terminal creation when an empty side panel is opened', async () => {
    useUiStore.setState({ rightOpen: false });
    renderPane();
    expect(screen.queryByRole('region', { name: 'Terminal panel' })).toBeNull();
    expect(api.folderTerminalCreate).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Show side panel' }));
    await screen.findByRole('region', { name: 'Terminal panel' });
    expect(panel().getByRole('button', { name: 'Terminal', expanded: false })).toBeTruthy();
    expect(panel().queryByRole('tab')).toBeNull();
    await createTerminal();
    expect(await panel().findByRole('tab', { name: 'Terminal 1' })).toBeTruthy();
    expect(api.folderTerminalCreate).toHaveBeenCalledTimes(1);
  });

  it.each(['succeeded', 'failed'])('keeps the create button visible while the list loads again after the first request %s', async (initialRequest) => {
    useUiStore.setState({ terminalsOpen: true, statuses: { s1: { state: 'working' } } });
    const list = vi.mocked(api.folderTerminalList);
    if (initialRequest === 'failed') list.mockRejectedValueOnce(new Error('hc is unavailable'));
    const client = renderPane();
    const button = await panel().findByRole('button', { name: 'Create terminal' });

    let completeRefresh!: () => void;
    list.mockReturnValueOnce(new Promise((resolve) => { completeRefresh = () => resolve([]); }));
    const queryKey = qk.folderTerminals(PROJECT);
    await act(async () => {
      void client.invalidateQueries({ queryKey });
      // Flush the query observer's scheduled notification while the request is still pending.
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    try {
      expect(client.isFetching({ queryKey })).toBe(1);
      expect(panel().getByRole('button', { name: 'Create terminal' })).toBe(button);
    } finally {
      await act(async () => { completeRefresh(); });
    }
  });

  it('renames and deletes an inactive terminal from the collapsed panel', async () => {
    renderPane();
    await createTerminal();
    const first = await panel().findByRole('tab', { name: 'Terminal 1' });
    fireEvent.click(panel().getByRole('button', { name: 'New terminal' }));
    await panel().findByRole('tab', { name: 'Terminal 2', selected: true });
    const toggle = panel().getByRole('button', { name: 'Terminal', expanded: true });
    fireEvent.click(toggle);

    // Kept, because the dialog hides everything else from role queries.
    const terminals = panel();
    fireEvent.contextMenu(first, { clientX: 120, clientY: 20 });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Rename' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Rename terminal' }));
    fireEvent.change(dialog.getByRole('textbox', { name: 'Name' }), { target: { value: 'Dev server' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
    expect(await terminals.findByRole('tab', { name: 'Dev server', selected: false })).toBe(first);
    expect(useUiStore.getState().terminalNames.t1).toBe('Dev server');

    fireEvent.click(panel().getByRole('button', { name: 'Delete Dev server' }));
    await waitFor(() => expect(panel().queryByRole('tab', { name: 'Dev server' })).toBeNull());
    expect(api.folderTerminalStop).toHaveBeenCalledExactlyOnceWith(folder('s1'), 't1');
    expect(panel().getByRole('tab', { selected: true }).getAttribute('title')).toBe('t2');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
  });

  it('keeps the terminal available when stopping fails and closes it on retry', async () => {
    vi.mocked(api.folderTerminalStop).mockRejectedValueOnce(new Error('Stop failed'));
    renderPane();
    await createTerminal();
    const close = await panel().findByRole<HTMLButtonElement>('button', { name: 'Delete Terminal 1' });
    fireEvent.click(close);
    expect(await screen.findByText('Error: Stop failed')).toBeTruthy();
    await waitFor(() => expect(close.disabled).toBe(false));
    expect(panel().getByRole('tab', { name: 'Terminal 1' })).toBeTruthy();

    fireEvent.click(close);
    await waitFor(() => expect(panel().queryByRole('tab', { name: 'Terminal 1' })).toBeNull());
    expect(api.folderTerminalStop).toHaveBeenCalledTimes(2);
  });
});
