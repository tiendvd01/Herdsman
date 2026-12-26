import { GitMerge, GitPullRequest, GitPullRequestClosed, GitPullRequestDraft } from 'lucide-react';
import type { PullRequestSnapshot } from './PullRequests';

export const PULL_STATE = {
  OPEN: { label: 'Open', icon: GitPullRequest },
  DRAFT: { label: 'Draft', icon: GitPullRequestDraft },
  MERGED: { label: 'Merged', icon: GitMerge },
  CLOSED: { label: 'Closed', icon: GitPullRequestClosed },
} as const;

/** The colour of the number or the icon of a pull request, by its state. */
export const PULL_COLOR: Record<string, string> = {
  Open: 'text-foreground',
  Draft: 'text-muted-foreground',
  Merged: 'text-muted-foreground',
  Closed: 'text-muted-foreground',
};

/** The pull request of a branch with its repository: an open one first, else the newest. */
export function pullOfBranch(project: Partial<PullRequestSnapshot['projects'][string]> | undefined, branch: string) {
  if (!project?.repository || (project.error && !project.stale)) return;
  const [pull] = (project.worktreePulls ?? []).filter(({ headRefName }) => headRefName === branch)
    .sort((a, b) => Number(b.state === 'OPEN') - Number(a.state === 'OPEN') || b.number - a.number);
  return pull && { ...pull, repository: project.repository };
}
