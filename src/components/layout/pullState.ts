import { GitMerge, GitPullRequest, GitPullRequestClosed, GitPullRequestDraft } from 'lucide-react';

export const PULL_STATE = {
  OPEN: { label: 'Open', icon: GitPullRequest },
  DRAFT: { label: 'Draft', icon: GitPullRequestDraft },
  MERGED: { label: 'Merged', icon: GitMerge },
  CLOSED: { label: 'Closed', icon: GitPullRequestClosed },
} as const;

/** The colour of the number or the icon of a pull request, by its state. */
export const PULL_COLOR: Record<string, string> = {
  Open: 'text-diff-add-fg',
  Draft: 'text-muted-foreground',
  Merged: 'text-[color:color-mix(in_srgb,var(--git-graph-purple),var(--foreground))]',
  Closed: 'text-destructive',
};
