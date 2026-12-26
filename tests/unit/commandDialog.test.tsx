import { TooltipProvider } from '@/components/ui/tooltip';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CommandDialog } from '@/components/command/CommandDialog';
import { RAIL_SCREENS } from '@/components/layout/NavigationRail';
import { api } from '@/lib/api';
import { qk } from '@/lib/queries';
import { HomeDirectory } from '@/lib/homePath';
import { IS_MAC } from '@/lib/platform';
import type { SearchHit } from '@/lib/types';
import { usePanelStore } from '@/stores/usePanelStore';
import { useProviderStore } from '@/stores/useProviderStore';
import { useUiStore } from '@/stores/useUiStore';
import { Toaster } from '@/components/ui/toast';
import type { CodexHistoryEntry } from '@/lib/types';
import { testProvider, testProviders, testSession } from './testSession';
import { fileOnView, resetPanels } from './testPanel';

vi.mock('@/lib/api', () => ({
  api: {
    appInfo: vi.fn(),
    projectList: vi.fn(),
    projectFilesSearch: vi.fn(),
    projectFileRead: vi.fn(),
    absoluteFilesSearch: vi.fn(),
    absoluteFileRead: vi.fn(),
    projectRestore: vi.fn(),
    openInZed: vi.fn(),
    sessionList: vi.fn(),
    sessionGet: vi.fn(),
    sessionClose: vi.fn(),
    search: vi.fn(),
    claudeSearch: vi.fn(),
    claudeOpen: vi.fn(),
    historyCodex: vi.fn(),
    codexHistoryOpen: vi.fn(),
  },
  errMsg: String,
}));

const projects = [
  { id: 'p1', name: 'Local', path: '/local', sort: 0, created_at: 0, missing: false },
  { id: 'p2', name: 'Remote', path: '/remote', sort: 1, created_at: 0, missing: false },
];
const login = testSession({ id: 's1', project_id: 'p1', title: 'Fix login', work_dir: '/local' });
const deploy = testSession({ id: 's3', project_id: 'p2', title: 'Deploy preview', work_dir: '/worktrees/deploy', worktree: true, branch: 'deploy' });
/** A closed session is not in the list; only the search finds it. */
const closedSession = testSession({ id: 's2', project_id: 'p1', title: 'Old rewrite', work_dir: '/local', listed: false, status: 'done' });
const hits: SearchHit[] = [login, closedSession, deploy].map(({ id, project_id, title }) => ({
  session_id: id, seq: 1, snippet: 'Shared content', session_title: title, side_chat: false,
  project_id, project_name: projects.find((project) => project.id === project_id)!.name,
}));

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(api.appInfo).mockResolvedValue({ hc_connected: true } as Awaited<ReturnType<typeof api.appInfo>>);
  vi.mocked(api.projectList).mockResolvedValue(projects);
  vi.mocked(api.openInZed).mockResolvedValue(undefined);
  vi.mocked(api.sessionList).mockResolvedValue([login, deploy]);
  vi.mocked(api.sessionGet).mockImplementation(async (id) => [login, closedSession, deploy].find((session) => session.id === id)!);
  vi.mocked(api.sessionClose).mockResolvedValue(null);
  vi.mocked(api.search).mockImplementation(async (_, project) => hits.filter((hit) => !project || project === hit.project_id));
  vi.mocked(api.claudeSearch).mockResolvedValue([]);
  vi.mocked(api.historyCodex).mockResolvedValue([]);
  useUiStore.setState({
    cmdOpen: false, addProjectOpen: false, screen: 'projects', sidebarOpen: true, rightOpen: true,
    projectId: 'p1', sessionByProject: { p1: 's1', p2: 's3' }, collapsed: {}, statuses: {}, closing: {}, closeRequest: null,
  });
  resetPanels();
});

/** What is on view is known at once, as in the running app. */
function newClient(open = projects) {
  const client = new QueryClient();
  client.setQueryData(qk.projects, open);
  client.setQueryData(qk.sessionList, [login, deploy]);
  return client;
}
const renderDialog = (client = newClient()) => render(<QueryClientProvider client={client}><TooltipProvider>
  <CommandDialog />
</TooltipProvider></QueryClientProvider>);

function openPalette(client?: QueryClient) {
  renderDialog(client);
  fireEvent.keyDown(window, { key: 'k', metaKey: true });
  return screen.getByRole('combobox', { name: 'Search threads, projects or commands' });
}
const showSession = (projectId: string, id: string | null) => act(() => { useUiStore.getState().showSession(projectId, id); });

it('opens nested files of the session on view and external home paths from Quick Open', async () => {
  vi.mocked(api.projectFilesSearch).mockResolvedValue([
    { name: 'AppShell.tsx', path: 'src/layout/AppShell.tsx', directory: false },
    { name: 'AppShell.test.tsx', path: 'tests/AppShell.test.tsx', directory: false },
  ]);
  vi.mocked(api.projectFileRead).mockResolvedValue({ text: '', writable: true });
  vi.mocked(api.absoluteFilesSearch).mockResolvedValue([
    { name: 'notes.txt', path: '/home/user/Documents/notes.txt', directory: false },
  ]);
  vi.mocked(api.absoluteFileRead).mockResolvedValue({ text: '', writable: false });
  render(<QueryClientProvider client={newClient()}>
    <TooltipProvider>
      <HomeDirectory.Provider value="/home/user"><CommandDialog /></HomeDirectory.Provider>
    </TooltipProvider>
  </QueryClientProvider>);

  const open = () => {
    fireEvent.keyDown(window, { key: 'p', metaKey: true });
    return screen.getByRole('combobox', { name: 'Quick Open File' });
  };
  const folder = { projectId: 'p1', sessionId: 's1', path: '/local' };
  const input = open();
  await screen.findByRole('option', { name: /AppShell.test.tsx/ });
  expect(api.projectFilesSearch).toHaveBeenCalledWith(folder, '', true);
  fireEvent.change(input, { target: { value: 'aps:12:3' } });
  await screen.findByRole('option', { name: /AppShell.test.tsx/ });
  expect(api.projectFilesSearch).toHaveBeenCalledWith(folder, 'aps', true);
  fireEvent.keyDown(input, { key: 'n', ctrlKey: true });
  expect(screen.getByRole('option', { selected: true }).textContent).toContain('AppShell.test.tsx');
  fireEvent.keyDown(input, { key: 'g', ctrlKey: true });
  expect(screen.getByRole('option', { selected: true }).textContent).toContain('AppShell.tsx');
  fireEvent.keyDown(input, { key: 'g', ctrlKey: true });
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(api.projectFileRead).toHaveBeenCalledWith(folder, 'tests/AppShell.test.tsx');
  expect(fileOnView('s1')).toMatchObject({ position: { line: 12, column: 3 } });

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
  useUiStore.setState({ projectId: null, sessionByProject: {} });
  const input = openPalette(newClient([projects[0]]));
  fireEvent.change(input, { target: { value: 'Shared content' } });

  fireEvent.click(await screen.findByText('Deploy preview'));
  await waitFor(() => expect(useUiStore.getState()).toMatchObject({ projectId: 'p2', sessionByProject: { p2: 's3' } }));
  expect(api.projectRestore).toHaveBeenCalledExactlyOnceWith('p2');
});

describe('CommandDialog', () => {
  it.each([
    ['Zed', { code: 'KeyG' }, api.openInZed],
  ] as const)('opens the folder on view in %s and ignores held keys', (_, keys, open) => {
    renderDialog();
    const shortcut = { ...keys, metaKey: IS_MAC, ctrlKey: !IS_MAC };
    fireEvent.keyDown(window, shortcut);
    fireEvent.keyDown(window, { ...shortcut, repeat: true });
    showSession('p2', 's3');
    fireEvent.keyDown(window, shortcut);
    showSession('p2', null);
    fireEvent.keyDown(window, shortcut);
    act(() => useUiStore.setState({ projectId: null }));
    fireEvent.keyDown(window, shortcut);

    expect(vi.mocked(open).mock.calls).toEqual([
      [{ projectId: 'p1', sessionId: 's1', path: '/local' }],
      [{ projectId: 'p2', sessionId: 's3', path: '/worktrees/deploy' }],
      [{ projectId: 'p2', path: '/remote' }],
    ]);
  });

  it('focuses search on open and restores the invoking control on Escape', async () => {
    render(<QueryClientProvider client={new QueryClient()}>
      <button onClick={() => useUiStore.getState().setCmdOpen(true)}>Open commands</button>
      <CommandDialog />
    </QueryClientProvider>);

    const trigger = screen.getByRole('button', { name: 'Open commands' });
    trigger.focus();
    fireEvent.click(trigger);
    const search = screen.getByRole('combobox', { name: 'Search threads, projects or commands' });
    expect(document.activeElement).toBe(search);

    fireEvent.keyDown(search, { key: 'Escape' });
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  it('searches in the selected project, keeps the query when the scope changes, and opens a closed session', async () => {
    const input = openPalette();
    const scope = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Thread scope' });
    // The scope is limited once the saved projects are loaded.
    await waitFor(() => expect(scope.value).toBe('project'));
    expect(await screen.findByText('Fix login')).toBeTruthy();
    expect(screen.queryByText('Deploy preview')).toBeNull();
    fireEvent.change(input, { target: { value: 'shared' } });
    expect(await screen.findByText('Old rewrite')).toBeTruthy();
    expect(screen.queryByText('Deploy preview')).toBeNull();
    fireEvent.change(scope, { target: { value: 'all' } });
    expect(await screen.findByText('Deploy preview')).toBeTruthy();
    fireEvent.change(scope, { target: { value: 'project' } });
    await waitFor(() => expect(screen.queryByText('Deploy preview')).toBeNull());
    expect((input as HTMLInputElement).value).toBe('shared');

    fireEvent.click(await screen.findByText('Old rewrite'));
    await waitFor(() => expect(useUiStore.getState().sessionByProject.p1).toBe('s2'));
    expect(api.projectRestore).not.toHaveBeenCalled();
  });

  it('finds a listed session by its title or branch and shows it at once', async () => {
    vi.mocked(api.search).mockResolvedValue([]);
    const input = openPalette();
    fireEvent.click(screen.getByRole('button', { name: 'Threads' }));
    fireEvent.change(screen.getByRole('combobox', { name: 'Thread scope' }), { target: { value: 'all' } });
    fireEvent.change(input, { target: { value: 'deploy' } });
    const row = (await screen.findByText('Deploy preview')).closest('button')!;
    await waitFor(() => expect(row.textContent).toContain('Remote › deploy'));
    fireEvent.click(row);
    expect(useUiStore.getState()).toMatchObject({ projectId: 'p2', sessionByProject: { p2: 's3' }, cmdOpen: false });
    expect(api.sessionGet).not.toHaveBeenCalled();
  });

  it('opens a conversation of Claude Code from All sessions without a search term', async () => {
    const session = testSession({ id: 'cli-session', project_id: 'p-cli', work_dir: '/cli', listed: false });
    vi.mocked(api.claudeSearch).mockImplementation(async (_, projectId) => projectId ? [] : [{
      claude_session_id: 'cli-id', provider_id: 'claude', cwd: '/cli', title: 'CLI conversation', snippet: '', updated_at: 0,
      session_id: null, project_id: null, project_name: null,
    }]);
    vi.mocked(api.claudeOpen).mockResolvedValue(session);
    openPalette();
    fireEvent.change(screen.getByRole('combobox', { name: 'Thread scope' }), { target: { value: 'all' } });
    fireEvent.click(await screen.findByText('CLI conversation'));
    await waitFor(() => expect(useUiStore.getState()).toMatchObject({ projectId: 'p-cli', sessionByProject: { 'p-cli': session.id } }));
    expect(api.claudeOpen).toHaveBeenCalledWith('cli-id', 'claude');
  });

  it('says which account of Claude held a conversation when there are several, and opens it there', async () => {
    const hit = (id: string, provider_id: string) => ({
      claude_session_id: id, provider_id, cwd: '/local', title: `Conversation ${id}`, snippet: '', updated_at: 0,
      session_id: null, project_id: 'p1', project_name: 'Local',
    });
    vi.mocked(api.claudeSearch).mockResolvedValue([hit('one', 'claude'), hit('two', 'personal')]);
    vi.mocked(api.claudeOpen).mockResolvedValue(login);
    openPalette();
    const option = (id: string) => screen.findByRole('option', { name: new RegExp(`Conversation ${id}`) });
    expect((await option('two')).textContent).toBe('Conversation twoLocal');
    try {
      act(() => useProviderStore.setState({ providers: testProviders() }));
      expect((await option('one')).textContent).toBe('Conversation oneClaude · Local');
      const two = await option('two');
      expect(two.textContent).toBe('Conversation twoPersonal · Local');
      expect(two.querySelector<HTMLElement>('[data-engine] span')?.style.background).toBe('var(--project-1)');
      fireEvent.click(two);
      await waitFor(() => expect(api.claudeOpen).toHaveBeenCalledExactlyOnceWith('two', 'personal'));
    } finally {
      act(() => useProviderStore.setState(useProviderStore.getInitialState(), true));
    }
  });

  it('starts and closes a session, and shows the number keys of the projects', async () => {
    const run = async (name: RegExp) => {
      if (!useUiStore.getState().cmdOpen) fireEvent.keyDown(window, { key: 'k', metaKey: true });
      fireEvent.click(await screen.findByRole('option', { name }));
    };
    openPalette();
    fireEvent.click(screen.getByRole('button', { name: 'Projects' }));
    const digit = (position: number) => IS_MAC ? `⌘${position}` : `Ctrl+${position}`;
    expect((await screen.findByRole('option', { name: /Local/ })).textContent).toContain(digit(1));
    expect(screen.getByRole('option', { name: /Remote/ }).textContent).toContain(digit(2));
    fireEvent.click(screen.getByRole('button', { name: 'Actions' }));
    await run(/^Settle thread/);
    await waitFor(() => expect(api.sessionClose).toHaveBeenCalledWith('s1', undefined));
    await run(/^New thread in Local/);
    expect(useUiStore.getState().sessionByProject.p1).toBeNull();
    fireEvent.keyDown(window, { key: 'k', metaKey: true });
    await screen.findByRole('option', { name: /^New thread in Local/ });
    expect(screen.queryByRole('option', { name: /^Settle thread/ })).toBeNull();
  });

  it('opens Settings over the screen on view from both the command palette and the shortcut', () => {
    const input = openPalette();
    fireEvent.change(input, { target: { value: 'Open settings' } });
    fireEvent.click(screen.getByRole('option', { name: /Open settings/i }));
    expect(useUiStore.getState()).toMatchObject({ settingsOpen: true, screen: 'projects', cmdOpen: false });

    act(() => useUiStore.getState().setScreen('skills'));
    expect(useUiStore.getState().settingsOpen).toBe(false);
    fireEvent.keyDown(window, { key: ',', code: 'Comma', metaKey: true });
    expect(useUiStore.getState()).toMatchObject({ settingsOpen: true, screen: 'skills' });
  });

  it('offers the commands for a session and its side panel with their keys, while a folder is on view', async () => {
    const input = openPalette();
    const key = (keys: string) => IS_MAC ? keys : keys.replace('⌘', 'Ctrl+').replace('⇧', 'Shift+');
    const find = (query: string) => {
      fireEvent.change(input, { target: { value: query } });
      return screen.queryByRole('option', { name: /^(New terminal|Open diff|Maximize|Keyboard|Next thread|Choose model)/ });
    };
    expect(find('next thread')!.textContent).toContain(key('⌘⇧J'));
    expect(find('choose model')).toBeTruthy();
    expect(find('maximize')).toBeTruthy();
    expect(find('new terminal')!.textContent).toContain(key('⌘T'));
    expect(find('hotkeys')!.textContent).toContain(key('⌘/'));
    fireEvent.click(find('open diff')!);
    expect(usePanelStore.getState().panels.s1).toMatchObject({ active: 'diff' });

    act(() => useUiStore.getState().setScreen('dashboard'));
    fireEvent.keyDown(window, { key: 'k', metaKey: true });
    const again = screen.getByRole('combobox', { name: 'Search threads, projects or commands' });
    fireEvent.change(again, { target: { value: 'terminal' } });
    expect(screen.queryByRole('option', { name: /^New terminal/ })).toBeNull();
    expect(screen.getByRole('option', { name: 'Open HC Terminals' })).toBeTruthy();
  });

  it('opens every rail screen with one command each', () => {
    const input = openPalette();
    fireEvent.change(input, { target: { value: 'open' } });
    for (const { name } of RAIL_SCREENS) {
      expect(screen.getAllByRole('option', { name: new RegExp(`^open ${name}`, 'i') })).toHaveLength(1);
    }
    fireEvent.change(input, { target: { value: 'open settings' } });
    expect(screen.getAllByRole('option', { name: /open settings/i })).toHaveLength(1);

    fireEvent.change(input, { target: { value: 'dash' } });
    expect(screen.getByRole('option', { name: 'Open Dashboard' })).toBeTruthy();

    fireEvent.change(input, { target: { value: 'pull' } });
    fireEvent.click(screen.getByRole('option', { name: 'Open Pull Requests' }));
    expect(useUiStore.getState()).toMatchObject({ screen: 'pull-requests', cmdOpen: false });
  });

  it('keeps category results separate and activates the highlighted action', async () => {
    const input = openPalette();
    fireEvent.change(input, { target: { value: 'login' } });
    fireEvent.click(screen.getByRole('button', { name: 'Threads' }));
    expect(await screen.findByText('Fix login')).toBeTruthy();
    fireEvent.change(input, { target: { value: 'Local' } });
    fireEvent.click(screen.getByRole('button', { name: 'Projects' }));
    expect((await screen.findByText('/local')).closest('button')?.textContent).toContain('Local');
    expect(screen.queryByText('Fix login')).toBeNull();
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
    await waitFor(() => expect(api.search).toHaveBeenCalledWith('old', 'p1'));
    fireEvent.change(input, { target: { value: 'missing' } });
    const results = screen.getByRole('listbox', { name: 'Results' });
    expect(await within(results).findByText('No results')).toBeTruthy();
    expect(results.contains(screen.getByText('No threads in this project.'))).toBe(false);
    expect(within(screen.getByRole('dialog', { name: 'Command menu' })).getAllByRole('status').map((el) => el.textContent))
      .toEqual(['No threads in this project.']);
    await act(async () => { resolveOld([hits[1]]); });
    expect(screen.queryByText('Old rewrite')).toBeNull();
    expect(screen.getByRole('button', { name: 'Search all threads' })).toBeTruthy();
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(useUiStore.getState().cmdOpen).toBe(false);
  });

  it('offers all sessions when only another project matches and widens the scope', async () => {
    vi.mocked(api.search).mockImplementation(async (_, project) => project === 'p1' ? [] : [hits[2]]);
    const input = openPalette();
    fireEvent.change(input, { target: { value: 'shared content' } });
    expect(screen.queryByRole('button', { name: 'Search all threads' })).toBeNull();
    expect(await screen.findByText('No threads in this project.')).toBeTruthy();
    const scope = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Thread scope' });
    expect(scope.value).toBe('project');

    const widen = screen.getByRole('button', { name: 'Search all threads' });
    expect(screen.getByRole('listbox', { name: 'Results' }).contains(widen)).toBe(false);
    widen.focus();
    fireEvent.click(widen);
    expect(scope.value).toBe('all');
    expect(document.activeElement).toBe(input);
    expect(await screen.findByText('Deploy preview')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Search all threads' })).toBeNull();
    expect(api.search).toHaveBeenLastCalledWith('shared content', undefined);
  });

  it('lists a matching command and still offers all sessions, but not after a failed or unscoped search', async () => {
    vi.mocked(api.search).mockResolvedValue([]);
    const input = openPalette();
    fireEvent.change(input, { target: { value: 'theme' } });
    expect(await screen.findByText('No threads in this project.')).toBeTruthy();
    expect(screen.getByRole('option', { name: /Toggle theme/ })).toBeTruthy();
    expect(screen.queryByText('No results')).toBeNull();
    expect(api.search).toHaveBeenCalledWith('theme', 'p1');

    vi.mocked(api.search).mockRejectedValue('offline');
    fireEvent.change(input, { target: { value: 'toggle' } });
    expect(await screen.findByText('Some results could not be loaded.')).toBeTruthy();
    expect(screen.getByRole('option', { name: /Toggle theme/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Search all threads' })).toBeNull();

    vi.mocked(api.search).mockResolvedValue([]);
    fireEvent.change(screen.getByRole('combobox', { name: 'Thread scope' }), { target: { value: 'all' } });
    expect(screen.getByText('Searching threads…')).toBeTruthy();
    await waitFor(() => expect(screen.queryByText('Searching threads…')).toBeNull());
    expect(api.search).toHaveBeenLastCalledWith('toggle', undefined);
    expect(screen.queryByText('Some results could not be loaded.')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Search all threads' })).toBeNull();

    fireEvent.change(input, { target: { value: 'missing' } });
    await waitFor(() => expect(within(screen.getByRole('dialog', { name: 'Command menu' })).getAllByRole('status')
      .map((el) => el.textContent)).toEqual(['No results']));
  });

  it('searches all sessions when no project is selected', async () => {
    useUiStore.setState({ projectId: null });
    const input = openPalette();
    const scope = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Thread scope' });
    expect(scope.value).toBe('all');
    expect(within(scope).getByRole<HTMLOptionElement>('option', { name: /Current project/ }).disabled).toBe(true);
    fireEvent.change(input, { target: { value: 'shared' } });
    expect(await screen.findByText('Old rewrite')).toBeTruthy();
    expect(screen.getByText('Deploy preview')).toBeTruthy();
    expect(api.search).toHaveBeenLastCalledWith('shared', undefined);
  });
});

describe('Codex conversations', () => {
  const thread = (id: string, values: Partial<CodexHistoryEntry> = {}): CodexHistoryEntry => ({
    id, cwd: '/local', name: `Thread ${id}`, preview: '', updated_at: 0, project_name: 'Local', session_id: null, ...values,
  });
  const option = (name: string) => screen.queryByRole('option', { name: new RegExp(name) });

  it('lists them in the project or in all projects, and finds them by name and preview', async () => {
    vi.mocked(api.historyCodex).mockImplementation(async (_, projectId) =>
      [thread('a'), thread('b', { name: '', preview: 'Fix the retry' }), ...projectId ? [] : [thread('c', { cwd: '/remote', project_name: 'Remote' })]]);
    const input = openPalette();
    expect(await screen.findByRole('option', { name: /Thread a/ })).toBeTruthy();
    expect(screen.getByText('Codex conversations')).toBeTruthy();
    expect(option('Thread c')).toBeNull();
    expect(api.historyCodex).toHaveBeenLastCalledWith('codex', 'p1');
    fireEvent.change(screen.getByRole('combobox', { name: 'Thread scope' }), { target: { value: 'all' } });
    expect((await screen.findByRole('option', { name: /Thread c/ })).textContent).toBe('Thread cRemote');
    expect(api.historyCodex).toHaveBeenLastCalledWith('codex', undefined);

    fireEvent.change(input, { target: { value: 'retry' } });
    expect(await screen.findByRole('option', { name: /Fix the retry/ })).toBeTruthy();
    expect(option('Thread a')).toBeNull();
  });

  it('opens the session that holds a thread, and continues another in its project or in the project folder', async () => {
    render(<Toaster />);
    vi.mocked(api.historyCodex).mockResolvedValue([thread('listed', { session_id: 's1' }), thread('held', { session_id: 's2' }), thread('own'), thread('moved')]);
    vi.mocked(api.codexHistoryOpen).mockImplementation(async (id) => testSession({ id: `opened-${id}`, project_id: 'p1', work_dir: id === 'moved' ? '/elsewhere' : '/local' }));
    openPalette();
    await screen.findByRole('option', { name: /Thread held/ });
    // The listed session is in the list of sessions already.
    expect(option('Thread listed')).toBeNull();
    fireEvent.click(screen.getByRole('option', { name: /Thread held/ }));
    await waitFor(() => expect(useUiStore.getState().sessionByProject.p1).toBe('s2'));
    expect(api.codexHistoryOpen).not.toHaveBeenCalled();

    fireEvent.keyDown(window, { key: 'k', metaKey: true });
    fireEvent.click(await screen.findByRole('option', { name: /Thread own/ }));
    await waitFor(() => expect(useUiStore.getState().sessionByProject.p1).toBe('opened-own'));
    expect(api.codexHistoryOpen).toHaveBeenCalledWith('own', '/local', 'Thread own', 'codex');
    expect(screen.queryByText(/no longer exists/)).toBeNull();

    fireEvent.keyDown(window, { key: 'k', metaKey: true });
    fireEvent.click(await screen.findByRole('option', { name: /Thread moved/ }));
    expect(await screen.findByText('The folder of this conversation no longer exists. It continues in the project folder.')).toBeTruthy();
  });

  it('names the provider of a thread when there are several, lists a shared thread once, and names one that cannot be read', async () => {
    const account = (id: string, name: string, color: number) => testProvider({ id, engine: 'codex', name, color, home: `/home/.codex-${id}` });
    act(() => useProviderStore.setState({ providers: testProviders([account('work', 'Work', 2), account('spare', 'Spare', 3)]) }));
    try {
      vi.mocked(api.historyCodex).mockImplementation(async (provider) => {
        if (provider === 'codex') throw 'Codex is not signed in.';
        return provider === 'work' ? [thread('shared'), thread('w')] : [thread('shared')];
      });
      openPalette();
      expect((await screen.findByRole('option', { name: /Thread w/ })).textContent).toBe('Thread wWork · Local');
      expect(screen.getAllByRole('option', { name: /Thread shared/ })).toHaveLength(1);
      expect((await screen.findByRole('alert')).textContent).toBe('Could not read the Codex conversations of Codex. Codex is not signed in.');
    } finally {
      act(() => useProviderStore.setState(useProviderStore.getInitialState(), true));
    }
  });
});
