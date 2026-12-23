import { TooltipProvider } from '@/components/ui/tooltip';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CommandDialog } from '@/components/command/CommandDialog';
import { RAIL_SCREENS } from '@/components/layout/NavigationRail';
import { api } from '@/lib/api';
import { useFileStore } from '@/stores/useFileStore';
import { HomeDirectory } from '@/lib/homePath';
import { IS_MAC } from '@/lib/platform';
import type { SearchHit, Session, Workspace } from '@/lib/types';
import { useUiStore } from '@/stores/useUiStore';

vi.mock('@/lib/api', () => ({
  api: {
    appInfo: vi.fn(),
    projectList: vi.fn(),
    projectFilesSearch: vi.fn(),
    projectFileRead: vi.fn(),
    absoluteFilesSearch: vi.fn(),
    absoluteFileRead: vi.fn(),
    projectRestore: vi.fn(),
    workspaceList: vi.fn(),
    workspaceOpenInZed: vi.fn(async () => undefined),
    workspaceOpenNeovimInRex: vi.fn(async () => undefined),
    sessionHistory: vi.fn(async () => []),
    sessionGet: vi.fn(),
    search: vi.fn(),
    claudeSearch: vi.fn(async () => []),
    claudeOpen: vi.fn(),
    sessionRehome: vi.fn(),
  },
  errMsg: String,
}));

const projects = [
  { id: 'p1', name: 'Local', path: '/local', sort: 0, created_at: 0, missing: false },
  { id: 'p2', name: 'Remote', path: '/remote', sort: 1, created_at: 0, missing: false },
];
const workspaces: Workspace[] = [
  { id: 'w1', project_id: 'p1', name: 'Current', archived_at: null },
  { id: 'w2', project_id: 'p1', name: 'Archived', archived_at: 1 },
  { id: 'w3', project_id: 'p2', name: 'Local', archived_at: null },
].map((w) => ({ ...w, work_dir: '/' + w.id, dir_kind: 'project', branch: null, base_branch: null, worktree_removed: false, created_at: 0 }));
const hits: SearchHit[] = workspaces.map((w) => ({
  session_id: 's-' + w.id,
  seq: 1,
  snippet: 'Shared content',
  workspace_id: w.id,
  workspace_name: w.name,
  workspace_archived: w.archived_at !== null,
  project_id: w.project_id,
  project_name: projects.find((p) => p.id === w.project_id)!.name,
  session_title: 'Session ' + w.id,
  engine_session_id: null,
}));

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(api.appInfo).mockResolvedValue({ hc_connected: true } as Awaited<ReturnType<typeof api.appInfo>>);
  vi.mocked(api.projectList).mockResolvedValue(projects);
  vi.mocked(api.workspaceList).mockImplementation(async (projectId, includeArchived) =>
    workspaces.filter((w) => (!projectId || w.project_id === projectId) && (includeArchived || w.archived_at == null)));
  vi.mocked(api.sessionHistory).mockResolvedValue([]);
  vi.mocked(api.search).mockImplementation(async (_, ws, project) =>
    hits.filter((h) => (!ws || ws === h.workspace_id) && (!project || project === h.project_id)));
  vi.mocked(api.claudeSearch).mockResolvedValue([]);
  useUiStore.setState({
    cmdOpen: false, addProjectOpen: false, screen: 'projects', sidebarOpen: true, rightOpen: true,
    projectId: 'p1', workspaceId: 'w1', recentWorkspaceIds: [], reopenedWorkspaceIds: [],
    collapsed: { p1: true }, sessionByWorkspace: {}, tempTabs: {}, statuses: {},
  });
});

function openPalette() {
  render(<QueryClientProvider client={new QueryClient()}><TooltipProvider>
    <CommandDialog />
  </TooltipProvider></QueryClientProvider>);
  fireEvent.keyDown(window, { key: 'k', metaKey: true });
  return screen.getByRole('combobox', { name: 'Search sessions, projects or commands' });
}

it('opens nested workspace files and external home paths from Quick Open', async () => {
  useFileStore.setState({ tabs: [], active: {} });
  vi.mocked(api.projectFilesSearch).mockResolvedValue([
    { name: 'AppShell.tsx', path: 'src/layout/AppShell.tsx', directory: false },
    { name: 'AppShell.test.tsx', path: 'tests/AppShell.test.tsx', directory: false },
  ]);
  vi.mocked(api.projectFileRead).mockResolvedValue({ text: '', writable: true });
  vi.mocked(api.absoluteFilesSearch).mockResolvedValue([
    { name: 'notes.txt', path: '/home/user/Documents/notes.txt', directory: false },
  ]);
  vi.mocked(api.absoluteFileRead).mockResolvedValue({ text: '', writable: false });
  render(<QueryClientProvider client={new QueryClient()}>
    <TooltipProvider>
      <HomeDirectory.Provider value="/home/user"><CommandDialog /></HomeDirectory.Provider>
    </TooltipProvider>
  </QueryClientProvider>);

  const open = () => {
    fireEvent.keyDown(window, { key: 'p', metaKey: true });
    return screen.getByRole('combobox', { name: 'Quick Open File' });
  };
  const input = open();
  await screen.findByRole('option', { name: /AppShell.test.tsx/ });
  expect(api.projectFilesSearch).toHaveBeenCalledWith('p1', '', 'w1', true);
  fireEvent.change(input, { target: { value: 'aps:12:3' } });
  await screen.findByRole('option', { name: /AppShell.test.tsx/ });
  expect(api.projectFilesSearch).toHaveBeenCalledWith('p1', 'aps', 'w1', true);
  fireEvent.keyDown(input, { key: 'n', ctrlKey: true });
  expect(screen.getByRole('option', { selected: true }).textContent).toContain('AppShell.test.tsx');
  fireEvent.keyDown(input, { key: 'g', ctrlKey: true });
  expect(screen.getByRole('option', { selected: true }).textContent).toContain('AppShell.tsx');
  fireEvent.keyDown(input, { key: 'g', ctrlKey: true });
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(api.projectFileRead).toHaveBeenCalledWith('p1', 'tests/AppShell.test.tsx', 'w1');
  expect(useFileStore.getState().tabs[0].position).toEqual({ line: 12, column: 3 });

  const external = open();
  fireEvent.change(external, { target: { value: '~/Documents/nt' } });
  await screen.findByRole('option', { name: /notes.txt/ });
  expect(api.absoluteFilesSearch).toHaveBeenCalledWith('/home/user/Documents/nt', true);
  fireEvent.keyDown(external, { key: 'Enter' });
  expect(api.absoluteFileRead).toHaveBeenCalledWith('/home/user/Documents/notes.txt');
  expect(useUiStore.getState().cmdOpen).toBe(false);
});

it('finds saved sessions for a closed project and reopens the project when selected', async () => {
  let closed = true;
  vi.mocked(api.projectList).mockImplementation(async (includeClosed) =>
    includeClosed ? [projects[0], { ...projects[1], closed }] : closed ? [projects[0]] : projects);
  vi.mocked(api.projectRestore).mockImplementation(async () => {
    closed = false;
    return projects[1];
  });
  vi.mocked(api.sessionGet).mockResolvedValue({ status: 'idle' } as Session);
  useUiStore.getState().selectWorkspace('', null);
  const input = openPalette();
  fireEvent.change(input, { target: { value: 'Shared content' } });

  fireEvent.click(await screen.findByText('Session w3'));
  await waitFor(() => expect(useUiStore.getState()).toMatchObject({ projectId: 'p2', workspaceId: 'w3' }));
  expect(api.projectRestore).toHaveBeenCalledWith('p2');
});

describe('CommandDialog', () => {
  it('routes Find to the selected tab or the focused floating terminal', () => {
    render(<QueryClientProvider client={new QueryClient()}>
      <div data-workspace-tabs=""><button role="tab" aria-selected="true" aria-controls="find-test-panel">Chat</button></div>
      <div id="find-test-panel">
        <div hidden><div data-find-in-view="" data-testid="hidden-find" /></div>
        <div data-find-in-view="" data-testid="chat-find" />
      </div>
      <section id="floating-terminal-panel">
        <button>Terminal 1</button>
        <div data-find-in-view="" data-testid="terminal-find" />
      </section>
      <CommandDialog />
    </QueryClientProvider>);
    const chat = vi.fn();
    const hidden = vi.fn();
    const terminal = vi.fn();
    screen.getByTestId('chat-find').addEventListener('find-in-view', chat);
    screen.getByTestId('hidden-find').addEventListener('find-in-view', hidden);
    screen.getByTestId('terminal-find').addEventListener('find-in-view', terminal);

    const shortcut = { code: 'KeyF', metaKey: IS_MAC, ctrlKey: !IS_MAC };
    fireEvent.keyDown(screen.getByRole('tab', { name: 'Chat' }), shortcut);
    fireEvent.keyDown(screen.getByRole('button', { name: 'Terminal 1' }), shortcut);
    expect(chat).toHaveBeenCalledTimes(1);
    expect(terminal).toHaveBeenCalledTimes(1);
    expect(hidden).not.toHaveBeenCalled();
  });

  it('opens the selected workspace in Zed and follows selection changes', () => {
    render(<QueryClientProvider client={new QueryClient()}><CommandDialog /></QueryClientProvider>);
    const pressShortcut = () => fireEvent.keyDown(window, { code: 'KeyG', metaKey: IS_MAC, ctrlKey: !IS_MAC });

    pressShortcut();
    act(() => useUiStore.getState().selectWorkspace('p2', 'w3'));
    pressShortcut();
    act(() => useUiStore.getState().selectWorkspace('p2', null));
    pressShortcut();

    expect(vi.mocked(api.workspaceOpenInZed).mock.calls).toEqual([['w1'], ['w3']]);
  });

  it('opens Neovim in Rex for the active workspace and ignores held keys', () => {
    render(<QueryClientProvider client={new QueryClient()}><CommandDialog /></QueryClientProvider>);
    const shortcut = { code: 'KeyE', shiftKey: true, metaKey: IS_MAC, ctrlKey: !IS_MAC };

    fireEvent.keyDown(window, shortcut);
    fireEvent.keyDown(window, { ...shortcut, repeat: true });
    act(() => useUiStore.getState().selectWorkspace('p2', 'w3'));
    fireEvent.keyDown(window, shortcut);
    act(() => useUiStore.getState().selectWorkspace('p2', null));
    fireEvent.keyDown(window, shortcut);

    expect(vi.mocked(api.workspaceOpenNeovimInRex).mock.calls).toEqual([['w1'], ['w3']]);
  });

  it('focuses search on open and restores the invoking control on Escape', async () => {
    render(<QueryClientProvider client={new QueryClient()}>
      <button onClick={() => useUiStore.getState().setCmdOpen(true)}>Open commands</button>
      <CommandDialog />
    </QueryClientProvider>);

    const trigger = screen.getByRole('button', { name: 'Open commands' });
    trigger.focus();
    fireEvent.click(trigger);
    const search = screen.getByRole('combobox', { name: 'Search sessions, projects or commands' });
    expect(document.activeElement).toBe(search);

    fireEvent.keyDown(search, { key: 'Escape' });
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  it('retains the query through scope changes and opens an archived session', async () => {
    const input = openPalette();
    expect(await screen.findByText('Recent workspaces')).toBeTruthy();
    const scope = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Session scope' });
    expect(scope.value).toBe('workspace');
    fireEvent.change(input, { target: { value: 'shared' } });
    expect(await screen.findByText('Session w1')).toBeTruthy();
    expect(screen.queryByText('Session w2')).toBeNull();
    fireEvent.change(scope, { target: { value: 'all' } });
    expect(await screen.findByText('Session w3')).toBeTruthy();
    fireEvent.change(scope, { target: { value: 'project' } });
    expect(await screen.findByText('Session w2')).toBeTruthy();
    expect(screen.queryByText('Session w3')).toBeNull();
    expect((input as HTMLInputElement).value).toBe('shared');
    vi.mocked(api.sessionGet).mockResolvedValue({ status: 'done' } as Session);
    fireEvent.click(screen.getByText('Session w2'));
    await waitFor(() => expect(useUiStore.getState().tempTabs.w2).toEqual(['s-w2']));
    expect(useUiStore.getState().workspaceId).toBe('w2');
    expect(useUiStore.getState().reopenedWorkspaceIds).toContain('w2');
    expect(useUiStore.getState().collapsed.p1).toBe(false);
  });

  it('opens a standalone CLI session from All sessions without a search term', async () => {
    const workspace = { ...workspaces[0], id: 'cli-ws', name: 'CLI conversation' };
    const session = { id: 'cli-session', workspace_id: workspace.id, status: 'done' } as Session;
    vi.mocked(api.claudeSearch).mockImplementation(async (_, scope) => scope?.workspaceId ? [] : [{
      claude_session_id: 'cli-id', cwd: '/cli', title: 'CLI conversation', snippet: '', updated_at: 0,
      session_id: null, workspace_id: null, workspace_name: null, project_id: null, project_name: null,
    }]);
    vi.mocked(api.claudeOpen).mockResolvedValue({ workspace, session });
    openPalette();
    const scope = screen.getByRole('combobox', { name: 'Session scope' });
    fireEvent.change(scope, { target: { value: 'all' } });
    fireEvent.click(await screen.findByText('CLI conversation'));
    await waitFor(() => expect(useUiStore.getState().sessionByWorkspace[workspace.id]).toBe(session.id));
    expect(api.claudeOpen).toHaveBeenCalledWith('cli-id', undefined);
  });

  it('opens the Settings screen from both the command palette and the shortcut', () => {
    const input = openPalette();
    fireEvent.change(input, { target: { value: 'Open settings' } });
    fireEvent.click(screen.getByRole('option', { name: /Open settings/i }));
    expect(useUiStore.getState().screen).toBe('settings');
    expect(useUiStore.getState().cmdOpen).toBe(false);

    act(() => useUiStore.getState().setScreen('skills'));
    fireEvent.keyDown(window, { key: ',', code: 'Comma', metaKey: true });
    expect(useUiStore.getState().screen).toBe('settings');
  });

  it('opens every rail screen with one command each', () => {
    const input = openPalette();
    fireEvent.change(input, { target: { value: 'open' } });
    for (const { name } of RAIL_SCREENS) {
      expect(screen.getAllByRole('option', { name: new RegExp(`^open ${name}`, 'i') })).toHaveLength(1);
    }
    fireEvent.change(input, { target: { value: 'open settings' } });
    expect(screen.getAllByRole('option', { name: /open settings/i })).toHaveLength(1);

    fireEvent.change(input, { target: { value: 'pull' } });
    fireEvent.click(screen.getByRole('option', { name: 'Open Pull Requests' }));
    expect(useUiStore.getState()).toMatchObject({ screen: 'pull-requests', cmdOpen: false });
  });

  it('keeps category results separate and activates the highlighted action', async () => {
    const input = openPalette();
    fireEvent.change(input, { target: { value: 'Local' } });
    fireEvent.click(screen.getByRole('button', { name: 'Workspaces' }));
    expect((await screen.findByText('Remote')).closest('button')?.textContent).toContain('Local');
    expect(screen.queryByText('/local')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Projects' }));
    expect(screen.getByText('/local').closest('button')?.textContent).toContain('Local');
    expect(screen.queryByText('Remote')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    fireEvent.change(input, { target: { value: 'theme' } });
    expect(screen.getByRole('option', { name: 'Appearance' })).toBeTruthy();
    expect(screen.queryByRole('option', { name: /Toggle theme/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Actions' }));
    fireEvent.change(input, { target: { value: 'hide' } });
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    const option = document.getElementById(input.getAttribute('aria-activedescendant') ?? '');
    expect(option?.getAttribute('aria-selected')).toBe('true');
    expect(option?.textContent).toMatch(/side panel/i);
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(useUiStore.getState().cmdOpen).toBe(false);
    expect(useUiStore.getState().rightOpen).toBe(false);
    expect(useUiStore.getState().sidebarOpen).toBe(true);
  });

  it('ignores a stale response and closes on Escape', async () => {
    let resolveOld: (value: SearchHit[]) => void = () => {};
    vi.mocked(api.search).mockImplementationOnce(() => new Promise((resolve) => { resolveOld = resolve; }));
    vi.mocked(api.search).mockResolvedValueOnce([]);
    const input = openPalette();
    fireEvent.change(input, { target: { value: 'old' } });
    await waitFor(() => expect(api.search).toHaveBeenCalledWith('old', 'w1', undefined));
    fireEvent.change(input, { target: { value: 'missing' } });
    const results = screen.getByRole('listbox', { name: 'Results' });
    expect(await within(results).findByText('No results')).toBeTruthy();
    expect(results.contains(screen.getByText('No sessions in this workspace.'))).toBe(false);
    expect(within(screen.getByRole('dialog', { name: 'Command menu' })).getAllByRole('status').map((el) => el.textContent))
      .toEqual(['No sessions in this workspace.']);
    resolveOld([hits[0]]);
    await waitFor(() => expect(screen.queryByText('Session w1')).toBeNull());
    expect(screen.getByRole('button', { name: 'Search all sessions' })).toBeTruthy();
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(useUiStore.getState().cmdOpen).toBe(false);
  });

  it('offers all sessions when only another workspace matches and widens the scope', async () => {
    vi.mocked(api.search).mockImplementation(async (_, ws, project) =>
      [hits[2]].filter((h) => (!ws || ws === h.workspace_id) && (!project || project === h.project_id)));
    const input = openPalette();
    fireEvent.change(input, { target: { value: 'shared content' } });
    expect(screen.queryByRole('button', { name: 'Search all sessions' })).toBeNull();
    expect(await screen.findByText('No sessions in this workspace.')).toBeTruthy();
    const scope = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Session scope' });
    fireEvent.change(scope, { target: { value: 'project' } });
    expect(await screen.findByText('No sessions in this project.')).toBeTruthy();
    expect(screen.queryByText('No sessions in this workspace.')).toBeNull();

    const widen = screen.getByRole('button', { name: 'Search all sessions' });
    expect(screen.getByRole('listbox', { name: 'Results' }).contains(widen)).toBe(false);
    widen.focus();
    fireEvent.click(widen);
    expect(scope.value).toBe('all');
    expect(document.activeElement).toBe(input);
    expect(await screen.findByText('Session w3')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Search all sessions' })).toBeNull();
    expect(api.search).toHaveBeenLastCalledWith('shared content', undefined, undefined);
  });

  it('lists a matching command and still offers all sessions, but not after a failed or unscoped search', async () => {
    vi.mocked(api.search).mockResolvedValue([]);
    const input = openPalette();
    fireEvent.change(input, { target: { value: 'theme' } });
    expect(await screen.findByText('No sessions in this workspace.')).toBeTruthy();
    expect(screen.getByRole('option', { name: /Toggle theme/ })).toBeTruthy();
    expect(screen.queryByText('No results')).toBeNull();
    expect(api.search).toHaveBeenCalledWith('theme', 'w1', undefined);

    vi.mocked(api.search).mockRejectedValue('offline');
    fireEvent.change(input, { target: { value: 'toggle' } });
    expect(await screen.findByText('Some results could not be loaded.')).toBeTruthy();
    expect(screen.getByRole('option', { name: /Toggle theme/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Search all sessions' })).toBeNull();

    vi.mocked(api.search).mockResolvedValue([]);
    fireEvent.change(screen.getByRole('combobox', { name: 'Session scope' }), { target: { value: 'all' } });
    expect(screen.getByText('Searching sessions…')).toBeTruthy();
    await waitFor(() => expect(screen.queryByText('Searching sessions…')).toBeNull());
    expect(api.search).toHaveBeenLastCalledWith('toggle', undefined, undefined);
    expect(screen.queryByText('Some results could not be loaded.')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Search all sessions' })).toBeNull();

    fireEvent.change(input, { target: { value: 'missing' } });
    await waitFor(() => expect(within(screen.getByRole('dialog', { name: 'Command menu' })).getAllByRole('status')
      .map((el) => el.textContent)).toEqual(['No results']));
  });

  it('clears session hits if the current scope disappears and waits for a valid scope', async () => {
    const input = openPalette();
    fireEvent.change(input, { target: { value: 'shared' } });
    expect(await screen.findByText('Session w1')).toBeTruthy();
    act(() => useUiStore.getState().selectWorkspace('p1', null));
    expect(screen.getByText('Choose an available session scope.')).toBeTruthy();
    expect(screen.queryByText('Session w1')).toBeNull();
    expect(api.search).toHaveBeenCalledTimes(1);
    fireEvent.change(screen.getByRole('combobox', { name: 'Session scope' }), { target: { value: 'project' } });
    expect(await screen.findByText('Session w2')).toBeTruthy();
    expect(api.search).toHaveBeenLastCalledWith('shared', undefined, 'p1');
  });
});
