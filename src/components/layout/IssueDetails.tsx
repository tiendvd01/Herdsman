import { useId, type ReactNode, type RefObject } from 'react';
import { queryOptions, useQuery } from '@tanstack/react-query';
import { AtSign, ExternalLink, FileText, MessageSquareText, RefreshCw, UserRound, UserRoundCheck } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { api, errMsg, type IssueComment, type IssueMention, type IssueMentionContext } from '@/lib/api';
import { CopyGitHubLinkButton } from './CopyGitHubLinkButton';
import { GitHubDetail } from './GitHubDetail';
import { GitHubDetailLink, GitHubDetailMarkdown } from './GitHubDetailMarkdown';

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

export function issueDetailOptions(account: string | null, { repository, number }: IssueMention) {
  return queryOptions({
    queryKey: ['issue-mention-context', account, repository, number],
    queryFn: () => api.issueMentionContext(account, repository, number),
    retry: false,
  });
}

function sameComment(first: IssueComment, second: IssueComment) {
  if (first.databaseId != null && second.databaseId != null) return first.databaseId === second.databaseId;
  if (first.url && second.url) return first.url === second.url;
  return first.author?.login === second.author?.login && first.body === second.body;
}

interface IssueDetailsProps {
  account: string | null;
  mention: IssueMention;
  headingRef: RefObject<HTMLHeadingElement>;
  actions: ReactNode;
  onOpen: (context?: IssueMentionContext) => void;
}

export function IssueDetails({ account, mention, headingRef, actions, onOpen }: IssueDetailsProps) {
  const { repository, number, reason, updatedAt } = mention;
  const query = useQuery(issueDetailOptions(account, mention));
  const context = query.isError ? undefined : query.data;
  const descriptionId = useId();
  const commentsId = useId();
  const mentioned = reason === 'mention' ? context?.mentionedComment : null;
  const recentComments = context?.comments ?? [];
  const comments = mentioned && !recentComments.some((comment) => sameComment(comment, mentioned))
    ? [mentioned, ...recentComments] : recentComments;
  const date = new Date(updatedAt);
  const refreshLabel = query.isFetching ? 'Refreshing details…' : 'Refresh details';
  return (
    <GitHubDetail
      repository={repository}
      number={number}
      title={context?.title ?? mention.title}
      headingRef={headingRef}
      status={reason === 'assign'
        ? <Badge variant="muted" className="rounded-full"><UserRoundCheck aria-hidden="true" />Assigned</Badge>
        : <Badge variant="info" className="rounded-full"><AtSign aria-hidden="true" />Mentioned</Badge>}
      metadata={Number.isFinite(date.getTime()) && <time dateTime={updatedAt}>Updated {dateFormat.format(date)}</time>}
      actions={<>
        {actions}
        <Button size="sm" variant="outline" onClick={() => onOpen(context)}>Open on GitHub<ExternalLink aria-hidden="true" data-icon="inline-end" /></Button>
        <CopyGitHubLinkButton url={`https://github.com/${repository}/issues/${number}`} label={`${repository} #${number}`} />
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
        { id: 'summary', label: 'Summary', content: context && (
          <section aria-labelledby={descriptionId} className="flex min-w-0 flex-col gap-3">
            <h3 id={descriptionId} className="flex items-center gap-2 text-sm font-semibold"><FileText aria-hidden="true" className="size-4 text-git-rename-fg" />Description</h3>
            {context.body.trim() ? <GitHubDetailMarkdown body={context.body} /> : <p className="text-sm text-muted-foreground">This issue has no description.</p>}
          </section>
        ) },
        { id: 'timeline', label: 'Timeline', content: context && (
          <section aria-labelledby={commentsId} className="flex min-w-0 flex-col gap-3">
            <h3 id={commentsId} className="flex items-center gap-2 text-sm font-semibold"><MessageSquareText aria-hidden="true" className="size-4 text-warn-fg" />Recent comments</h3>
            {comments.length === 0 ? <p className="text-sm text-muted-foreground">No comments yet.</p> : (
              <ol className="flex min-w-0 flex-col gap-3 border-l border-border pl-3">
                {comments.map((comment, index) => {
                  const highlighted = mentioned && sameComment(comment, mentioned);
                  return (
                    <li key={comment.databaseId ?? comment.url ?? `comment-${index}`} className="relative flex min-w-0 flex-col gap-2 rounded-lg border border-border bg-surface p-3 data-[mentioned]:border-primary/30 data-[mentioned]:bg-primary/5"
                      data-mentioned={highlighted ? '' : undefined}>
                      <span aria-hidden="true" className="absolute top-4 -left-4 size-1.5 rounded-full bg-muted-foreground ring-2 ring-background" />
                      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                        <UserRound aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
                        <span className="min-w-0 font-medium wrap-anywhere">{comment.author?.login ?? 'Unknown author'}</span>
                        {highlighted && <Badge variant="info">Mentions you</Badge>}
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
    />
  );
}
