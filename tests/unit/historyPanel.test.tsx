import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { RightPanel } from '@/components/panels/RightPanel';
import { Toaster } from '@/components/ui/toast';
import { TooltipProvider } from '@/components/ui/tooltip';
import { api } from '@/lib/api';
import { qk } from '@/lib/queries';
import type { ClaudeHit, CodexHistoryEntry, Project, Session, StoredHistoryEntry } from '@/lib/types';
import { useProviderStore } from '@/stores/useProviderStore';
import { useUiStore } from '@/stores/useUiStore';
import { testProvider, testProviders, testSession } from './testSession';

vi.mock('@/lib/api', () => ({
  api: {
    projectList: vi.fn(), projectRestore: vi.fn(), sessionList: vi.fn(), sessionGet: vi.fn(), sessionResume: vi.fn(), worktreeList: vi.fn(),
    folderTerminalList: vi.fn(),
    historyStored: vi.fn(), historyClaude: vi.fn(), historyCodex: vi.fn(), historyClaudeRunning: vi.fn(), claudeOpen: vi.fn(), codexHistoryOpen: vi.fn(),
  },
  errMsg: String,
}));

/** A closed session. */
const saved: StoredHistoryEntry = {
  project_name: 'Project', snippet: 'A [[query]] from Herdsman',
  session: testSession({
    title: 'Saved session', status: 'done', engine_session_id: 'c1', listed: false,
    completed_at: 20, created_at: 10, updated_at: 20, ended_at: 20,
  }),
};
const entry = (values: Partial<Session>, project_name = 'Project'): StoredHistoryEntry =>
  ({ ...saved, project_name, session: { ...saved.session, ...values } });
const duplicate: ClaudeHit = {
  claude_session_id: 'c1', provider_id: 'claude', session_id: 's1', cwd: '/project', title: 'Original CLI title',
  snippet: 'A CLI query', updated_at: 25, project_id: 'p1', project_name: 'Project',
};
const standalone: ClaudeHit = {
  ...duplicate, claude_session_id: 'c2', session_id: null, title: 'Standalone CLI session',
  cwd: '/outside', project_id: null, project_name: null, updated_at: 30,
};
const codexOutside: CodexHistoryEntry = {
  id: 'codex-outside', cwd: '/outside-codex', name: 'CLI Codex conversation', preview: 'Old review prompt', updated_at: 40, project_name: null,
};
let projects: Project[];

beforeEach(() => {
  vi.resetAllMocks();
  Element.prototype.scrollIntoView ??= () => {};
  projects = ['p1', 'p2'].map((id) => ({ id, name: id === 'p1' ? 'Project' : 'Second', path: `/${id}` }) as Project);
  vi.mocked(api.projectList).mockImplementation(async () => projects);
  // The backend adds the folder of a conversation as a project, or opens the project again.
  vi.mocked(api.projectRestore).mockImplementation(async (id) => {
    const project = { id, name: 'Reopened', path: `/${id}` } as Project;
    projects = [...projects, project];
    return project;
  });
  vi.mocked(api.sessionList).mockResolvedValue([]);
  vi.mocked(api.sessionGet).mockResolvedValue(saved.session);
  vi.mocked(api.worktreeList).mockResolvedValue([]);
  vi.mocked(api.folderTerminalList).mockResolvedValue([]);
  vi.mocked(api.historyStored).mockResolvedValue([]);
  vi.mocked(api.historyClaude).mockResolvedValue({ hits: [], partial: false });
  vi.mocked(api.historyCodex).mockResolvedValue([]);
  vi.mocked(api.historyClaudeRunning).mockResolvedValue([]);
  useUiStore.setState({ rightOpen: true, rightTab: 'history', projectId: 'p1', sessionByProject: { p1: null, p2: null }, statuses: {} });
  useProviderStore.setState(useProviderStore.getInitialState(), true);
});

function renderPanel() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(qk.projects, projects);
  render(<QueryClientProvider client={client}><TooltipProvider><RightPanel /><Toaster /></TooltipProvider></QueryClientProvider>);
  return screen.getByRole('tabpanel', { name: 'History' });
}
const scope = (panel: HTMLElement) => within(panel).getByRole('combobox', { name: 'History scope' });
async function chooseScope(panel: HTMLElement, name: string) {
  fireEvent.keyDown(scope(panel), { key: 'Enter' });
  fireEvent.keyDown(await screen.findByRole('option', { name }), { key: 'Enter' });
}

it('keeps history ordered by the last completed turn when an older session is closed', async () => {
  const newer = entry({ id: 's2', engine_session_id: 'newer', title: 'Newer session', completed_at: 30, ended_at: null });
  vi.mocked(api.historyStored).mockResolvedValue([saved, newer]);
  vi.mocked(api.historyClaude).mockResolvedValue({ hits: [duplicate], partial: false });
  const panel = renderPanel();
  const rows = within(await within(panel).findByRole('list', { name: 'Sessions' }));
  const timestamps = () => rows.getAllByRole('listitem').map((row) => row.querySelector('time')?.dateTime);
  const expected = [new Date(30).toISOString(), new Date(20).toISOString()];
  expect(timestamps()).toEqual(expected);

  vi.mocked(api.historyStored).mockResolvedValue([
    entry({ updated_at: 50, ended_at: 50 }), newer,
  ]);
  vi.mocked(api.historyClaude).mockResolvedValue({ hits: [{ ...duplicate, updated_at: 50 }], partial: false });
  const refresh = within(panel).getByRole('button', { name: 'Refresh session history' });
  await waitFor(() => expect(refresh).toHaveProperty('disabled', false));
  fireEvent.click(refresh);
  await waitFor(() => {
    expect(api.historyClaude).toHaveBeenCalledTimes(2);
    expect(refresh).toHaveProperty('disabled', false);
  });
  expect(timestamps()).toEqual(expected);
});

it('shows and sorts by the start time of a session without a finished turn, also after it closes', async () => {
  const newer = entry({ id: 's2', engine_session_id: 'newer', title: 'Newer session', completed_at: 30 });
  const unfinished = entry({
    id: 's3', engine_session_id: null, title: 'Unfinished session', status: 'working', listed: true,
    completed_at: null, created_at: 25, updated_at: 26, ended_at: null,
  });
  vi.mocked(api.historyStored).mockResolvedValue([saved, unfinished, newer]);
  const panel = renderPanel();
  const rows = within(await within(panel).findByRole('list', { name: 'Sessions' }));
  const timestamps = () => rows.getAllByRole('listitem').map((row) => row.querySelector('time')?.dateTime);
  const expected = [30, 25, 20].map((time) => new Date(time).toISOString());
  expect(timestamps()).toEqual(expected);
  expect(rows.getByRole('button', { name: /Unfinished session/ }).querySelector('time')?.dateTime).toBe(expected[1]);

  vi.mocked(api.historyStored).mockResolvedValue([
    saved, { ...unfinished, session: { ...unfinished.session, status: 'done', listed: false, updated_at: 50, ended_at: 50 } }, newer,
  ]);
  const refresh = within(panel).getByRole('button', { name: 'Refresh session history' });
  await waitFor(() => expect(refresh).toHaveProperty('disabled', false));
  fireEvent.click(refresh);
  await waitFor(() => {
    expect(api.historyStored).toHaveBeenCalledTimes(2);
    expect(refresh).toHaveProperty('disabled', false);
  });
  expect(timestamps()).toEqual(expected);
});

it('keeps an unfinished session linked to a CLI transcript at its start, and an imported one at its transcript time', async () => {
  const linked = entry({
    id: 's3', engine_session_id: 'c3', title: 'Linked session', status: 'working',
    completed_at: null, created_at: 25, updated_at: 26, ended_at: null,
  });
  const imported = entry({
    id: 's4', engine_session_id: 'c4', title: 'Imported session', status: 'idle',
    completed_at: null, created_at: 90, updated_at: 90, ended_at: null,
  });
  const hits = (linkedTime: number) => [
    duplicate,
    { ...duplicate, claude_session_id: 'c3', session_id: 's3', updated_at: linkedTime },
    { ...duplicate, claude_session_id: 'c4', session_id: 's4', updated_at: 15 },
  ];
  vi.mocked(api.historyStored).mockResolvedValue([saved, linked, imported]);
  vi.mocked(api.historyClaude).mockResolvedValue({ hits: hits(40), partial: false });
  const panel = renderPanel();
  const rows = within(await within(panel).findByRole('list', { name: 'Sessions' }));
  const timestamps = () => rows.getAllByRole('listitem').map((row) => row.querySelector('time')?.dateTime);
  const expected = [25, 20, 15].map((time) => new Date(time).toISOString());
  await waitFor(() => expect(timestamps()).toEqual(expected));

  // Closing interrupts the turn, which writes to the transcript.
  vi.mocked(api.historyStored).mockResolvedValue([
    saved, { ...linked, session: { ...linked.session, status: 'done', updated_at: 50, ended_at: 50 } }, imported,
  ]);
  vi.mocked(api.historyClaude).mockResolvedValue({ hits: hits(50), partial: false });
  const refresh = within(panel).getByRole('button', { name: 'Refresh session history' });
  await waitFor(() => expect(refresh).toHaveProperty('disabled', false));
  fireEvent.click(refresh);
  await waitFor(() => {
    expect(api.historyClaude).toHaveBeenCalledTimes(2);
    expect(refresh).toHaveProperty('disabled', false);
  });
  expect(timestamps()).toEqual(expected);
});

it('marks busy local Claude sessions and live Herdsman sessions as running', async () => {
  vi.mocked(api.historyStored).mockResolvedValue([saved]);
  vi.mocked(api.historyClaude).mockResolvedValue({ hits: [duplicate, standalone], partial: false });
  vi.mocked(api.historyClaudeRunning).mockResolvedValue(['c2']);
  const panel = renderPanel();
  const external = await within(panel).findByRole('button', { name: /Standalone CLI session/ });
  const managed = within(panel).getByRole('button', { name: /Saved session/ });
  await within(external).findByText('Running');
  expect(within(managed).queryByText('Running')).toBeNull();

  act(() => useUiStore.setState({ statuses: { s1: { state: 'working' } } }));
  await within(managed).findByText('Running');
});

it('combines duplicates, keeps readable sessions on a partial CLI error and preserves search when opening', async () => {
  vi.mocked(api.historyStored).mockResolvedValue([saved]);
  vi.mocked(api.historyClaude).mockResolvedValue({ hits: [duplicate], partial: true });
  const panel = renderPanel();
  const search = within(panel).getByRole('searchbox');
  fireEvent.change(search, { target: { value: 'query' } });
  await waitFor(() => expect(api.historyClaude).toHaveBeenCalledWith('query', 'p1'));
  const row = await within(panel).findByRole('button', { name: /Saved session/ });
  expect(within(panel).queryByText('Original CLI title')).toBeNull();
  expect(within(panel).getByText('A query from Herdsman')).toBeTruthy();
  expect(within(panel).getByText(/Some Claude Code CLI history/)).toBeTruthy();
  fireEvent.click(row);
  await waitFor(() => expect(useUiStore.getState().sessionByProject.p1).toBe('s1'));
  expect(useUiStore.getState().rightTab).toBe('history');
  expect((search as HTMLInputElement).value).toBe('query');
  expect(api.claudeOpen).not.toHaveBeenCalled();
});

it('shows a closed session that is only read, without putting it in the list', async () => {
  vi.mocked(api.historyStored).mockResolvedValue([saved]);
  const panel = renderPanel();
  const row = await within(panel).findByRole('button', { name: /Saved session/ });
  expect(row.getAttribute('aria-current')).toBeNull();
  fireEvent.click(row);
  await waitFor(() => expect(row.getAttribute('aria-current')).toBe('true'));
  expect(useUiStore.getState()).toMatchObject({ projectId: 'p1', sessionByProject: { p1: 's1' } });
  expect(api.projectRestore).not.toHaveBeenCalled();
  expect(api.sessionResume).not.toHaveBeenCalled();
});

it('opens the project of a session again and selects it when it was closed', async () => {
  vi.mocked(api.historyStored).mockResolvedValue([entry({ id: 's9', project_id: 'p9', title: 'Old task' }, 'Closed project')]);
  const panel = renderPanel();
  await chooseScope(panel, 'All projects');
  fireEvent.click(await within(panel).findByRole('button', { name: /Old task/ }));
  await waitFor(() => expect(useUiStore.getState()).toMatchObject({ projectId: 'p9', sessionByProject: { p9: 's9' } }));
  expect(api.projectRestore).toHaveBeenCalledExactlyOnceWith('p9');
  expect(scope(panel).textContent).toBe('All projects');
});

it('browses all projects without a selected one, and selects the project that is added for the folder of a conversation', async () => {
  useUiStore.setState({ projectId: null });
  vi.mocked(api.historyClaude).mockResolvedValue({ hits: [{ ...standalone, title: null }], partial: false });
  vi.mocked(api.claudeOpen).mockResolvedValue({ ...saved.session, id: 's-new', project_id: 'p-new', work_dir: '/outside' });
  const panel = renderPanel();
  expect(scope(panel).textContent).toBe('All projects');
  const row = await within(panel).findByRole('button', { name: /Claude session c2/ });
  expect(within(row).getByText('/outside')).toBeTruthy();
  expect(api.claudeOpen).not.toHaveBeenCalled();
  fireEvent.click(row);
  await waitFor(() => expect(useUiStore.getState()).toMatchObject({ projectId: 'p-new', sessionByProject: { 'p-new': 's-new' } }));
  expect(api.claudeOpen).toHaveBeenCalledWith('c2', 'claude');
  // The new project does not narrow the list.
  expect(scope(panel).textContent).toBe('All projects');
  expect(useUiStore.getState().rightTab).toBe('history');
});

it('finds a linked Codex session by CLI preview and opens the stored session once', async () => {
  const linked = entry({ engine: 'codex', engine_session_id: 'linked', title: 'Managed Codex' });
  vi.mocked(api.historyStored).mockImplementation(async (query) => query ? [] : [linked, saved]);
  vi.mocked(api.historyCodex).mockResolvedValue([
    { ...codexOutside, id: 'linked', cwd: '/project', name: 'CLI title' },
    { ...codexOutside, id: 'independent', cwd: '/project', name: 'Independent Codex', preview: '' },
  ]);
  const panel = renderPanel();
  await within(panel).findByRole('button', { name: /Independent Codex/ });
  expect(api.historyCodex).toHaveBeenLastCalledWith('codex', 'p1');
  fireEvent.change(within(panel).getByRole('searchbox'), { target: { value: 'REVIEW prompt' } });
  await waitFor(() => expect(within(panel).getAllByRole('listitem')).toHaveLength(1));
  const linkedRow = within(panel).getByRole('button', { name: /Managed Codex/ });
  expect(within(linkedRow).getByText(/Herdsman · Codex CLI/)).toBeTruthy();
  fireEvent.click(linkedRow);
  await waitFor(() => expect(useUiStore.getState().sessionByProject.p1).toBe('s1'));
  expect(api.codexHistoryOpen).not.toHaveBeenCalled();
});

it('lists a session that changed its agent once, whichever conversation is found', async () => {
  const both = entry({
    engine: 'codex', engine_session_id: 'now', title: 'Went to Codex', earlier_threads: [{ engine: 'claude', provider_id: 'claude', engine_session_id: 'c1' }],
  });
  const returned = entry({
    id: 's2', engine_session_id: 'c3', title: 'Back to Claude', earlier_threads: [{ engine: 'codex', provider_id: 'codex', engine_session_id: 'before' }],
  });
  vi.mocked(api.historyStored).mockImplementation(async (query) => query ? [] : [both, returned]);
  vi.mocked(api.historyClaude).mockResolvedValue({ hits: [duplicate, { ...duplicate, claude_session_id: 'c3', session_id: 's2' }], partial: false });
  vi.mocked(api.historyCodex).mockResolvedValue([{ ...codexOutside, id: 'now' }, { ...codexOutside, id: 'before' }]);
  const panel = renderPanel();
  expect(await within(panel).findByText('2 sessions')).toBeTruthy();
  const names = () => within(panel).getAllByRole('listitem').map((row) => /Went to Codex|Back to Claude/.exec(row.textContent!)?.[0]).sort();
  await waitFor(() => expect(names()).toEqual(['Back to Claude', 'Went to Codex']));

  // Only Claude has text of the search, in the part that it held.
  vi.mocked(api.historyClaude).mockResolvedValue({ hits: [duplicate], partial: false });
  fireEvent.change(within(panel).getByRole('searchbox'), { target: { value: 'CLI query' } });
  expect(await within(panel).findByText('1 result')).toBeTruthy();
  fireEvent.click(within(panel).getByRole('button', { name: /Went to Codex/ }));
  await waitFor(() => expect(useUiStore.getState().sessionByProject.p1).toBe('s1'));
  expect(api.claudeOpen).not.toHaveBeenCalled();
});

it('filters the merged session list by agent and counts the visible results', async () => {
  vi.mocked(api.historyStored).mockResolvedValue([entry({ model: 'claude-sonnet' })]);
  vi.mocked(api.historyClaude).mockResolvedValue({ hits: [duplicate], partial: false });
  vi.mocked(api.historyCodex).mockResolvedValue([codexOutside]);
  const panel = renderPanel();
  expect(await within(panel).findByText('2 sessions')).toBeTruthy();
  expect(within(panel).getByText('claude-sonnet')).toBeTruthy();

  const filter = within(panel).getByRole('combobox', { name: 'Filter by agent' });
  fireEvent.keyDown(filter, { key: 'Enter' });
  fireEvent.keyDown(await screen.findByRole('option', { name: 'Codex' }), { key: 'Enter' });
  expect(within(panel).getByText('1 session')).toBeTruthy();
  expect(within(panel).getByRole('button', { name: /CLI Codex conversation/ })).toBeTruthy();
  expect(within(panel).queryByRole('button', { name: /Saved session/ })).toBeNull();

  fireEvent.change(within(panel).getByRole('searchbox'), { target: { value: 'review prompt' } });
  expect(await within(panel).findByText('1 result')).toBeTruthy();
  fireEvent.keyDown(filter, { key: 'Enter' });
  fireEvent.keyDown(await screen.findByRole('option', { name: 'Echo' }), { key: 'Enter' });
  expect(within(panel).getByText('0 results')).toBeTruthy();
  expect(within(panel).getByText('No matching sessions')).toBeTruthy();
});

it('refreshes history in the current scope without clearing the search', async () => {
  vi.mocked(api.historyStored).mockResolvedValue([saved]);
  const panel = renderPanel();
  const search = within(panel).getByRole<HTMLInputElement>('searchbox');
  fireEvent.change(search, { target: { value: 'query' } });
  await within(panel).findByText('1 result');

  for (const call of [api.historyStored, api.historyClaude, api.historyCodex]) vi.mocked(call).mockClear();
  fireEvent.click(within(panel).getByRole('button', { name: 'Refresh session history' }));
  await waitFor(() => expect(api.historyCodex).toHaveBeenCalledExactlyOnceWith('codex', 'p1'));
  expect(vi.mocked(api.historyStored).mock.calls).toEqual([['', 'p1'], ['query', 'p1']]);
  expect(api.historyClaude).toHaveBeenLastCalledWith('query', 'p1');
  expect(search.value).toBe('query');
});

it('browses and searches all history sources in the selected project or in all projects', async () => {
  const worktree = entry({ id: 's2', title: 'Worktree session', engine_session_id: null, work_dir: '/worktrees/fix-login', worktree: true, branch: 'fix-login' });
  const other = entry({ id: 's5', project_id: 'p2', title: 'Other task', engine_session_id: null }, 'Second');
  const claudeHit = { ...standalone, title: 'Project Claude query', cwd: '/project', project_id: 'p1', project_name: 'Project' };
  const codexHit = { ...codexOutside, name: 'Project Codex query', cwd: '/project', project_name: 'Project' };
  const inScope = <T,>(projectId: string | undefined, own: T[], all: T[]) => projectId === 'p1' ? own : projectId ? [] : all;
  vi.mocked(api.historyStored).mockImplementation(async (_, projectId) => inScope(projectId, [worktree], [worktree, other]));
  vi.mocked(api.historyClaude).mockImplementation(async (_, projectId) =>
    ({ hits: inScope(projectId, [claudeHit], [claudeHit, { ...standalone, claude_session_id: 'c5', title: 'Outside query' }]), partial: false }));
  vi.mocked(api.historyCodex).mockImplementation(async (_, projectId) => inScope(projectId, [codexHit], [codexHit]));

  const panel = renderPanel();
  expect(await within(panel).findByText('3 sessions')).toBeTruthy();
  const row = (name: RegExp) => within(within(panel).getByRole('button', { name }));
  expect(row(/Worktree session/).getByText('fix-login')).toBeTruthy();
  expect(row(/Project Claude query/).getByText('/project')).toBeTruthy();

  fireEvent.change(within(panel).getByRole('searchbox'), { target: { value: 'query' } });
  expect(await within(panel).findByText('3 results')).toBeTruthy();
  expect(api.historyStored).toHaveBeenLastCalledWith('query', 'p1');
  expect(api.historyClaude).toHaveBeenLastCalledWith('query', 'p1');

  await chooseScope(panel, 'All projects');
  expect(await within(panel).findByText('5 results')).toBeTruthy();
  expect(api.historyCodex).toHaveBeenLastCalledWith('codex', undefined);
  expect(row(/Worktree session/).getByText('Project › fix-login')).toBeTruthy();
  expect(row(/Other task/).getByText('Second › Project folder')).toBeTruthy();
  expect(row(/Outside query/).getByText('/outside')).toBeTruthy();

  await chooseScope(panel, 'This project');
  act(() => useUiStore.setState({ projectId: 'p2' }));
  expect(await within(panel).findByText('0 results')).toBeTruthy();
  expect(api.historyCodex).toHaveBeenLastCalledWith('codex', 'p2');
  expect(scope(panel).textContent).toBe('This project');
});

it('continues a Codex conversation, and says so when that has to happen in the project folder', async () => {
  vi.mocked(api.historyCodex).mockResolvedValue([codexOutside]);
  const opened = { ...saved.session, id: 's-codex', engine: 'codex' as const, engine_session_id: codexOutside.id, status: 'idle' as const, listed: true };
  vi.mocked(api.codexHistoryOpen).mockResolvedValueOnce({ ...opened, work_dir: codexOutside.cwd }).mockResolvedValueOnce(opened);
  const panel = renderPanel();
  const row = await within(panel).findByRole('button', { name: /CLI Codex conversation/ });
  fireEvent.click(row);
  await waitFor(() => expect(useUiStore.getState().sessionByProject.p1).toBe('s-codex'));
  expect(api.codexHistoryOpen).toHaveBeenCalledWith(codexOutside.id, codexOutside.cwd, codexOutside.name, 'codex');
  expect(screen.queryByText(/no longer exists/)).toBeNull();

  await waitFor(() => expect(row.getAttribute('aria-disabled')).toBe('false'));
  fireEvent.click(row);
  expect(await screen.findByText('The folder of this conversation no longer exists. It continues in the project folder.')).toBeTruthy();
});

describe('with several accounts of one agent', () => {
  const work = testProvider({ id: 'codex-work', engine: 'codex', name: 'Codex Work', color: 2 });
  const rowOf = async (panel: HTMLElement, name: RegExp) => within(panel).findByRole('button', { name });
  const mark = (row: HTMLElement) => row.querySelector<HTMLElement>('[data-engine]')!;

  it('says in each row to which account it belongs, and opens it there', async () => {
    useProviderStore.setState({ providers: [...testProviders(), work] });
    vi.mocked(api.historyStored).mockResolvedValue([
      saved,
      // It went from Claude to Personal, and from Codex to the other account.
      entry({ id: 's2', provider_id: 'personal', engine_session_id: 'c9', title: 'Went home', earlier_threads: [{ engine: 'claude', provider_id: 'claude', engine_session_id: 'c1' }] }),
      entry({ id: 's3', engine: 'codex', provider_id: 'codex-work', engine_session_id: 'thread-2', title: 'Went to work', earlier_threads: [{ engine: 'codex', provider_id: 'codex', engine_session_id: 'thread-1' }] }),
    ]);
    vi.mocked(api.historyClaude).mockResolvedValue({ hits: [{ ...standalone, provider_id: 'personal' }], partial: false });
    vi.mocked(api.historyCodex).mockImplementation(async (provider) => provider === 'codex'
      ? [{ ...codexOutside, id: 'thread-1' }] : [{ ...codexOutside, id: 'thread-2' }, { ...codexOutside, id: 'thread-3', name: 'Held at work' }]);
    vi.mocked(api.claudeOpen).mockResolvedValue(saved.session);
    vi.mocked(api.codexHistoryOpen).mockResolvedValue({ ...saved.session, work_dir: codexOutside.cwd });
    const panel = renderPanel();
    expect(await within(panel).findByText('5 sessions')).toBeTruthy();
    expect((await rowOf(panel, /Saved session/)).textContent).toContain('Claude Code · Herdsman');
    const home = await rowOf(panel, /Went home/);
    expect(home.textContent).toContain('Personal · Herdsman');
    expect([mark(home).dataset.engine, mark(home).querySelector('span')?.style.background]).toEqual(['claude', 'var(--project-1)']);
    expect((await rowOf(panel, /Went to work/)).textContent).toContain('Herdsman · Codex Work CLI');

    const held = await rowOf(panel, /Held at work/);
    expect(held.textContent).toContain('Codex Work CLI');
    expect(mark(held).querySelector('span')?.style.background).toBe('var(--project-2)');
    fireEvent.click(held);
    await waitFor(() => expect(api.codexHistoryOpen).toHaveBeenCalledWith('thread-3', codexOutside.cwd, 'Held at work', 'codex-work'));
    const outside = await rowOf(panel, /Standalone CLI session/);
    expect(outside.textContent).toContain('Personal CLI');
    await waitFor(() => expect(outside.getAttribute('aria-disabled')).toBe('false'));
    fireEvent.click(outside);
    await waitFor(() => expect(api.claudeOpen).toHaveBeenCalledWith('c2', 'personal'));
  });

  it('names the account that cannot be read, and lists what the others have', async () => {
    useProviderStore.setState({ providers: [...testProviders([]), work, { ...work, id: 'codex-off', name: 'Off', enabled: false }] });
    vi.mocked(api.historyCodex).mockImplementation(async (provider) => {
      if (provider === 'codex-work') throw new Error('Nobody is signed in');
      return [codexOutside];
    });
    const panel = renderPanel();
    expect(await rowOf(panel, /CLI Codex conversation/)).toBeTruthy();
    expect((await within(panel).findByText(/Codex Work/)).textContent).toBe('Could not load Codex Work CLI history. Error: Nobody is signed in');
    expect(vi.mocked(api.historyCodex).mock.calls).toEqual([['codex', 'p1'], ['codex-work', 'p1']]);
  });

  it('asks again for the conversations of Claude when another account is turned on or off', async () => {
    vi.mocked(api.historyClaude).mockResolvedValueOnce({ hits: [standalone], partial: false });
    const panel = renderPanel();
    await rowOf(panel, /Standalone CLI session/);
    act(() => useProviderStore.setState({ providers: testProviders([], { enabled: false }) }));
    await waitFor(() => expect(within(panel).queryByText('Standalone CLI session')).toBeNull());
    expect(api.historyClaude).toHaveBeenCalledTimes(2);
    // Its colour changes nothing about the conversations.
    act(() => useProviderStore.setState({ providers: testProviders([], { enabled: false, color: 4 }) }));
    expect(api.historyClaude).toHaveBeenCalledTimes(2);
  });

  it('calls Claude by the name that the user gave it', async () => {
    useProviderStore.setState({ providers: testProviders([], { name: 'Work' }) });
    vi.mocked(api.historyStored).mockResolvedValue([saved]);
    expect((await rowOf(renderPanel(), /Saved session/)).textContent).toContain('Work · Herdsman');
  });
});

it('keeps Herdsman history visible when Codex history cannot be loaded', async () => {
  vi.mocked(api.historyStored).mockResolvedValue([saved]);
  vi.mocked(api.historyCodex).mockRejectedValue(new Error('Codex is unavailable'));
  const panel = renderPanel();
  expect(await within(panel).findByText(/Could not load Codex CLI history/)).toBeTruthy();
  expect(within(panel).getByRole('button', { name: /Saved session/ })).toBeTruthy();
});

it('shows why a Codex CLI conversation could not be opened', async () => {
  vi.mocked(api.historyCodex).mockResolvedValue([codexOutside]);
  vi.mocked(api.codexHistoryOpen).mockRejectedValue(new Error("The Codex conversation's working folder no longer exists"));
  const panel = renderPanel();
  fireEvent.click(await within(panel).findByRole('button', { name: /CLI Codex conversation/ }));
  expect(await within(panel).findByText(/working folder no longer exists/)).toBeTruthy();
});
