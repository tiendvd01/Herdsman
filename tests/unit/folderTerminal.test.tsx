// The terminals of a folder as tabs of the side panel: all its sessions and the new session chat share them.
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
import { tabOnView, usePanelStore } from '@/stores/usePanelStore';
import { useUiStore } from '@/stores/useUiStore';
import { resetPanels } from './testPanel';
import { testSession } from './testSession';

vi.mock('@/lib/api', () => ({
  api: {
    projectList: vi.fn(async () => []),
    sessionList: vi.fn(async () => []),
    worktreeList: vi.fn(async () => []),
    agentTree: vi.fn(async () => null),
    folderTerminalList: vi.fn(),
    folderTerminalCreate: vi.fn(),
    folderTerminalStop: vi.fn(),
    projectActionList: vi.fn(async () => []),
    projectActionRun: vi.fn(),
  },
  errMsg: String,
}));
vi.mock('@/components/conversation/SessionView', () => ({
  SessionView: ({ session: { id } }: { session: { id: string } }) => <div data-testid={`session-view-${id}`}><textarea id={`composer-${id}`} /></div>,
}));
vi.mock('@/components/session/NewSessionChat', () => ({ NewSessionChat: () => <div>New session chat</div> }));
vi.mock('@/components/conversation/SessionLog', () => ({ SessionLog: () => <div>The log</div> }));
vi.mock('@/components/terminal/TerminalView', () => ({
  default: ({ address, focused }: { address: string; focused: boolean }) => (
    <div>Connected to {address}<textarea className="terminal-viewport" aria-label={`Input of ${address}`} data-focused={focused} /></div>
  ),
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
const panel = () => within(screen.getByRole('complementary', { name: 'Side panel' }));
const tab = (name: string, selected = true) => panel().findByRole('tab', { name, selected });
const tabs = () => panel().queryAllByRole('tab').map((tab) => tab.textContent!.trim() + (tab.getAttribute('aria-selected') === 'true' ? '*' : ''));
const connection = (address: string) => panel().findByText(`Connected to ${address}`);
const hidden = (element: Element) => !!element.closest('[hidden]');
const input = (address: string) => screen.getByRole<HTMLTextAreaElement>('textbox', { name: `Input of ${address}`, hidden: true });
const press = (code: string, target: Element = document.activeElement ?? document.body) =>
  fireEvent.keyDown(target, { ...(IS_MAC ? { metaKey: true } : { ctrlKey: true }), code });
const toggle = (values = {}) => fireEvent.keyDown(document.activeElement ?? document.body, { metaKey: true, code: 'KeyJ', key: 'j', ...values });
const created = () => vi.mocked(api.folderTerminalCreate).mock.calls;

async function openTerminal() {
  const { length } = created();
  fireEvent.keyDown(panel().getByRole('button', { name: 'Open in the side panel' }), { key: 'Enter' });
  fireEvent.click(await screen.findByRole('menuitem', { name: /Terminal/ }));
  await waitFor(() => expect(created()).toHaveLength(length + 1));
  return connection(`t${length + 1}`);
}

beforeEach(() => {
  vi.clearAllMocks();
  const terminals = new Map<string, TerminalRef[]>();
  let next = 1;
  vi.mocked(api.folderTerminalList).mockImplementation(async (folder) => [...terminals.get(pathOf(folder)) ?? []]);
  vi.mocked(api.folderTerminalCreate).mockImplementation(async (folder, split) => {
    const path = pathOf(folder);
    const terminal = { address: `t${next++}`, state: 'live', labels: split && { 'herdsman.tab': split.tab, 'herdsman.stacked': split.stacked ? '1' : '0' } } as TerminalRef;
    terminals.set(path, [...terminals.get(path) ?? [], terminal]);
    return terminal;
  });
  vi.mocked(api.folderTerminalStop).mockImplementation(async (folder, address) => {
    const path = pathOf(folder);
    terminals.set(path, (terminals.get(path) ?? []).filter((terminal) => terminal.address !== address));
  });
  resetPanels();
  useUiStore.setState({
    projectId: 'p1', sessionByProject: { p1: 's1' }, rightOpen: true, panelMaximized: false, screen: 'projects',
    terminalNames: {}, selectedTerminals: {}, lastActions: {}, statuses: {}, closeRequest: null, closing: {},
  });
});

describe('terminals of the folder on view', () => {
  it('opens each terminal in a tab of its own, which ends it when it closes', async () => {
    renderPane();
    const session = screen.getByTestId('session-view-s1');
    act(() => usePanelStore.getState().openLog('s1'));
    const first = await openTerminal();
    expect(created()[0]).toEqual([folder('s1'), undefined]);
    expect(tabs()).toEqual(['Log', 'Terminal 1*']);
    expect(screen.getByTestId('session-view-s1')).toBe(session);
    const second = await openTerminal();
    expect(tabs()).toEqual(['Log', 'Terminal 1', 'Terminal 2*']);
    expect([first, second].map(hidden)).toEqual([true, false]);

    // Another tab only hides them.
    fireEvent.mouseDown(await tab('Log', false), { button: 0 });
    expect(panel().getByText('The log')).toBeTruthy();
    expect([first, second].map(hidden)).toEqual([true, true]);
    fireEvent.mouseDown(await tab('Terminal 1', false), { button: 0 });
    expect(await connection('t1')).toBe(first);
    expect([first, second].map(hidden)).toEqual([false, true]);
    expect(api.folderTerminalStop).not.toHaveBeenCalled();

    act(() => input('t1').focus());
    press('KeyW');
    await waitFor(() => expect(tabs()).toEqual(['Log', 'Terminal 1*']));
    expect(api.folderTerminalStop).toHaveBeenCalledExactlyOnceWith(folder('s1'), 't1');
    expect(hidden(second)).toBe(false);
    fireEvent.click(panel().getByRole('button', { name: 'Close Terminal 1' }));
    // What was on view before the terminals is again.
    await waitFor(() => expect(tabs()).toEqual(['Log*']));
    await waitFor(() => expect(tabOnView(usePanelStore.getState().panels.s1)).toBe('log'));
    expect(useUiStore.getState().closeRequest).toBeNull();
  });

  it('does not go on to a terminal when the last other tab closes', async () => {
    renderPane();
    await openTerminal();
    act(() => usePanelStore.getState().openLog('s1'));
    act(() => panel().getByRole('button', { name: 'Close Log' }).focus());
    press('KeyW');
    expect(tabs()).toEqual(['Terminal 1']);
    expect(panel().getByRole('heading', { name: 'Open in the side panel' })).toBeTruthy();
    press('KeyW');
    expect(api.folderTerminalStop).not.toHaveBeenCalled();
  });

  it('splits a terminal to the right or down, and closes the parts one by one or together', async () => {
    renderPane();
    const first = await openTerminal();
    expect(panel().queryByRole('group', { name: 'Terminal 1' })!.querySelector('button')).toBeNull();
    fireEvent.click(panel().getByRole('button', { name: 'Split right' }));
    await connection('t2');
    expect(created()[1]).toEqual([folder('s1'), { tab: 't1', stacked: false }]);
    fireEvent.click(panel().getByRole('button', { name: 'Split down' }));
    const third = await connection('t3');
    expect(created()[2]).toEqual([folder('s1'), { tab: 't1', stacked: true }]);
    expect(tabs()).toEqual(['Terminal 1, Terminal 2, Terminal 3*']);
    expect([first, await connection('t2'), third].map(hidden)).toEqual([false, false, false]);
    expect(await connection('t1')).toBe(first);
    const focused = () => ['t1', 't2', 't3'].filter((address) => screen.queryByRole('textbox', { name: `Input of ${address}` })?.dataset.focused === 'true');
    expect(focused()).toEqual(['t3']);

    // Only the one with the focus closes, and the one next to it follows.
    act(() => input('t2').focus());
    expect(focused()).toEqual(['t2']);
    press('KeyW');
    await waitFor(() => expect(tabs()).toEqual(['Terminal 1, Terminal 2*']));
    expect(vi.mocked(api.folderTerminalStop).mock.calls).toEqual([[folder('s1'), 't2']]);
    expect(focused()).toEqual(['t3']);

    // A press on its name goes to the other one, whose tab is the same after the first one is gone.
    fireEvent.click(panel().getByRole('button', { name: 'Terminal 1' }));
    expect(focused()).toEqual(['t1']);
    fireEvent.click(panel().getByRole('button', { name: 'Close Terminal 1' }));
    await waitFor(() => expect(tabs()).toEqual(['Terminal 1*']));
    expect(await connection('t3')).toBe(third);
    fireEvent.click(panel().getByRole('button', { name: 'Split right' }));
    await connection('t4');
    expect(created()[3][1]).toEqual({ tab: 't1', stacked: false });

    await openTerminal();
    expect(tabs()).toEqual(['Terminal 1, Terminal 2', 'Terminal 3*']);
    fireEvent.click(panel().getByRole('button', { name: 'Close Terminal 1, Terminal 2' }));
    await waitFor(() => expect(tabs()).toEqual(['Terminal 1*']));
    expect(vi.mocked(api.folderTerminalStop).mock.calls.slice(2).map(([, address]) => address)).toEqual(['t3', 't4']);
  });

  it('brings the tab of a new terminal into view', async () => {
    const shown = vi.fn();
    Element.prototype.scrollIntoView = function () { shown(this.textContent); };
    renderPane();
    await openTerminal();
    await openTerminal();
    expect(shown).toHaveBeenLastCalledWith('Terminal 2');
  });

  it('has the same terminals in every session of a folder and in the new session chat', async () => {
    renderPane();
    const first = await openTerminal();
    showSession('s2');
    // What is on view is up to each session.
    expect(tabs()).toEqual(['Terminal 1']);
    expect(panel().getByRole('heading', { name: 'Open in the side panel' })).toBeTruthy();
    fireEvent.mouseDown(await tab('Terminal 1', false), { button: 0 });
    const again = await connection('t1');
    showSession('s1');
    expect(tabs()).toEqual(['Terminal 1*']);
    expect(await connection('t1')).toBe(again);
    expect(again).not.toBe(first);

    showSession(null);
    expect(screen.getByText('New session chat')).toBeTruthy();
    expect(tabs()).toEqual(['Terminal 1']);
    await openTerminal();
    expect(created()[1][0]).toEqual(folder());
    showSession('s1');
    expect(tabs()).toEqual(['Terminal 1', 'Terminal 2*']);
    expect(api.folderTerminalStop).not.toHaveBeenCalled();
  });

  it('runs an action in the folder on view and tells on its tab how it went', async () => {
    const action = { id: 'dev', name: 'Dev server', command: 'pnpm dev', on_worktree_create: false };
    const terminal = (exit?: string) => ({ address: 'a1', state: 'live', labels: {
      'herdsman.action': 'dev', 'herdsman.action_name': 'Dev server', ...(exit && { 'herdsman.exit': exit }),
    } });
    const shell = { address: 't9', state: 'live', labels: { 'herdsman.tab': 'a1', 'herdsman.stacked': '1' } };
    vi.mocked(api.projectActionList).mockResolvedValue([action]);
    vi.mocked(api.folderTerminalList).mockResolvedValue([{ address: 't1', state: 'live' }, terminal()]);
    vi.mocked(api.projectActionRun).mockResolvedValue(terminal());
    useUiStore.setState({ rightOpen: false });
    const client = renderPane();
    fireEvent.click(await screen.findByRole('button', { name: 'Run Dev server' }));
    expect(await screen.findByRole('tab', { name: 'Running Dev server', selected: true })).toBeTruthy();
    expect(vi.mocked(api.projectActionRun)).toHaveBeenLastCalledWith(folder('s1'), 'dev');
    expect(await connection('a1')).toBeTruthy();
    expect(await tab('Terminal 1', false)).toBeTruthy();

    const ended = (exit: string) => act(() => { client.setQueryData(qk.folderTerminals(PROJECT), [{ address: 't1', state: 'live' }, terminal(exit), shell]); });
    ended('1');
    // Also when it shares its tab.
    expect(await tab('Failed Dev server, Terminal 3')).toBeTruthy();
    expect(panel().getByRole('button', { name: 'Failed Dev server' })).toBeTruthy();
    for (const exit of ['0', '130']) {
      ended(exit);
      expect(await tab('Dev server, Terminal 3')).toBeTruthy();
    }

    // The new session chat has no session, so the action runs in the project folder.
    showSession(null);
    fireEvent.click(screen.getByRole('button', { name: 'Run Dev server' }));
    await waitFor(() => expect(vi.mocked(api.projectActionRun)).toHaveBeenLastCalledWith(folder(), 'dev'));
    showSession('s3');
    fireEvent.click(screen.getByRole('button', { name: 'Run Dev server' }));
    await waitFor(() => expect(vi.mocked(api.projectActionRun)).toHaveBeenLastCalledWith(folder('s3', WORKTREE), 'dev'));
  });

  it('keeps the terminals of a worktree apart', async () => {
    renderPane();
    await openTerminal();
    showSession('s3');
    await waitFor(() => expect(api.folderTerminalList).toHaveBeenLastCalledWith(folder('s3', WORKTREE)));
    expect(tabs()).toEqual([]);
    await openTerminal();
    expect(created()[1][0]).toEqual(folder('s3', WORKTREE));
    expect(tabs()).toEqual(['Terminal 1*']);
    expect(api.folderTerminalStop).not.toHaveBeenCalled();
  });

  it('keeps the terminals connected while another screen is open', async () => {
    renderPane();
    const first = await openTerminal();
    act(() => useUiStore.getState().setScreen('notes'));
    act(() => useUiStore.getState().setScreen('projects'));
    expect(await connection('t1')).toBe(first);
    expect(tabs()).toEqual(['Terminal 1*']);
  });

  it.each([
    ['shell exit', 'terminals:changed', { folder: PROJECT }],
    ['hc failure', 'hc:connection', { connected: false }],
  ])('removes a terminal after %s', async (reason, event, payload) => {
    mockIPC(() => null, { shouldMockEvents: true });
    const client = renderPane();
    act(() => usePanelStore.getState().openLog('s1'));
    await openTerminal();
    renderHook(useBackendEvents, {
      wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
    });

    const list = vi.mocked(api.folderTerminalList);
    if (reason === 'shell exit') list.mockResolvedValue([]);
    else list.mockRejectedValue(new Error('hc is unavailable'));
    await act(() => emit(event, payload));

    await waitFor(() => expect(tabs()).toEqual(['Log*']));
    expect(api.folderTerminalStop).not.toHaveBeenCalled();
    // When hc is back, the terminal is on view again.
    await waitFor(() => expect(usePanelStore.getState().panels.s1?.terminal).toBe(reason === 'shell exit' ? undefined : 'shown'));
  });

  it('shows the terminal used last with Command+J, or a new one, and then what was there before', async () => {
    useUiStore.setState({ rightOpen: false });
    renderPane();
    toggle({ metaKey: false, ctrlKey: true });
    expect(useUiStore.getState().rightOpen).toBe(false);
    toggle();
    // The first one has not started yet.
    toggle();
    expect(hidden(await screen.findByText('Connected to t1'))).toBe(false);
    expect(created()).toHaveLength(1);
    toggle({ repeat: true });
    expect(tabs()).toEqual(['Terminal 1*']);
    toggle();
    expect(useUiStore.getState().rightOpen).toBe(false);

    act(() => usePanelStore.getState().openLog('s1'));
    await openTerminal();
    fireEvent.mouseDown(await tab('Terminal 1', false), { button: 0 });
    fireEvent.mouseDown(await tab('Log', false), { button: 0 });
    toggle();
    await waitFor(() => expect(tabs()).toEqual(['Log', 'Terminal 1*', 'Terminal 2']));
    act(() => input('t1').focus());
    toggle();
    expect(tabs()).toEqual(['Log*', 'Terminal 1', 'Terminal 2']);
    expect(document.activeElement?.id).toBe('composer-s1');
    expect(created()).toHaveLength(2);
  });

  it('says why a terminal did not start, and starts it on retry', async () => {
    vi.mocked(api.folderTerminalCreate).mockRejectedValueOnce(new Error('Shell unavailable'));
    renderPane();
    fireEvent.click(panel().getByRole('button', { name: /^Terminal/ }));
    expect(await screen.findByText('Error: Shell unavailable')).toBeTruthy();
    expect(tabs()).toEqual([]);
    fireEvent.click(panel().getByRole('button', { name: /^Terminal/ }));
    expect(await connection('t1')).toBeTruthy();
  });

  it('renames a terminal from the menu of its tab', async () => {
    renderPane();
    await openTerminal();
    const rename = async (item: string, name: string) => {
      fireEvent.contextMenu(panel().getByRole('tab'), { clientX: 120, clientY: 20 });
      fireEvent.click(await screen.findByRole('menuitem', { name: item }));
      const dialog = within(await screen.findByRole('dialog', { name: 'Rename terminal' }));
      fireEvent.change(dialog.getByRole('textbox', { name: 'Name' }), { target: { value: name } });
      fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
      // The dialog hides the panel until it is gone.
      return screen.findByRole('tab');
    };
    const renamed = await rename('Rename', 'Dev server');
    expect(tabs()).toEqual(['Dev server*']);
    expect(useUiStore.getState().terminalNames).toEqual({ t1: 'Dev server' });
    await waitFor(() => expect(document.activeElement).toBe(renamed));

    fireEvent.click(panel().getByRole('button', { name: 'Split right' }));
    await connection('t2');
    await rename('Rename Terminal 2', 'Tests');
    expect(tabs()).toEqual(['Dev server, Tests*']);

    // The name goes with its terminal.
    fireEvent.click(panel().getByRole('button', { name: 'Close Dev server' }));
    expect(await tab('Tests')).toBeTruthy();
    expect(useUiStore.getState().terminalNames).toEqual({ t2: 'Tests' });
  });

  it('keeps the terminal available when stopping fails and closes it on retry', async () => {
    vi.mocked(api.folderTerminalStop).mockRejectedValueOnce(new Error('Stop failed'));
    renderPane();
    await openTerminal();
    const close = panel().getByRole<HTMLButtonElement>('button', { name: 'Close Terminal 1' });
    fireEvent.click(close);
    expect(await screen.findByText('Error: Stop failed')).toBeTruthy();
    await waitFor(() => expect(close.disabled).toBe(false));
    expect(tabs()).toEqual(['Terminal 1*']);

    fireEvent.click(close);
    await waitFor(() => expect(tabs()).toEqual([]));
    expect(api.folderTerminalStop).toHaveBeenCalledTimes(2);
  });
});
