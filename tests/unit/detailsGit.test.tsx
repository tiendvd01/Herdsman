import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DetailsGit } from '@/components/session/details/DetailsGit';
import { TooltipProvider } from '@/components/ui/tooltip';
import { api, type GitRemoteStatus } from '@/lib/api';
import { qk } from '@/lib/queries';
import type { GitChange } from '@/lib/types';
import { usePanelStore } from '@/stores/usePanelStore';
import { useUiStore } from '@/stores/useUiStore';

const folder = { projectId: 'p1', sessionId: 's1', path: '/trees/feature' };
const published: GitRemoteStatus = {
  branch: 'feature', head: 'a'.repeat(40), upstream: 'origin/feature', remote: 'origin',
  ahead: 0, behind: 0, github_repository: 'owner/repo', writable: true,
};
const change = (path: string, added: number, deleted: number): GitChange => ({ path, status: 'M', original: null, added, deleted, version: '1' });
const pull = (number: number, state: 'OPEN' | 'MERGED' | 'CLOSED', ci: string | null = null) => ({
  number, title: `Title ${number}`, role: 'authored' as const, isDraft: false, reviewDecision: null, ci, mergeStateStatus: 'CLEAN', baseRefName: 'main', headRefName: 'feature', state,
});

let client: QueryClient;

function mount(status: GitRemoteStatus | null, pulls: ReturnType<typeof pull>[] = [], entry = {}) {
  vi.mocked(api.gitRemoteStatus).mockResolvedValue(status);
  client.setQueryData([...qk.pullRequests, useUiStore.getState().githubAccount], {
    projects: { p1: { repository: 'owner/repo', account: 'me', pulls: [], recentPulls: pulls, worktreePulls: pulls, ...entry } },
  });
  return render(<QueryClientProvider client={client}><TooltipProvider><DetailsGit folder={folder} /></TooltipProvider></QueryClientProvider>);
}

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  vi.spyOn(api, 'gitRemoteStatus');
  vi.spyOn(api, 'gitPushBranch').mockResolvedValue(undefined);
  vi.spyOn(api, 'gitIndexStatus').mockResolvedValue({ staged: [], unstaged: [], conflicts: [] });
  useUiStore.setState({ screen: 'projects', pullToOpen: null, detailsOver: true });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it('shows changed files within 10 seconds and opens them in the Diff tab', async () => {
  vi.useFakeTimers();
  mount(published);
  await act(() => vi.advanceTimersByTimeAsync(100));
  expect(screen.getByText('Everything is committed')).toBeTruthy();
  // One file has both staged and unstaged changes, and counts once.
  vi.mocked(api.gitIndexStatus).mockResolvedValue({ staged: [change('a.ts', 1, 1)], unstaged: [change('a.ts', 2, 0), change('b.ts', 3, 4)], conflicts: [] });
  await act(() => vi.advanceTimersByTimeAsync(10_000));
  const row = screen.getByRole('button', { name: /2 files not committed/ });
  expect(row.textContent).toContain('+6 −5');

  usePanelStore.getState().openDiff('s1');
  usePanelStore.getState().setScope('s1', { kind: 'branch', base: '' });
  fireEvent.click(row);
  expect(usePanelStore.getState().panels.s1).toMatchObject({ active: 'diff', tabs: [{ kind: 'diff', scope: { kind: 'uncommitted' } }] });
  expect(useUiStore.getState().detailsOver).toBe(false);
});

it('shows the pull request with its failed checks and opens it in the app', async () => {
  mount(published, [pull(12, 'OPEN', 'FAILURE')]);
  fireEvent.click(await screen.findByRole('button', { name: /Open pull request #12\s*Title 12\s*Checks:\s*Failed/ }));
  expect(useUiStore.getState()).toMatchObject({
    screen: 'pull-requests', pullToOpen: { account: 'me', repository: 'owner/repo', number: 12 }, detailsOver: false,
  });
});

it('prefers the open pull request and says nothing of checks that it does not have', async () => {
  mount(published, [pull(13, 'MERGED', 'SUCCESS'), pull(12, 'OPEN')]);
  expect(await screen.findByRole('button', { name: /pull request #12/ })).toBeTruthy();
  expect(screen.queryByText('#13')).toBeNull();
  expect(screen.queryByText(/Checks/)).toBeNull();
});

it('shows no pull request that the account can no longer read', async () => {
  mount(published, [pull(12, 'OPEN')], { error: 'Access revoked' });
  expect(await screen.findByText('feature')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /pull request/ })).toBeNull();
});

it('switches the branch of the project folder, and shows the new one', async () => {
  const inProject = { ...published, branch: 'main', writable: false };
  vi.spyOn(api, 'gitBranches').mockResolvedValue({ is_repo: true, branches: ['main', 'develop', 'login'], checked_out: ['main', 'login'], current: 'main', default_branch: 'main', default_base: 'main' });
  vi.spyOn(api, 'sessionCheckoutPeers').mockResolvedValue([]);
  client.setQueryDefaults(qk.allSessions, { staleTime: Infinity });
  for (const queryKey of [qk.sessionList, qk.sideChats]) client.setQueryData(queryKey, []);
  vi.spyOn(api, 'projectSwitchBranch').mockImplementation(async (_, branch) => {
    vi.mocked(api.gitRemoteStatus).mockResolvedValue({ ...inProject, branch });
  });
  mount(inProject);
  fireEvent.keyDown(await screen.findByRole('button', { name: 'Switch branch of the project folder (main)' }), { key: 'Enter' });
  // A branch of a worktree cannot be checked out here too.
  expect((await screen.findByRole('menuitemradio', { name: /login/ })).getAttribute('aria-disabled')).toBe('true');
  fireEvent.click(screen.getByRole('menuitemradio', { name: 'develop' }));
  expect(await screen.findByRole('button', { name: 'Switch branch of the project folder (develop)' })).toBeTruthy();
  expect(api.projectSwitchBranch).toHaveBeenCalledExactlyOnceWith(folder, 'develop');
});

it('shows a commit without a branch', async () => {
  mount({ ...published, branch: null, upstream: null, ahead: null, behind: null }, [pull(12, 'OPEN')]);
  expect(await screen.findByText('Detached HEAD')).toBeTruthy();
  expect(screen.queryByRole('button')).toBeNull();
});

it('pushes two commits, after which both the line and the button are gone', async () => {
  mount({ ...published, ahead: 2 });
  expect(await screen.findByText('2 commits to push')).toBeTruthy();
  vi.mocked(api.gitRemoteStatus).mockResolvedValue(published);
  fireEvent.click(screen.getByRole('button', { name: 'Push' }));
  expect(api.gitPushBranch).toHaveBeenCalledWith(folder, 'feature', published.head);
  await vi.waitFor(() => expect(screen.queryByText(/to push/)).toBeNull());
  expect(screen.queryByRole('button', { name: /Push/ })).toBeNull();
});

it('publishes a branch that is not on the remote', async () => {
  mount({ ...published, upstream: null, ahead: null, behind: null });
  expect(await screen.findByText('Not published')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Publish' }));
  expect(api.gitPushBranch).toHaveBeenCalledWith(folder, 'feature', published.head);
  expect(await screen.findByRole('button', { name: 'Publish' })).toBeTruthy();
});

it.each([
  ['2 ahead · 3 behind', { ahead: 2, behind: 3 }],
  ['3 commits behind', { behind: 3 }],
  ['1 commit to push', { ahead: 1, writable: false }],
])('says "%s" without offering a push', async (text, status) => {
  mount({ ...published, ...status });
  expect(await screen.findByText(text)).toBeTruthy();
  // Only the project folder can switch its branch.
  expect(screen.queryAllByRole('button').map((button) => button.textContent)).toEqual('writable' in status ? ['featureProject folder'] : []);
});

it('shows why the remote refused a push and keeps the commits', async () => {
  vi.mocked(api.gitPushBranch).mockRejectedValue(new Error('Protected branch'));
  mount({ ...published, ahead: 2 });
  fireEvent.click(await screen.findByRole('button', { name: 'Push' }));
  expect((await screen.findByRole('alert')).textContent).toBe('Protected branch');
  expect(screen.getByText('2 commits to push')).toBeTruthy();
  expect(await screen.findByRole('button', { name: 'Push' })).toBeTruthy();
});

it('shows nothing outside of a repository', async () => {
  const { container } = mount(null);
  await vi.waitFor(() => expect(client.getQueryData(['git-remote-status', folder.path])).toBeNull());
  expect(container.textContent).toBe('');
});
