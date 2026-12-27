import { Blob } from 'node:buffer';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { act, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BranchPicker } from '@/components/composer/BranchPicker';
import { Toaster } from '@/components/ui/toast';
import { FileTree } from '@/components/files/FileTree';
import { RightPanel } from '@/components/panels/RightPanel';
import { resetReviewNotes } from '@/components/panels/DiffPanel';
import { SessionView } from '@/components/conversation/SessionView';
import { NewSessionChat } from '@/components/session/NewSessionChat';
import type { GitChange, Session } from '@/lib/types';
import { TooltipProvider } from '@/components/ui/tooltip';
import { api, type GitIndexArea, type GitRemoteStatus } from '@/lib/api';
import { qk } from '@/lib/queries';
import { usePanelStore } from '@/stores/usePanelStore';
import { useUiStore } from '@/stores/useUiStore';
import { Composer, setComposerDraft } from '@/components/composer/Composer';
import { resetPanels } from './testPanel';
import './messageBox';
import { testSession } from './testSession';

vi.mock('@/lib/api', () => ({
  api: {
    projectList: vi.fn(), sessionList: vi.fn(async () => []), sideChatList: vi.fn(async () => []), worktreeList: vi.fn(async () => []), sessionCheckoutPeers: vi.fn(async () => []),
    orchestrationWorkers: vi.fn(async () => []), orchestrationCoordinator: vi.fn(async () => null),
    folderTerminalList: vi.fn(async () => []), modelCatalog: vi.fn(async () => ({ models: [] })),
    gitHistory: vi.fn(async () => null),
    gitIndexStatus: vi.fn(async () => null), gitIndexDiff: vi.fn(),
    gitRemoteStatus: vi.fn(async () => null),
    projectFiles: vi.fn(async () => []), projectFilesChanged: vi.fn(async () => []),
    removedProjects: vi.fn(async () => []),
    commitChanges: vi.fn(), commitFileDiff: vi.fn(), branchChanges: vi.fn(), branchFileDiff: vi.fn(), projectCheckout: vi.fn(),
    gitBranches: vi.fn(), gitRemoteBranches: vi.fn(async () => []), projectSwitchBranch: vi.fn(),
    sessionOpen: vi.fn(async () => {}), sessionCloseView: vi.fn(async () => {}),
    sessionListModels: vi.fn(async () => ({ models: [] })),
    sessionListCommands: vi.fn(async () => ({ commands: [] })),
  },
  errMsg: String,
}));
// Shiki's WASM loader uses Blob.stream, which jsdom does not implement.
beforeAll(() => vi.stubGlobal('Blob', Blob));
afterAll(() => vi.unstubAllGlobals());

beforeEach(() => {
  vi.clearAllMocks();
  useUiStore.setState({
    projectId: 'p1', sessionByProject: { p1: 's1' }, rightOpen: true, panelMaximized: false, diffTree: true,
    sidebarOpen: false, statuses: {}, newSessions: {},
  });
  resetPanels();
  resetReviewNotes();
});

const project = { id: 'p1', name: 'Project', path: '/project', sort: 0, created_at: 0, missing: false };
const s1 = testSession({ id: 's1' });
const s2 = testSession({ id: 's2', worktree: true, work_dir: '/trees/login', branch: 'feature/login' });

/** Holds s1 in the project folder, s2 in a worktree and the given sessions, and reads nothing that a test did not set. */
function newClient(...sessions: Session[]) {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });
  client.setQueryData(qk.projects, [project]);
  client.setQueryData(qk.sessionList, [s1, s2, ...sessions]);
  client.setQueryData(qk.worktrees('p1'), [{ path: '/trees/login', branch: 'feature/login' }]);
  return client;
}

const showSession = (id: string | null) => act(() => useUiStore.getState().showSession('p1', id));

const change = (path: string, values: Partial<GitChange> = {}): GitChange =>
  ({ path, status: 'M', original: null, added: 1, deleted: 1, version: '1', ...values });

/** What Git says about the folder of a session, by the area. */
function hasChanges(byArea: Partial<Record<GitIndexArea, GitChange[]>>) {
  vi.mocked(api.gitIndexStatus).mockResolvedValue({ conflicts: [], staged: [], unstaged: [], ...byArea });
}

it('shows and refreshes the checkout below the chat composer', async () => {
  const client = newClient();
  const fetchCheckout = vi.mocked(api.projectCheckout);
  fetchCheckout.mockResolvedValue({ kind: 'branch', name: 'main' });

  const view = (session: Session) => (
    <QueryClientProvider client={client}>
      <TooltipProvider><SessionView session={session} /></TooltipProvider>
    </QueryClientProvider>
  );
  const { rerender } = render(view(s1));

  const branch = await screen.findByText('main');
  const form = screen.getByRole('textbox').closest('form');
  expect(form?.nextElementSibling?.contains(branch)).toBe(true);
  expect(fetchCheckout).toHaveBeenCalledWith({ projectId: 'p1', sessionId: 's1', path: '/project' });

  fetchCheckout.mockResolvedValue({ kind: 'detached' });
  fireEvent.focus(window);
  expect(await screen.findByText('Detached HEAD')).toBeTruthy();
  expect(screen.queryByText('main')).toBeNull();

  fetchCheckout.mockClear();
  rerender(view(s2));
  expect(screen.getByRole('textbox').closest('form')?.nextElementSibling?.contains(screen.getByText('feature/login'))).toBe(true);
  expect(fetchCheckout).not.toHaveBeenCalled();
});

it('switches the shared project checkout for all project-folder sessions', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const checkout = vi.mocked(api.projectCheckout);
  checkout.mockResolvedValue({ kind: 'branch', name: 'main' });
  vi.mocked(api.gitBranches).mockResolvedValue({
    is_repo: true, branches: ['main', 'develop', 'occupied'], checked_out: ['main', 'occupied'],
    current: 'main', default_branch: 'main', default_base: 'main',
  });
  vi.mocked(api.projectSwitchBranch).mockImplementation(async () => {
    checkout.mockResolvedValue({ kind: 'branch', name: 'develop' });
  });

  render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <SessionView session={s1} />
        <SessionView session={testSession({ id: 's3' })} visible={false} />
        <SessionView session={{ ...s2, branch: 'occupied' }} />
      </TooltipProvider>
    </QueryClientProvider>,
  );

  const [trigger] = await screen.findAllByRole('button', { name: 'Switch branch (main)' });
  fireEvent.keyDown(trigger, { key: 'Enter' });
  const occupied = await screen.findByRole('menuitemradio', { name: /occupied/ });
  expect(occupied.getAttribute('aria-disabled')).toBe('true');
  fireEvent.click(await screen.findByRole('menuitemradio', { name: 'develop' }));

  expect(await screen.findAllByRole('button', { name: 'Switch branch (develop)' })).toHaveLength(2);
  expect(api.projectSwitchBranch).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ projectId: 'p1', sessionId: 's1' }), 'develop');
  expect(screen.getByText('occupied')).toBeTruthy();
});

describe('BranchPicker', () => {
  const folder = { projectId: 'p1', sessionId: 's1', path: '/shared' };
  let branch = 'main';

  beforeEach(() => {
    branch = 'main';
    vi.mocked(api.gitBranches).mockImplementation(async () => ({
      is_repo: true, branches: ['main', 'develop'], checked_out: [branch], current: branch, default_branch: 'main', default_base: 'main',
    }));
    vi.mocked(api.projectSwitchBranch).mockImplementation(async (_, name) => { branch = name; });
    vi.mocked(api.sessionCheckoutPeers).mockResolvedValue(['s1', 'peer']);
    vi.mocked(api.sessionList).mockResolvedValue([s1, testSession({ id: 'peer' }), { ...s2, status: 'working' }]);
  });

  afterEach(() => {
    vi.mocked(api.sessionCheckoutPeers).mockImplementation(async () => []);
    vi.mocked(api.sessionList).mockImplementation(async () => []);
    vi.mocked(api.sideChatList).mockImplementation(async () => []);
    vi.mocked(api.projectFiles).mockImplementation(async () => []);
  });

  function renderPicker(files?: ReactNode) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <TooltipProvider>
          <BranchPicker folder={folder} label="main" current="main" />
          {files}
        </TooltipProvider>
      </QueryClientProvider>,
    );
    const trigger = screen.getByRole('button', { name: 'Switch branch (main)' });
    return {
      client,
      trigger,
      pickDevelop: async () => {
        fireEvent.keyDown(trigger, { key: 'Enter' });
        fireEvent.click(await screen.findByRole('menuitemradio', { name: 'develop' }));
      },
    };
  }

  it('waits for confirmation while an agent works in the checkout by live status', async () => {
    useUiStore.setState({ statuses: { peer: { state: 'working' } } });
    const { client, pickDevelop } = renderPicker();
    await pickDevelop();

    const dialog = await screen.findByRole('alertdialog', { name: 'Switch to “develop”?' });
    expect(dialog.textContent).toContain('An agent is working in this Git checkout.');
    expect(api.sessionCheckoutPeers).toHaveBeenCalledExactlyOnceWith(folder);
    expect(api.projectSwitchBranch).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Switch branch' }));
    await waitFor(() => expect(client.getQueryData(qk.projectCheckout('/shared'))).toEqual({ kind: 'branch', name: 'develop' }));
    expect(api.projectSwitchBranch).toHaveBeenCalledExactlyOnceWith(folder, 'develop');
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('does not switch when it cannot tell which sessions share the checkout', async () => {
    vi.mocked(api.sessionCheckoutPeers).mockRejectedValue('The database is locked.');
    const { pickDevelop } = renderPicker(<Toaster />);
    await pickDevelop();

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('The database is locked.');
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(api.projectSwitchBranch).not.toHaveBeenCalled();
    fireEvent.click(within(alert).getByRole('button', { name: 'Dismiss' }));
  });

  it('waits for confirmation when only the stored status says so, also for a side chat, and cancelling keeps the branch', async () => {
    vi.mocked(api.sessionList).mockResolvedValue([s1]);
    vi.mocked(api.sideChatList).mockResolvedValue([testSession({ id: 'peer', side_of: 's1', status: 'blocked' })]);
    const { trigger, pickDevelop } = renderPicker();
    await pickDevelop();

    const dialog = await screen.findByRole('alertdialog', { name: 'Switch to “develop”?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(document.activeElement).toBe(trigger));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(api.projectSwitchBranch).not.toHaveBeenCalled();
    expect(branch).toBe('main');
  });

  it('switches at once without an agent in the checkout and lists the files of the new branch', async () => {
    // The agent of s2 works in a worktree, and that of the peer has ended since the list was read.
    vi.mocked(api.sessionList).mockResolvedValue([s1, testSession({ id: 'peer', status: 'working' }), { ...s2, status: 'working' }]);
    useUiStore.setState({ statuses: { peer: { state: 'done' }, s2: { state: 'working' } } });
    vi.mocked(api.projectFiles).mockImplementation(async () => [{ name: `${branch}.ts`, path: `${branch}.ts`, directory: false }]);
    const height = vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(288);
    const width = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(240);
    try {
      const { pickDevelop } = renderPicker(<FileTree folder={folder} view="s1" />);
      expect(await screen.findByRole('treeitem', { name: 'main.ts' })).toBeTruthy();
      await pickDevelop();

      expect(await screen.findByRole('treeitem', { name: 'develop.ts' })).toBeTruthy();
      expect(screen.queryByRole('treeitem', { name: 'main.ts' })).toBeNull();
      expect(api.projectSwitchBranch).toHaveBeenCalledExactlyOnceWith(folder, 'develop');
      expect(screen.queryByRole('alertdialog')).toBeNull();
    } finally {
      height.mockRestore();
      width.mockRestore();
    }
  });
});

describe('Diff', () => {
  const onView = { projectId: 'p1', sessionId: 's1', path: '/project' };
  /** The panel with the changes of each session, over a client that asks the mocks. */
  function renderDiff(others?: ReactNode, sessions: Session[] = []) {
    const client = newClient(...sessions);
    for (const view of ['s1', 's2', 's3', 'new-session:p1']) usePanelStore.getState().openDiff(view);
    render(<QueryClientProvider client={client}><TooltipProvider>{others}<RightPanel /></TooltipProvider></QueryClientProvider>);
    return client;
  }
  const shown = () => [...document.querySelectorAll<HTMLElement>('[data-change] > summary')].map((summary) => summary.textContent);
  const jumpTo = (path: string) => screen.getByRole('button', { name: new RegExp(`^Changes for ${path},`) });
  const pickScope = async (name: RegExp) => {
    fireEvent.keyDown(screen.getByRole('button', { name: /^Changes:/ }), { key: 'Enter' });
    fireEvent.click(await screen.findByRole('menuitemradio', { name }));
  };
  const branches = { is_repo: true, branches: ['main', 'develop'], checked_out: [], current: 'topic', default_branch: 'main', default_base: 'origin/main' };

  beforeEach(() => {
    vi.mocked(api.gitBranches).mockResolvedValue(branches);
    vi.mocked(api.gitIndexDiff).mockResolvedValue('');
  });
  afterEach(() => {
    vi.mocked(api.gitIndexStatus).mockImplementation(async () => null);
    vi.mocked(api.gitRemoteStatus).mockReset();
  });

  it('shows every changed file with its diff in the order of the tree, and how much there is', async () => {
    hasChanges({
      staged: [change('src/main.ts', { added: 2, deleted: 0 })],
      unstaged: [change('README.md'), change('src/main.ts'), change('src/ui/new name.ts', { status: '??', added: 3, deleted: 0 }), change('logo.png', { added: null, deleted: null })],
    });
    // One word each, because the code is highlighted.
    vi.mocked(api.gitIndexDiff).mockImplementation(async (_, path, area) => `@@ -1 +1 @@\n-old\n+${area}${path.length}\n`);
    renderDiff();

    expect(await screen.findByText('staged11')).toBeTruthy();
    expect(await screen.findByText('unstaged11')).toBeTruthy();
    expect(shown()).toEqual([
      'src/main.tsStaged+2 −0', 'src/ui/new name.tsUnstaged+3 −0', 'src/main.tsUnstaged+1 −1', 'README.mdUnstaged+1 −1', 'logo.pngUnstaged',
    ]);
    expect(screen.getByText('4 files').textContent).toBe('4 files +7 −2');
    expect(api.gitIndexDiff).toHaveBeenCalledWith(onView, 'src/main.ts', 'staged');

    const tree = within(screen.getByRole('region', { name: 'Changed files' }));
    expect(tree.getAllByRole('heading').map((title) => title.textContent)).toEqual(['Staged (1)', 'Unstaged (4)']);
    const ui = tree.getByRole('button', { name: 'ui' });
    expect(ui.closest('li')?.contains(jumpTo('src/ui/new name.ts'))).toBe(true);
    fireEvent.keyDown(ui, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(jumpTo('src/ui/new name.ts'));
    fireEvent.click(ui);
    expect(tree.queryByRole('button', { name: /new name/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Changed files' }));
    expect(screen.queryByRole('region', { name: 'Changed files' })).toBeNull();
  });

  it('reads a diff again when the file has another version, and starts a large one folded', async () => {
    hasChanges({ unstaged: [change('a.ts'), change('b.ts'), change('pnpm-lock.yaml', { added: 9000 })] });
    vi.mocked(api.gitIndexDiff).mockImplementation(async (_, path) => `+first_${path[0]}`);
    const client = renderDiff();
    expect(await screen.findByText('first_a')).toBeTruthy();
    expect(await screen.findByText('first_b')).toBeTruthy();
    expect(screen.queryByText('first_p')).toBeNull();

    vi.mocked(api.gitIndexDiff).mockClear().mockImplementation(async (_, path) => `+second_${path[0]}`);
    hasChanges({ unstaged: [change('a.ts', { version: '2' }), change('b.ts'), change('pnpm-lock.yaml', { added: 9000 })] });
    await act(() => client.refetchQueries({ queryKey: [...qk.gitDiff('/project'), 'changes'] }));
    expect(await screen.findByText('second_a')).toBeTruthy();
    expect(screen.getByText('first_b')).toBeTruthy();
    expect(vi.mocked(api.gitIndexDiff).mock.calls.map(([, path]) => path)).toEqual(['a.ts']);
  });

  it('compares the branch with the default one or another, and shows one commit', async () => {
    hasChanges({});
    vi.mocked(api.gitRemoteBranches).mockResolvedValue(['origin/main', 'origin/release']);
    vi.mocked(api.branchChanges).mockImplementation(async (_, base) => [change(`${base}.ts`, { status: 'R', original: 'old.ts' })]);
    vi.mocked(api.branchFileDiff).mockResolvedValue('+branchPatch');
    vi.mocked(api.gitHistory).mockResolvedValue({ truncated: false, commits: [{ id: 'first', short_id: 'aaa', subject: 'Rename file', time: Date.now() - 7_200_000 }] });
    vi.mocked(api.commitChanges).mockResolvedValue([change('src/main.ts')]);
    vi.mocked(api.commitFileDiff).mockResolvedValue('+committedPatch');
    renderDiff();

    // Nothing is left to commit, so the panel offers what the branch holds.
    fireEvent.click(await screen.findByRole('button', { name: 'Compare with origin/main' }));
    expect(await screen.findByText('branchPatch')).toBeTruthy();
    expect(shown()).toEqual(['origin/main.tsfrom old.ts+1 −1']);
    expect(api.branchFileDiff).toHaveBeenCalledWith(onView, 'origin/main', 'origin/main.ts', 'old.ts');

    fireEvent.click(screen.getByRole('button', { name: 'vs origin/main' }));
    const search = await screen.findByRole('combobox', { name: 'Compare with' });
    await waitFor(() => expect(screen.getAllByRole('option').map((option) => option.textContent))
      .toEqual(['origin/mainDefault', 'origin/releaseRemote', 'mainLocal', 'developLocal']));
    fireEvent.change(search, { target: { value: 'dev' } });
    fireEvent.keyDown(search, { key: 'Enter' });
    await waitFor(() => expect(shown()).toEqual(['develop.tsfrom old.ts+1 −1']));
    expect(screen.getByRole('button', { name: 'vs develop' })).toBeTruthy();

    await pickScope(/Rename file/);
    expect(await screen.findByText('committedPatch')).toBeTruthy();
    expect(shown()).toEqual(['src/main.ts+1 −1']);
    expect(api.commitFileDiff).toHaveBeenCalledWith(onView, 'first', 'src/main.ts', undefined);
    expect(screen.getByRole('button', { name: /^Changes:/ }).textContent).toBe('Changes: aaaRename file');
  });

  it('follows the session on view, with the state of its branch at the remote', async () => {
    vi.mocked(api.gitIndexStatus).mockImplementation(async ({ sessionId }) =>
      ({ conflicts: [], staged: [], unstaged: [change(sessionId === 's2' ? 'login.ts' : 'main.ts')] }));
    vi.mocked(api.gitRemoteStatus).mockImplementation(async ({ sessionId }) => {
      const branch = sessionId === 's2' ? 'feature/login' : 'main';
      return { branch, head: 'abc123', upstream: `origin/${branch}`, remote: 'origin', ahead: 0, behind: 0, writable: false, github_repository: null } satisfies GitRemoteStatus;
    });
    renderDiff();
    const remote = () => screen.getByRole('region', { name: 'Git remote' }).textContent;
    await waitFor(() => expect(remote()).toContain('origin/main'));
    expect(shown()).toEqual(['main.tsUnstaged+1 −1']);
    showSession('s2');
    await waitFor(() => expect(remote()).toContain('origin/feature/login'));
    expect(shown()).toEqual(['login.tsUnstaged+1 −1']);
    expect(document.querySelectorAll('[data-panel-tabs] header')).toHaveLength(1);
  });

  it('says what it cannot show', async () => {
    renderDiff();
    expect(await screen.findByText('This folder is not in a Git repository.')).toBeTruthy();
    vi.mocked(api.gitIndexStatus).mockRejectedValue('Git is broken.');
    fireEvent.click(screen.getByRole('button', { name: 'Refresh changes' }));
    expect(await screen.findByText('Git is broken.')).toBeTruthy();
  });

  const addNote = async (location: string, comment: string) => {
    fireEvent.click(await screen.findByRole('button', { name: `Add note for ${location}` }));
    const box = screen.getByRole('textbox', { name: `Review note for ${location}` });
    fireEvent.change(box, { target: { value: comment } });
    fireEvent.click(screen.getByRole('button', { name: 'Save note' }));
    return box;
  };
  const notes = () => screen.queryByRole('list', { name: 'Review notes' })?.textContent ?? '';
  const send = () => fireEvent.click(screen.getByRole('button', { name: 'Add notes to agent draft' }));

  it('adds notes on lines to the message of the session without replacing it', async () => {
    hasChanges({ staged: [change('src/main.ts')], unstaged: [change('src/main.ts')] });
    vi.mocked(api.gitIndexDiff).mockImplementation(async (_, __, area) => area === 'staged'
      ? '@@ -20,2 +21,2 @@\n context\n-old\n+staged code\n'
      : '@@ -21 +21 @@\n-staged code\n+working code\n');
    setComposerDraft('s1', 'Existing draft');
    const client = renderDiff(<Composer session={s1} status="idle" mode="ask" />);
    useUiStore.setState({ panelMaximized: true });

    const location = 'src/main.ts:22 (Staged, new line)';
    const line = (await screen.findByRole('button', { name: `Add note for ${location}` })).parentElement!;
    fireEvent.click(within(line).getByRole('button'));
    // The note is written below its line.
    expect(line.nextElementSibling?.contains(screen.getByRole('textbox', { name: `Review note for ${location}` }))).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await addNote(location, 'Handle empty input');
    expect(notes()).toContain('Handle empty input');
    expect(screen.getByRole('button', { name: `Edit note for ${location}` })).toBeTruthy();

    // It stays when the change is gone.
    hasChanges({});
    await act(() => client.refetchQueries({ queryKey: [...qk.gitDiff('/project'), 'changes'] }));
    expect(await screen.findByText('Everything is committed.', { exact: false })).toBeTruthy();
    send();
    const draft = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Message the agent' }).value;
    expect(draft).toContain('Existing draft\n\nPlease address these Git review notes:');
    expect(draft).toContain(location);
    expect(draft).toContain('Handle empty input');
    expect(notes()).toBe('');
    // The message box shows again.
    expect(useUiStore.getState().panelMaximized).toBe(false);
  });

  it('keeps the note that is being written when its line goes', async () => {
    hasChanges({ unstaged: [change('a.ts')] });
    vi.mocked(api.gitIndexDiff).mockResolvedValue('@@ -1 +1 @@\n-old\n+new\n');
    const client = renderDiff();
    fireEvent.click(await screen.findByRole('button', { name: 'Add note for a.ts:1 (Unstaged, new line)' }));
    const box = () => screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Review note for a.ts:1 (Unstaged, new line)' });
    fireEvent.change(box(), { target: { value: 'Half a note' } });
    vi.mocked(api.gitIndexDiff).mockResolvedValue('@@ -1 +1 @@\n-old\n+newer\n');
    hasChanges({ unstaged: [change('a.ts', { version: '2' })] });
    await act(() => client.refetchQueries({ queryKey: [...qk.gitDiff('/project'), 'changes'] }));
    expect(await screen.findByText('newer')).toBeTruthy();
    expect(box().value).toBe('Half a note');
  });

  it('keeps the notes of each session across tabs and commits until they are added to the message', async () => {
    // s1 and s3 work in the same folder and have notes of their own.
    hasChanges({ unstaged: [change('src/main.ts')] });
    vi.mocked(api.gitIndexDiff).mockResolvedValue('@@ -1,2 +1,2 @@\n-old one\n+new one\n-old two\n+new two\n');
    vi.mocked(api.gitHistory).mockResolvedValue({ truncated: false, commits: [{ id: 'first', short_id: 'aaa', subject: 'First', time: 0 }] });
    vi.mocked(api.commitChanges).mockResolvedValue([change('src/main.ts')]);
    vi.mocked(api.commitFileDiff).mockResolvedValue('@@ -7 +7 @@\n-was\n+is\n');
    renderDiff(<Composer session={s1} status="idle" mode="ask" />, [testSession({ id: 's3' })]);

    await addNote('src/main.ts:1 (Unstaged, new line)', 'First note');
    await pickScope(/First/);
    await addNote('src/main.ts:7 (aaa, old line)', 'Second note');
    act(() => usePanelStore.getState().close('s1', 'diff'));
    act(() => usePanelStore.getState().openDiff('s1'));
    expect(notes()).toContain('First note');
    expect(notes()).toContain('Second note');

    showSession('s3');
    expect(notes()).toBe('');
    await addNote('src/main.ts:1 (Unstaged, new line)', 'Note of another session');

    showSession('s1');
    expect(notes()).not.toContain('Note of another session');
    send();
    const draft = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Message the agent' }).value;
    expect(draft).toContain('First note');
    expect(draft).toContain('src/main.ts:7 (aaa, old line)');
    expect(draft).not.toContain('Note of another session');
    expect(notes()).toBe('');

    showSession('s3');
    expect(notes()).toContain('Note of another session');
    fireEvent.click(screen.getByRole('button', { name: /^Remove note for/ }));
    expect(notes()).toBe('');
  });

  it('adds the notes of the new session chat to the message that starts the session', async () => {
    hasChanges({ unstaged: [change('src/main.ts')] });
    vi.mocked(api.gitIndexDiff).mockResolvedValue('@@ -1 +1 @@\n-old one\n+new one\n');
    showSession(null);
    renderDiff(<NewSessionChat project={project} />);
    await addNote('src/main.ts:1 (Unstaged, new line)', 'Name it better');
    send();
    expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'First message' }).value).toContain('Name it better');
    expect(notes()).toBe('');
  });

  it('highlights the old and new code inside its rows while retaining row colors', async () => {
    hasChanges({ unstaged: [change('src/main.ts')] });
    vi.mocked(api.gitIndexDiff).mockResolvedValue('@@ -1 +1 @@\n-let x = "old";\n+const x = "new";\n');
    renderDiff();
    for (const [keyword, rowColor] of [['let', 'bg-diff-del'], ['const', 'bg-diff-add']]) {
      const token = await screen.findByText(keyword, { exact: true });
      expect(token.classList.contains('shiki-token')).toBe(true);
      expect(token.getAttribute('style')).toContain('--syntax-keyword');
      expect(token.parentElement?.classList.contains(rowColor)).toBe(true);
    }
  });
});
