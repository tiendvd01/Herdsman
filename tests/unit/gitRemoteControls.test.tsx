import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { openOriginal } from '@/components/layout/PullRequests';
import { GitRemoteControls, type WorktreePullsByProject } from '@/components/panels/GitRemoteControls';
import { api, type GitRemoteStatus } from '@/lib/api';

vi.mock('@/components/layout/PullRequests', () => ({ openOriginal: vi.fn() }));

vi.mock('@/lib/api', () => ({
  api: { gitPushBranch: vi.fn() },
  errMsg: (error: Error) => error.message,
}));

const published: GitRemoteStatus = {
  branch: 'feature', head: 'a'.repeat(40), upstream: 'origin/feature', remote: 'origin',
  ahead: 0, behind: 0, github_repository: 'owner/repo', writable: true,
};

const folder = { projectId: 'p1', sessionId: 's1', path: '/trees/feature' };

function mount(status: GitRemoteStatus, pullRequestsByProject?: WorktreePullsByProject) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>
    <GitRemoteControls folder={folder} status={status} pullRequestsByProject={pullRequestsByProject} />
  </QueryClientProvider>);
}

beforeEach(() => {
  vi.resetAllMocks();
});

it('shows upstream counts on a project checkout and hides write controls', () => {
  mount({ ...published, writable: false, ahead: 3, behind: 1 });
  expect(screen.getByText('origin/feature · 3 ahead · 1 behind')).toBeTruthy();
  expect(screen.queryByRole('button')).toBeNull();
});

it('publishes the displayed branch and commit and surfaces a push failure', async () => {
  vi.mocked(api.gitPushBranch).mockRejectedValueOnce(new Error('Remote branch changed'));
  mount({ ...published, upstream: null });
  fireEvent.click(screen.getByRole('button', { name: 'Publish branch' }));
  expect(api.gitPushBranch).toHaveBeenCalledWith(folder, 'feature', published.head);
  expect((await screen.findByRole('alert')).textContent).toBe('Remote branch changed');
});

it('opens the existing draft for the published branch in the worktree repository', () => {
  mount({ ...published, branch: 'local-feature' }, {
    p1: { repository: 'another/repo', worktreePulls: [
      { number: 12, headRefName: 'feature', state: 'OPEN', isDraft: false },
    ] },
    p2: { repository: 'Owner/Repo', worktreePulls: [
      { number: 13, headRefName: 'feature', state: 'OPEN', isDraft: true },
    ] },
  });
  expect(screen.queryByRole('button', { name: 'Create draft PR' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'View PR #13' }));
  expect(openOriginal).toHaveBeenCalledWith('owner/repo', 13);
});

it('omits actions when the branch is up to date and has no open PR', () => {
  mount(published, { p1: { repository: 'owner/repo', worktreePulls: [
    { number: 12, headRefName: 'feature', state: 'MERGED', isDraft: false },
    { number: 13, headRefName: 'other', state: 'OPEN', isDraft: false },
  ] } });
  expect(screen.queryByRole('button')).toBeNull();
});
