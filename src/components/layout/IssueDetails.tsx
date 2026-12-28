import { useId, type ReactNode, type RefObject } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AtSign, CircleCheck, CircleDot, FileText, MessageSquareText, RefreshCw, UserRoundCheck } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { api, errMsg, type GitHubIssue, type IssueComment, type IssueItem, type IssueMention } from '@/lib/api';
import { CopyGitHubLinkButton } from './CopyGitHubLinkButton';
import { GitHubDetail } from './GitHubDetail';
import { GitHubDetailMarkdown } from './GitHubDetailMarkdown';
import { IssueFields, issueDetailKey, ItemFooter, useGitHubItem } from './GitHubItem';
import { byDate, dateFormat, GitHubEventLine, GitHubTimeline, TimelineAuthor, TimelineEntry, useGitHubEvents } from './GitHubTimeline';
import { t } from '@/lib/i18n';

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
  const isMention = (entry: typeof timeline[number]) => !!mentioned && !('__typename' in entry) && sameComment(entry, mentioned);
  const date = new Date(updatedAt);
  const refreshLabel = query.isFetching ? t('Refreshing details…') : t('Refresh details');
  return (
    <GitHubDetail
      account={account}
      repository={repository}
      number={number}
      title={context?.title ?? issue.title}
      headingRef={headingRef}
      onOpen={onOpen}
      status={<>
        {state === 'OPEN' && <Badge variant="success"><CircleDot aria-hidden="true" />{t('Open')}</Badge>}
        {state === 'CLOSED' && <Badge variant="merged"><CircleCheck aria-hidden="true" />{t('Closed')}</Badge>}
        {reason === 'assign' && <Badge><UserRoundCheck aria-hidden="true" />{t('Assigned')}</Badge>}
        {reason === 'mention' && <Badge><AtSign aria-hidden="true" />{t('Mentioned')}</Badge>}
      </>}
      metadata={Number.isFinite(date.getTime()) && <time dateTime={updatedAt}>{t('Updated {date}', { date: dateFormat().format(date) })}</time>}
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
        {query.isPending && <p role="status" className="text-sm text-muted-foreground">{t('Loading issue details…')}</p>}
        {query.isError && <Alert variant="destructive"><AlertDescription>{errMsg(query.error)}</AlertDescription></Alert>}
      </>}
      tabs={[
        { id: 'summary', label: t('Summary'), content: context && <>
          <IssueFields control={control} />
          <section aria-labelledby={descriptionId} className="flex min-w-0 flex-col gap-3">
            <h3 id={descriptionId} className="flex items-center gap-2 text-sm font-semibold"><FileText aria-hidden="true" className="size-4" />{t('Description')}</h3>
            {context.body.trim() ? <GitHubDetailMarkdown body={context.body} /> : <p className="text-sm text-muted-foreground">{t('This issue has no description.')}</p>}
          </section>
        </> },
        { id: 'timeline', label: t('Timeline'), content: context && (
          <section aria-labelledby={timelineId} className="flex min-w-0 flex-col gap-3">
            <h3 id={timelineId} className="flex items-center gap-2 text-sm font-semibold"><MessageSquareText aria-hidden="true" className="size-4" />{t('Recent activity')}</h3>
            {events.isError && <p className="text-xs text-muted-foreground">{t('Only comments are shown. {error}', { error: errMsg(events.error) })}</p>}
            {timeline.length === 0 ? <p className="text-sm text-muted-foreground">{t('No comments yet.')}</p> : (
              <GitHubTimeline start={toComment ? timeline.findIndex(isMention) : undefined}>
                {timeline.map((entry, index) => {
                  if ('__typename' in entry) return <TimelineEntry key={entry.id} line><GitHubEventLine event={entry} /></TimelineEntry>;
                  const mark = isMention(entry) ? t('Mentions you') : undefined;
                  return (
                    <TimelineEntry key={entry.databaseId ?? entry.url ?? `comment-${index}`} mark={mark}>
                      <TimelineAuthor author={entry.author} at={entry.createdAt} mark={mark} url={entry.url} />
                      <GitHubDetailMarkdown body={entry.body} />
                    </TimelineEntry>
                  );
                })}
              </GitHubTimeline>
            )}
          </section>
        ) },
      ]}
      defaultTab={toComment ? 'timeline' : undefined}
      footer={<ItemFooter control={control} pull={false} />}
    />
  );
}
