import type { ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api, type GitHubEvent } from '@/lib/api';
import { timeAgo } from '@/lib/utils';
import { GitHubAvatar } from './GitHubAvatar';
import { GitHubDetailLink } from './GitHubDetailMarkdown';

export const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

export function Ago({ at }: { at?: string }) {
  const date = new Date(at ?? NaN);
  return Number.isFinite(date.getTime()) && <time dateTime={at} title={dateFormat.format(date)}>{timeAgo(date.getTime())}</time>;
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

function whatHappened(event: GitHubEvent): ReactNode {
  const named = (name?: string | null) => <strong className="font-medium text-foreground">{name ?? 'someone'}</strong>;
  switch (event.__typename) {
    case 'ClosedEvent': return `closed this${event.stateReason ? ` as ${event.stateReason.toLowerCase().replace('_', ' ')}` : ''}`;
    case 'ReopenedEvent': return 'reopened this';
    case 'MergedEvent': return 'merged this';
    case 'ReadyForReviewEvent': return 'marked this as ready for review';
    case 'ConvertToDraftEvent': return 'converted this to a draft';
    case 'LabeledEvent': return <>added the {named(event.label.name)} label</>;
    case 'UnlabeledEvent': return <>removed the {named(event.label.name)} label</>;
    case 'AssignedEvent': return <>assigned {named(event.assignee?.login)}</>;
    case 'UnassignedEvent': return <>unassigned {named(event.assignee?.login)}</>;
    case 'ReviewRequestedEvent': return <>requested a review from {named(event.requestedReviewer?.login ?? event.requestedReviewer?.name)}</>;
    case 'RenamedTitleEvent': return <>renamed this to {named(event.currentTitle)}</>;
    case 'CrossReferencedEvent': {
      const { url, number, repository } = event.source;
      return <>referenced this from <GitHubDetailLink url={url}>{repository.nameWithOwner}#{number}</GitHubDetailLink></>;
    }
  }
}

export function GitHubEventLine({ event }: { event: GitHubEvent }) {
  return (
    <div className="flex min-w-0 items-start gap-2 text-xs leading-5 text-muted-foreground">
      <GitHubAvatar avatarUrl={event.actor?.avatarUrl} className="size-5" />
      <p className="min-w-0 wrap-anywhere">
        <span className="font-medium text-foreground">{event.actor?.login ?? 'Unknown author'}</span> · {whatHappened(event)} · <Ago at={event.createdAt} />
      </p>
    </div>
  );
}
