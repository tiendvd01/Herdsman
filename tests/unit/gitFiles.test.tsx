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
import { WorkspaceView } from '@/components/layout/WorkspaceView';
import { SessionView } from '@/components/conversation/SessionView';
import type { Session, Workspace } from '@/lib/types';
import { Sidebar } from '@/components/layout/Sidebar';
import { TooltipProvider } from '@/components/ui/tooltip';
import { runTabShortcut } from '@/lib/keyboardShortcuts';
import { api, type GitIndexStatus, type GitRemoteStatus } from '@/lib/api';
import { qk } from '@/lib/queries';
import { useFileStore } from '@/stores/useFileStore';
import { useUiStore } from '@/stores/useUiStore';
import { Composer, setComposerDraft } from '@/components/composer/Composer';

vi.mock('@/lib/api', () => ({
  api: {
    orchestrationWorkspaceLinks: vi.fn(async () => []),
    projectList: vi.fn(), gitHistory: vi.fn(async () => null),
    gitIndexStatus: vi.fn(async () => null), gitIndexDiff: vi.fn(),
    gitRemoteStatus: vi.fn(async () => null),
    projectFiles: vi.fn(async () => []), projectFilesChanged: vi.fn(async () => []),
    removedProjects: vi.fn(async () => []),
    commitChanges: vi.fn(), commitFileDiff: vi.fn(), branchChanges: vi.fn(), branchFileDiff: vi.fn(), projectCheckout: vi.fn(),
    gitBranches: vi.fn(), projectSwitchBranch: vi.fn(), workspaceList: vi.fn(async () => []), workspaceMove: vi.fn(),
    workspaceCheckoutPeers: vi.fn(async () => []),
    historyClaudeRunning: vi.fn(async () => []),
    sessionHistory: vi.fn(async () => []), sessionOpen: vi.fn(async () => {}), sessionCloseView: vi.fn(async () => {}),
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
    projectId: 'p1', workspaceId: 'w1', rightOpen: true, rightTab: 'files', gitTreeView: false,
    gitCompareTreeView: false, sidebarOpen: false, sessionByWorkspace: {}, historyTabs: {}, tempTabs: {}, statuses: {},
  });
  useFileStore.setState({ tabs: [], diffs: [], active: {} });
  resetReviewNotes();
});

function indexStatus(unstaged: { path: string; status: string }[] = [], staged: { path: string; status: string }[] = []): GitIndexStatus {
  return { unstaged: unstaged.map((file) => ({ ...file, original: null })),
    staged: staged.map((file) => ({ ...file, original: null })), conflicts: [] };
}

it('shows and refreshes the checkout below the chat composer', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });
  client.setQueryData(qk.projects, [
    { id: 'p1', name: 'Shared project', path: '/shared' },
    { id: 'p2', name: 'Worktree project', path: '/worktree-project' },
  ]);
  client.setQueryData(qk.workspaces('p1', true), [
    { id: 'w1', name: 'Shared workspace', dir_kind: 'project' },
  ]);
  client.setQueryData(qk.workspaces('p2', true), [
    { id: 'w2', name: 'Worktree workspace', dir_kind: 'worktree', branch: 'existing' },
  ]);
  useUiStore.setState({ sidebarOpen: true });
  const fetchCheckout = vi.mocked(api.projectCheckout);
  fetchCheckout.mockResolvedValue({ kind: 'branch', name: 'main' });

  const session = { id: 's1', engine: 'claude', permission_mode: 'ask' } as Session;
  const ws = { id: 'w1', project_id: 'p1', dir_kind: 'project' } as Workspace;
  const view = (workspace: Workspace) => (
    <QueryClientProvider client={client}>
      <TooltipProvider><Sidebar /><SessionView session={session} ws={workspace} /></TooltipProvider>
    </QueryClientProvider>
  );
  const { rerender } = render(view(ws));

  const branch = await screen.findByText('main');
  const form = screen.getByRole('textbox').closest('form');
  expect(form?.nextElementSibling?.contains(branch)).toBe(true);
  expect(branch.closest('nav')).toBeNull();
  expect(fetchCheckout).toHaveBeenCalledWith('p1');
  expect(fetchCheckout).not.toHaveBeenCalledWith('p2');

  fetchCheckout.mockResolvedValue({ kind: 'detached' });
  fireEvent.focus(window);
  expect(await screen.findByText('Detached HEAD')).toBeTruthy();
  expect(screen.queryByText('main')).toBeNull();

  rerender(view({ ...ws, id: 'w2', project_id: 'p2', dir_kind: 'worktree', branch: 'existing' }));
  expect(form?.nextElementSibling?.contains(screen.getByText('existing'))).toBe(true);
  expect(fetchCheckout).not.toHaveBeenCalledWith('p2');
});

it('switches the shared project checkout for all project-folder sessions', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const ws = { id: 'w1', project_id: 'p1', dir_kind: 'project' } as Workspace;
  const session = { id: 's1', engine: 'claude', permission_mode: 'ask' } as Session;
  const checkout = vi.mocked(api.projectCheckout);
  checkout.mockResolvedValue({ kind: 'branch', name: 'main' });
  vi.mocked(api.gitBranches).mockResolvedValue({
    is_repo: true, branches: ['main', 'develop', 'occupied'], checked_out: ['main', 'occupied'],
    current: 'main', default_branch: 'main',
  });
  vi.mocked(api.projectSwitchBranch).mockImplementation(async () => {
    checkout.mockResolvedValue({ kind: 'branch', name: 'develop' });
  });

  render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <SessionView session={session} ws={ws} />
        <SessionView session={{ ...session, id: 's2' }} ws={{ ...ws, id: 'w2' }} visible={false} />
        <SessionView session={{ ...session, id: 's3' }} ws={{ ...ws, id: 'w3', dir_kind: 'worktree', branch: 'occupied' }} />
      </TooltipProvider>
    </QueryClientProvider>,
  );

  const [trigger] = await screen.findAllByRole('button', { name: 'Switch branch (main)' });
  fireEvent.keyDown(trigger, { key: 'Enter' });
  const occupied = await screen.findByRole('menuitemradio', { name: /occupied/ });
  expect(occupied.getAttribute('aria-disabled')).toBe('true');
  fireEvent.click(await screen.findByRole('menuitemradio', { name: 'develop' }));

  expect(await screen.findAllByRole('button', { name: 'Switch branch (develop)' })).toHaveLength(2);
  expect(api.projectSwitchBranch).toHaveBeenCalledExactlyOnceWith('p1', 'develop');
  expect(screen.getByText('occupied')).toBeTruthy();
});

describe('BranchPicker', () => {
  let branch = 'main';

  beforeEach(() => {
    branch = 'main';
    vi.mocked(api.gitBranches).mockImplementation(async () => ({
      is_repo: true, branches: ['main', 'develop'], checked_out: [branch], current: branch, default_branch: 'main',
    }));
    vi.mocked(api.projectSwitchBranch).mockImplementation(async (_, name) => { branch = name; });
    // The backend counts a workspace moved to a closed project, which keeps the folder, but not the worktree "tree".
    vi.mocked(api.workspaceCheckoutPeers).mockResolvedValue(['w1', 'moved']);
  });

  afterEach(() => {
    vi.mocked(api.workspaceCheckoutPeers).mockImplementation(async () => []);
    vi.mocked(api.sessionHistory).mockImplementation(async () => []);
    vi.mocked(api.projectFiles).mockImplementation(async () => []);
  });

  function renderPicker(files?: ReactNode) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <TooltipProvider>
          <BranchPicker projectId="p1" workDir="/shared" label="main" current="main" />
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

  it('waits for confirmation while an agent works in the folder by live status', async () => {
    useUiStore.setState({ statuses: { live: { state: 'working', workspace_id: 'moved' } } });
    const { client, pickDevelop } = renderPicker();
    await pickDevelop();

    const dialog = await screen.findByRole('alertdialog', { name: 'Switch to “develop”?' });
    expect(dialog.textContent).toContain('An agent is working in this Git checkout.');
    expect(api.projectSwitchBranch).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Switch branch' }));
    await waitFor(() => expect(client.getQueryData(qk.projectCheckout('p1'))).toEqual({ kind: 'branch', name: 'develop' }));
    expect(api.projectSwitchBranch).toHaveBeenCalledExactlyOnceWith('p1', 'develop');
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('counts an agent in another folder of the same Git checkout', async () => {
    // A project added on the subfolder /shared/app shares the checkout, so the switch changes its files too.
    vi.mocked(api.workspaceCheckoutPeers).mockResolvedValue(['w1', 'moved', 'app']);
    useUiStore.setState({ statuses: {
      sub: { state: 'working', workspace_id: 'app' },
      elsewhere: { state: 'working', workspace_id: 'tree' },
    } });
    const { pickDevelop } = renderPicker();
    await pickDevelop();

    const dialog = await screen.findByRole('alertdialog', { name: 'Switch to “develop”?' });
    expect(dialog.textContent).toContain('An agent is working in this Git checkout.');
    expect(api.workspaceCheckoutPeers).toHaveBeenCalledExactlyOnceWith('/shared');
    expect(api.projectSwitchBranch).not.toHaveBeenCalled();
  });

  it('does not switch when it cannot tell which folders share the checkout', async () => {
    vi.mocked(api.workspaceCheckoutPeers).mockRejectedValue('The database is locked.');
    const { pickDevelop } = renderPicker(<Toaster />);
    await pickDevelop();

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('The database is locked.');
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(api.projectSwitchBranch).not.toHaveBeenCalled();
    fireEvent.click(within(alert).getByRole('button', { name: 'Dismiss' }));
  });

  it('waits for confirmation when only the stored status says so, and cancelling keeps the branch', async () => {
    vi.mocked(api.sessionHistory).mockImplementation(async (id) =>
      id === 'w1' ? [{ id: 'stored', workspace_id: 'w1', status: 'blocked' } as Session] : []);
    const { trigger, pickDevelop } = renderPicker();
    await pickDevelop();

    const dialog = await screen.findByRole('alertdialog', { name: 'Switch to “develop”?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(document.activeElement).toBe(trigger));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(api.projectSwitchBranch).not.toHaveBeenCalled();
    expect(branch).toBe('main');
  });

  it('switches at once without an agent in the folder and lists the files of the new branch', async () => {
    vi.mocked(api.sessionHistory).mockImplementation(async (id) =>
      id === 'w1' ? [{ id: 'finished', workspace_id: 'w1', status: 'working' } as Session] : []);
    useUiStore.setState({ statuses: {
      finished: { state: 'done', workspace_id: 'w1' },
      elsewhere: { state: 'working', workspace_id: 'tree' },
    } });
    vi.mocked(api.projectFiles).mockImplementation(async () => [{ name: `${branch}.ts`, path: `${branch}.ts`, directory: false }]);
    const height = vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(288);
    const width = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(240);
    try {
      const project = { id: 'p1', name: 'Shared', path: '/shared', sort: 0, created_at: 0, missing: false };
      const { pickDevelop } = renderPicker(<FileTree project={project} />);
      expect(await screen.findByRole('treeitem', { name: 'main.ts' })).toBeTruthy();
      await pickDevelop();

      expect(await screen.findByRole('treeitem', { name: 'develop.ts' })).toBeTruthy();
      expect(screen.queryByRole('treeitem', { name: 'main.ts' })).toBeNull();
      expect(api.projectSwitchBranch).toHaveBeenCalledExactlyOnceWith('p1', 'develop');
      expect(screen.queryByRole('alertdialog')).toBeNull();
    } finally {
      height.mockRestore();
      width.mockRestore();
    }
  });
});

it('shows only one Changes section when switching workspaces with Git remote controls', () => {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });
  client.setQueryData(qk.projects, [{ id: 'p1', name: 'Project' }]);
  const branches = { w1: 'main', w2: 'develop' };
  for (const [workspaceId, branch] of Object.entries(branches)) {
    client.setQueryData(qk.gitIndex(workspaceId), indexStatus());
    client.setQueryData<GitRemoteStatus>(['git-remote-status', workspaceId], {
      branch, head: 'abc123', upstream: `origin/${branch}`, remote: 'origin', ahead: 0, behind: 0,
      writable: false, github_repository: null,
    });
  }

  render(<QueryClientProvider client={client}><TooltipProvider><RightPanel /></TooltipProvider></QueryClientProvider>);

  expect(screen.getByRole('region', { name: 'Git remote' }).textContent).toContain('origin/main');
  act(() => useUiStore.setState({ workspaceId: 'w2' }));
  expect(screen.getAllByRole('heading', { name: 'Changes (0)' })).toHaveLength(1);
  expect(screen.getByRole('region', { name: 'Git remote' }).textContent).toContain('origin/develop');
});

it('keeps the list open and separates diff tabs from other files, workspaces and editor drafts', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });
  const path = 'src/main.ts';
  const otherPath = 'tests/main.ts';
  const fileId = JSON.stringify(['p1', path]);
  const changes = [
    { path, status: 'M', label: 'Modified' },
    { path: otherPath, status: 'M', label: 'Modified' },
    { path: 'README.md', status: 'D', label: 'Deleted' },
    { path: 'package.json', status: 'R', label: 'Renamed' },
    { path: 'deploy/Dockerfile', status: 'M', label: 'Modified' },
    { path: 'misc/unknown.zzz', status: '??', label: 'Untracked' },
  ];
  client.setQueryData(qk.projects, [{ id: 'p1', name: 'Project' }]);
  client.setQueryData(qk.workspaces('p1', true), [
    { id: 'w1', project_id: 'p1', name: 'One' },
    { id: 'w2', project_id: 'p1', name: 'Two' },
  ]);
  for (const workspace of ['w1', 'w2']) {
    client.setQueryData(qk.sessions(workspace), []);
    client.setQueryData(qk.gitIndex(workspace), indexStatus(changes));
  }
  useFileStore.setState({
    tabs: [{ id: fileId, projectId: 'p1', tabWorkspaceId: 'w1', path, name: 'main.ts', draft: 'Unsaved draft' }],
    active: { w1: fileId },
  });
  vi.mocked(api.gitIndexDiff).mockImplementation(async (workspace, file) => {
    if (file === otherPath) return '';
    return `+Patch for ${workspace}`;
  });

  render(
    <QueryClientProvider client={client}>
      <TooltipProvider><WorkspaceView /><RightPanel /></TooltipProvider>
    </QueryClientProvider>,
  );

  const selectChange = (file: string) => fireEvent.click(screen.getByRole('button', { name: `Changes for ${file}, Git status M: Modified` }));
  const diffTab = (file: string) => screen.getByRole('tab', { name: `Changes: ${file} (Unstaged)` });

  for (const { path: changedPath, status, label } of changes) {
    const row = screen.getByRole('button', { name: `Changes for ${changedPath}, Git status ${status}: ${label}` });
    const icon = row.querySelector('img');
    expect(icon?.getAttribute('alt')).toBe('');
    expect(icon?.getAttribute('src')).toBe(materialFileIcon(changedPath.split('/').pop()!, false));
  }

  expect(screen.getByRole('tab', { name: 'main.ts' }).getAttribute('aria-selected')).toBe('true');
  act(() => useUiStore.getState().selectWorkspace('p1', 'w2'));
  expect(screen.queryByRole('tab', { name: 'main.ts' })).toBeNull();
  act(() => useUiStore.getState().selectWorkspace('p1', 'w1'));
  expect(screen.getByRole('tab', { name: 'main.ts' }).getAttribute('aria-selected')).toBe('true');

  selectChange(path);
  selectChange(path);
  expect(screen.getAllByRole('tab', { name: `Changes: ${path} (Unstaged)` })).toHaveLength(1);
  expect(diffTab(path).getAttribute('aria-selected')).toBe('true');
  expect(await screen.findByText('Patch for w1')).toBeTruthy();
  expect(screen.getByRole('list', { name: 'Unstaged files' })).toBeTruthy();
  expect(screen.queryByRole('region', { name: 'Files' })).toBeNull();
  fireEvent.mouseDown(screen.getByRole('tab', { name: 'Files' }), { button: 0 });
  const files = screen.getByRole('region', { name: 'Files' });
  expect(within(files).getByRole('textbox', { name: 'Search files' })).toBeTruthy();
  fireEvent.mouseDown(screen.getByRole('tab', { name: 'Git' }), { button: 0 });

  selectChange(otherPath);
  expect(diffTab(otherPath).getAttribute('aria-selected')).toBe('true');
  expect(await screen.findByText('No changes to display.')).toBeTruthy();

  act(() => useUiStore.setState({ workspaceId: 'w2' }));
  expect(screen.queryByRole('tab', { name: `Changes: ${path} (Unstaged)` })).toBeNull();
  expect(screen.queryByRole('tab', { name: 'main.ts' })).toBeNull();
  selectChange(path);
  expect(await screen.findByText('Patch for w2')).toBeTruthy();

  act(() => useUiStore.setState({ workspaceId: 'w1' }));
  expect(diffTab(otherPath).getAttribute('aria-selected')).toBe('true');
  fireEvent.click(diffTab(path));
  expect(await screen.findByText('Patch for w1')).toBeTruthy();
  act(() => runTabShortcut('close-tab'));
  expect(screen.queryByRole('tab', { name: `Changes: ${path} (Unstaged)` })).toBeNull();
  fireEvent.click(screen.getByRole('tab', { name: 'main.ts' }));
  expect(screen.getByText('Unsaved draft')).toBeTruthy();
  expect(useFileStore.getState().diffs).toHaveLength(2);
  act(() => useFileStore.setState(({ tabs }) => ({
    tabs: tabs.map((tab) => tab.id === fileId
      ? { ...tab, document: { text: 'Saved', writable: true } }
      : tab),
  })));
  act(() => runTabShortcut('close-tab'));
  expect(screen.getByRole('dialog', { name: 'Save changes to main.ts?' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(screen.getByRole('tab', { name: /^main\.ts/ })).toBeTruthy();
});

it('groups the current workspace changes and keeps the same diff when switching views', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });
  const changes = [
    { path: 'src/ui/index.ts', status: 'M' },
    { path: 'src/lib/index.ts', status: 'R' },
    { path: 'old/removed.ts', status: 'D' },
    { path: 'README.md', status: '??' },
  ];
  client.setQueryData(qk.projects, [{ id: 'p1', name: 'Project' }]);
  client.setQueryData(qk.gitIndex('w1'), indexStatus(changes));
  client.setQueryData(qk.gitIndex('w2'), indexStatus([changes[0]]));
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
  expect(useFileStore.getState().diffs.map((diff) => diff.path)).toEqual(['src/ui/index.ts', 'src/lib/index.ts']);
  expect(file('src/lib/index.ts').getAttribute('aria-current')).toBe('true');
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

  act(() => useUiStore.setState({ workspaceId: 'w2' }));
  expect(folder('ui').getAttribute('aria-expanded')).toBe('true');
  expect(screen.queryByRole('button', { name: 'lib' })).toBeNull();
  expect(screen.getByRole('heading', { name: 'Changes (1)' })).toBeTruthy();
  act(() => useUiStore.setState({ rightTab: 'history' }));
  act(() => useUiStore.setState({ rightTab: 'files' }));
  expect(toggle().getAttribute('aria-pressed')).toBe('true');
});

it('shows both versions of a partially staged file without index write controls', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });
  const file = { path: 'src/main.ts', status: 'M' };
  client.setQueryData(qk.projects, [{ id: 'p1', name: 'Project' }]);
  client.setQueryData(qk.workspaces('p1', true), [
    { id: 'w1', project_id: 'p1', name: 'One', dir_kind: 'worktree' },
    { id: 'w2', project_id: 'p1', name: 'Two', dir_kind: 'project' },
  ]);
  client.setQueryData(qk.gitIndex('w1'), indexStatus([file], [file]));
  client.setQueryData(qk.gitIndex('w2'), indexStatus([file], [file]));
  vi.mocked(api.gitIndexStatus).mockResolvedValue(indexStatus([file], [file]));
  vi.mocked(api.gitIndexDiff).mockImplementation(async (_, __, area) => `+${area} version`);

  render(<QueryClientProvider client={client}><TooltipProvider><WorkspaceView /><RightPanel /></TooltipProvider></QueryClientProvider>);

  for (const area of ['Staged', 'Unstaged']) {
    fireEvent.click(within(screen.getByRole('list', { name: `${area} files` })).getByRole('button', { name: /Changes for/ }));
    expect(await screen.findByText(`${area.toLowerCase()} version`)).toBeTruthy();
  }
  expect(screen.getByRole('tab', { name: `Changes: ${file.path} (Staged)` })).toBeTruthy();
  expect(screen.getByRole('tab', { name: `Changes: ${file.path} (Unstaged)` })).toBeTruthy();

  expect(screen.queryByRole('button', { name: /^(?:stage|unstage) /i })).toBeNull();
  expect(screen.queryByRole('textbox', { name: 'Commit message' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Commit' })).toBeNull();

  act(() => useUiStore.setState({ workspaceId: 'w2' }));
  expect(screen.getByRole('list', { name: 'Staged files' })).toBeTruthy();
  expect(screen.getByRole('list', { name: 'Unstaged files' })).toBeTruthy();
});

it('adds line-anchored review notes to the active agent draft without replacing it', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });
  const file = { path: 'src/main.ts', status: 'M' };
  const session = { id: 'review-agent', workspace_id: 'w1', engine: 'claude', status: 'idle' } as Session;
  client.setQueryData(qk.projects, [{ id: 'p1', name: 'Project' }]);
  client.setQueryData(qk.workspaces('p1', true), [{ id: 'w1', project_id: 'p1', name: 'One', dir_kind: 'project' }]);
  client.setQueryData(qk.gitIndex('w1'), indexStatus([file], [file]));
  client.setQueryData(qk.sessions('w1'), [session]);
  vi.mocked(api.gitIndexDiff).mockImplementation(async (_, __, area) => area === 'staged'
    ? '@@ -20,2 +21,2 @@\n context\n-old\n+staged code\n'
    : '@@ -21 +21 @@\n-staged code\n+working code\n');
  useUiStore.setState({ sessionByWorkspace: { w1: session.id } });
  setComposerDraft(session.id, 'Existing draft');

  render(<QueryClientProvider client={client}><TooltipProvider>
    <Composer session={session} status="idle" mode="ask" /><RightPanel />
  </TooltipProvider></QueryClientProvider>);

  fireEvent.click(screen.getByRole('button', { name: 'View all changes' }));
  const review = within(screen.getByRole('dialog', { name: 'Review changes' }));
  const location = 'src/main.ts:22 (Staged, new line)';
  fireEvent.click(await review.findByRole('button', { name: `Add note for ${location}` }));
  fireEvent.change(review.getByRole('textbox', { name: `Review note for ${location}` }), { target: { value: 'Handle empty input' } });
  fireEvent.click(review.getByRole('button', { name: 'Save note' }));
  expect(review.getByRole('list', { name: 'Review notes' }).textContent).toContain('Handle empty input');
  act(() => client.setQueryData(qk.gitIndex('w1'), indexStatus()));
  expect(await review.findByText('No changes to display.')).toBeTruthy();
  fireEvent.click(review.getByRole('button', { name: 'Add notes to agent draft' }));
  const draft = (screen.getByRole('textbox') as HTMLTextAreaElement).value;
  expect(draft).toContain('Existing draft\n\nPlease address these Git review notes:');
  expect(draft).toContain(location);
  expect(draft).toContain('Handle empty input');
});

it('keeps review notes per workspace across side panel tabs until they are added to the draft', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });
  const file = { path: 'src/main.ts', status: 'M' };
  const session = { id: 'notes-agent', workspace_id: 'w1', engine: 'claude', status: 'idle' } as Session;
  client.setQueryData(qk.projects, [{ id: 'p1', name: 'Project' }]);
  client.setQueryData(qk.workspaces('p1', true), [
    { id: 'w1', project_id: 'p1', name: 'One', dir_kind: 'project' },
    { id: 'w2', project_id: 'p1', name: 'Two', dir_kind: 'project' },
  ]);
  for (const workspace of ['w1', 'w2']) client.setQueryData(qk.gitIndex(workspace), indexStatus([file]));
  client.setQueryData(qk.sessions('w1'), [session]);
  vi.mocked(api.gitIndexDiff).mockResolvedValue('@@ -1,2 +1,2 @@\n-old one\n+new one\n-old two\n+new two\n');
  useUiStore.setState({ sessionByWorkspace: { w1: session.id } });

  render(<QueryClientProvider client={client}><TooltipProvider>
    <Composer session={session} status="idle" mode="ask" /><RightPanel />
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

  act(() => useUiStore.setState({ workspaceId: 'w2' }));
  review = openReview();
  expect(notes(review)).toBe('');
  await addNote(review, 1, 'Other workspace note');
  close(review);

  act(() => useUiStore.setState({ workspaceId: 'w1' }));
  review = openReview();
  expect(notes(review)).toContain('Second note');
  expect(notes(review)).not.toContain('Other workspace note');
  fireEvent.click(review.getByRole('button', { name: 'Add notes to agent draft' }));
  const draft = (screen.getByRole('textbox') as HTMLTextAreaElement).value;
  expect(draft).toContain('First note');
  expect(draft).toContain('Second note');
  expect(draft).not.toContain('Other workspace note');
  review = openReview();
  expect(notes(review)).toBe('');
  close(review);

  act(() => useUiStore.setState({ workspaceId: 'w2' }));
  expect(notes(openReview())).toContain('Other workspace note');
});

it('names the listed worktree in the Files header', () => {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });
  const base = { project_id: 'p1', name: null, base_branch: null, archived_at: null, worktree_removed: false, created_at: 1 };
  client.setQueryData(qk.projects, [{ id: 'p1', name: 'Project', path: '/project' }]);
  client.setQueryData<Workspace[]>(qk.workspaces('p1', true), [
    { ...base, id: 'w1', dir_kind: 'worktree', work_dir: '/trees/login', branch: 'feature/login' },
    { ...base, id: 'w2', dir_kind: 'worktree', work_dir: '/trees/old-login', branch: 'feature/old', worktree_removed: true },
    { ...base, id: 'w3', dir_kind: 'project', work_dir: '/project', branch: null },
  ]);
  useUiStore.setState({ rightTab: 'project-files' });
  render(<QueryClientProvider client={client}><TooltipProvider><RightPanel /></TooltipProvider></QueryClientProvider>);

  const heading = () => within(screen.getByRole('region', { name: 'Files' })).getByRole('heading', { level: 2 });
  expect(heading().textContent).toBe('Project · feature/login');
  expect(heading().getAttribute('title')).toBe('/trees/login');
  for (const part of ['Project', 'feature/login']) {
    expect(within(heading()).getByText(part).classList.contains('truncate')).toBe(true);
  }

  act(() => useUiStore.setState({ workspaceId: 'w2' }));
  expect(heading().textContent).toBe('Project · old-login');
  expect(heading().getAttribute('title')).toBe('/trees/old-login');

  act(() => useUiStore.setState({ workspaceId: 'w3' }));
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

  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });
  client.setQueryData(qk.projects, [{ id: 'p1', name: 'Project' }]);
  render(<QueryClientProvider client={client}><TooltipProvider><RightPanel /></TooltipProvider></QueryClientProvider>);
  expect(screen.getByRole('tab', { name: 'Agents', selected: true })).toBeTruthy();
  expect(screen.queryByRole('tab', { name: 'Tasks' })).toBeNull();
});

it('draws merge edges, switches history with the workspace, and resizes in both directions', async () => {
  const height = vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(400);
  const frame = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
    callback(0);
    return 1;
  });
  try {
    const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });
    client.setQueryData(qk.projects, []);
    client.setQueryData(qk.gitIndex('w1'), indexStatus());
    client.setQueryData(qk.gitIndex('w2'), indexStatus());
    client.setQueryData(qk.gitHistory('w1'), { truncated: false, commits: [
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
    expect(topic.querySelector('svg circle')?.getAttribute('fill')).toBe(topicColor);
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

    act(() => useUiStore.setState({ workspaceId: 'w2' }));
    expect(screen.queryByText('Merge topic')).toBeNull();
    expect(await screen.findByText('This workspace is not in a Git repository.')).toBeTruthy();
    expect(splitter.getAttribute('aria-valuenow')).toBe('84');
  } finally {
    height.mockRestore();
    frame.mockRestore();
  }
});

it('uses all five graph colors before repeating and retains them on active paths', () => {
  const parents = ['one', 'two', 'three', 'four', 'five', 'six'];
  const commits = [
    { id: 'merge', short_id: 'mer', subject: 'Octopus merge', parents },
    ...parents.map((id) => ({ id, short_id: id, subject: `Commit ${id}`, parents: ['outside'] })),
  ];
  const { container, rerender } = render(<GitHistoryRows commits={commits} projectId="p1" workspaceId="w1" />, { wrapper: TooltipProvider });
  const colors = [...container.querySelectorAll('li:first-child svg path')].map((path) => path.getAttribute('stroke'));
  const dots = () => [...container.querySelectorAll('li:not(:first-child) svg circle')].map((dot) => dot.getAttribute('fill'));
  expect(colors).toHaveLength(6);
  expect(new Set(colors.slice(0, 5)).size).toBe(5);
  expect(new Set(colors).size).toBe(5);
  expect(dots()).toEqual(colors);
  rerender(<GitHistoryRows commits={commits.map((commit) => ({ ...commit }))} projectId="p1" workspaceId="w1" />);
  expect(dots()).toEqual(colors);
});

it('expands one commit and opens independent historical diffs in workspace tabs', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });
  const path = 'src/main.ts';
  client.setQueryData(qk.projects, [{ id: 'p1', name: 'Project' }]);
  client.setQueryData(qk.workspaces('p1', true), [{ id: 'w1', project_id: 'p1', name: 'One' }]);
  client.setQueryData(qk.sessions('w1'), []);
  client.setQueryData(qk.gitIndex('w1'), indexStatus([{ path, status: 'M' }]));
  client.setQueryData(qk.gitHistory('w1'), { truncated: false, commits: [
    { id: 'first', short_id: 'aaa', subject: 'Rename file', parents: ['second'] },
    { id: 'second', short_id: 'bbb', subject: 'Add file', parents: [] },
  ] });
  vi.mocked(api.commitChanges).mockImplementation(async (_, id) => [
    { path, status: id === 'first' ? 'R' : 'A', original: id === 'first' ? 'old.ts' : null },
  ]);
  vi.mocked(api.commitFileDiff).mockImplementation(async (_, id) => `+Committed patch ${id}`);
  vi.mocked(api.gitIndexDiff).mockResolvedValue('+Working patch');
  render(<QueryClientProvider client={client}><TooltipProvider><WorkspaceView /><RightPanel /></TooltipProvider></QueryClientProvider>);

  const first = screen.getByRole('button', { name: /Rename file/ });
  const second = screen.getByRole('button', { name: /Add file/ });
  fireEvent.click(first);
  const rename = await screen.findByRole('button', { name: /old.ts → src\/main.ts.*Renamed/ });
  expect(first.getAttribute('aria-expanded')).toBe('true');
  expect(first.closest('li')?.querySelector('svg line')).toBeTruthy();
  fireEvent.click(rename);
  fireEvent.click(rename);
  expect(screen.getAllByRole('tab', { name: 'Changes: src/main.ts (aaa)' })).toHaveLength(1);
  expect(await screen.findByText('Committed patch first')).toBeTruthy();
  expect(api.commitFileDiff).toHaveBeenCalledWith('w1', 'first', path, 'old.ts');

  fireEvent.click(second);
  expect(first.getAttribute('aria-expanded')).toBe('false');
  fireEvent.click(await screen.findByRole('button', { name: /src\/main.ts.*Added/ }));
  expect(await screen.findByText('Committed patch second')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /src\/main.ts.*Modified/ }));
  expect(await screen.findByText('Working patch')).toBeTruthy();
  expect(screen.getAllByRole('tab', { name: /^Changes: src\/main.ts/ })).toHaveLength(3);
  fireEvent.click(second);
  expect(screen.queryByRole('list', { name: 'Files changed in bbb' })).toBeNull();
  vi.mocked(api.branchChanges).mockResolvedValue([{ path, status: 'M', original: null }]);
  fireEvent.contextMenu(second);
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Compare with bbb' }));
  expect(await screen.findByText('Changes since bbb')).toBeTruthy();
  expect(api.branchChanges).toHaveBeenCalledWith('w1', 'second');
  const compareFiles = within(await screen.findByRole('list', { name: 'Files changed since bbb' }));
  const compareTree = screen.getByRole('button', { name: 'Compare tree view' });
  expect(compareFiles.queryByRole('button', { name: 'src' })).toBeNull();
  fireEvent.click(compareTree);
  const folder = compareFiles.getByRole('button', { name: 'src' });
  expect(folder.closest('li')?.contains(compareFiles.getByRole('button', { name: /src\/main.ts.*Modified/ }))).toBe(true);
  fireEvent.click(folder);
  expect(compareFiles.queryByRole('button', { name: /src\/main.ts.*Modified/ })).toBeNull();
  fireEvent.click(compareTree);
  expect(compareFiles.getByRole('button', { name: /src\/main.ts.*Modified/ })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Back to history' }));
  expect(screen.getByRole('button', { name: /Add file/ })).toBeTruthy();
});

it('lists branch changes and opens them as a separate diff tab', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });
  const path = 'src/main.ts';
  client.setQueryData(qk.projects, [{ id: 'p1', name: 'Project' }]);
  client.setQueryData(qk.workspaces('p1', true), [{ id: 'w1', project_id: 'p1', name: 'One' }]);
  client.setQueryData(qk.sessions('w1'), []);
  vi.mocked(api.branchChanges).mockResolvedValue([{ path, status: 'R', original: 'old.ts' }]);
  vi.mocked(api.branchFileDiff).mockResolvedValue('+Branch patch');
  render(<QueryClientProvider client={client}><TooltipProvider>
    <WorkspaceView /><BranchFiles treeView base={{ ref: 'main', label: 'main' }} projectId="p1" workspaceId="w1" />
  </TooltipProvider></QueryClientProvider>);

  fireEvent.click(await screen.findByRole('button', { name: /old.ts → src\/main.ts.*Renamed/ }));
  expect(api.branchChanges).toHaveBeenCalledWith('w1', 'main');
  expect(screen.getByRole('tab', { name: 'Changes: src/main.ts (vs main)' })).toBeTruthy();
  expect(await screen.findByText('Branch patch')).toBeTruthy();
  expect(api.branchFileDiff).toHaveBeenCalledWith('w1', 'main', path, 'old.ts');
});

it('highlights the old and new code inside Git diff rows while retaining row colors', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });
  const path = 'src/main.ts';
  client.setQueryData(qk.projects, [{ id: 'p1', name: 'Project' }]);
  client.setQueryData(qk.workspaces('p1', true), [{ id: 'w1', project_id: 'p1', name: 'One' }]);
  client.setQueryData(qk.sessions('w1'), []);
  client.setQueryData(qk.gitIndex('w1'), indexStatus([{ path, status: 'M' }]));
  vi.mocked(api.gitIndexDiff).mockResolvedValue('@@ -1 +1 @@\n-let x = "old";\n+const x = "new";\n');
  render(<QueryClientProvider client={client}><TooltipProvider><WorkspaceView /><RightPanel /></TooltipProvider></QueryClientProvider>);

  fireEvent.click(screen.getByRole('button', { name: /src\/main.ts.*Modified/ }));
  for (const [keyword, rowColor] of [['let', 'bg-diff-del'], ['const', 'bg-diff-add']]) {
    const token = await screen.findByText(keyword, { exact: true });
    expect(token.classList.contains('shiki-token')).toBe(true);
    expect(token.getAttribute('style')).toContain('--syntax-keyword');
    expect(token.parentElement?.classList.contains(rowColor)).toBe(true);
  }
});

it('nests existing worker workspaces under their coordinator and keeps orphaned workers visible', () => {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });
  client.setQueryData(qk.projects, [{ id: 'p1', name: 'Demo project', path: '/demo' }]);
  client.setQueryData(qk.workspaces('p1', true), [
    { id: 'worker-a', name: 'Check tests', dir_kind: 'worktree' },
    { id: 'worker-b', name: 'Read repo', dir_kind: 'worktree' },
    { id: 'w1', name: 'Coordinator', dir_kind: 'project' },
    { id: 'orphan', name: 'Archived parent worker', dir_kind: 'worktree' },
  ]);
  client.setQueryData(qk.orchestrationWorkspaceLinks('p1'), [
    { workspace_id: 'worker-a', parent_workspace_id: 'w1' },
    { workspace_id: 'worker-b', parent_workspace_id: 'w1' },
    { workspace_id: 'orphan', parent_workspace_id: 'missing-parent' },
  ]);
  useUiStore.setState({ sidebarOpen: true, collapsed: {} });
  render(
    <QueryClientProvider client={client}>
      <TooltipProvider><Sidebar /></TooltipProvider>
    </QueryClientProvider>
  );

  const workers = screen.getByRole('list', { name: 'Worker workspaces' });
  const parent = screen.getByText('Coordinator').closest('li');
  expect(parent?.contains(workers)).toBe(true);
  expect(workers.contains(screen.getByRole('button', { name: /Archived parent worker/ }))).toBe(false);
  expect(within(workers).getAllByRole('button')).toHaveLength(2);

  fireEvent.click(screen.getByRole('button', { name: 'Collapse workers for Coordinator' }));
  expect(screen.queryByRole('list', { name: 'Worker workspaces' })).toBeNull();
  act(() => useUiStore.getState().selectWorkspace('p1', 'worker-a'));
  expect(screen.getByRole('button', { name: /Check tests/ }).getAttribute('aria-current')).toBe('page');
  fireEvent.click(within(workers).getByRole('button', { name: /Read repo/ }));
  expect(useUiStore.getState().workspaceId).toBe('worker-b');
});

it('moves a lone workspace onto a collapsed project without losing its selection or working folder', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });
  const workspace = {
    id: 'w1', project_id: 'p1', name: 'Move this workspace', dir_kind: 'project', work_dir: '/source',
    branch: null, base_branch: null, archived_at: null, worktree_removed: false, created_at: 1,
  } satisfies Workspace;
  const moved = { ...workspace, project_id: 'p2' };
  client.setQueryData(qk.projects, [
    { id: 'p1', name: 'Source project', path: '/source' },
    { id: 'p2', name: 'Destination project', path: '/destination' },
  ]);
  client.setQueryData(qk.workspaces('p1', true), [workspace]);
  client.setQueryData(qk.workspaces('p2', true), []);
  vi.mocked(api.workspaceMove).mockResolvedValue(moved);
  vi.mocked(api.workspaceList).mockImplementation(async (id) => id === 'p2' ? [moved] : []);
  useUiStore.setState({ sidebarOpen: true, collapsed: { p2: true }, sessionByWorkspace: { w1: 's1' } });
  useFileStore.setState({
    tabs: [{
      id: 'file', projectId: 'p1', tabWorkspaceId: 'w1', path: 'README.md', name: 'README.md',
      document: { text: 'Saved', writable: true }, draft: 'Unsaved',
    }],
    active: { w1: 'file' },
  });
  render(<QueryClientProvider client={client}><TooltipProvider><Sidebar /></TooltipProvider></QueryClientProvider>);
  const source = screen.getByRole('button', { name: /Move this workspace/ });
  const target = screen.getByRole('button', { name: 'Destination project' });
  const header = target.closest('[data-workspace-drop-project]');
  source.setPointerCapture = vi.fn();
  const hitTest = vi.fn(() => target);
  const original = Object.getOwnPropertyDescriptor(document, 'elementFromPoint');
  Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: hitTest });
  try {
    const pointer = { pointerId: 1, button: 0, isPrimary: true };
    fireEvent.pointerDown(source, { ...pointer, clientX: 10, clientY: 10 });
    fireEvent.pointerMove(source, { ...pointer, clientX: 10, clientY: 40 });
    expect(header?.hasAttribute('data-reorder-drop')).toBe(true);
    fireEvent.pointerUp(source, { ...pointer, clientX: 10, clientY: 40 });
    expect(header?.hasAttribute('data-reorder-drop')).toBe(false);
    await waitFor(() => expect(useUiStore.getState().projectId).toBe('p2'));
    expect(api.workspaceMove).toHaveBeenCalledExactlyOnceWith('w1', 'p1', 'p2');
    expect(useUiStore.getState().sessionByWorkspace.w1).toBe('s1');
    expect(useFileStore.getState().tabs[0]).toMatchObject({
      id: 'file', projectId: 'p2', workspaceId: 'w1', draft: 'Unsaved',
    });
    expect(useFileStore.getState().active.w1).toBe('file');
    expect(screen.getByRole('button', { name: 'Collapse Destination project' })).toBeTruthy();
    expect(client.getQueryData(qk.workspaces('p1', true))).toEqual([]);
    expect(client.getQueryData(qk.workspaces('p2', true))).toEqual([moved]);
  } finally {
    if (original) Object.defineProperty(document, 'elementFromPoint', original);
    else Reflect.deleteProperty(document, 'elementFromPoint');
  }
});
