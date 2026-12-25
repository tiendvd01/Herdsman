import { forwardRef, useRef, useState, type ComponentProps } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Activity, ArrowDownToLine, Check, CircleHelp, Clock, ExternalLink, Eye, FolderGit2, GitMerge, GitMergeConflict, GitPullRequest, GitPullRequestArrow, GitPullRequestClosed, GitPullRequestDraft, LoaderCircle, MessageSquarePlus, MessageSquareWarning, RefreshCw, UserRound, X } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { EarTag } from '@/components/ui/ear-tag';
import { toast } from '@/components/ui/toast';
import { showPullRequestChat, useAddToChat } from '@/lib/actions';
import { errMsg, type PullItem } from '@/lib/api';
import { CopyGitHubLinkButton } from './CopyGitHubLinkButton';
import { GitHubDetail } from './GitHubDetail';
import { ItemFooter, PullRequestActions, PullRequestFields, useGitHubItem } from './GitHubItem';
import { PullRequestCode } from './PullRequestCode';
import { PullRequestActivityFeedback, PullRequestCi, PullRequestComments, PullRequestDescription, PullRequestReview, PullRequestStatusChip, usePullRequestActivity } from './PullRequestActivity';
import { RebaseDialog } from './RebaseDialog';

export interface PullRequest {
  number: number;
  title: string;
  role: '' | 'authored' | 'requested';
  author?: { login: string; avatarUrl?: string | null } | null;
  isDraft: boolean;
  reviewDecision: string | null;
  ci: string | null;
  mergeStateStatus: string;
  baseRefName: string;
  headRefName?: string | null;
  headRefOid?: string | null;
  updatedAt?: string | null;
  state?: 'open' | 'closed' | 'merged' | 'OPEN' | 'CLOSED' | 'MERGED';
}

type Status = ComponentProps<typeof PullRequestStatusChip>;

const unknown: Status = { value: 'Unknown', variant: 'muted', icon: CircleHelp };
const failed: Status = { value: 'Failed', variant: 'danger', icon: X };
const ciStatus: Record<string, Status> = {
  SUCCESS: { value: 'Passed', variant: 'success', icon: Check },
  FAILURE: failed,
  ERROR: failed,
  PENDING: { value: 'Running', variant: 'info', icon: LoaderCircle },
  EXPECTED: { value: 'Pending', variant: 'info', icon: Clock },
};

const reviewStatus: Record<string, Status> = {
  APPROVED: { value: 'Approved', variant: 'success', icon: Check },
  CHANGES_REQUESTED: { value: 'Changes requested', variant: 'warn', icon: MessageSquareWarning },
  REVIEW_REQUIRED: { value: 'Review required', variant: 'muted', icon: Eye },
};

/** The colour of the number or the icon of a pull request, by its state. */
export const PULL_COLOR: Record<string, string> = {
  Open: 'text-diff-add-fg',
  Draft: 'text-muted-foreground',
  Merged: 'text-[color:color-mix(in_srgb,var(--git-graph-purple),var(--foreground))]',
  Closed: 'text-destructive',
};

/** Yellow only for what the user can act on, such as a requested review or the own branch that is behind. Blue only for what runs. */
export function pullRequestProgress(pr: Omit<PullRequest, 'role'> & { role?: PullRequest['role'] }) {
  const status = pr.state?.toLowerCase();
  const state: Status = status === 'merged' ? { value: 'Merged', variant: 'merged', icon: GitMerge }
    : status === 'closed' ? { value: 'Closed', variant: 'danger', icon: GitPullRequestClosed }
    : pr.isDraft ? { value: 'Draft', variant: 'muted', icon: GitPullRequestDraft }
    : { value: 'Open', variant: 'success', icon: GitPullRequest };
  const base: Status = pr.mergeStateStatus === 'BEHIND'
    ? { value: `Update from ${pr.baseRefName || 'base branch'}`, variant: pr.role === 'authored' ? 'warn' : 'muted', icon: ArrowDownToLine }
    : pr.mergeStateStatus === 'DIRTY'
      ? { value: 'Merge conflict', variant: 'danger', icon: GitMergeConflict }
      : pr.mergeStateStatus === 'UNKNOWN' ? unknown : { value: 'No update reported', variant: 'muted', icon: Check };
  return [
    { label: 'Status', ...state },
    { label: 'CI', ...(ciStatus[pr.ci ?? ''] ?? unknown) },
    { label: 'Review', ...(reviewStatus[pr.reviewDecision ?? ''] ?? unknown),
      ...(pr.role === 'requested' && pr.reviewDecision === 'REVIEW_REQUIRED' && { variant: 'warn' as const }) },
    { label: 'Base branch', ...base },
  ];
}

const updatedFormatter = new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short' });

export function PullRequestUpdated({ updatedAt }: { updatedAt?: string | null }) {
  if (!updatedAt) return null;
  const date = new Date(updatedAt);
  if (!Number.isFinite(date.getTime())) return null;
  return <time dateTime={updatedAt}>Updated {updatedFormatter.format(date)}</time>;
}

export function PullRequestAuthor({ author }: { author: PullRequest['author'] }) {
  if (!author?.login) return null;
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5">
      {author.avatarUrl
        ? <img src={author.avatarUrl} alt="" loading="lazy" referrerPolicy="no-referrer" className="size-4 shrink-0 rounded-full bg-muted object-cover" />
        : <UserRound aria-hidden="true" className="size-4 shrink-0" />}
      <span className="truncate" title={author.login}>{author.login}</span>
    </span>
  );
}

export const PullRequestDetails = forwardRef<HTMLHeadingElement, {
  pull?: PullRequest;
  projectId: string;
  number: number;
  /** Its branch is known to be in this repository. */
  ofRepository?: boolean;
  notificationTitle?: string;
  repository: string;
  account: string;
  summaryUpdatedAt: number;
  snapshotWarning?: string;
  onOpen: () => void;
}>(function PullRequestDetails({ pull, projectId, number, ofRepository, notificationTitle, repository, account, summaryUpdatedAt, snapshotWarning, onOpen }, ref) {
  const { activity, body } = usePullRequestActivity(repository, number, account);
  const current = activity.data?.data;
  const control = useGitHubItem<PullItem>(account, repository, number);
  const { item } = control;
  const [rebasing, setRebasing] = useState(false);
  const rebaseButton = useRef<HTMLButtonElement | null>(null);
  const addToChat = useAddToChat();
  const url = `https://github.com/${repository}/pull/${number}`;
  const listed = pull ?? current?.summary;
  // Each source is read at its own pace, and the first one to say that the pull request is over is right.
  const ended = [item?.state, current?.summary?.state, listed?.state].find((state) => state && state.toLowerCase() !== 'open');
  const summary = listed && { ...listed, state: ended ?? listed.state, isDraft: item?.isDraft ?? listed.isDraft };
  const open = summary && !ended;
  const rebasable = open && pull?.mergeStateStatus === 'BEHIND';
  const previousCommit = Boolean(current && pull?.headRefOid && current.headSha !== pull.headRefOid && summaryUpdatedAt > activity.dataUpdatedAt);
  const ciActivity = previousCommit ? undefined : current;
  const ci = ciActivity?.checks.data ? ciActivity.checks.data.state
    : ciActivity && pull?.headRefOid && ciActivity.headSha !== pull.headRefOid ? null : pull?.ci ?? null;
  const summaryWithProgress = summary && {
    ...summary, number, ci, reviewDecision: pull?.reviewDecision ?? null,
    mergeStateStatus: pull?.mergeStateStatus ?? 'UNKNOWN', baseRefName: summary.baseRefName ?? '',
  };
  // The names that the backend gives to the local branches.
  const localBranch = !summary?.headRefName ? undefined
    : ofRepository || current?.summary?.fromFork === false ? summary.headRefName
    : current?.summary?.fromFork ? `pr-${number}-${summary.headRefName}` : undefined;
  const [state, checks, ...progress] = summaryWithProgress ? pullRequestProgress(summaryWithProgress) : [];
  const qc = useQueryClient();
  const [opening, setOpening] = useState(false);
  async function openInWorktree(branch: string) {
    setOpening(true);
    try {
      await showPullRequestChat(qc, projectId, { number, branch, account });
    } catch (error) {
      toast(errMsg(error), 'error');
    } finally {
      setOpening(false);
    }
  }
  const refreshLabel = activity.isFetching ? 'Refreshing details…' : 'Refresh details';
  return (
    <>
      <GitHubDetail
        account={account}
        repository={repository}
        number={number}
        title={summary?.title ?? notificationTitle ?? `Pull request #${number}`}
        headingRef={ref}
        status={state && <PullRequestStatusChip {...state} />}
        metadata={summary && <>
          <PullRequestAuthor author={pull?.author} />
          <PullRequestUpdated updatedAt={summary.updatedAt} />
          {Boolean(summary.headRefName || summary.baseRefName) && (
            <EarTag>{`${summary.headRefName || 'Unknown'} → ${summary.baseRefName || 'Unknown'}`}</EarTag>
          )}
        </>}
        actions={<>
          <Button size="sm" onClick={() => addToChat(url)}>
            <MessageSquarePlus aria-hidden="true" data-icon="inline-start" />Add to chat
          </Button>
          {rebasable && (
            <Button variant="outline" size="sm" onClick={(event) => {
              rebaseButton.current = event.currentTarget;
              setRebasing(true);
            }}>
              <GitPullRequestArrow aria-hidden="true" data-icon="inline-start" />Rebase
            </Button>
          )}
          {open && summary.headRefName && (
            <Button variant="outline" size="sm" disabled={opening} onClick={() => void openInWorktree(summary.headRefName!)}>
              <FolderGit2 aria-hidden="true" data-icon="inline-start" />Open in worktree
            </Button>
          )}
          {open && (
            <PullRequestActions control={control} title={summary.title} base={summary.baseRefName || 'the base branch'} ci={ci}
              reviewDecision={pull?.reviewDecision ?? null} isDraft={summary.isDraft} own={pull?.role === 'authored'} />
          )}
          <Button variant="outline" size="sm" onClick={onOpen}>Open on GitHub<ExternalLink aria-hidden="true" data-icon="inline-end" /></Button>
          <CopyGitHubLinkButton url={url} label={`${repository} #${number}`} />
        </>}
        tabAccessory={<div className="ml-auto flex min-w-0 items-center gap-1.5">
          {checks && <PullRequestStatusChip {...checks} value={`CI ${checks.value.toLowerCase()}`} />}
          <Button variant="ghost" size="icon-sm" aria-label={refreshLabel} title={refreshLabel}
            onClick={() => void activity.refetch()} disabled={activity.isFetching}>
            <RefreshCw aria-hidden="true" className={activity.isFetching ? 'motion-safe:animate-spin' : undefined} />
          </Button>
        </div>}
        feedback={<>
          {snapshotWarning && <Alert><AlertDescription>{snapshotWarning}</AlertDescription></Alert>}
          <PullRequestActivityFeedback query={activity} />
          {open && item?.mergeable === 'CONFLICTING' && (
            <Alert><AlertDescription>This branch conflicts with {summary.baseRefName || 'the base branch'}. Resolve the conflicts, then merge.</AlertDescription></Alert>
          )}
        </>}
        tabs={[
          { id: 'summary', label: 'Summary', content: <>
            {progress.length > 0 && (
              <dl aria-label="Pull request progress" className="flex min-w-0 flex-wrap gap-x-4 gap-y-2 rounded-lg border border-border bg-surface px-3 py-2">
                {progress.map(({ label, ...status }) => (
                  <div key={label} className="flex min-w-0 flex-wrap items-center gap-2 text-xs">
                    <dt className="text-muted-foreground">{label}</dt>
                    <dd className="min-w-0"><PullRequestStatusChip {...status} /></dd>
                  </div>
                ))}
              </dl>
            )}
            <PullRequestFields control={control} />
            <PullRequestDescription query={activity} body={body} />
            {activity.isPending && body !== undefined && <p role="status" className="text-sm text-muted-foreground">Loading details…</p>}
          </> },
          { id: 'timeline', label: 'Timeline', content: <>
            <PullRequestReview query={activity} />
            {item && <PullRequestComments comments={item.comments.nodes} />}
          </> },
          { id: 'code', label: 'Code', content: (
            <PullRequestCode control={control} activity={current} />
          ) },
          { id: 'checks', label: 'Checks', content: (
            <section aria-labelledby="pr-checks-title" className="flex min-w-0 flex-col gap-3">
              <h3 id="pr-checks-title" className="flex items-center gap-2 font-display text-[15px] font-extrabold"><Activity aria-hidden="true" className="size-4" />CI checks</h3>
              <PullRequestCi query={activity} previousCommit={previousCommit} />
            </section>
          ) },
        ]}
        footer={<ItemFooter control={control} pull />}
      />
      {rebasing && summaryWithProgress && rebasable && (
        <RebaseDialog
          repository={repository}
          number={number}
          title={summaryWithProgress.title}
          projectId={projectId}
          account={account}
          preferredBranch={localBranch}
          branchPending={!localBranch && activity.isPending}
          prompt={[
            `Rebase the head branch of this pull request onto ${summaryWithProgress.baseRefName || 'its base branch'}.`,
            url,
            'Verify the PR branches and the local working tree before starting the rebase.',
          ].join('\n\n')}
          onClose={() => setRebasing(false)}
          onReturnFocus={() => rebaseButton.current?.focus()}
        />
      )}
    </>
  );
});
