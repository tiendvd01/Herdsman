import { useEffect, useId, useRef, type ReactNode, type RefObject } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AtSign, CircleCheck, CircleDot, FileText, MessageSquareText, RefreshCw, UserRoundCheck } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { api, errMsg, type GitHubIssue, type IssueComment, type IssueItem, type IssueMention } from '@/lib/api';
import { CopyGitHubLinkButton } from './CopyGitHubLinkButton';
import { GitHubAvatar } from './GitHubAvatar';
import { GitHubDetail } from './GitHubDetail';
import { GitHubDetailLink, GitHubDetailMarkdown } from './GitHubDetailMarkdown';
import { IssueFields, issueDetailKey, ItemFooter, useGitHubItem } from './GitHubItem';
import { Ago, byDate, dateFormat, GitHubEventLine, useGitHubEvents } from './GitHubTimeline';

/** An issue of a repository, of the notifications of the user, or of both. */
export type ListedIssue = Pick<IssueMention, 'account' | 'repository' | 'number' | 'title' | 'updatedAt'>
  & Partial<IssueMention & GitHubIssue>;

function sameComment(first: IssueComment, second: IssueComment) {
  if (first.databaseId != null && second.databaseId != null) return first.databaseId === second.databaseId;
  if (first.url && second.url) return first.url === second.url;
  return first.author?.login === second.author?.login && first.body === second.body;
}

interface IssueDetailsProps {
  issue: ListedIssue;
  /** The link to copy. */
  url: string;
  /** Starts at the comment that mentions the user. */
  toComment: boolean;
  headingRef: RefObject<HTMLHeadingElement>;
  actions: ReactNode;
  onOpen: () => void;
}

export function IssueDetails({ issue, url, toComment, headingRef, actions, onOpen }: IssueDetailsProps) {
  const { account, repository, number, reason, updatedAt } = issue;
  const control = useGitHubItem<IssueItem>(account, repository, number);
  const state = control.item?.state;
  const query = useQuery({
    queryKey: [issueDetailKey, account, repository, number],
    queryFn: () => api.issueMentionContext(account, repository, number),
    retry: false,
  });
  const events = useGitHubEvents(account, repository, number);
  const context = query.isError ? undefined : query.data;
  const descriptionId = useId();
  const timelineId = useId();
  const mentioned = reason === 'mention' ? context?.mentionedComment : null;
  const recentComments = context?.comments ?? [];
  const comments = mentioned && !recentComments.some((comment) => sameComment(comment, mentioned))
    ? [mentioned, ...recentComments] : recentComments;
  const timeline = [...comments, ...events.data ?? []].sort(byDate);
  const highlightedComment = useRef<HTMLLIElement>(null);
  const following = useRef(toComment);
  /** Images and events above the comment move it while they load, so it is followed until the user scrolls. */
  function showComment() {
    if (following.current) highlightedComment.current?.scrollIntoView?.({ block: 'center' });
  }
  const stopFollowing = () => { following.current = false; };
  useEffect(showComment, [mentioned?.databaseId, events.data]);
  const date = new Date(updatedAt);
  const refreshLabel = query.isFetching ? 'Refreshing details…' : 'Refresh details';
  return (
    <GitHubDetail
      account={account}
      repository={repository}
      number={number}
      title={context?.title ?? issue.title}
      headingRef={headingRef}
      onOpen={onOpen}
      status={<>
        {state === 'OPEN' && <Badge variant="success"><CircleDot aria-hidden="true" />Open</Badge>}
        {state === 'CLOSED' && <Badge variant="merged"><CircleCheck aria-hidden="true" />Closed</Badge>}
        {reason === 'assign' && <Badge><UserRoundCheck aria-hidden="true" />Assigned</Badge>}
        {reason === 'mention' && <Badge><AtSign aria-hidden="true" />Mentioned</Badge>}
      </>}
      metadata={Number.isFinite(date.getTime()) && <time dateTime={updatedAt}>Updated {dateFormat.format(date)}</time>}
      actions={<>
        {actions}
        <CopyGitHubLinkButton url={url} label={`${repository} #${number}`} />
      </>}
      tabAccessory={(
        <Button variant="ghost" size="icon-sm" className="ml-auto" aria-label={refreshLabel} title={refreshLabel}
          disabled={query.isFetching} onClick={() => void query.refetch()}>
          <RefreshCw aria-hidden="true" className={query.isFetching ? 'motion-safe:animate-spin' : undefined} />
        </Button>
      )}
      feedback={<>
        {query.isPending && <p role="status" className="text-sm text-muted-foreground">Loading issue details…</p>}
        {query.isError && <Alert variant="destructive"><AlertDescription>{errMsg(query.error)}</AlertDescription></Alert>}
      </>}
      tabs={[
        { id: 'summary', label: 'Summary', content: context && <>
          <IssueFields control={control} />
          <section aria-labelledby={descriptionId} className="flex min-w-0 flex-col gap-3">
            <h3 id={descriptionId} className="flex items-center gap-2 font-display text-[15px] font-extrabold"><FileText aria-hidden="true" className="size-4" />Description</h3>
            {context.body.trim() ? <GitHubDetailMarkdown body={context.body} /> : <p className="text-sm text-muted-foreground">This issue has no description.</p>}
          </section>
        </> },
        { id: 'timeline', label: 'Timeline', content: context && (
          <section aria-labelledby={timelineId} className="flex min-w-0 flex-col gap-3"
            onLoadCapture={showComment} onWheel={stopFollowing} onPointerDown={stopFollowing} onKeyDown={stopFollowing}>
            <h3 id={timelineId} className="flex items-center gap-2 font-display text-[15px] font-extrabold"><MessageSquareText aria-hidden="true" className="size-4" />Recent activity</h3>
            {events.isError && <p className="text-xs text-muted-foreground">Only comments are shown. {errMsg(events.error)}</p>}
            {timeline.length === 0 ? <p className="text-sm text-muted-foreground">No comments yet.</p> : (
              <ol className="flex min-w-0 flex-col gap-3 border-l border-border pl-3">
                {timeline.map((entry, index) => {
                  if ('__typename' in entry) return (
                    <li key={entry.id} className="relative min-w-0 px-3">
                      <span aria-hidden="true" className="absolute top-1.75 -left-4 size-1.5 rounded-full bg-muted-foreground ring-2 ring-background" />
                      <GitHubEventLine event={entry} />
                    </li>
                  );
                  const comment = entry;
                  const highlighted = mentioned && sameComment(comment, mentioned);
                  return (
                    <li key={comment.databaseId ?? comment.url ?? `comment-${index}`} ref={highlighted ? highlightedComment : undefined}
                      className="relative flex min-w-0 flex-col gap-2 rounded-lg border border-border bg-surface p-3 data-[mentioned]:border-attention data-[mentioned]:bg-[color-mix(in_srgb,var(--attention)_12%,var(--surface))] data-[mentioned]:shadow-[0_0_0_1px_var(--attention)]"
                      data-mentioned={highlighted ? '' : undefined}>
                      <span aria-hidden="true" className="absolute top-4 -left-4 size-1.5 rounded-full bg-muted-foreground ring-2 ring-background" />
                      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                        <GitHubAvatar avatarUrl={comment.author?.avatarUrl} className="size-5 text-muted-foreground" />
                        <span className="min-w-0 font-medium wrap-anywhere">{comment.author?.login ?? 'Unknown author'}</span>
                        <span className="text-muted-foreground"><Ago at={comment.createdAt} /></span>
                        {highlighted && <Badge variant="warn">Mentions you</Badge>}
                        <GitHubDetailLink url={comment.url}>View comment</GitHubDetailLink>
                      </div>
                      <GitHubDetailMarkdown body={comment.body} />
                    </li>
                  );
                })}
              </ol>
            )}
          </section>
        ) },
      ]}
      defaultTab={toComment ? 'timeline' : undefined}
      footer={<ItemFooter control={control} pull={false} />}
    />
  );
}
