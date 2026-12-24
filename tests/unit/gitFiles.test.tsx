import { Blob } from 'node:buffer';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { act, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BranchPicker } from '@/components/composer/BranchPicker';
import { Toaster } from '@/components/ui/toast';
import { FileTree } from '@/components/files/FileTree';
import { resetReviewNotes } from '@/components/files/GitReview';
import { RightPanel } from '@/components/panels/RightPanel';
import { BranchFiles, GitHistoryRows } from '@/components/panels/GitHistoryRows';
import { materialFileIcon } from '@/components/files/materialFileIcons';
import { FileDrawer } from '@/components/files/FileDrawer';
import { SessionView } from '@/components/conversation/SessionView';
import { NewSessionChat } from '@/components/session/NewSessionChat';
import type { Session } from '@/lib/types';
import { TooltipProvider } from '@/components/ui/tooltip';
import { api, type GitIndexStatus, type GitRemoteStatus } from '@/lib/api';
import { qk } from '@/lib/queries';
import { useView } from '@/lib/sessions';
import { useFileStore } from '@/stores/useFileStore';
import { useUiStore } from '@/stores/useUiStore';
import { Composer, setComposerDraft } from '@/components/composer/Composer';
import { testSession } from './testSession';

vi.mock('@/lib/api', () => ({
  api: {
    projectList: vi.fn(), sessionList: vi.fn(async () => []), worktreeList: vi.fn(async () => []), sessionCheckoutPeers: vi.fn(async () => []),
    orchestrationWorkers: vi.fn(async () => []), orchestrationCoordinator: vi.fn(async () => null),
    folderTerminalList: vi.fn(async () => []), modelCatalog: vi.fn(async () => ({ models: [] })),
    gitHistory: vi.fn(async () => null),
    gitIndexStatus: vi.fn(async () => null), gitIndexDiff: vi.fn(),
    gitRemoteStatus: vi.fn(async () => null),
    projectFiles: vi.fn(async () => []), projectFilesChanged: vi.fn(async () => []),
    removedProjects: vi.fn(async () => []),
    commitChanges: vi.fn(), commitFileDiff: vi.fn(), branchChanges: vi.fn(), branchFileDiff: vi.fn(), projectCheckout: vi.fn(),
    gitBranches: vi.fn(), projectSwitchBranch: vi.fn(),
    historyClaudeRunning: vi.fn(async () => []),
    sessionOpen: vi.fn(async () => {}), sessionCloseView: vi.fn(async () => {}),
    sessionListModels: vi.fn(async () => ({ models: [] })),
    sessionListCommands: vi.fn(async () => ({ commands: [] })),
  },
  errMsg: String,
}));
vi.mock('@/components/files/FileEditor', () => ({
  FileEditor: ({ file }: { file: { draft: string } }) => <div>{file.draft}</div>,
}));

// Shiki's WASM loader uses Blob.stream, which jsdom does not implement.
beforeAll(() => vi.stubGlobal('Blob', Blob));
afterAll(() => vi.unstubAllGlobals());

beforeEach(() => {
  vi.clearAllMocks();
  useUiStore.setState({
    projectId: 'p1', sessionByProject: { p1: 's1' }, rightOpen: true, rightTab: 'files', gitTreeView: false,
    gitCompareTreeView: false, sidebarOpen: false, statuses: {}, newSessions: {},
  });
  useFileStore.setState({ items: {}, opened: null, question: null });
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

/** The drawer of the session on view, as in the centre of the Projects screen. */
function Drawer() {
  const { view, session, folder } = useView();
  return <FileDrawer view={view} session={session} folder={folder} visible />;
}

function indexStatus(unstaged: { path: string; status: string }[] = [], staged: { path: string; status: string }[] = []): GitIndexStatus {
  return { unstaged: unstaged.map((file) => ({ ...file, original: null })),
    staged: staged.map((file) => ({ ...file, original: null })), conflicts: [] };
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

  it('waits for confirmation when only the stored status says so, and cancelling keeps the branch', async () => {
    vi.mocked(api.sessionList).mockResolvedValue([s1, testSession({ id: 'peer', status: 'blocked' })]);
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

it('shows only one Changes section when switching sessions with Git remote controls', () => {
  const client = newClient();
  for (const [path, branch] of Object.entries({ '/project': 'main', '/trees/login': 'feature/login' })) {
    client.setQueryData(qk.gitIndex(path), indexStatus());
    client.setQueryData<GitRemoteStatus>(['git-remote-status', path], {
      branch, head: 'abc123', upstream: `origin/${branch}`, remote: 'origin', ahead: 0, behind: 0,
      writable: false, github_repository: null,
    });
  }

  render(<QueryClientProvider client={client}><TooltipProvider><RightPanel /></TooltipProvider></QueryClientProvider>);

  expect(screen.getByRole('region', { name: 'Git remote' }).textContent).toContain('origin/main');
  showSession('s2');
  expect(screen.getAllByRole('heading', { name: 'Changes (0)' })).toHaveLength(1);
  expect(screen.getByRole('region', { name: 'Git remote' }).textContent).toContain('origin/feature/login');
  showSession(null);
  expect(screen.getByRole('region', { name: 'Git remote' }).textContent).toContain('origin/main');
});

it('keeps the list open and opens changes in the drawer of the session on view', async () => {
  const client = newClient();
  const path = 'src/main.ts';
  const otherPath = 'tests/main.ts';
  const changes = [
    { path, status: 'M', label: 'Modified' },
    { path: otherPath, status: 'M', label: 'Modified' },
    { path: 'README.md', status: 'D', label: 'Deleted' },
    { path: 'package.json', status: 'R', label: 'Renamed' },
    { path: 'deploy/Dockerfile', status: 'M', label: 'Modified' },
    { path: 'misc/unknown.zzz', status: '??', label: 'Untracked' },
  ];
  for (const folder of ['/project', '/trees/login']) client.setQueryData(qk.gitIndex(folder), indexStatus(changes));
  vi.mocked(api.gitIndexDiff).mockImplementation(async ({ sessionId }, file) => file === otherPath ? '' : `+Patch for ${sessionId}`);

  render(
    <QueryClientProvider client={client}>
      <TooltipProvider><Drawer /><RightPanel /></TooltipProvider>
    </QueryClientProvider>,
  );

  const selectChange = (file: string) => fireEvent.click(screen.getByRole('button', { name: `Changes for ${file}, Git status M: Modified` }));
  const shown = () => screen.queryByRole('region', { name: 'File changes' })?.querySelector('header')?.textContent;

  for (const { path: changedPath, status, label } of changes) {
    const row = screen.getByRole('button', { name: `Changes for ${changedPath}, Git status ${status}: ${label}` });
    const icon = row.querySelector('img');
    expect(icon?.getAttribute('alt')).toBe('');
    expect(icon?.getAttribute('src')).toBe(materialFileIcon(changedPath.split('/').pop()!, false));
  }

  selectChange(path);
  selectChange(path);
  expect(await screen.findByText('Patch for s1')).toBeTruthy();
  expect(shown()).toContain('main.tssrc/Unstaged');
  expect(screen.getByRole('list', { name: 'Unstaged files' })).toBeTruthy();
  expect(screen.queryByRole('region', { name: 'Files' })).toBeNull();
  fireEvent.mouseDown(screen.getByRole('tab', { name: 'Files' }), { button: 0 });
  expect(within(screen.getByRole('region', { name: 'Files' })).getByRole('textbox', { name: 'Search files' })).toBeTruthy();
  fireEvent.mouseDown(screen.getByRole('tab', { name: 'Git' }), { button: 0 });

  selectChange(otherPath);
  expect(await screen.findByText('No changes to display.')).toBeTruthy();
  expect(shown()).toContain('main.tstests/Unstaged');
  expect(screen.queryByText('Patch for s1')).toBeNull();

  showSession('s2');
  expect(shown()).toBeUndefined();
  selectChange(path);
  expect(await screen.findByText('Patch for s2')).toBeTruthy();
  showSession('s1');
  expect(shown()).toContain('main.tstests/Unstaged');
});

it('groups the current changes and keeps the same diff when switching views', async () => {
  const client = newClient();
  const changes = [
    { path: 'src/ui/index.ts', status: 'M' },
    { path: 'src/lib/index.ts', status: 'R' },
    { path: 'old/removed.ts', status: 'D' },
    { path: 'README.md', status: '??' },
  ];
  client.setQueryData(qk.gitIndex('/project'), indexStatus(changes));
  client.setQueryData(qk.gitIndex('/trees/login'), indexStatus([changes[0]]));
  vi.mocked(api.gitIndexStatus).mockResolvedValue(indexStatus([changes[0], changes[1], changes[3], { path: 'new/file.ts', status: 'A' }]));

  render(
    <QueryClientProvider client={client}>
      <TooltipProvider><RightPanel /></TooltipProvider>
    </QueryClientProvider>,
  );

  const toggle = () => screen.getByRole('button', { name: 'Tree view' });
  const folder = (name: string) => screen.getByRole('button', { name });
  const file = (path: string) => screen.getByRole('button', { name: new RegExp(`^Changes for ${path},`) });

  expect(toggle().getAttribute('aria-pressed')).toBe('false');
  expect(file('src/ui/index.ts').textContent).toContain('src/ui/index.ts');
  fireEvent.click(toggle());
  expect(toggle().getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByRole('heading', { name: 'Changes (4)' })).toBeTruthy();
  expect(file('src/ui/index.ts').textContent).not.toContain('src/ui/');
  expect(folder('src').closest('li')?.contains(folder('ui'))).toBe(true);
  expect(folder('ui').closest('li')?.contains(file('src/ui/index.ts'))).toBe(true);
  expect(folder('lib').closest('li')?.contains(file('src/lib/index.ts'))).toBe(true);
  expect(file('old/removed.ts').textContent).toContain('D');
  expect(file('README.md').closest('ul')).toBe(screen.getByRole('list', { name: 'Unstaged files' }));

  fireEvent.click(file('src/ui/index.ts'));
  expect(file('src/ui/index.ts').getAttribute('aria-current')).toBe('true');
  fireEvent.click(file('src/lib/index.ts'));
  expect(useFileStore.getState().items.s1).toMatchObject({ kind: 'changes', path: 'src/lib/index.ts', area: 'unstaged' });
  expect(file('src/lib/index.ts').getAttribute('aria-current')).toBe('true');
  expect(file('src/ui/index.ts').getAttribute('aria-current')).toBeNull();
  fireEvent.click(toggle());
  expect(file('src/lib/index.ts').getAttribute('aria-current')).toBe('true');

  fireEvent.click(toggle());
  fireEvent.click(folder('ui'));
  expect(folder('ui').getAttribute('aria-expanded')).toBe('false');
  expect(screen.queryByRole('button', { name: /^Changes for src\/ui\/index/ })).toBeNull();
  fireEvent.keyDown(folder('ui'), { key: 'ArrowDown' });
  expect(document.activeElement).toBe(folder('lib'));

  fireEvent.click(screen.getByRole('button', { name: 'Refresh Git changes' }));
  expect(await screen.findByRole('button', { name: 'new' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'old' })).toBeNull();
  expect(folder('ui').getAttribute('aria-expanded')).toBe('false');

  showSession('s2');
  expect(folder('ui').getAttribute('aria-expanded')).toBe('true');
  expect(screen.queryByRole('button', { name: 'lib' })).toBeNull();
  expect(screen.getByRole('heading', { name: 'Changes (1)' })).toBeTruthy();
  act(() => useUiStore.setState({ rightTab: 'history' }));
  act(() => useUiStore.setState({ rightTab: 'files' }));
  expect(toggle().getAttribute('aria-pressed')).toBe('true');
});

it('shows both versions of a partially staged file without index write controls', async () => {
  const client = newClient();
  const file = { path: 'src/main.ts', status: 'M' };
  for (const folder of ['/project', '/trees/login']) client.setQueryData(qk.gitIndex(folder), indexStatus([file], [file]));
  vi.mocked(api.gitIndexDiff).mockImplementation(async (_, __, area) => `+${area} version`);

  render(<QueryClientProvider client={client}><TooltipProvider><Drawer /><RightPanel /></TooltipProvider></QueryClientProvider>);

  for (const area of ['Staged', 'Unstaged']) {
    fireEvent.click(within(screen.getByRole('list', { name: `${area} files` })).getByRole('button', { name: /Changes for/ }));
    expect(await screen.findByText(`${area.toLowerCase()} version`)).toBeTruthy();
    expect(within(screen.getByRole('region', { name: 'File changes' })).getByText(area)).toBeTruthy();
  }

  expect(screen.queryByRole('button', { name: /^(?:stage|unstage) /i })).toBeNull();
  expect(screen.queryByRole('textbox', { name: 'Commit message' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Commit' })).toBeNull();

  showSession('s2');
  expect(screen.getByRole('list', { name: 'Staged files' })).toBeTruthy();
  expect(screen.getByRole('list', { name: 'Unstaged files' })).toBeTruthy();
});

it('adds line-anchored review notes to the active agent draft without replacing it', async () => {
  const client = newClient();
  const file = { path: 'src/main.ts', status: 'M' };
  client.setQueryData(qk.gitIndex('/project'), indexStatus([file], [file]));
  vi.mocked(api.gitIndexDiff).mockImplementation(async (_, __, area) => area === 'staged'
    ? '@@ -20,2 +21,2 @@\n context\n-old\n+staged code\n'
    : '@@ -21 +21 @@\n-staged code\n+working code\n');
  setComposerDraft('s1', 'Existing draft');

  render(<QueryClientProvider client={client}><TooltipProvider>
    <Composer session={s1} status="idle" mode="ask" /><RightPanel />
  </TooltipProvider></QueryClientProvider>);

  fireEvent.click(screen.getByRole('button', { name: 'View all changes' }));
  const review = within(screen.getByRole('dialog', { name: 'Review changes' }));
  const location = 'src/main.ts:22 (Staged, new line)';
  fireEvent.click(await review.findByRole('button', { name: `Add note for ${location}` }));
  fireEvent.change(review.getByRole('textbox', { name: `Review note for ${location}` }), { target: { value: 'Handle empty input' } });
  fireEvent.click(review.getByRole('button', { name: 'Save note' }));
  expect(review.getByRole('list', { name: 'Review notes' }).textContent).toContain('Handle empty input');
  act(() => client.setQueryData(qk.gitIndex('/project'), indexStatus()));
  expect(await review.findByText('No changes to display.')).toBeTruthy();
  fireEvent.click(review.getByRole('button', { name: 'Add notes to agent draft' }));
  const draft = (screen.getByRole('textbox') as HTMLTextAreaElement).value;
  expect(draft).toContain('Existing draft\n\nPlease address these Git review notes:');
  expect(draft).toContain(location);
  expect(draft).toContain('Handle empty input');
});

it('keeps review notes per session across side panel tabs until they are added to the draft', async () => {
  // s1 and s3 work in the same folder and have notes of their own.
  const client = newClient(testSession({ id: 's3' }));
  client.setQueryData(qk.gitIndex('/project'), indexStatus([{ path: 'src/main.ts', status: 'M' }]));
  vi.mocked(api.gitIndexDiff).mockResolvedValue('@@ -1,2 +1,2 @@\n-old one\n+new one\n-old two\n+new two\n');

  render(<QueryClientProvider client={client}><TooltipProvider>
    <Composer session={s1} status="idle" mode="ask" /><RightPanel />
  </TooltipProvider></QueryClientProvider>);

  const openReview = () => {
    fireEvent.click(screen.getByRole('button', { name: 'View all changes' }));
    return within(screen.getByRole('dialog', { name: 'Review changes' }));
  };
  type Review = ReturnType<typeof openReview>;
  const addNote = async (review: Review, line: number, comment: string) => {
    const location = `src/main.ts:${line} (Unstaged, new line)`;
    fireEvent.click(await review.findByRole('button', { name: `Add note for ${location}` }));
    fireEvent.change(review.getByRole('textbox', { name: `Review note for ${location}` }), { target: { value: comment } });
    fireEvent.click(review.getByRole('button', { name: 'Save note' }));
  };
  const notes = (review: Review) => review.queryByRole('list', { name: 'Review notes' })?.textContent ?? '';
  const close = (review: Review) => fireEvent.click(review.getByRole('button', { name: 'Close' }));

  let review = openReview();
  await addNote(review, 1, 'First note');
  await addNote(review, 2, 'Second note');
  close(review);
  fireEvent.mouseDown(screen.getByRole('tab', { name: 'Files' }), { button: 0 });
  expect(screen.queryByRole('button', { name: 'View all changes' })).toBeNull();
  fireEvent.mouseDown(screen.getByRole('tab', { name: 'Git' }), { button: 0 });
  review = openReview();
  expect(notes(review)).toContain('First note');
  expect(notes(review)).toContain('Second note');
  close(review);

  showSession('s3');
  review = openReview();
  expect(notes(review)).toBe('');
  await addNote(review, 1, 'Note of another session');
  close(review);

  showSession('s1');
  review = openReview();
  expect(notes(review)).toContain('Second note');
  expect(notes(review)).not.toContain('Note of another session');
  fireEvent.click(review.getByRole('button', { name: 'Add notes to agent draft' }));
  const draft = (screen.getByRole('textbox') as HTMLTextAreaElement).value;
  expect(draft).toContain('First note');
  expect(draft).toContain('Second note');
  expect(draft).not.toContain('Note of another session');
  review = openReview();
  expect(notes(review)).toBe('');
  close(review);

  showSession('s3');
  expect(notes(openReview())).toContain('Note of another session');
});

it('adds review notes of the new session chat to the message that starts the session', async () => {
  const client = newClient();
  client.setQueryData(qk.gitIndex('/project'), indexStatus([{ path: 'src/main.ts', status: 'M' }]));
  vi.mocked(api.gitBranches).mockResolvedValue({ is_repo: true, branches: ['main'], checked_out: ['main'], current: 'main', default_branch: 'main', default_base: 'main' });
  vi.mocked(api.gitIndexDiff).mockResolvedValue('@@ -1 +1 @@\n-old one\n+new one\n');
  showSession(null);
  render(<QueryClientProvider client={client}><TooltipProvider><NewSessionChat project={project} /><RightPanel /></TooltipProvider></QueryClientProvider>);

  fireEvent.click(screen.getByRole('button', { name: 'View all changes' }));
  const review = within(screen.getByRole('dialog', { name: 'Review changes' }));
  const location = 'src/main.ts:1 (Unstaged, new line)';
  fireEvent.click(await review.findByRole('button', { name: `Add note for ${location}` }));
  fireEvent.change(review.getByRole('textbox', { name: `Review note for ${location}` }), { target: { value: 'Name it better' } });
  fireEvent.click(review.getByRole('button', { name: 'Save note' }));
  fireEvent.click(review.getByRole('button', { name: 'Add notes to agent draft' }));

  expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'First message' }).value).toContain('Name it better');
  fireEvent.click(screen.getByRole('button', { name: 'View all changes' }));
  expect(within(screen.getByRole('dialog', { name: 'Review changes' })).queryByRole('list', { name: 'Review notes' })).toBeNull();
});

it('names the worktree on view in the Files header', async () => {
  const client = newClient(
    testSession({ id: 's3', worktree: true, work_dir: '/trees/old-login', branch: 'feature/old', folder_missing: true }),
  );
  useUiStore.setState({ rightTab: 'project-files' });
  render(<QueryClientProvider client={client}><TooltipProvider><RightPanel /></TooltipProvider></QueryClientProvider>);

  const heading = () => within(screen.getByRole('region', { name: 'Files' })).getByRole('heading', { level: 2 });
  expect(heading().textContent).toBe('Project');
  expect(heading().getAttribute('title')).toBe('/project');

  showSession('s2');
  expect(heading().textContent).toBe('Project · feature/login');
  expect(heading().getAttribute('title')).toBe('/trees/login');
  for (const part of ['Project', 'feature/login']) {
    expect(within(heading()).getByText(part).classList.contains('truncate')).toBe(true);
  }
  // The user can switch the branch of a worktree, or detach it.
  client.setQueryData(qk.worktrees('p1'), [{ path: '/trees/login', branch: 'feature/renamed' }]);
  await waitFor(() => expect(heading().textContent).toBe('Project · feature/renamed'));
  client.setQueryData(qk.worktrees('p1'), [{ path: '/trees/login', branch: null }]);
  await waitFor(() => expect(heading().textContent).toBe('Project · login'));

  showSession('s3');
  expect(heading().textContent).toBe('Project · feature/old');
  expect(heading().getAttribute('title')).toBe('/trees/old-login');

  showSession(null);
  expect(heading().textContent).toBe('Project');
  expect(heading().getAttribute('title')).toBe('/project');
});

it('restores the saved compare tree preference', async () => {
  useUiStore.getState().toggleGitCompareTreeView();
  const saved = localStorage.getItem('herdsman-ui')!;
  useUiStore.setState({ gitCompareTreeView: false });

  localStorage.setItem('herdsman-ui', saved);
  await useUiStore.persist.rehydrate();

  expect(useUiStore.getState().gitCompareTreeView).toBe(true);
  expect(useUiStore.getState().gitTreeView).toBe(false);
});

it.each(['tasks', 'log'])('restores the Agents tab when an older preference selected %s', async (rightTab) => {
  const stored = JSON.parse(localStorage.getItem('herdsman-ui')!);
  localStorage.setItem('herdsman-ui', JSON.stringify({
    ...stored,
    state: { ...stored.state, rightTab },
  }));
  await useUiStore.persist.rehydrate();
  expect(useUiStore.getState().rightTab).toBe('agents');

  render(<QueryClientProvider client={newClient()}><TooltipProvider><RightPanel /></TooltipProvider></QueryClientProvider>);
  expect(screen.getByRole('tab', { name: 'Agents', selected: true })).toBeTruthy();
  expect(screen.queryByRole('tab', { name: 'Tasks' })).toBeNull();
});

it('draws merge edges, switches history with the session, and resizes in both directions', async () => {
  const height = vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(400);
  const frame = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
    callback(0);
    return 1;
  });
  try {
    const client = newClient();
    client.setQueryData(qk.gitIndex('/project'), indexStatus());
    client.setQueryData(qk.gitIndex('/trees/login'), indexStatus());
    client.setQueryData(qk.gitHistory('/project'), { truncated: false, commits: [
      { id: 'merge', short_id: 'mer', subject: 'Merge topic', parents: ['main', 'topic'],
        branches: [{ name: 'develop', remote: false }, { name: 'origin/develop', remote: true }] },
      { id: 'topic', short_id: 'top', subject: 'Topic work', parents: ['main'] },
      { id: 'main', short_id: 'mai', subject: 'Main work', parents: [] },
    ] });

    render(<QueryClientProvider client={client}><TooltipProvider><RightPanel /></TooltipProvider></QueryClientProvider>);

    const merge = screen.getByText('Merge topic').closest('li');
    expect(merge?.textContent).toBe('merMerge topicdeveloporigin/develop');
    const mergeEdges = [...merge!.querySelectorAll('button svg path')];
    const [mainColor, topicColor] = mergeEdges.map((path) => path.getAttribute('stroke'));
    expect(mergeEdges).toHaveLength(2);
    expect(mainColor).not.toBe(topicColor);
    const topic = screen.getByText('Topic work').closest('li')!;
    expect(topic.querySelector('svg circle')?.getAttribute('stroke')).toBe(topicColor);
    expect([...topic.querySelectorAll('svg path')].map((path) => path.getAttribute('stroke')))
      .toEqual([mainColor, topicColor, mainColor]);
    const splitter = screen.getByRole('separator', { name: 'Resize Git Graph' });
    expect(splitter.getAttribute('aria-valuenow')).toBe('200');
    fireEvent.pointerDown(splitter, { button: 0, clientY: 200, pointerId: 1 });
    fireEvent.pointerMove(splitter, { clientY: 150, pointerId: 1 });
    expect(splitter.getAttribute('aria-valuenow')).toBe('250');
    fireEvent.pointerMove(splitter, { clientY: 240, pointerId: 1 });
    expect(splitter.getAttribute('aria-valuenow')).toBe('160');
    fireEvent.pointerUp(splitter, { pointerId: 1 });
    fireEvent.keyDown(splitter, { key: 'Home' });
    expect(splitter.getAttribute('aria-valuenow')).toBe('84');

    showSession('s2');
    expect(screen.queryByText('Merge topic')).toBeNull();
    expect(await screen.findByText('This folder is not in a Git repository.')).toBeTruthy();
    expect(splitter.getAttribute('aria-valuenow')).toBe('84');
  } finally {
    height.mockRestore();
    frame.mockRestore();
  }
});

it('uses all five graph colors before repeating and retains them on active paths', () => {
  const folder = { projectId: 'p1', path: '/project' };
  const parents = ['one', 'two', 'three', 'four', 'five', 'six'];
  const commits = [
    { id: 'merge', short_id: 'mer', subject: 'Octopus merge', parents },
    ...parents.map((id) => ({ id, short_id: id, subject: `Commit ${id}`, parents: ['outside'] })),
  ];
  const { container, rerender } = render(<GitHistoryRows commits={commits} view="s1" folder={folder} />, { wrapper: TooltipProvider });
  const colors = [...container.querySelectorAll('li:first-child svg path')].map((path) => path.getAttribute('stroke'));
  const dots = () => [...container.querySelectorAll('li:not(:first-child) svg circle')].map((dot) => dot.getAttribute('stroke'));
  expect(colors).toHaveLength(6);
  expect(new Set(colors.slice(0, 5)).size).toBe(5);
  expect(new Set(colors).size).toBe(5);
  expect(dots()).toEqual(colors);
  rerender(<GitHistoryRows commits={commits.map((commit) => ({ ...commit }))} view="s1" folder={folder} />);
  expect(dots()).toEqual(colors);
});

it('expands one commit and opens its changes in the drawer', async () => {
  const client = newClient();
  const path = 'src/main.ts';
  client.setQueryData(qk.gitIndex('/project'), indexStatus([{ path, status: 'M' }]));
  client.setQueryData(qk.gitHistory('/project'), { truncated: false, commits: [
    { id: 'first', short_id: 'aaa', subject: 'Rename file', parents: ['second'] },
    { id: 'second', short_id: 'bbb', subject: 'Add file', parents: [] },
  ] });
  const folder = { projectId: 'p1', sessionId: 's1', path: '/project' };
  vi.mocked(api.commitChanges).mockImplementation(async (_, id) => [
    { path, status: id === 'first' ? 'R' : 'A', original: id === 'first' ? 'old.ts' : null },
  ]);
  vi.mocked(api.commitFileDiff).mockImplementation(async (_, id) => `+Committed patch ${id}`);
  vi.mocked(api.gitIndexDiff).mockResolvedValue('+Working patch');
  render(<QueryClientProvider client={client}><TooltipProvider><Drawer /><RightPanel /></TooltipProvider></QueryClientProvider>);

  const first = screen.getByRole('button', { name: /Rename file/ });
  const second = screen.getByRole('button', { name: /Add file/ });
  fireEvent.click(first);
  const rename = await screen.findByRole('button', { name: /old.ts → src\/main.ts.*Renamed/ });
  expect(first.getAttribute('aria-expanded')).toBe('true');
  expect(first.closest('li')?.querySelector('svg line')).toBeTruthy();
  fireEvent.click(rename);
  fireEvent.click(rename);
  expect(await screen.findByText('Committed patch first')).toBeTruthy();
  const shown = () => screen.getByRole('region', { name: 'File changes' }).querySelector('header')?.textContent;
  expect(shown()).toContain('main.tssrc/aaa');
  expect(api.commitFileDiff).toHaveBeenCalledWith(folder, 'first', path, 'old.ts');

  fireEvent.click(second);
  expect(first.getAttribute('aria-expanded')).toBe('false');
  fireEvent.click(await screen.findByRole('button', { name: /src\/main.ts.*Added/ }));
  expect(await screen.findByText('Committed patch second')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /src\/main.ts.*Modified/ }));
  expect(await screen.findByText('Working patch')).toBeTruthy();
  expect(shown()).toContain('main.tssrc/Unstaged');
  fireEvent.click(second);
  expect(screen.queryByRole('list', { name: 'Files changed in bbb' })).toBeNull();
  vi.mocked(api.branchChanges).mockResolvedValue([{ path, status: 'M', original: null }]);
  fireEvent.contextMenu(second);
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Compare with bbb' }));
  expect(await screen.findByText('Changes since bbb')).toBeTruthy();
  expect(api.branchChanges).toHaveBeenCalledWith(folder, 'second');
  const compareFiles = within(await screen.findByRole('list', { name: 'Files changed since bbb' }));
  const compareTree = screen.getByRole('button', { name: 'Compare tree view' });
  expect(compareFiles.queryByRole('button', { name: 'src' })).toBeNull();
  fireEvent.click(compareTree);
  const directory = compareFiles.getByRole('button', { name: 'src' });
  expect(directory.closest('li')?.contains(compareFiles.getByRole('button', { name: /src\/main.ts.*Modified/ }))).toBe(true);
  fireEvent.click(directory);
  expect(compareFiles.queryByRole('button', { name: /src\/main.ts.*Modified/ })).toBeNull();
  fireEvent.click(compareTree);
  expect(compareFiles.getByRole('button', { name: /src\/main.ts.*Modified/ })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Back to history' }));
  expect(screen.getByRole('button', { name: /Add file/ })).toBeTruthy();
});

it('lists branch changes and opens them in the drawer', async () => {
  const client = newClient();
  const path = 'src/main.ts';
  const folder = { projectId: 'p1', sessionId: 's1', path: '/project' };
  vi.mocked(api.branchChanges).mockResolvedValue([{ path, status: 'R', original: 'old.ts' }]);
  vi.mocked(api.branchFileDiff).mockResolvedValue('+Branch patch');
  render(<QueryClientProvider client={client}><TooltipProvider>
    <Drawer /><BranchFiles treeView base={{ ref: 'main', label: 'main' }} view="s1" folder={folder} />
  </TooltipProvider></QueryClientProvider>);

  fireEvent.click(await screen.findByRole('button', { name: /old.ts → src\/main.ts.*Renamed/ }));
  expect(api.branchChanges).toHaveBeenCalledWith(folder, 'main');
  expect(within(screen.getByRole('region', { name: 'File changes' })).getByText('vs main')).toBeTruthy();
  expect(await screen.findByText('Branch patch')).toBeTruthy();
  expect(api.branchFileDiff).toHaveBeenCalledWith(folder, 'main', path, 'old.ts');
});

it('highlights the old and new code inside Git diff rows while retaining row colors', async () => {
  const client = newClient();
  const path = 'src/main.ts';
  client.setQueryData(qk.gitIndex('/project'), indexStatus([{ path, status: 'M' }]));
  vi.mocked(api.gitIndexDiff).mockResolvedValue('@@ -1 +1 @@\n-let x = "old";\n+const x = "new";\n');
  render(<QueryClientProvider client={client}><TooltipProvider><Drawer /><RightPanel /></TooltipProvider></QueryClientProvider>);

  fireEvent.click(screen.getByRole('button', { name: /src\/main.ts.*Modified/ }));
  for (const [keyword, rowColor] of [['let', 'bg-diff-del'], ['const', 'bg-diff-add']]) {
    const token = await screen.findByText(keyword, { exact: true });
    expect(token.classList.contains('shiki-token')).toBe(true);
    expect(token.getAttribute('style')).toContain('--syntax-keyword');
    expect(token.parentElement?.classList.contains(rowColor)).toBe(true);
  }
});
