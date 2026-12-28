import { skipToken, useQuery, useQueryClient } from '@tanstack/react-query';
import { Channel, invoke } from '@tauri-apps/api/core';
import { Check, ChevronRight, CircleAlert, CircleHelp, Clock, FileText, LoaderCircle, MessageSquareText, MessageSquareWarning, Minus, X, type LucideIcon } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { errCode, errMsg, type ApiError, type GitHubActor, type Part, type PullItem } from '@/lib/api';
import { cn } from '@/lib/utils';
import { useState, type ComponentProps, type ReactNode } from 'react';
import { GitHubAvatar } from './GitHubAvatar';
import { GitHubDetailLink, GitHubDetailMarkdown } from './GitHubDetailMarkdown';
import { byDate, GitHubEventLine, GitHubTimeline, TimelineAuthor, TimelineEntry, useGitHubEvents } from './GitHubTimeline';
import { language, t, translated, type Text } from '@/lib/i18n';

type CheckRun = { id: string; name?: string; context?: string; status?: string; state?: string; conclusion?: string | null; detailsUrl?: string; targetUrl?: string };
type Step = { number: number; name: string; status: string; conclusion: string | null };
type Job = Omit<Step, 'number'> & { id: number; steps?: Step[] | null };
type Workflow = Omit<Job, 'steps'> & { run_attempt: number; html_url: string; jobs: Part<Job[]> };
type Review = { id: number; body: string; submitted_at?: string; state?: string; user?: { login: string; avatar_url?: string } | null };
/** A comment of a review is published with it, later than it was written. */
type Comment = { id: string; body: string; createdAt?: string; publishedAt?: string | null; author?: GitHubActor | null };
/** `line` is a line of the commit `headSha`. */
export type Thread = { id: string; headSha?: string; path?: string; line?: number | null; diffSide?: 'LEFT' | 'RIGHT'; originalLine?: number | null; isResolved: boolean; isOutdated: boolean; comments: Comment[] };
export type PullRequestActivity = {
  headSha: string;
  body: string;
  summary?: {
    title: string;
    state: 'open' | 'closed' | 'merged';
    isDraft: boolean;
    baseRefName?: string | null;
    headRefName?: string | null;
    updatedAt?: string | null;
  } | null;
  checks: Part<{ state: string | null; items: CheckRun[] }>;
  workflows: Part<Workflow[]>;
  reviews: Part<Review[]>;
  threads: Part<Thread[]>;
};

export function keepWhileOffline<T>(part: Part<T>, old?: Part<T>): Part<T> {
  return part.error?.code === 'offline' ? { ...part, data: old?.data } : part;
}

export const pullRequestDetailKey = 'pull-request-detail';
const refreshInterval = 5_000;

export function usePullRequestActivity(repository: string, number: number, account: string) {
  const client = useQueryClient();
  const key = [pullRequestDetailKey, account, repository, number] as const;
  const descriptionKey = [...key, 'description'] as const;
  const { data: earlyDescription } = useQuery<string | null>({ queryKey: descriptionKey, queryFn: skipToken });
  const activity = useQuery({
    queryKey: key,
    queryFn: async ({ signal }): Promise<Part<PullRequestActivity>> => {
      let receivingDescription = true;
      const clearDescription = () => {
        receivingDescription = false;
        client.setQueryData(descriptionKey, null);
      };
      signal.addEventListener('abort', clearDescription, { once: true });
      try {
        const description = new Channel<string>((body) => {
          if (receivingDescription) client.setQueryData(descriptionKey, body);
        });
        const fresh = await invoke<PullRequestActivity>('pull_request_detail', { repository, number, account, description });
        signal.throwIfAborted();
        if (!fresh) throw { code: 'unavailable', message: t('Details are unavailable.') };
        const old = client.getQueryData<Part<PullRequestActivity>>(key)?.data;
        const previousCi = fresh.headSha === old?.headSha ? old : undefined;
        const workflows = keepWhileOffline(fresh.workflows, previousCi?.workflows);
        if (fresh.workflows.data) {
          workflows.data = fresh.workflows.data.map((run) => {
            const previous = previousCi?.workflows.data?.find((item) => item.id === run.id && item.run_attempt === run.run_attempt);
            return { ...run, jobs: keepWhileOffline(run.jobs, previous?.jobs) };
          });
        }
        return { data: {
          ...fresh, workflows, checks: keepWhileOffline(fresh.checks, previousCi?.checks),
          reviews: keepWhileOffline(fresh.reviews, old?.reviews), threads: keepWhileOffline(fresh.threads, old?.threads),
        } };
      } catch (error) {
        signal.throwIfAborted();
        if (errCode(error) === 'offline') throw error;
        return { error: { code: errCode(error) ?? 'unavailable', message: errMsg(error) } };
      } finally {
        signal.removeEventListener('abort', clearDescription);
        if (!signal.aborted) clearDescription();
      }
    },
    staleTime: refreshInterval,
    refetchInterval: refreshInterval,
    refetchIntervalInBackground: true,
    gcTime: 5 * 60_000,
    retry: false,
  });
  const body = activity.data?.data?.body ?? (activity.isPending ? earlyDescription ?? undefined : undefined);
  return { activity, body };
}

export type ActivityQuery = ReturnType<typeof usePullRequestActivity>['activity'];

export function PullRequestStatusChip({ value, variant, icon: Icon, avatar }: { value: string; variant: ComponentProps<typeof Badge>['variant']; icon: LucideIcon; avatar?: ReactNode }) {
  return (
    <Badge variant={variant} className="h-auto min-h-5 min-w-0 max-w-full shrink font-sans font-medium whitespace-normal">
      {avatar}
      <Icon aria-hidden="true" />
      <span className="min-w-0 wrap-anywhere">{translated(value)}</span>
    </Badge>
  );
}

type Chip = ComponentProps<typeof PullRequestStatusChip>;
const statuses: Record<string, Chip & { value: Text }> = {
  success: { value: 'Passed', variant: 'success', icon: Check },
  failure: { value: 'Failed', variant: 'danger', icon: X },
  in_progress: { value: 'Running', variant: 'info', icon: LoaderCircle },
  queued: { value: 'Queued', variant: 'info', icon: Clock },
  pending: { value: 'Pending', variant: 'muted', icon: Clock },
  waiting: { value: 'Waiting', variant: 'warn', icon: Clock },
  skipped: { value: 'Skipped', variant: 'muted', icon: Minus },
  cancelled: { value: 'Cancelled', variant: 'muted', icon: Minus },
  neutral: { value: 'Neutral', variant: 'muted', icon: Minus },
  timed_out: { value: 'Timed out', variant: 'danger', icon: CircleAlert },
  action_required: { value: 'Action required', variant: 'warn', icon: CircleAlert },
  approved: { value: 'Approved', variant: 'success', icon: Check },
  changes_requested: { value: 'Changes requested', variant: 'warn', icon: MessageSquareWarning },
  commented: { value: 'Commented', variant: 'muted', icon: Minus },
  dismissed: { value: 'Dismissed', variant: 'muted', icon: Minus },
};
const unknown: Chip = { value: 'Unknown', variant: 'muted', icon: CircleHelp };

export function chipFor(status?: string | null, conclusion?: string | null): Chip {
  const key = (conclusion || status)?.toLowerCase();
  if (key === 'error' || key === 'startup_failure') return statuses.failure;
  return key ? statuses[key] ?? unknown : unknown;
}

export function Disclosure({ summary, startsOpen = false, onToggle, children }: { summary: ReactNode; startsOpen?: boolean; onToggle?: ComponentProps<'details'>['onToggle']; children: ReactNode }) {
  // From then on only the user opens and closes it.
  const [open] = useState(startsOpen);
  return (
    <details open={open} onToggle={onToggle} className="hs-opens overflow-hidden rounded-xl bg-muted">
      <summary className="flex cursor-pointer list-none flex-wrap items-center gap-2 px-3 py-2 text-xs hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
        <ChevronRight aria-hidden="true" className="size-4 shrink-0 [[open]>summary>&]:rotate-90" />
        {summary}
      </summary>
      <div className="flex min-w-0 flex-col gap-2 px-3 pt-1 pb-3">{children}</div>
    </details>
  );
}

function PartMessage({ error }: { error: ApiError }) {
  const message = error.code === 'access' ? t('GitHub permissions do not allow access to this section.') : error.message;
  return <Alert variant={error.code === 'offline' ? 'default' : 'destructive'}><AlertDescription>{message}</AlertDescription></Alert>;
}

function SectionMessage({ query, loading = query.isPending, children }: { query: ActivityQuery; loading?: boolean; children: ReactNode }) {
  return (
    <>
      {loading && <p role="status" className="text-sm text-muted-foreground">{t('Loading details…')}</p>}
      {query.data?.error && <PartMessage error={query.data.error} />}
      {children}
    </>
  );
}

export function PullRequestActivityFeedback({ query }: { query: ActivityQuery }) {
  return query.isError && (
    <Alert>
      <AlertDescription>{query.data?.data ? t('Showing last known details. ') : ''}{errMsg(query.error)}</AlertDescription>
    </Alert>
  );
}

function jobSteps(job: Job) {
  return [...(job.steps ?? [])].sort((a, b) => a.number - b.number);
}

function JobProgress({ job }: { job: Job }) {
  const steps = jobSteps(job);
  const current = steps.findIndex((step) => step.status === 'in_progress');
  return (
    <Disclosure summary={
      <>
        <span className="min-w-0 wrap-anywhere font-medium">{job.name}</span>
        <PullRequestStatusChip {...chipFor(job.status, job.conclusion)} />
        {current >= 0 && <span className="min-w-0 wrap-anywhere text-muted-foreground">{steps[current].name} ({current + 1}/{steps.length})</span>}
      </>
    }>
      {steps.length === 0 && <p className="text-xs text-muted-foreground">{t('Step details have not been reported.')}</p>}
      <ol className="flex flex-col divide-y divide-border">
        {steps.map((step) => (
          <li key={step.number} className="flex min-w-0 flex-wrap items-center gap-2 py-1.5 text-xs first:pt-0 last:pb-0" aria-current={step.status === 'in_progress' ? 'step' : undefined}>
            <span className="min-w-0 flex-1 wrap-anywhere">{step.name}</span>
            <PullRequestStatusChip {...chipFor(step.status, step.conclusion)} />
          </li>
        ))}
      </ol>
    </Disclosure>
  );
}

export function PullRequestCi({ query, previousCommit }: { query: ActivityQuery; previousCommit: boolean }) {
  const activity = query.data?.data;
  const checks = activity?.checks.data?.items ?? [];
  const workflows = activity?.workflows.data ?? [];
  return (
    <SectionMessage query={query}>
      {previousCommit && <p className="text-sm">{t('The CI details below are for a previous commit.')}</p>}
      {activity?.checks.error && <PartMessage error={activity.checks.error} />}
      {activity?.workflows.error && <PartMessage error={activity.workflows.error} />}
      {(activity?.checks.error && checks.length > 0 || activity?.workflows.error && workflows.length > 0) && (
        <p className="text-xs text-muted-foreground">{t('Some CI details are from the last successful refresh.')}</p>
      )}
      {activity && !activity.checks.error && !activity.workflows.error && checks.length === 0 && workflows.length === 0 && (
        <p className="text-sm text-muted-foreground">{t('No CI has been reported for this commit.')}</p>
      )}
      {(checks.length > 0 || workflows.length > 0) && <p className="text-xs text-muted-foreground">{t('Commit {headSha}', { headSha: activity?.headSha.slice(0, 7) ?? '' })}</p>}
      {workflows.map((run) => (
        <Disclosure key={`${activity?.headSha}:${run.id}:${run.run_attempt}`} summary={
          <>
            <span className="min-w-0 wrap-anywhere font-medium">{run.name}</span>
            <Badge>{t('Attempt {runattempt}', { runattempt: run.run_attempt })}</Badge>
            <PullRequestStatusChip {...chipFor(run.status, run.conclusion)} />
          </>
        }>
          <GitHubDetailLink url={run.html_url}>{t('Open workflow run')}</GitHubDetailLink>
          {run.jobs.error && <PartMessage error={run.jobs.error} />}
          {run.jobs.error && run.jobs.data && <p className="text-xs text-muted-foreground">{t('Showing last known jobs.')}</p>}
          {!run.jobs.error && !run.jobs.data?.length && <p className="text-xs text-muted-foreground">{t('Jobs have not been reported for this attempt.')}</p>}
          {run.jobs.data?.map((job) => <JobProgress key={job.id} job={job} />)}
        </Disclosure>
      ))}
      {checks.length > 0 && (
        <Disclosure summary={<span>{t('Checks ({count})', { count: checks.length })}</span>}>
          {checks.map((check) => (
            <div key={check.id} className="flex flex-wrap items-center gap-2 border-b border-border pb-2 text-xs last:border-b-0 last:pb-0">
              <span className="min-w-0 flex-1 wrap-anywhere">{check.name || check.context || t('Unnamed check')}</span>
              <PullRequestStatusChip {...chipFor(check.status || check.state, check.conclusion)} />
              <GitHubDetailLink url={check.detailsUrl || check.targetUrl}>{t('Open check')}</GitHubDetailLink>
            </div>
          ))}
        </Disclosure>
      )}
    </SectionMessage>
  );
}

export function Metadata({ author, date }: { author?: GitHubActor | null; date?: string }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
      <span className="flex min-w-0 items-center gap-1.5">
        <GitHubAvatar avatarUrl={author?.avatarUrl} className="size-5" />
        <span className="min-w-0 wrap-anywhere">{author?.login || t('Unknown author')}</span>
      </span>
      {date && <time dateTime={date}>{new Date(date).toLocaleString(language())}</time>}
    </div>
  );
}

/** The time from which on what others did is of interest. `unread` when the user has not seen it yet. */
export interface TimelineStart { since: number; unread: boolean }

/** The reviews, comments and events of a pull request, the oldest first. It starts at what others did from `start` on. */
export function PullRequestTimeline({ query, account, repository, number, comments, start }: {
  query: ActivityQuery; account: string; repository: string; number: number; comments: PullItem['comments']['nodes']; start?: TimelineStart;
}) {
  const events = useGitHubEvents(account, repository, number);
  const activity = query.data?.data;
  const threads = activity?.threads.data ?? [];
  const reviews = activity?.reviews.data ?? [];
  const isAccount = (login?: string) => login?.toLowerCase() === account.toLowerCase();
  const isNews = (at?: string, login?: string) => !!start && !!at && Date.parse(at) >= start.since && !isAccount(login);
  const timeline: { key: string; createdAt?: string; news: boolean; line?: boolean; show: (mark?: string) => ReactNode }[] = [
    ...reviews.map((review) => ({
      key: `review-${review.id}`, createdAt: review.submitted_at, news: isNews(review.submitted_at, review.user?.login),
      show: (mark?: string) => <>
        <TimelineAuthor author={review.user && { login: review.user.login, avatarUrl: review.user.avatar_url }} at={review.submitted_at} mark={mark}
          note={review.state && <PullRequestStatusChip {...chipFor(review.state)} />} />
        {review.body.trim() && <GitHubDetailMarkdown body={review.body} />}
      </>,
    })),
    ...threads.map((thread) => {
      const line = thread.line ?? thread.originalLine;
      const [first, ...replies] = thread.comments;
      // A thread is as new as its last answer.
      const last = thread.comments[thread.comments.length - 1];
      const at = last?.publishedAt ?? last?.createdAt;
      return {
        key: thread.id, createdAt: at, news: isNews(at, last?.author?.login),
        show: (mark?: string) => <>
          <TimelineAuthor author={first?.author} at={first?.createdAt} mark={mark} note={<>
            <span className={cn('min-w-0 wrap-anywhere', thread.path && 'font-mono')}>{thread.path || t('Review thread')}{line ? `:${line}` : ''}</span>
            <Badge variant={thread.isResolved ? 'success' : 'warn'}>{thread.isResolved ? t('Resolved') : t('Unresolved')}</Badge>
            {thread.isOutdated && <Badge>{t('Outdated')}</Badge>}
          </>} />
          {first ? <GitHubDetailMarkdown body={first.body} /> : <p className="text-xs text-muted-foreground">{t('No comments are available for this thread.')}</p>}
          {replies.map((comment) => (
            <article key={comment.id} className="flex min-w-0 flex-col gap-2 border-t border-border pt-3">
              <TimelineAuthor author={comment.author} at={comment.createdAt} />
              <GitHubDetailMarkdown body={comment.body} />
            </article>
          ))}
        </>,
      };
    }),
    ...comments.map((comment) => ({
      key: comment.id, createdAt: comment.createdAt, news: isNews(comment.createdAt, comment.author?.login),
      show: (mark?: string) => <>
        <TimelineAuthor author={comment.author} at={comment.createdAt} mark={mark} url={comment.url} />
        <GitHubDetailMarkdown body={comment.body} />
      </>,
    })),
    ...(events.data ?? []).map((event) => ({
      key: event.id, createdAt: event.createdAt, line: true,
      // Of the events only a review that the user, or a team, has to do is news.
      news: event.__typename === 'ReviewRequestedEvent' && (isAccount(event.requestedReviewer?.login) || !!event.requestedReviewer?.name) && isNews(event.createdAt, event.actor?.login),
      show: () => <GitHubEventLine event={event} />,
    })),
  ].sort(byDate);
  return (
    <section aria-labelledby="pr-timeline-title" className="flex min-w-0 flex-col gap-3">
      <h3 id="pr-timeline-title" className="flex items-center gap-2 text-sm font-semibold"><MessageSquareText aria-hidden="true" className="size-4" />{t('Activity')}</h3>
      <SectionMessage query={query}>
        {activity?.threads.error && <PartMessage error={activity.threads.error} />}
        {activity?.reviews.error && <PartMessage error={activity.reviews.error} />}
        {(activity?.threads.error && threads.length > 0 || activity?.reviews.error && reviews.length > 0) && (
          <p className="text-xs text-muted-foreground">{t('Some review comments are from the last successful refresh.')}</p>
        )}
        {events.isError && <p className="text-xs text-muted-foreground">{t('Only reviews and comments are shown. {error}', { error: errMsg(events.error) })}</p>}
        {activity && !events.isPending && !activity.threads.error && !activity.reviews.error && timeline.length === 0 && (
          <p className="text-sm text-muted-foreground">{t('Nothing has happened yet.')}</p>
        )}
        {timeline.length > 0 && (
          <GitHubTimeline start={start && timeline.findIndex(({ news }) => news)}>
            {timeline.map(({ key, news, line, show }) => {
              const mark = news && start?.unread ? t('New') : undefined;
              return <TimelineEntry key={key} line={line} mark={mark}>{show(mark)}</TimelineEntry>;
            })}
          </GitHubTimeline>
        )}
      </SectionMessage>
    </section>
  );
}

export function PullRequestDescription({ query, body }: { query: ActivityQuery; body?: string }) {
  return (
    <section aria-labelledby="pr-description-title" className="flex min-w-0 flex-col gap-3">
      <h3 id="pr-description-title" className="flex items-center gap-2 text-sm font-semibold"><FileText aria-hidden="true" className="size-4" />{t('Description')}</h3>
      <SectionMessage query={query} loading={query.isPending && body === undefined}>
        {body !== undefined && (body.trim()
          ? <GitHubDetailMarkdown body={body} />
          : <p className="text-sm text-muted-foreground">{t('This pull request has no description.')}</p>)}
      </SectionMessage>
    </section>
  );
}
