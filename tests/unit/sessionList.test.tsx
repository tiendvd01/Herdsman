import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { openOriginal } from '@/components/layout/PullRequests';
import { setComposerDraft, useDrafts } from '@/components/composer/Composer';
import { Sidebar } from '@/components/layout/Sidebar';
import { CloseSessionDialog } from '@/components/session/CloseSessionDialog';
import { Toaster } from '@/components/ui/toast';
import { TooltipProvider } from '@/components/ui/tooltip';
import { startSession } from '@/lib/actions';
import { api } from '@/lib/api';
import { qk } from '@/lib/queries';
import type { Session } from '@/lib/types';
import { useProviderStore } from '@/stores/useProviderStore';
import { newSessionChats, useUiStore } from '@/stores/useUiStore';
import { testProvider, testProviders, testSession } from './testSession';

vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => true }));
vi.mock('@/components/layout/PullRequests', () => ({ openOriginal: vi.fn() }));
vi.mock('@/lib/api', () => ({
  api: {
    projectList: vi.fn(),
    sessionList: vi.fn(),
    sideChatList: async () => [],
    sessionGet: vi.fn(),
    sessionRename: vi.fn(),
    sessionClose: vi.fn(),
    worktreeList: vi.fn(),
    worktreeDirtyFiles: vi.fn(),
    folderTerminalList: vi.fn(),
    folderTerminalStop: vi.fn(),
    gitBranches: vi.fn(),
    projectSettingsGet: vi.fn(),
    sessionCreate: vi.fn(),
    sessionPromptQueue: vi.fn(),
  },
  errMsg: String,
  errCode: () => undefined,
}));

const MINUTE = 60_000;
const NOW = Date.now();
const LOGIN = { path: '/trees/login', branch: 'feature/login' };
const inLogin = { worktree: true, work_dir: LOGIN.path, branch: 'feature/start' };
let sessions: Session[] = [];
let client: QueryClient;

beforeAll(() => {
  // Radix popper needs these in jsdom.
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.scrollIntoView ??= () => {};
});

beforeEach(() => {
  vi.resetAllMocks();
  const project = { id: 'p1', name: 'Local', path: '/project', sort: 0, created_at: 0, missing: false };
  vi.mocked(api.projectList).mockResolvedValue([project, { ...project, id: 'p2', name: 'Remote', path: '/remote' }]);
  vi.mocked(api.sessionList).mockImplementation(async () => [...sessions]);
  vi.mocked(api.sessionClose).mockImplementation(async (id) => {
    sessions = sessions.filter((session) => session.id !== id);
    return null;
  });
  vi.mocked(api.worktreeList).mockResolvedValue([LOGIN]);
  vi.mocked(api.folderTerminalList).mockResolvedValue([]);
  vi.mocked(api.projectSettingsGet).mockResolvedValue({
    new_worktree: false, branch_instructions: null, default_branch_instructions: '', delete_on_close: false, delete_merged: false, delete_after_days: null,
  });
  vi.mocked(api.gitBranches).mockResolvedValue({ is_repo: true, current: 'main', default_branch: 'main', default_base: 'main', branches: ['main'], checked_out: ['main'] });
  useDrafts.setState(new Map(), true);
  useUiStore.setState({
    projectId: 'p1', screen: 'projects', sidebarOpen: true, sessionByProject: {}, statuses: {}, viewedCompletions: {},
    closing: {}, closeRequest: null, terminalNames: {}, newSessions: {}, newSessionChats: {},
  });
});
afterEach(() => {
  // Messages outlive the test that caused them.
  for (const dismiss of screen.queryAllByRole('button', { name: 'Dismiss' })) fireEvent.click(dismiss);
  useProviderStore.setState(useProviderStore.getInitialState(), true);
});

function list(...values: Partial<Session>[]) {
  sessions = values.map((value, index) => testSession({ created_at: NOW - (index + 1) * MINUTE, ...value }));
}

type Pulls = React.ComponentProps<typeof Sidebar>['pullRequestsByProject'];
function renderSidebar(pulls?: Pulls) {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = (current?: Pulls) => (
    <QueryClientProvider client={client}><TooltipProvider>
      <Sidebar pullRequestsByProject={current} />
      <CloseSessionDialog />
      <Toaster />
    </TooltipProvider></QueryClientProvider>
  );
  const { rerender } = render(view(pulls));
  return (next?: Pulls) => rerender(view(next));
}

const newSession = () => document.querySelector<HTMLElement>('[data-new-session]')!;
const nav = () => within(screen.getByRole('navigation', { name: 'Threads' }));
const title = (name: string) => screen.findByRole('button', { name: new RegExp(`^${name}`) });
const row = async (name: string) => within((await title(name)).closest<HTMLElement>('[data-session-id]')!);
const names = () => Array.from(document.querySelectorAll('[data-session-id]'), (element) => element.getAttribute('data-session-id'));
const setStatus = (id: string, status: Parameters<ReturnType<typeof useUiStore.getState>['setStatus']>[1]) =>
  act(() => { useUiStore.getState().setStatus(id, status); });
const refresh = () => client.invalidateQueries({ queryKey: qk.allSessions });

describe('rows', () => {
  it('lists the sessions of the selected project and marks the one on view', async () => {
    list({ id: 'a', title: 'First' }, { id: 'b', title: 'Second' }, { id: 'c', title: 'Elsewhere', project_id: 'p2' });
    renderSidebar();
    expect((await title('First')).getAttribute('aria-current')).toBe('page');
    expect(names()).toEqual(['a', 'b']);
    expect(screen.getAllByRole('button', { current: 'page' })).toHaveLength(1);

    fireEvent.click(await title('Second'));
    expect(screen.getAllByRole('button', { current: 'page' })).toEqual([await title('Second')]);
    expect(useUiStore.getState().sessionByProject.p1).toBe('b');

    fireEvent.click(newSession());
    expect(screen.getAllByRole('button', { current: 'page' })).toEqual([newSession()]);

    // The second line belongs to the row too.
    fireEvent.click((await row('First')).getByText('Project folder'));
    expect(screen.getAllByRole('button', { current: 'page' })).toEqual([await title('First')]);

    act(() => useUiStore.getState().selectProject('p2'));
    expect(await title('Elsewhere')).toBeTruthy();
    expect(names()).toEqual(['c']);
  });

  it('says that there are no sessions, and offers none without a project', async () => {
    list();
    renderSidebar();
    expect(await screen.findByText('No threads yet')).toBeTruthy();
    expect(newSession().getAttribute('aria-current')).toBe('page');
    act(() => useUiStore.setState({ projectId: null }));
    expect(document.querySelector('[data-new-session]')).toBeNull();
    expect(screen.queryByText('No threads yet')).toBeNull();
  });

  it('shows a failed request and tries again', async () => {
    vi.mocked(api.sessionList).mockRejectedValueOnce('The database is locked.');
    list({ title: 'First' });
    renderSidebar();
    expect((await screen.findByRole('alert')).textContent).toContain('The database is locked.');
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await title('First')).toBeTruthy();
  });

  it('says where a session works, with the branch that is checked out there now', async () => {
    vi.mocked(api.worktreeList).mockResolvedValue([LOGIN, { path: '/trees/detached', branch: null }]);
    list(
      { id: 'a', title: 'In a worktree', ...inLogin },
      { id: 'b', title: 'In the project', engine: 'codex' },
      { id: 'c', title: 'Without a branch', worktree: true, work_dir: '/trees/detached', branch: 'feature/old' },
      { id: 'd', title: 'Folder gone', worktree: true, work_dir: '/trees/gone', branch: 'feature/gone', folder_missing: true },
      { id: 'e', title: null },
    );
    renderSidebar();
    expect(await (await row('In a worktree')).findByText('feature/login')).toBeTruthy();
    expect((await row('In a worktree')).getByRole('img', { name: 'Claude' })).toBeTruthy();
    expect((await row('In the project')).getByText('Project folder')).toBeTruthy();
    expect((await row('In the project')).getByRole('img', { name: 'Codex' })).toBeTruthy();
    expect((await row('Without a branch')).getByText('detached')).toBeTruthy();
    expect((await row('Folder gone')).getByText('feature/gone')).toBeTruthy();
    expect(document.querySelector('[data-session-id="e"]')!.textContent).toContain('New thread');
  });

  it('tells two accounts of one agent apart, also for a draft', async () => {
    useProviderStore.setState({ providers: testProviders([testProvider()], { enabled: false }) });
    list({ id: 'a', title: 'At work' }, { id: 'b', title: 'At home', provider_id: 'personal' });
    renderSidebar();
    const mark = async (name: string) => (await row(name)).getByRole('img', { name: /^(Claude|Personal)$/ });
    const colour = (icon: HTMLElement) => icon.querySelector('span')?.style.background;
    expect([(await mark('At work')).getAttribute('aria-label'), colour(await mark('At work'))]).toEqual(['Claude', undefined]);
    expect([(await mark('At home')).getAttribute('aria-label'), colour(await mark('At home'))]).toEqual(['Personal', 'var(--project-1)']);
    fireEvent.focus(await mark('At home'));
    expect((await screen.findByRole('tooltip')).textContent).toBe('Personal');

    // Claude is off, so a new chat is for the first other one.
    fireEvent.click(newSession());
    act(() => setComposerDraft(newSessionChats(useUiStore.getState(), 'p1').current, 'Sort the photos'));
    fireEvent.click(newSession());
    const draft = within(nav().getByRole('button', { name: 'Sort the photos, unsent draft' }).closest('li')!);
    expect(draft.getByRole('img', { name: 'Personal' })).toBeTruthy();
  });

  it('shows the pull request of the branch and opens it on GitHub without selecting the session', async () => {
    const pull = { number: 11, headRefName: LOGIN.branch, state: 'OPEN', isDraft: false } as const;
    const worktreePulls = [
      { ...pull, number: 40, state: 'MERGED' as const },
      pull,
      { ...pull, number: 12, isDraft: true },
      { ...pull, number: 50, headRefName: LOGIN.branch.toUpperCase() },
    ];
    const pulls = { repository: 'org/repo', worktreePulls };
    list({ id: 'a', title: 'First' }, { id: 'b', title: 'Second', ...inLogin }, { id: 'c', title: 'Third', branch: LOGIN.branch });
    const rerender = renderSidebar({ p1: pulls });
    const link = await (await row('Second')).findByRole('button', { name: 'Open pull request #12 on GitHub · Draft' });
    expect(screen.getAllByRole('button', { name: /Open pull request/ })).toEqual([link]);
    fireEvent.click(link);
    expect(openOriginal).toHaveBeenCalledWith('org/repo', 12);
    expect((await title('First')).getAttribute('aria-current')).toBe('page');

    rerender({ p1: { ...pulls, worktreePulls: worktreePulls.slice(0, 1) } });
    expect((await row('Second')).getByRole('button', { name: 'Open pull request #40 on GitHub · Merged' })).toBeTruthy();
    rerender({ p1: { ...pulls, error: 'Offline', stale: true } });
    expect(screen.getByRole('button', { name: /Open pull request/ })).toBeTruthy();
    rerender({ p1: { ...pulls, error: 'Access revoked' } });
    expect(screen.queryByRole('button', { name: /Open pull request/ })).toBeNull();
  });

  it('follows another branch in the worktree', async () => {
    list({ title: 'First', ...inLogin });
    renderSidebar({ p1: { repository: 'org/repo', worktreePulls: [{ number: 7, headRefName: 'feature/next', state: 'OPEN', isDraft: false }] } });
    await (await row('First')).findByText('feature/login');
    expect(screen.queryByRole('button', { name: /Open pull request/ })).toBeNull();
    vi.mocked(api.worktreeList).mockResolvedValue([{ ...LOGIN, branch: 'feature/next' }]);
    await act(async () => { await client.invalidateQueries({ queryKey: qk.allWorktrees }); });
    expect((await row('First')).getByText('feature/next')).toBeTruthy();
    expect((await row('First')).getByRole('button', { name: /#7/ })).toBeTruthy();
  });

  it('marks a session that waits, works, has failed or has finished', async () => {
    list({ title: 'First', status: 'blocked' });
    renderSidebar();
    const marks = async () => (await row('First')).queryAllByRole('img').map((mark) => mark.getAttribute('aria-label')).slice(0, -1);
    await title('First');
    expect(await marks()).toEqual(['Waiting for you']);
    setStatus('s1', { state: 'working' });
    expect(await marks()).toEqual(['Working']);
    setStatus('s1', { state: 'error' });
    expect(await marks()).toEqual(['Error · can resume']);
    setStatus('s1', { state: 'idle', completionSeq: 4 });
    expect(await marks()).toEqual(['Done']);
    act(() => useUiStore.getState().acknowledgeCompletion(sessions[0]));
    expect(await marks()).toEqual([]);
    setStatus('s1', { state: 'done', kind: 'asleep' });
    expect(await marks()).toEqual(['Asleep']);
  });

  it('counts how long the agent has worked in place of the time, until it stops or waits', async () => {
    list({ title: 'First', status: 'working', completed_at: NOW - 5 * MINUTE });
    sessions[0].working_since = Date.now() - 125_000;
    renderSidebar();
    expect((await row('First')).getByText(/^2m \ds$/)).toBeTruthy();
    expect((await row('First')).queryByText('5m')).toBeNull();
    await waitFor(async () => expect((await row('First')).getByText('2m 6s')).toBeTruthy(), { timeout: 2000 });
    setStatus('s1', { state: 'blocked' });
    expect((await row('First')).queryByText(/^2m/)).toBeNull();
    expect((await row('First')).getByText('5m')).toBeTruthy();
  });

  it('tells an agent that waits for a background task from one that works', async () => {
    list({ title: 'First', status: 'working', waiting: true });
    sessions[0].working_since = Date.now() - 125_000;
    renderSidebar();
    const marked = async (name: string) => !!(await row('First')).queryByRole('img', { name });
    await title('First');
    expect(await marked('Waiting for a background task')).toBe(true);
    expect((await row('First')).getByText('Waiting')).toBeTruthy();
    expect((await row('First')).getByText(/^2m \ds$/)).toBeTruthy();
    // It goes on in the background, so it stays in the Working shelf.
    expect(screen.getByRole('button', { name: 'Working 1' })).toBeTruthy();

    sessions[0] = { ...sessions[0], waiting: false };
    void refresh();
    await waitFor(async () => expect(await marked('Working')).toBe(true));
    expect((await row('First')).queryByText('Waiting')).toBeNull();
  });

  it('keeps the mark of a turn that the user has not seen when the session sleeps', async () => {
    list({ title: 'First' });
    renderSidebar();
    const marks = async () => (await row('First')).queryAllByRole('img').map((mark) => mark.getAttribute('aria-label')).slice(0, -1);
    await title('First');
    setStatus('s1', { state: 'idle', completionSeq: 4 });
    setStatus('s1', { state: 'done', kind: 'asleep' });
    expect(await marks()).toEqual(['Done']);
    act(() => useUiStore.getState().acknowledgeCompletion(sessions[0]));
    expect(await marks()).toEqual(['Asleep']);
  });
});

describe('drafts', () => {
  const chats = () => newSessionChats(useUiStore.getState(), 'p1');
  const onView = () => screen.getAllByRole('button', { current: 'page' });
  const draft = (name: string) => nav().getByRole('button', { name: `${name}, unsent draft` });
  const drafts = () => nav().queryAllByRole('button', { name: /unsent draft/ });
  const start = (chat: string) => startSession(client, 'p1', chat, { kind: 'project' }, { kind: 'enqueue', message_id: 'm1', text: 'Fix the login', images: [] });

  /** Writes in a new session chat and starts another one, which leaves the first as a draft. */
  function writeDraft(text: string) {
    fireEvent.click(newSession());
    const chat = chats().current;
    act(() => setComposerDraft(chat, text));
    fireEvent.click(newSession());
    return chat;
  }

  it('keeps a chat with a message as a draft above the sessions when the user starts another one', async () => {
    list({ id: 'a', title: 'First' });
    renderSidebar();
    await title('First');
    fireEvent.click(newSession());
    act(() => setComposerDraft(chats().current, '  Fix the login\nand its test'));
    // No row appears while the user writes.
    expect(drafts()).toEqual([]);
    expect(onView()).toEqual([newSession()]);

    fireEvent.click(newSession());
    expect(onView()).toEqual([newSession()]);
    const items = nav().getAllByRole('listitem');
    expect(within(items[0]).getByRole('button', { name: 'Fix the login, unsent draft' })).toBeTruthy();
    expect(within(items[1]).getByRole('button', { name: /^First/ })).toBeTruthy();
    // An empty chat is not kept.
    fireEvent.click(newSession());
    expect(drafts()).toHaveLength(1);

    fireEvent.click(await title('First'));
    fireEvent.click(draft('Fix the login'));
    expect(useUiStore.getState().sessionByProject.p1).toBeNull();
    expect(onView()).toEqual([draft('Fix the login')]);
  });

  it('shows a chat with a message as a draft once the user opens a session', async () => {
    list({ id: 'a', title: 'First' });
    renderSidebar();
    await title('First');
    fireEvent.click(newSession());
    act(() => setComposerDraft(chats().current, 'Fix the login'));
    fireEvent.click(await title('First'));
    expect(draft('Fix the login').getAttribute('aria-current')).toBeNull();
  });

  it('names the worktree of a draft by its branch, as the other rows do', async () => {
    list({ id: 'a', title: 'First' });
    renderSidebar();
    await title('First');
    const chat = writeDraft('Fix the login');
    act(() => useUiStore.getState().setNewSession(chat, { place: { kind: 'worktree', path: LOGIN.path } }));
    expect(await within(draft('Fix the login').closest('li')!).findByText('feature/login')).toBeTruthy();
  });

  it('discards a draft, and brings it back', async () => {
    list({ id: 'a', title: 'First' });
    renderSidebar();
    await title('First');
    writeDraft('Fix the login');
    fireEvent.click(draft('Fix the login'));
    fireEvent.click(nav().getByRole('button', { name: 'Discard draft Fix the login' }));
    expect(drafts()).toEqual([]);
    expect(onView()).toEqual([newSession()]);
    fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    expect(onView()).toEqual([draft('Fix the login')]);
  });

  it('marks a draft whose session could not start', async () => {
    vi.mocked(api.sessionCreate).mockRejectedValue('The agent could not start');
    list({ id: 'a', title: 'First' });
    renderSidebar();
    await title('First');
    const chat = writeDraft('Fix the login');
    await act(() => start(chat));
    expect(nav().getByRole('img', { name: 'Could not start' })).toBeTruthy();
    expect(nav().getByRole<HTMLButtonElement>('button', { name: 'Discard draft Fix the login' }).disabled).toBe(false);
  });

  it('keeps the draft while its session starts, and then shows the session in its place', async () => {
    let finish!: (session: Session) => void;
    vi.mocked(api.sessionCreate).mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    list({ id: 'a', title: 'First' });
    renderSidebar();
    await title('First');
    const chat = writeDraft('Fix the login');
    fireEvent.click(draft('Fix the login'));
    act(() => { void start(chat); });
    expect(nav().getByRole('img', { name: 'Starting' })).toBeTruthy();
    expect(nav().getByRole<HTMLButtonElement>('button', { name: 'Discard draft Fix the login' }).disabled).toBe(true);

    // The list can have the session before its start is over.
    const started = testSession({ id: 'b', created_at: Date.now() });
    // Another session without a title is no part of this start, which does not have a session before its agent starts.
    sessions = [...sessions, testSession({ id: 'cleared', created_at: Date.now() })];
    await act(() => refresh());
    await waitFor(() => expect(names()).toEqual(['cleared', 'a']));
    sessions = [sessions[0], started];
    act(() => { useUiStore.getState().setNewSession(chat, { steps: { agent: { state: 'running', detail: '' } } }); });
    await act(() => refresh());
    await waitFor(() => expect(client.getQueryData<Session[]>(qk.sessionList)).toContainEqual(started));
    expect(names()).toEqual(['a']);
    await act(async () => { finish(started); });
    await waitFor(() => expect(names()).toEqual(['b', 'a']));
    expect(drafts()).toEqual([]);
    expect(onView()[0].closest('[data-session-id]')?.getAttribute('data-session-id')).toBe('b');
    expect(api.sessionPromptQueue).toHaveBeenCalledWith('b', expect.objectContaining({ text: 'Fix the login' }));
  });
});

describe('order', () => {
  it('puts a session first that finishes a turn, but not one that is opened', async () => {
    list({ id: 'a', title: 'First' }, { id: 'b', title: 'Second', completed_at: NOW - 5 * 60 * MINUTE }, { id: 'c', title: 'Third' });
    renderSidebar();
    await title('First');
    expect(names()).toEqual(['a', 'c', 'b']);
    expect((await row('Third')).getByText('3m')).toBeTruthy();
    expect((await row('Second')).getByText('5h')).toBeTruthy();
    expect((await row('Second')).getByText('5 h ago')).toBeTruthy();

    fireEvent.click(await title('Second'));
    sessions[1] = { ...sessions[1], title: 'Second task', updated_at: NOW };
    void refresh();
    await title('Second task');
    expect(names()).toEqual(['a', 'c', 'b']);

    sessions[1] = { ...sessions[1], completed_at: NOW };
    void refresh();
    await waitFor(() => expect(names()).toEqual(['b', 'a', 'c']));
    expect((await row('Second')).getByText('now')).toBeTruthy();
  });

  it('tells on the row of a session how many of its workers work or wait', async () => {
    list(
      { id: 'lead', title: 'Coordinator' },
      { id: 'w1', title: 'Check tests', coordinator_id: 'lead', status: 'working' },
      { id: 'w2', title: 'Read repo', coordinator_id: 'lead' },
    );
    renderSidebar();
    const lead = await row('Coordinator');
    const line = () => lead.queryByTitle(/working|waits for you/)?.textContent;
    expect(line()).toBe('1 worker');
    expect(lead.queryByRole('img', { name: 'A worker waits for you' })).toBeNull();
    setStatus('w2', { state: 'blocked' });
    expect(line()).toBe('2 workers · 1 waits');
    expect(lead.getByTitle(/working|waits for you/).title).toBe('Check tests: working\nRead repo: waits for you');
    expect(lead.getByRole('img', { name: 'A worker waits for you' })).toBeTruthy();
    setStatus('w1', { state: 'blocked' });
    expect(line()).toBe('2 workers wait');
    setStatus('w1', { state: 'idle', kind: 'turn_complete' });
    expect(line()).toBe('1 worker waits');
    setStatus('w2', { state: 'error' });
    expect(line()).toBeUndefined();
  });

  it('gives a worker no row while the session that started it is listed', async () => {
    list(
      { id: 'other', title: 'Other' },
      { id: 'lead', title: 'Coordinator' },
      { id: 'w1', title: 'Check tests', coordinator_id: 'lead' },
    );
    renderSidebar();
    await title('Coordinator');
    expect(names()).toEqual(['other', 'lead']);

    act(() => useUiStore.getState().showSession('p1', 'w1'));
    expect(screen.getAllByRole('button', { current: 'page' })).toEqual([await title('Coordinator')]);

    sessions = sessions.filter(({ id }) => id !== 'lead');
    void refresh();
    await waitFor(() => expect(names()).toEqual(['other', 'w1']));
  });
});

it('moves through the rows with the arrow keys, or with j and k, and shows one with Enter only', async () => {
  list({ id: 'a', title: 'First' }, { id: 'b', title: 'Second' }, { id: 'c', title: 'Busy', status: 'working' });
  renderSidebar();
  const first = await title('First');
  const press = (key: string, options = {}) => {
    fireEvent.keyDown(document.activeElement!, { key, ...options });
    return document.activeElement;
  };
  first.focus();
  expect(press('ArrowDown')).toBe(await title('Second'));
  const shelf = screen.getByRole('button', { name: 'Working 1' });
  expect(press('j')).toBe(shelf);
  expect(press('ArrowDown')).toBe(await title('Busy'));
  expect(press('ArrowDown')).toBe(await title('Busy'));
  expect(press('k')).toBe(shelf);
  expect(press('Home')).toBe(newSession());
  expect(press('End')).toBe(await title('Busy'));
  expect(press('ArrowUp', { metaKey: true })).toBe(await title('Busy'));
  expect(first.getAttribute('aria-current')).toBe('page');
  // The buttons of a row are no rows.
  const settle = (await row('First')).getByRole('button', { name: 'Settle thread First' });
  settle.focus();
  expect(press('ArrowDown')).toBe(settle);
});

describe('menu', () => {
  async function openMenu(name: string) {
    fireEvent.contextMenu(await title(name));
    return within(await screen.findByRole('menu', { name: `Options for thread ${name}` }));
  }

  it('renames a session', async () => {
    vi.mocked(api.sessionRename).mockImplementation(async (_, name) => { sessions = [{ ...sessions[0], title: name }]; });
    list({ title: 'First' });
    renderSidebar();
    fireEvent.click((await openMenu('First')).getByRole('menuitem', { name: 'Rename' }));
    const name = await screen.findByRole<HTMLInputElement>('textbox', { name: 'Name' });
    expect(name.value).toBe('First');
    fireEvent.change(name, { target: { value: 'Final task' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await title('Final task')).toBeTruthy();
    expect(api.sessionRename).toHaveBeenCalledWith('s1', 'Final task');
  });
});

describe('deleting', () => {
  async function askToDelete(name: string) {
    fireEvent.contextMenu(await title(name));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete thread' }));
    return within(await screen.findByRole('alertdialog', { name: `Delete “${name}”?` }));
  }

  it('asks first, also while the agent rests, and forgets the unsent message', async () => {
    list({ id: 'a', title: 'Final task' }, { id: 'b', title: 'Other task' });
    useUiStore.setState({ sessionByProject: { p1: 'a' } });
    setComposerDraft('a', 'Not sent');
    renderSidebar();
    fireEvent.click((await askToDelete('Final task')).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(api.sessionClose).not.toHaveBeenCalled();

    fireEvent.click((await askToDelete('Final task')).getByRole('button', { name: 'Delete thread' }));
    await waitFor(() => expect(names()).toEqual(['b']));
    expect(api.sessionClose).toHaveBeenCalledExactlyOnceWith('a', { delete_session: true });
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(useDrafts.getState().has('a')).toBe(false);
    expect(newSession().getAttribute('aria-current')).toBe('page');
  });

  it('keeps the worktree unless the user chooses otherwise', async () => {
    vi.mocked(api.worktreeDirtyFiles).mockResolvedValue(['README.md']);
    list({ id: 'a', title: 'Final task', ...inLogin });
    renderSidebar();
    const dialog = await askToDelete('Final task');
    expect(dialog.getByRole('button', { name: 'Delete thread' })).toBeTruthy();
    fireEvent.click(dialog.getByRole('checkbox'));
    expect(await dialog.findByText('README.md')).toBeTruthy();
    fireEvent.click(dialog.getByRole('button', { name: 'Delete thread and worktree' }));
    await waitFor(() => expect(names()).toEqual([]));
    expect(api.sessionClose).toHaveBeenCalledWith('a', { delete_session: true, delete_worktree: true, confirm_dirty: true });
  });
});

describe('closing', () => {
  const close = async (name: string) => fireEvent.click(await screen.findByRole('button', { name: `Settle thread ${name}` }));
  const closed = (name: string) => waitFor(() => expect(screen.queryByRole('button', { name: new RegExp(`^${name}`) })).toBeNull());

  it('closes an idle session at once and shows the new session chat in its place', async () => {
    list({ id: 'a', title: 'Final task' }, { id: 'b', title: 'Other task' });
    useUiStore.setState({ sessionByProject: { p1: 'a' } });
    renderSidebar();
    await close('Final task');
    await closed('Final task');
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(api.sessionClose).toHaveBeenCalledExactlyOnceWith('a', undefined);
    expect(newSession().getAttribute('aria-current')).toBe('page');
    expect(names()).toEqual(['b']);
  });

  it('leaves another session on view and moves the focus out of the closed row', async () => {
    list({ id: 'a', title: 'Final task' }, { id: 'b', title: 'Other task' });
    renderSidebar();
    (await screen.findByRole('button', { name: 'Settle thread Other task' })).focus();
    await close('Other task');
    await closed('Other task');
    expect((await title('Final task')).getAttribute('aria-current')).toBe('page');
    await waitFor(() => expect(document.activeElement).toBe(newSession()));
  });

  it.each([
    ['working', 'The agent is working and will be stopped.'],
    ['blocked', 'The agent waits for your answer and will be stopped.'],
  ] as const)('asks first while the agent is %s', async (state, text) => {
    list({ id: 'a', title: 'Final task', status: 'idle' });
    renderSidebar();
    await title('Final task');
    setStatus('a', { state });
    await close('Final task');
    let dialog = within(screen.getByRole('alertdialog', { name: 'Settle “Final task”?' }));
    expect(dialog.getByText(new RegExp(`^${text}`))).toBeTruthy();
    expect(dialog.queryByRole('checkbox')).toBeNull();
    fireEvent.click(dialog.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(api.sessionClose).not.toHaveBeenCalled();
    expect(await title('Final task')).toBeTruthy();

    fireEvent.contextMenu(await title('Final task'));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Settle thread' }));
    dialog = within(screen.getByRole('alertdialog'));
    fireEvent.click(dialog.getByRole('button', { name: 'Stop and settle' }));
    await closed('Final task');
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('names the terminals that end with the last session of a worktree, and keeps the worktree', async () => {
    vi.mocked(api.folderTerminalList).mockResolvedValue([
      { address: 't1', state: 'live' },
      { address: 't2', state: 'live' },
      { address: 't3', state: 'live', labels: { 'herdsman.action': 'setup', 'herdsman.action_name': 'Worktree setup' } },
    ]);
    useUiStore.setState({ terminalNames: { t1: 'Dev server' } });
    list({ id: 'a', title: 'Final task', ...inLogin }, { id: 'b', title: 'Other task' });
    renderSidebar();
    await close('Final task');
    const dialog = within(screen.getByRole('alertdialog'));
    expect(await dialog.findByText('Dev server, Terminal 2, Worktree setup')).toBeTruthy();
    expect(dialog.getByRole<HTMLInputElement>('checkbox').checked).toBe(false);
    fireEvent.click(dialog.getByRole('button', { name: 'Settle thread' }));
    await closed('Final task');
    expect(api.folderTerminalStop).not.toHaveBeenCalled();
    expect(api.sessionClose).toHaveBeenCalledWith('a', undefined);
    expect(api.worktreeDirtyFiles).not.toHaveBeenCalled();
  });

  it('preselects deleting the worktree when the project says so', async () => {
    vi.mocked(api.projectSettingsGet).mockResolvedValue({
      new_worktree: false, branch_instructions: null, default_branch_instructions: '', delete_on_close: true, delete_merged: false, delete_after_days: null,
    });
    vi.mocked(api.worktreeDirtyFiles).mockResolvedValue(['README.md']);
    list({ id: 'a', title: 'Final task', ...inLogin });
    renderSidebar();
    await close('Final task');
    const dialog = within(screen.getByRole('alertdialog'));
    // The files that would be lost are named without another click.
    expect(await dialog.findByText('README.md')).toBeTruthy();
    const box = dialog.getByRole<HTMLInputElement>('checkbox');
    expect(box.checked).toBe(true);
    fireEvent.click(box);
    fireEvent.click(dialog.getByRole('button', { name: 'Settle thread' }));
    await closed('Final task');
    expect(api.sessionClose).toHaveBeenCalledWith('a', undefined);
  });

  it('names the uncommitted files before it deletes the worktree', async () => {
    let finishCheck!: (files: string[]) => void;
    vi.mocked(api.worktreeDirtyFiles).mockReturnValueOnce(new Promise((resolve) => { finishCheck = resolve; }));
    list({ id: 'a', title: 'Final task', ...inLogin });
    renderSidebar();
    await (await row('Final task')).findByText(LOGIN.branch);
    await close('Final task');
    const dialog = within(screen.getByRole('alertdialog'));
    fireEvent.click(dialog.getByRole('checkbox', { name: `Also delete the worktree of ${LOGIN.branch}. The branch stays.` }));
    // Nothing can be confirmed before the files are known.
    expect(dialog.getByRole<HTMLButtonElement>('button', { name: 'Working…' }).disabled).toBe(true);
    finishCheck(['README.md', 'src/login.ts']);
    const warning = await dialog.findByRole('alert');
    expect(within(warning).getAllByRole('listitem').map(({ textContent }) => textContent)).toEqual(['README.md', 'src/login.ts']);
    fireEvent.click(dialog.getByRole('button', { name: 'Settle and delete worktree' }));
    await closed('Final task');
    expect(api.sessionClose).toHaveBeenCalledWith('a', { delete_worktree: true, confirm_dirty: true });
  });

  it('checks the files again when the worktree has changed meanwhile', async () => {
    vi.mocked(api.worktreeDirtyFiles).mockResolvedValueOnce([]).mockResolvedValue(['late.ts']);
    vi.mocked(api.sessionClose).mockRejectedValueOnce('The worktree has uncommitted changes.');
    list({ title: 'Final task', ...inLogin });
    renderSidebar();
    await close('Final task');
    const dialog = within(screen.getByRole('alertdialog'));
    fireEvent.click(dialog.getByRole('checkbox'));
    fireEvent.click(await dialog.findByRole('button', { name: 'Settle and delete worktree' }));
    expect(await dialog.findByText('late.ts')).toBeTruthy();
    expect(api.sessionClose).toHaveBeenCalledWith('s1', { delete_worktree: true, confirm_dirty: false });
    expect(await screen.findByText('The worktree has uncommitted changes.')).toBeTruthy();
    expect(names()).toEqual(['s1']);
  });

  it('does not offer to delete a worktree that another session uses', async () => {
    list({ id: 'a', title: 'Final task', ...inLogin }, { id: 'b', title: 'Other task', ...inLogin });
    renderSidebar();
    await close('Final task');
    await closed('Final task');
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(api.sessionClose).toHaveBeenCalledWith('a', undefined);
  });

  it('says why a worktree could not be deleted, and closes the session all the same', async () => {
    vi.mocked(api.worktreeDirtyFiles).mockResolvedValue([]);
    vi.mocked(api.sessionClose).mockImplementation(async () => { sessions = []; return 'The worktree is locked.'; });
    list({ title: 'Final task', ...inLogin });
    renderSidebar();
    await close('Final task');
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(await screen.findByRole('button', { name: 'Settle and delete worktree' }));
    await closed('Final task');
    expect(await screen.findByText('The thread is settled, but its worktree could not be deleted. The worktree is locked.')).toBeTruthy();
  });

  it('stays neutral while the agent ends, and keeps a session that cannot be closed', async () => {
    let fail!: (reason: string) => void;
    vi.mocked(api.sessionClose).mockReturnValue(new Promise((_, reject) => { fail = reject; }));
    list({ title: 'Final task' });
    renderSidebar();
    await close('Final task');
    setStatus('s1', { state: 'done' });
    expect((await row('Final task')).getByRole('img', { name: 'Settling thread' })).toBeTruthy();
    expect((await row('Final task')).queryByRole('img', { name: 'Done' })).toBeNull();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Settle thread Final task' }).disabled).toBe(true);
    await act(async () => { fail('hc is not running.'); });
    expect(await screen.findByText('hc is not running.')).toBeTruthy();
    expect((await row('Final task')).queryByRole('img', { name: 'Settling thread' })).toBeNull();
    expect((await title('Final task')).getAttribute('aria-current')).toBe('page');
  });
});
