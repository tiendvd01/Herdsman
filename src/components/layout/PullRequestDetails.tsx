import { forwardRef, type ComponentProps, type ReactNode } from 'react';
import { Activity, ArrowDownToLine, Check, CircleHelp, Clock, Eye, GitMerge, GitMergeConflict, GitPullRequest, GitPullRequestClosed, GitPullRequestDraft, LoaderCircle, MessageSquareWarning, RefreshCw, X } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { EarTag } from '@/components/ui/ear-tag';
import type { PullItem } from '@/lib/api';
import { AddToChatDialog } from './AddToChatDialog';
import { CopyGitHubLinkButton } from './CopyGitHubLinkButton';
import { GitHubAvatar } from './GitHubAvatar';
import { GitHubDetail } from './GitHubDetail';
import { ItemFooter, PullRequestActions, PullRequestFields, useGitHubItem } from './GitHubItem';
import { Ago, dateFormat } from './GitHubTimeline';
import { PullRequestCode } from './PullRequestCode';
import { PullRequestActivityFeedback, PullRequestCi, PullRequestDescription, PullRequestStatusChip, PullRequestTimeline, usePullRequestActivity, type TimelineStart } from './PullRequestActivity';
import { rich, t, translated, type Text } from '@/lib/i18n';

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
type KnownStatus = Status & { value: Text };

const unknown: KnownStatus = { value: 'Unknown', variant: 'muted', icon: CircleHelp };
const failed: KnownStatus = { value: 'Failed', variant: 'danger', icon: X };
const ciStatus: Record<string, KnownStatus> = {
  SUCCESS: { value: 'Passed', variant: 'success', icon: Check },
  FAILURE: failed,
  ERROR: failed,
  PENDING: { value: 'Running', variant: 'info', icon: LoaderCircle },
  EXPECTED: { value: 'Pending', variant: 'info', icon: Clock },
};

const reviewStatus: Record<string, KnownStatus> = {
  APPROVED: { value: 'Approved', variant: 'success', icon: Check },
  CHANGES_REQUESTED: { value: 'Changes requested', variant: 'warn', icon: MessageSquareWarning },
  REVIEW_REQUIRED: { value: 'Review required', variant: 'muted', icon: Eye },
};

/** The review and the base branch are left out when there is nothing to tell. Yellow only for what the user can act on, such as a requested review or the own branch that is behind. Blue only for what runs. */
export function pullRequestProgress(pr: Omit<PullRequest, 'role'> & { role?: PullRequest['role'] }) {
  const status = pr.state?.toLowerCase();
  const state: KnownStatus = status === 'merged' ? { value: 'Merged', variant: 'merged', icon: GitMerge }
    : status === 'closed' ? { value: 'Closed', variant: 'danger', icon: GitPullRequestClosed }
    : pr.isDraft ? { value: 'Draft', variant: 'muted', icon: GitPullRequestDraft }
    : { value: 'Open', variant: 'success', icon: GitPullRequest };
  const review = reviewStatus[pr.reviewDecision ?? ''];
  const over = status === 'merged' || status === 'closed';
  const base: Status | undefined = over || pr.mergeStateStatus === 'UNKNOWN' ? undefined
    : pr.mergeStateStatus === 'BEHIND' ? { value: t('Update from {base}', { base: pr.baseRefName || t('the base branch') }), variant: pr.role === 'authored' ? 'warn' : 'muted', icon: ArrowDownToLine }
    : pr.mergeStateStatus === 'DIRTY' ? { value: 'Merge conflict', variant: 'danger', icon: GitMergeConflict }
    : { value: 'No update reported', variant: 'muted', icon: Check };
  return [
    { label: t('Status'), ...state },
    { label: 'CI', ...(ciStatus[pr.ci ?? ''] ?? unknown) },
    ...(review ? [{ label: t('Review'), ...review,
      ...(pr.role === 'requested' && pr.reviewDecision === 'REVIEW_REQUIRED' && { variant: 'warn' as const }) }] : []),
    ...(base ? [{ label: t('Base branch'), ...base }] : []),
  ];
}

export function PullRequestUpdated({ updatedAt }: { updatedAt?: string | null }) {
  if (!updatedAt) return null;
  const date = new Date(updatedAt);
  if (!Number.isFinite(date.getTime())) return null;
  return <time dateTime={updatedAt}>{t('Updated {date}', { date: dateFormat().format(date) })}</time>;
}

export function PullRequestAuthor({ author }: { author: PullRequest['author'] }) {
  if (!author?.login) return null;
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5">
      <GitHubAvatar avatarUrl={author.avatarUrl} />
      <span className="truncate" title={author.login}>{author.login}</span>
    </span>
  );
}

export const PullRequestDetails = forwardRef<HTMLHeadingElement, {
  pull?: PullRequest;
  number: number;
  notificationTitle?: string;
  repository: string;
  account: string;
  summaryUpdatedAt: number;
  snapshotWarning?: string;
  readButton?: ReactNode;
  /** Opens the Timeline there. */
  start?: TimelineStart;
  onOpen: () => void;
}>(function PullRequestDetails({ pull, number, notificationTitle, repository, account, summaryUpdatedAt, snapshotWarning, readButton, start, onOpen }, ref) {
  const { activity, body } = usePullRequestActivity(repository, number, account);
  const current = activity.data?.data;
  const control = useGitHubItem<PullItem>(account, repository, number);
  const { item } = control;
  const url = `https://github.com/${repository}/pull/${number}`;
  const listed = pull ?? current?.summary;
  // Each source is read at its own pace, and the first one to say that the pull request is over is right.
  const ended = [item?.state, current?.summary?.state, listed?.state].find((state) => state && state.toLowerCase() !== 'open');
  const summary = listed && { ...listed, state: ended ?? listed.state, isDraft: item?.isDraft ?? listed.isDraft };
  const open = summary && !ended;
  const previousCommit = Boolean(current && pull?.headRefOid && current.headSha !== pull.headRefOid && summaryUpdatedAt > activity.dataUpdatedAt);
  const ciActivity = previousCommit ? undefined : current;
  const ci = ciActivity?.checks.data ? ciActivity.checks.data.state
    : ciActivity && pull?.headRefOid && ciActivity.headSha !== pull.headRefOid ? null : pull?.ci ?? null;
  // The Inbox can open a pull request that no list has.
  const reviewDecision = item ? item.reviewDecision : pull?.reviewDecision ?? null;
  const summaryWithProgress = summary && {
    ...summary, number, ci, reviewDecision,
    mergeStateStatus: pull?.mergeStateStatus ?? 'UNKNOWN', baseRefName: summary.baseRefName ?? '',
  };
  const [state, checks, ...progress] = summaryWithProgress ? pullRequestProgress(summaryWithProgress) : [];
  const refreshLabel = activity.isFetching ? t('Refreshing details…') : t('Refresh details');
  return (
    <>
      <GitHubDetail
        account={account}
        repository={repository}
        number={number}
        title={summary?.title ?? notificationTitle ?? t('Pull request #{number}', { number })}
        headingRef={ref}
        onOpen={onOpen}
        status={state && <PullRequestStatusChip {...state} />}
        metadata={summary && <>
          <PullRequestAuthor author={pull?.author} />
          {item?.mergedAt ? (
            <span className="inline-flex min-w-0 items-center gap-1.5">
              {item.mergedBy ? rich('Merged by {person}', { person: <PullRequestAuthor author={item.mergedBy} /> }) : t('Merged')} <Ago at={item.mergedAt} />
            </span>
          ) : <PullRequestUpdated updatedAt={summary.updatedAt} />}
          {Boolean(summary.headRefName || summary.baseRefName) && (
            <EarTag>{`${summary.headRefName || t('Unknown')} → ${summary.baseRefName || t('Unknown')}`}</EarTag>
          )}
        </>}
        actions={<>
          <AddToChatDialog repository={repository} link={() => url} />
          {open && (
            <PullRequestActions control={control} title={summary.title} base={summary.baseRefName || t('the base branch')} ci={ci}
              reviewDecision={reviewDecision} isDraft={summary.isDraft} own={pull?.role === 'authored'} />
          )}
          {readButton}
          <CopyGitHubLinkButton url={url} label={`${repository} #${number}`} />
        </>}
        tabAccessory={<div className="ml-auto flex min-w-0 items-center gap-1.5">
          {checks && <PullRequestStatusChip {...checks} value={`CI ${translated(checks.value).toLowerCase()}`} />}
          <Button variant="ghost" size="icon-sm" aria-label={refreshLabel} title={refreshLabel}
            onClick={() => void activity.refetch()} disabled={activity.isFetching}>
            <RefreshCw aria-hidden="true" className={activity.isFetching ? 'motion-safe:animate-spin' : undefined} />
          </Button>
        </div>}
        feedback={<>
          {snapshotWarning && <Alert><AlertDescription>{snapshotWarning}</AlertDescription></Alert>}
          <PullRequestActivityFeedback query={activity} />
          {open && item?.mergeable === 'CONFLICTING' && (
            <Alert><AlertDescription>{t('This branch conflicts with {base}. Resolve the conflicts, then merge.', { base: summary.baseRefName || t('the base branch') })}</AlertDescription></Alert>
          )}
        </>}
        tabs={[
          { id: 'summary', label: t('Summary'), content: <>
            {progress.length > 0 && (
              <dl aria-label={t('Pull request progress')} className="flex min-w-0 flex-wrap gap-x-4 gap-y-2 rounded-xl bg-muted px-3 py-2">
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
            {activity.isPending && body !== undefined && <p role="status" className="text-sm text-muted-foreground">{t('Loading details…')}</p>}
          </> },
          { id: 'timeline', label: t('Timeline'), content: (
            <PullRequestTimeline query={activity} account={account} repository={repository} number={number} comments={item?.comments.nodes ?? []} start={start} />
          ) },
          { id: 'code', label: t('Code'), content: (
            <PullRequestCode control={control} activity={current} />
          ) },
          { id: 'checks', label: t('Checks'), content: (
            <section aria-labelledby="pr-checks-title" className="flex min-w-0 flex-col gap-3">
              <h3 id="pr-checks-title" className="flex items-center gap-2 text-sm font-semibold"><Activity aria-hidden="true" className="size-4" />{t('CI checks')}</h3>
              <PullRequestCi query={activity} previousCommit={previousCommit} />
            </section>
          ) },
        ]}
        defaultTab={start && 'timeline'}
        footer={<ItemFooter control={control} pull />}
      />
    </>
  );
});
