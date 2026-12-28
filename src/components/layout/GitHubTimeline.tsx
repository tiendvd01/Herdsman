import { Children, useEffect, useRef, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Badge } from '@/components/ui/badge';
import { api, type GitHubActor, type GitHubEvent } from '@/lib/api';
import { cn, timeAgo } from '@/lib/utils';
import { GitHubAvatar } from './GitHubAvatar';
import { GitHubDetailLink } from './GitHubDetailMarkdown';
import { language, rich, t, type Text } from '@/lib/i18n';

const dateFormats = {
  en: new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }),
  vi: new Intl.DateTimeFormat('vi', { dateStyle: 'medium', timeStyle: 'short' }),
};
export const dateFormat = () => dateFormats[language()];

export function Ago({ at }: { at?: string | null }) {
  const date = new Date(at ?? NaN);
  return Number.isFinite(date.getTime()) && <time dateTime={at!} title={dateFormat().format(date)}>{timeAgo(date.getTime())}</time>;
}

/** The key starts with that of the item, so an action on the item reads its events again. */
export function useGitHubEvents(account: string, repository: string, number: number) {
  return useQuery({
    queryKey: ['github-item', account, repository, number, 'events'],
    queryFn: () => api.githubEvents(account, repository, number),
    retry: false,
    refetchInterval: 30_000,
  });
}

/** Sorts comments and events, the oldest first. */
export const byDate = (a: { createdAt?: string }, b: { createdAt?: string }) => (a.createdAt ?? '').localeCompare(b.createdAt ?? '');

const closedAs: Record<string, Text> = {
  COMPLETED: 'closed this as completed',
  NOT_PLANNED: 'closed this as not planned',
  DUPLICATE: 'closed this as duplicate',
};

function whatHappened(event: GitHubEvent): ReactNode {
  const named = (name?: string | null) => <strong className="font-medium text-foreground">{name ?? t('someone')}</strong>;
  switch (event.__typename) {
    case 'ClosedEvent': return t(closedAs[event.stateReason ?? ''] ?? 'closed this');
    case 'ReopenedEvent': return t('reopened this');
    case 'MergedEvent': return t('merged this');
    case 'ReadyForReviewEvent': return t('marked this as ready for review');
    case 'ConvertToDraftEvent': return t('converted this to a draft');
    case 'LabeledEvent': return rich('added the {name} label', { name: named(event.label.name) });
    case 'UnlabeledEvent': return rich('removed the {name} label', { name: named(event.label.name) });
    case 'AssignedEvent': return rich('assigned {login}', { login: named(event.assignee?.login) });
    case 'UnassignedEvent': return rich('unassigned {login}', { login: named(event.assignee?.login) });
    case 'ReviewRequestedEvent': return <>{t('requested a review from')} {named(event.requestedReviewer?.login ?? event.requestedReviewer?.name)}</>;
    case 'RenamedTitleEvent': return rich('renamed this to {currentTitle}', { currentTitle: named(event.currentTitle) });
    case 'CrossReferencedEvent': {
      const { url, number, repository } = event.source;
      return <>{t('referenced this from')} <GitHubDetailLink url={url}>{repository.nameWithOwner}#{number}</GitHubDetailLink></>;
    }
  }
}

export function GitHubEventLine({ event }: { event: GitHubEvent }) {
  return (
    <div className="flex min-w-0 items-start gap-2 text-xs leading-5 text-muted-foreground">
      <GitHubAvatar avatarUrl={event.actor?.avatarUrl} className="size-5" />
      <p className="min-w-0 wrap-anywhere">
        <span className="font-medium text-foreground">{event.actor?.login ?? t('Unknown author')}</span> · {whatHappened(event)} · <Ago at={event.createdAt} />
      </p>
    </div>
  );
}

/** What happened on an item, the oldest first. It scrolls to the entry with the index `start`, if there is one. */
export function GitHubTimeline({ start = -1, children }: { start?: number; children: ReactNode }) {
  const list = useRef<HTMLOListElement>(null);
  const following = useRef(true);
  /** Images and events above the entry move it while they load, so it is followed until the user scrolls. */
  function showStart() {
    if (following.current) list.current?.children[start]?.scrollIntoView?.({ block: 'center' });
  }
  const stopFollowing = () => { following.current = false; };
  useEffect(showStart, [start, Children.count(children)]);
  return (
    <ol ref={list} onLoadCapture={showStart} onWheel={stopFollowing} onPointerDown={stopFollowing} onKeyDown={stopFollowing}
      className="flex min-w-0 flex-col gap-3">
      {children}
    </ol>
  );
}

/** A fill for what somebody wrote, or a `line` for an event. With a `mark`, such as "New", it has a yellow rim. */
export function TimelineEntry({ line, mark, children }: { line?: boolean; mark?: string; children: ReactNode }) {
  return (
    <li data-marked={mark ? '' : undefined}
      className={cn('flex min-w-0 flex-col gap-2', line && !mark ? 'px-3' : 'rounded-xl bg-muted p-3', mark && 'ring-1 ring-attention/45')}>
      {line && mark ? <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">{children}<Badge variant="warn">{mark}</Badge></div> : children}
    </li>
  );
}

/** Who wrote an entry, and when. `note` comes after the name. */
export function TimelineAuthor({ author, at, note, mark, url }: { author?: GitHubActor | null; at?: string | null; note?: ReactNode; mark?: string; url?: string }) {
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs">
      <GitHubAvatar avatarUrl={author?.avatarUrl} className="size-5 text-muted-foreground" />
      <span className="min-w-0 font-medium wrap-anywhere">{author?.login ?? t('Unknown author')}</span>
      {note}
      <span className="text-muted-foreground"><Ago at={at} /></span>
      {mark && <Badge variant="warn">{mark}</Badge>}
      <GitHubDetailLink url={url}>{t('View comment')}</GitHubDetailLink>
    </div>
  );
}
