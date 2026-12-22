import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { emit } from '@tauri-apps/api/event';
import { mockIPC } from '@tauri-apps/api/mocks';
import { CommandDialog } from '@/components/command/CommandDialog';
import { IS_MAC } from '@/lib/platform';
import { RightPanel } from '@/components/panels/RightPanel';
import { WorkspaceView } from '@/components/layout/WorkspaceView';
import { TooltipProvider } from '@/components/ui/tooltip';
import { Toaster } from '@/components/ui/toast';
import { api } from '@/lib/api';
import { useBackendEvents } from '@/lib/events';
import { qk } from '@/lib/queries';
import { useFileStore } from '@/stores/useFileStore';
import { useUiStore } from '@/stores/useUiStore';

vi.mock('@/lib/api', () => ({
  api: {
    projectList: vi.fn(),
    workspaceList: vi.fn(),
    sessionHistory: vi.fn(async () => []),
    sessionCreate: vi.fn(async (_workspaceId, engine) => ({
      id: 's2', title: 'New session', status: 'idle', engine, pinned_tab: true,
    })),
    terminalRead: vi.fn(async () => 'Agent terminal output'),
    projectFiles: vi.fn(async () => [
      { path: 'first.ts', name: 'first.ts', directory: false },
      { path: 'second.ts', name: 'second.ts', directory: false },
    ]),
    projectFilesChanged: vi.fn(async () => []),
    workspaceTerminalList: vi.fn(async () => []),
    workspaceTerminalCreate: vi.fn(async () => ({ address: 't1', state: 'live' })),
    workspaceTerminalCreateTab: vi.fn(),
    workspaceTerminalOpenNeovim: vi.fn(),
    workspaceTerminalStop: vi.fn(async () => {}),
  },
  errMsg: String,
}));
vi.mock('@/components/conversation/SessionView', () => ({
  SessionView: ({ session }: { session: { id: string } }) => <div data-testid={`session-view-${session.id}`} />,
}));
vi.mock('@/components/terminal/WorkspaceTerminal', () => ({
  default: ({ address, neovim }: { address: string; neovim?: boolean }) =>
    <div data-neovim-terminal={neovim || undefined}>Connected to {address}</div>,
}));

function mountWorkspace(empty = false) {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  client.setQueryData(qk.projects, [{ id: 'p1', name: 'Project' }]);
  client.setQueryData(qk.workspaces('p1', true), [
    { id: 'w1', project_id: 'p1', name: 'Workspace' },
    { id: 'w2', project_id: 'p1', name: 'Worktree', dir_kind: 'worktree', work_dir: '/worktree' },
  ]);
  client.setQueryData(qk.sessions('w2'), []);
  const existing = { id: 's1', hc_terminal: 'agent-t1', title: 'Existing agent', status: 'idle', pinned_tab: true, engine: 'claude' } as Awaited<ReturnType<typeof api.sessionCreate>>;
  const sessions = empty ? [] : [existing];
  client.setQueryData(qk.sessions('w1'), sessions);
  vi.mocked(api.sessionHistory).mockImplementation(async () => [...sessions, ...await Promise.all(vi.mocked(api.sessionCreate).mock.results.map((result) => result.value))]);
  render(
    <QueryClientProvider client={client}>
      <TooltipProvider><WorkspaceView /><RightPanel /><CommandDialog /><Toaster /></TooltipProvider>
    </QueryClientProvider>,
  );
  return client;
}

function renderWorkspace() {
  mountWorkspace();
  return screen.getByRole('button', { name: 'New session in workspace' });
}

describe('workspace launcher', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    const terminals: Awaited<ReturnType<typeof api.workspaceTerminalList>> = [];
    let nextTerminal = 1;
    vi.mocked(api.workspaceTerminalList).mockImplementation(async () => [...terminals]);
    vi.mocked(api.workspaceTerminalCreate).mockImplementation(async () => {
      const terminal = { address: `t${nextTerminal++}`, state: 'live' };
      terminals.push(terminal);
      return terminal;
    });
    vi.mocked(api.workspaceTerminalCreateTab).mockImplementation(async () => {
      const terminal = { address: `t${nextTerminal++}`, state: 'live', labels: { 'herdsman.terminal_view': 'tab' } };
      terminals.push(terminal);
      return terminal;
    });
    vi.mocked(api.workspaceTerminalStop).mockImplementation(async (_, address) => {
      terminals.splice(terminals.findIndex((terminal) => terminal.address === address), 1);
    });
    useUiStore.setState({
      projectId: 'p1', workspaceId: 'w1', rightOpen: true, rightTab: 'history', screen: 'projects', workspaceTerminalOpen: false, workspaceTerminalNames: {}, workspaceTerminalTab: {}, sessionLauncherOpen: false, sessionByWorkspace: { w1: 's1' }, tempTabs: {}, statuses: {},
    });
  });

  it('launches a session from the empty workspace and moves the launcher back to the tab bar', async () => {
    mountWorkspace(true);
    const trigger = await screen.findByRole('button', { name: 'Create new session' });
    expect(trigger.closest('header')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Create new workspace' })).toBeNull();

    const shortcut = IS_MAC ? { metaKey: true } : { ctrlKey: true };
    fireEvent.keyDown(trigger, { ...shortcut, code: 'KeyT', key: 't' });
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    await waitFor(() => expect(document.activeElement).toBe(trigger));

    fireEvent.click(trigger, { detail: 0 });
    fireEvent.click(screen.getByRole('menuitem', { name: /^Codex(?: Codex)?$/ }));
    expect((await screen.findByRole('tab', { name: /New session/ })).getAttribute('aria-selected')).toBe('true');
    expect(api.sessionCreate).toHaveBeenCalledWith('w1', 'codex', undefined, undefined);
    expect(screen.queryByRole('button', { name: 'Create new session' })).toBeNull();
    expect(screen.getByRole('button', { name: 'New session in workspace' }).closest('header')).toBeTruthy();
  });

  it.each([
    ['1', /New session/],
    ['2', /New session/],
  ] as const)('opens the launcher via the new-session shortcut and selects %s', async (key, tabName) => {
    const trigger = renderWorkspace();
    const shortcut = IS_MAC ? { metaKey: true } : { ctrlKey: true };
    fireEvent.keyDown(trigger, { ...shortcut, code: 'KeyT', key: 't' });
    const menu = screen.getByRole('menu');
    expect(within(menu).getByRole('menuitem', { name: 'Terminal' })).toBeTruthy();
    expect(api.sessionCreate).not.toHaveBeenCalled();

    expect(menu.contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(document.activeElement!, { key });
    expect(screen.queryByRole('menu')).toBeNull();
    expect((await screen.findByRole('tab', { name: tabName })).getAttribute('aria-selected')).toBe('true');
    expect(api.sessionCreate).toHaveBeenCalledWith('w1', key === '1' ? 'claude' : 'codex', undefined, undefined);
  });

  it.each(['menu', 'keyboard'] as const)('opens a terminal in the workspace tab row from the %s', async (method) => {
    const trigger = renderWorkspace();
    fireEvent.click(trigger, { detail: 0 });
    const menu = screen.getByRole('menu');
    if (method === 'keyboard') fireEvent.keyDown(menu, { key: 't' });
    else fireEvent.click(within(menu).getByRole('menuitem', { name: 'Terminal' }));

    const tabs = within(screen.getByRole('tablist', { name: 'Workspace tabs' }));
    const terminal = await tabs.findByRole('tab', { name: 'Terminal 1', selected: true });
    const content = await screen.findByText('Connected to t1');
    expect(screen.getByRole('tabpanel', { name: 'Terminal 1' }).contains(content)).toBe(true);
    expect(api.workspaceTerminalCreateTab).toHaveBeenCalledExactlyOnceWith('w1');
    expect(api.workspaceTerminalCreate).not.toHaveBeenCalled();
    expect(useUiStore.getState().workspaceTerminalOpen).toBe(false);

    const agent = tabs.getByRole('tab', { name: /Existing agent/ });
    fireEvent.click(agent);
    expect(content.closest('[hidden]')).toBeTruthy();
    fireEvent.click(terminal);
    expect(screen.getByText('Connected to t1')).toBe(content);
    fireEvent.click(tabs.getByRole('button', { name: 'Close Terminal 1' }));
    await waitFor(() => expect(tabs.queryByRole('tab', { name: 'Terminal 1' })).toBeNull());
    expect(api.workspaceTerminalStop).toHaveBeenCalledExactlyOnceWith('w1', 't1');
    expect(agent.getAttribute('aria-selected')).toBe('true');
  });

  it('opens and dismisses the menu by keyboard and uses the chosen agent', async () => {
    const trigger = renderWorkspace();
    act(() => trigger.focus());
    fireEvent.keyDown(trigger, { key: 'Enter' });
    expect(screen.getByRole('menuitem', { name: /^Codex(?: Codex)?$/ }).getAttribute('aria-disabled')).toBeNull();
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    await waitFor(() => expect(document.activeElement).toBe(trigger));
    expect(api.sessionCreate).not.toHaveBeenCalled();

    fireEvent.click(trigger, { detail: 0 });
    fireEvent.click(screen.getByRole('menuitem', { name: /Claude Code/ }));
    await waitFor(() => expect(api.sessionCreate).toHaveBeenCalledWith('w1', 'claude', undefined, undefined));
    expect(await screen.findByRole('tab', { name: /New session/ })).toBeTruthy();
  });

  it('creates and selects a Codex tab from the launcher', async () => {
    const trigger = renderWorkspace();
    fireEvent.click(trigger, { detail: 0 });
    expect(screen.queryByRole('menuitem', { name: /Open Codex conversation/ })).toBeNull();
    fireEvent.click(screen.getByRole('menuitem', { name: /^Codex(?: Codex)?$/ }));
    await waitFor(() => expect(api.sessionCreate).toHaveBeenCalledWith('w1', 'codex', undefined, undefined));
    expect((await screen.findByRole('tab', { name: /New session/ })).getAttribute('aria-selected')).toBe('true');
  });

  it('keeps opened session views laid out when switching agent tabs', async () => {
    const trigger = renderWorkspace();
    const original = screen.getByTestId('session-view-s1');
    fireEvent.click(trigger, { detail: 0 });
    fireEvent.click(screen.getByRole('menuitem', { name: /^Codex(?: Codex)?$/ }));
    const secondTab = await screen.findByRole('tab', { name: /New session/ });
    const second = screen.getByTestId('session-view-s2');

    expect(original.closest('[role="tabpanel"][hidden]')).toBeNull();
    expect(original.closest('[role="tabpanel"][aria-hidden="true"][inert].invisible')).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: /Existing agent/ }));
    expect(screen.getByTestId('session-view-s1')).toBe(original);
    expect(second.closest('[role="tabpanel"][hidden]')).toBeNull();
    expect(second.closest('[role="tabpanel"][aria-hidden="true"][inert].invisible')).toBeTruthy();
    fireEvent.click(secondTab);
    expect(screen.getByTestId('session-view-s2')).toBe(second);
  });

  it('switches between chat and the selected session log while keeping chat mounted', async () => {
    renderWorkspace();
    const chat = screen.getByRole('tab', { name: 'Chat', selected: true });
    const sessionView = screen.getByTestId('session-view-s1');
    expect(api.terminalRead).not.toHaveBeenCalled();

    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Log' }), { button: 0 });
    expect(await screen.findByText('Agent terminal output')).toBeTruthy();
    expect(api.terminalRead).toHaveBeenCalledWith('agent-t1', 1500);
    expect(screen.queryByRole('tabpanel', { name: 'Chat' })).toBeNull();
    expect(sessionView.closest('[role="tabpanel"][hidden]')).toBeNull();
    expect(sessionView.closest('[role="tabpanel"][aria-hidden="true"][inert].invisible')).toBeTruthy();

    fireEvent.mouseDown(chat, { button: 0 });
    expect(screen.getByRole('tabpanel', { name: 'Chat' }).contains(sessionView)).toBe(true);
    expect(screen.queryByText('Agent terminal output')).toBeNull();
  });

  it('keeps the agent visible while opening, switching and collapsing workspace terminals', async () => {
    renderWorkspace();
    const sidePanel = within(screen.getByRole('complementary', { name: 'Side panel' }));
    const panel = within(sidePanel.getByRole('region', { name: 'Workspace terminal panel' }));
    const create = await panel.findByRole('button', { name: 'Create terminal' });
    await waitFor(() => expect(create).toHaveProperty('disabled', false));
    expect(api.workspaceTerminalCreate).not.toHaveBeenCalled();
    fireEvent.click(create);
    const first = await panel.findByRole('tab', { name: 'Terminal 1' });
    expect(api.workspaceTerminalCreate).toHaveBeenCalledExactlyOnceWith('w1');
    const workspaceTabs = within(screen.getByRole('tablist', { name: 'Workspace tabs' }));
    const connection = await panel.findByText('Connected to t1');
    expect(workspaceTabs.queryByRole('tab', { name: /Terminal/ })).toBeNull();
    expect(workspaceTabs.getByRole('tab', { name: /Existing agent/, selected: true })).toBeTruthy();

    fireEvent.click(panel.getByRole('button', { name: 'New terminal' }));
    expect(await panel.findByRole('tab', { name: 'Terminal 2', selected: true })).toBeTruthy();
    expect(await panel.findByText('Connected to t2')).toBeTruthy();
    expect(vi.mocked(api.workspaceTerminalCreate).mock.calls).toEqual([['w1'], ['w1']]);
    expect(connection.closest('[role="tabpanel"][hidden]')).toBeTruthy();

    fireEvent.mouseDown(first, { button: 0 });
    expect(connection.closest('[role="tabpanel"][hidden]')).toBeNull();
    const toggle = panel.getByRole('button', { name: 'Terminal', expanded: true });
    fireEvent.click(toggle);
    expect(panel.getByRole('tab', { name: 'Terminal 1', selected: true })).toBe(first);
    const second = panel.getByRole('tab', { name: 'Terminal 2' });
    expect(connection.closest('[hidden]')).toBeTruthy();
    expect(api.workspaceTerminalStop).not.toHaveBeenCalled();

    fireEvent.mouseDown(second, { button: 0 });
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(panel.getByRole('tab', { name: 'Terminal 2', selected: true })).toBe(second);
    fireEvent.click(toggle);
    fireEvent.click(second);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    fireEvent.mouseDown(first, { button: 0 });
    expect(panel.getByText('Connected to t1')).toBe(connection);
    expect(api.workspaceTerminalCreate).toHaveBeenCalledTimes(2);

    const close = panel.getByRole('button', { name: 'Delete Terminal 1' });
    act(() => close.focus());
    fireEvent.keyDown(close, { ...(IS_MAC ? { metaKey: true } : { ctrlKey: true }), code: 'KeyW' });
    await waitFor(() => expect(panel.queryByText('Connected to t1')).toBeNull());
    expect(panel.getByRole('tab', { name: 'Terminal 1', selected: true }).getAttribute('title')).toBe('t2');
    expect(api.workspaceTerminalStop).toHaveBeenCalledWith('w1', 't1');
  });

  it('opens worktree files in the same Neovim tab in the main workspace', async () => {
    const height = vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(288);
    const width = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(240);
    const previous = { address: 'previous-nvim', state: 'live', labels: { 'herdsman.nvim_socket': '/tmp/previous-nvim' } };
    const neovim = {
      address: 'nvim', state: 'live',
      labels: { 'herdsman.nvim_socket': '/tmp/nvim', 'herdsman.nvim_native_tui': '1' },
    };
    vi.mocked(api.workspaceTerminalList).mockResolvedValue([previous]);
    vi.mocked(api.workspaceTerminalOpenNeovim).mockImplementation(async () => {
      vi.mocked(api.workspaceTerminalList).mockResolvedValue([previous, neovim]);
      return neovim;
    });
    useUiStore.setState({ workspaceId: 'w2', rightTab: 'project-files' });
    mountWorkspace();

    const tree = await screen.findByRole('tree', { name: 'Project files' });
    fireEvent.contextMenu(await within(tree).findByRole('treeitem', { name: 'first.ts' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Open in Neovim' }));
    const tabs = within(screen.getByRole('tablist', { name: 'Workspace tabs' }));
    expect(await tabs.findByRole('tab', { name: 'Neovim', selected: true })).toBeTruthy();
    expect(tabs.getByRole('tab', { name: 'Neovim (previous session)', selected: false })).toBeTruthy();
    expect(useUiStore.getState().workspaceTerminalOpen).toBe(false);
    const terminal = await screen.findByText('Connected to nvim');
    fireEvent.keyDown(terminal, { ctrlKey: true, code: 'KeyP', key: 'p' });
    expect(useUiStore.getState().cmdOpen).toBe(false);
    fireEvent.keyDown(tree, { key: 'ArrowDown' });
    fireEvent.keyDown(tree, { key: 'F10', shiftKey: true });
    const action = await screen.findByRole('menuitem', { name: 'Open in Neovim' });
    await waitFor(() => expect(action.getAttribute('aria-disabled')).toBeNull());
    fireEvent.click(action);
    await waitFor(() => expect(vi.mocked(api.workspaceTerminalOpenNeovim).mock.calls).toEqual([
      ['w2', 'first.ts'],
      ['w2', 'second.ts'],
    ]));
    expect(tabs.getAllByRole('tab', { name: 'Neovim' })).toHaveLength(1);
    expect(screen.getByText('Connected to nvim')).toBe(terminal);
    height.mockRestore();
    width.mockRestore();
  });

  it('keeps the terminal renderer mounted across toolbar screen switches', async () => {
    useUiStore.setState({ workspaceTerminalOpen: true });
    vi.mocked(api.workspaceTerminalList).mockResolvedValue([
      { address: 't1', state: 'live' },
      { address: 't2', state: 'live' },
    ]);
    renderWorkspace();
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
    ['shell exit', 'terminals:changed', { workspace_id: 'w1' }],
    ['hc failure', 'hc:connection', { connected: false }],
  ])('removes a workspace terminal tab after %s', async (reason, event, payload) => {
    mockIPC(() => null, { shouldMockEvents: true });
    useUiStore.setState({ workspaceTerminalOpen: true });
    const list = vi.mocked(api.workspaceTerminalList);
    list.mockResolvedValue([{ address: 't1', state: 'live' }]);
    const client = mountWorkspace();
    renderHook(useBackendEvents, {
      wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
    });
    expect(await screen.findByText('Connected to t1')).toBeTruthy();

    if (reason === 'shell exit') list.mockResolvedValue([]);
    else list.mockRejectedValue(new Error('hc is unavailable'));
    await act(() => emit(event, payload));

    await waitFor(() => expect(screen.queryByRole('tab', { name: 'Terminal 1' })).toBeNull());
    expect(api.workspaceTerminalStop).not.toHaveBeenCalled();
  });

  it('reveals, collapses, and reopens the active workspace terminal with Command+J', async () => {
    useUiStore.setState({ rightOpen: false, workspaceTerminalOpen: true });
    vi.mocked(api.workspaceTerminalList).mockResolvedValue([{ address: 't1', state: 'live' }]);
    const trigger = renderWorkspace();
    const shortcut = { metaKey: true, code: 'KeyJ', key: 'j' };
    fireEvent.keyDown(trigger, { ...shortcut, metaKey: false, ctrlKey: true });
    expect(useUiStore.getState().rightOpen).toBe(false);
    fireEvent.keyDown(trigger, shortcut);
    const connection = await screen.findByText('Connected to t1');
    expect(connection.closest('[hidden]')).toBeNull();
    fireEvent.keyDown(connection, { ...shortcut, repeat: true });
    expect(connection.closest('[hidden]')).toBeNull();
    fireEvent.keyDown(connection, shortcut);
    expect(connection.closest('[hidden]')).toBeTruthy();
    expect(useUiStore.getState().rightOpen).toBe(true);
    fireEvent.keyDown(trigger, shortcut);
    expect(connection.closest('[hidden]')).toBeNull();
  });

  it('keeps the panel open and allows retry when the first shell fails to start', async () => {
    vi.mocked(api.workspaceTerminalCreate).mockRejectedValueOnce(new Error('Shell unavailable'));
    renderWorkspace();
    const panel = within(screen.getByRole('region', { name: 'Workspace terminal panel' }));
    fireEvent.click(panel.getByRole('button', { name: 'Terminal', expanded: false }));
    const create = await panel.findByRole('button', { name: 'Create terminal' });
    await waitFor(() => expect(create).toHaveProperty('disabled', false));
    expect(api.workspaceTerminalCreate).not.toHaveBeenCalled();
    fireEvent.click(create);
    expect(await panel.findByText('Error: Shell unavailable')).toBeTruthy();
    expect(panel.getByRole('button', { name: 'Terminal', expanded: true })).toBeTruthy();
    expect(api.workspaceTerminalCreate).toHaveBeenCalledTimes(1);
    fireEvent.click(panel.getByRole('button', { name: 'Create terminal' }));
    expect(await panel.findByText('Connected to t1')).toBeTruthy();
  });

  it('resizes the terminal vertically and restores its height after expanding', async () => {
    renderWorkspace();
    const region = screen.getByRole('region', { name: 'Workspace terminal panel' });
    const panel = within(region);
    const toggle = panel.getByRole('button', { name: 'Terminal', expanded: false });
    fireEvent.click(toggle);
    fireEvent.click(await panel.findByRole('button', { name: 'Create terminal' }));
    await panel.findByText('Connected to t1');
    const handle = panel.getByRole('separator', { name: 'Resize terminal panel' });
    const initialHeight = parseFloat(region.style.height);
    fireEvent.pointerDown(handle, { button: 0, clientY: 400, pointerId: 1 });
    fireEvent.pointerMove(handle, { clientY: 350, pointerId: 1 });
    fireEvent.pointerUp(handle, { pointerId: 1 });
    expect(parseFloat(region.style.height)).toBeGreaterThan(initialHeight);
    fireEvent.keyDown(handle, { key: 'ArrowDown' });
    const adjustedHeight = region.style.height;
    expect(parseFloat(adjustedHeight)).toBeLessThan(initialHeight + 50);
    fireEvent.click(toggle);
    expect(region.style.height).toBe('');
    expect(panel.queryByRole('separator')).toBeNull();
    fireEvent.click(toggle);
    expect(region.style.height).toBe(adjustedHeight);
  });

  it('offers terminal creation when an empty workspace sidebar is opened', async () => {
    useUiStore.setState({ rightOpen: false });
    renderWorkspace();
    expect(screen.queryByRole('region', { name: 'Workspace terminal panel' })).toBeNull();
    await waitFor(() => expect(api.workspaceTerminalList).toHaveBeenCalledWith('w1'));
    expect(api.workspaceTerminalCreate).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Show side panel' }));
    const panel = within(await screen.findByRole('region', { name: 'Workspace terminal panel' }));
    expect(panel.getByRole('button', { name: 'Terminal', expanded: false })).toBeTruthy();
    expect(panel.queryByRole('tab')).toBeNull();
    const create = await panel.findByRole('button', { name: 'Create terminal' });
    await waitFor(() => expect(create).toHaveProperty('disabled', false));
    fireEvent.click(create);
    expect(await panel.findByRole('tab', { name: 'Terminal 1' })).toBeTruthy();
    expect(api.workspaceTerminalCreate).toHaveBeenCalledExactlyOnceWith('w1');
  });

  it.each(['succeeded', 'failed'])('keeps the create button visible during a session after the first terminal list request %s', async (initialRequest) => {
    useUiStore.setState({ workspaceTerminalOpen: true, statuses: { s1: { state: 'working' } } });
    const list = vi.mocked(api.workspaceTerminalList);
    if (initialRequest === 'failed') list.mockRejectedValueOnce(new Error('hc is unavailable'));
    const client = mountWorkspace();
    const panel = within(screen.getByRole('region', { name: 'Workspace terminal panel' }));
    const button = await panel.findByRole('button', { name: 'Create terminal' });

    let completeRefresh!: () => void;
    list.mockReturnValueOnce(new Promise((resolve) => { completeRefresh = () => resolve([]); }));
    const queryKey = qk.workspaceTerminals('w1');
    await act(async () => {
      void client.invalidateQueries({ queryKey });
      // Flush the query observer's scheduled notification while the request is still pending.
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    try {
      expect(client.isFetching({ queryKey })).toBe(1);
      expect(panel.getByRole('button', { name: 'Create terminal' })).toBe(button);
    } finally {
      await act(async () => { completeRefresh(); });
    }
  });

  it('opens a terminal for the selected workspace and keeps its list separate', async () => {
    vi.mocked(api.workspaceTerminalList).mockImplementation(async (workspaceId) =>
      workspaceId === 'w1' ? [{ address: 'existing', state: 'live' }] : []);
    vi.mocked(api.workspaceTerminalCreate).mockResolvedValueOnce({ address: 'worktree-shell', state: 'live' });
    renderWorkspace();
    expect((await screen.findByRole('tab', { name: 'Terminal 1' })).getAttribute('title')).toBe('existing');
    expect(api.workspaceTerminalCreate).not.toHaveBeenCalled();

    act(() => useUiStore.getState().selectWorkspace('p1', 'w2'));
    expect(screen.queryByTitle('existing')).toBeNull();
    expect(api.workspaceTerminalCreate).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Create terminal' })).toHaveProperty('disabled', false));
    fireEvent.click(screen.getByRole('button', { name: 'Create terminal' }));
    await waitFor(() => expect(api.workspaceTerminalCreate).toHaveBeenCalledWith('w2'));
    expect(api.workspaceTerminalList).toHaveBeenCalledWith('w2');
    expect(api.workspaceTerminalStop).not.toHaveBeenCalled();
  });

  it('reorders workspace tabs independently of the terminal panel', async () => {
    renderWorkspace();
    const sidePanel = within(screen.getByRole('complementary', { name: 'Side panel' }));
    const terminalPanel = within(sidePanel.getByRole('region', { name: 'Workspace terminal panel' }));
    await waitFor(() => expect(terminalPanel.getByRole('button', { name: 'Create terminal' })).toHaveProperty('disabled', false));
    fireEvent.click(terminalPanel.getByRole('button', { name: 'Create terminal' }));
    const terminal = await screen.findByRole('tab', { name: 'Terminal 1' });
    expect(await screen.findByText('Connected to t1')).toBeTruthy();

    act(() => {
      useFileStore.setState({
        tabs: [{ id: 'file', projectId: 'p1', tabWorkspaceId: 'w1', path: 'README.md', name: 'README.md' }],
        diffs: [{ id: 'diff', projectId: 'p1', workspaceId: 'w1', path: 'main.ts', name: 'main.ts', area: 'unstaged' }],
      });
    });
    const diff = screen.getByRole('tab', { name: 'Changes: main.ts (Unstaged)' });
    act(() => diff.focus());
    for (let i = 0; i < 3; i++) fireEvent.keyDown(diff, { altKey: true, key: 'ArrowLeft' });
    expect(within(screen.getByRole('tablist', { name: 'Workspace tabs' })).getAllByRole('tab').map((tab) => tab.getAttribute('aria-label') ?? tab.textContent))
      .toEqual(['Changes: main.ts (Unstaged)', 'Existing agent', 'README.md']);
    expect(document.activeElement).toBe(diff);
    expect(terminal.getAttribute('aria-selected')).toBe('true');
    expect(screen.getByText('Connected to t1')).toBeTruthy();
    expect(api.workspaceTerminalStop).not.toHaveBeenCalled();

    act(() => useFileStore.setState({ tabs: [], diffs: [] }));
    localStorage.removeItem('herdsman.navigation-order:tabs:w1');
  });

  it('renames and deletes an inactive terminal from the collapsed panel', async () => {
    renderWorkspace();
    const panel = within(screen.getByRole('region', { name: 'Workspace terminal panel' }));
    const create = panel.getByRole('button', { name: 'Create terminal' });
    await waitFor(() => expect(create).toHaveProperty('disabled', false));
    fireEvent.click(create);
    const first = await panel.findByRole('tab', { name: 'Terminal 1' });
    fireEvent.click(panel.getByRole('button', { name: 'New terminal' }));
    await panel.findByRole('tab', { name: 'Terminal 2', selected: true });
    const toggle = panel.getByRole('button', { name: 'Terminal', expanded: true });
    fireEvent.click(toggle);

    fireEvent.contextMenu(first, { clientX: 120, clientY: 20 });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Rename' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Rename terminal' }));
    fireEvent.change(dialog.getByRole('textbox', { name: 'Name' }), { target: { value: 'Dev server' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
    expect(await panel.findByRole('tab', { name: 'Dev server', selected: false })).toBe(first);
    expect(useUiStore.getState().workspaceTerminalNames.t1).toBe('Dev server');

    fireEvent.click(panel.getByRole('button', { name: 'Delete Dev server' }));
    await waitFor(() => expect(panel.queryByRole('tab', { name: 'Dev server' })).toBeNull());
    expect(api.workspaceTerminalStop).toHaveBeenCalledExactlyOnceWith('w1', 't1');
    expect(panel.getByRole('tab', { selected: true }).getAttribute('title')).toBe('t2');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
  });

  it('keeps the terminal available when stopping fails and closes it on retry', async () => {
    vi.mocked(api.workspaceTerminalStop).mockRejectedValueOnce(new Error('Stop failed'));
    renderWorkspace();
    const sidePanel = within(screen.getByRole('complementary', { name: 'Side panel' }));
    const terminalPanel = within(sidePanel.getByRole('region', { name: 'Workspace terminal panel' }));
    await waitFor(() => expect(terminalPanel.getByRole('button', { name: 'Create terminal' })).toHaveProperty('disabled', false));
    fireEvent.click(terminalPanel.getByRole('button', { name: 'Create terminal' }));
    const close = await screen.findByRole('button', { name: 'Delete Terminal 1' });
    fireEvent.click(close);
    expect(await screen.findByText('Error: Stop failed')).toBeTruthy();
    await waitFor(() => expect((close as HTMLButtonElement).disabled).toBe(false));
    expect(screen.getByRole('tab', { name: 'Terminal 1' })).toBeTruthy();

    fireEvent.click(close);
    await waitFor(() => expect(screen.queryByRole('tab', { name: 'Terminal 1' })).toBeNull());
    expect(api.workspaceTerminalStop).toHaveBeenCalledTimes(2);
  });
});
