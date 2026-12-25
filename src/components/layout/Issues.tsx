import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { isTauri } from '@tauri-apps/api/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AtSign, CircleCheck, CircleDot, Copy, ExternalLink, Inbox, LayoutGrid, Mail, MailOpen, MessageSquare, PenLine, RefreshCw, UserRoundCheck } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Empty, EmptyDescription, EmptyMedia } from '@/components/ui/empty';
import { Input } from '@/components/ui/input';
import { toast } from '@/components/ui/toast';
import { Tooltip, TooltipProvider } from '@/components/ui/tooltip';
import { api, errMsg, type GitHubActor, type IssueMention, type RepositoryIssues } from '@/lib/api';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/useUiStore';
import { AddToChatDialog } from './AddToChatDialog';
import { CopyGitHubLinkButton, copyLinks } from './CopyGitHubLinkButton';
import { GitHubDetailDrawer } from './GitHubDetailDrawer';
import { GitHubAvatar } from './GitHubAvatar';
import { dot, FilterButtons, GitHubListLayout, GitHubRow, listDrawerClass, matchesReadFilter, ReadButton, ReadFilterButtons, RepositoryCard, SelectBox, useFolds, type ReadFilter } from './GitHubListLayout';
import { Ago } from './GitHubTimeline';
import { IssueDetails, type ListedIssue } from './IssueDetails';
import { keepWhileOffline } from './PullRequestActivity';
import { PullRequestAuthor } from './PullRequestDetails';
import { PULL_COLOR } from './pullState';
import { itemKey, useInbox, useInboxRead } from './useInbox';

const inboxName = 'issue-mentions';
const notifyMention = ({ reason, repository, number, title, threadId }: IssueMention) =>
  api.notify(reason === 'assign' ? 'GitHub issue assignment' : 'GitHub issue mention', `${repository} #${number} · ${title}`, false, undefined, { issueThread: threadId });

export function useIssueMentions(notify = false) {
  return useInbox(inboxName, api.issueMentions, notify ? notifyMention : undefined);
}

/** The open issues of the repositories of the projects, or the latest closed ones. */
function useIssueLists(closed: boolean, shown = true) {
  const account = useUiStore((state) => state.githubAccount);
  const client = useQueryClient();
  const queryKey = ['issues', account, closed];
  return useQuery({
    queryKey,
    queryFn: async () => {
      const lists = await api.issueList(account, closed);
      const old = client.getQueryData<RepositoryIssues[]>(queryKey);
      return lists.map((list) => ({
        ...list,
        issues: keepWhileOffline(list.issues, old?.find(({ account, repository }) => account === list.account && repository === list.repository)?.issues),
      }));
    },
    enabled: isTauri() && shown,
    retry: false,
    // Up to 300 closed issues of each repository every minute could reach the hourly rate limit of GitHub.
    refetchInterval: closed ? 5 * 60_000 : 60_000,
  });
}

const views = [
  { key: 'overview', label: 'Overview', Icon: LayoutGrid, empty: 'No open issues in your projects.' },
  { key: 'assigned', label: 'Assigned to Me', Icon: UserRoundCheck, empty: 'No open issues assigned to you.' },
  { key: 'created', label: 'Created by Me', Icon: PenLine, empty: 'No open issues created by you.' },
  { key: 'inbox', label: 'Inbox', Icon: Inbox, empty: 'No issue mentions or assignments in the last 30 days.' },
] as const;
type View = typeof views[number]['key'];

const reasons = {
  mention: { label: 'Mentioned', Icon: AtSign },
  assign: { label: 'Assigned', Icon: UserRoundCheck },
} as const;
const activities = ['Any activity', 'Mentioned', 'Assigned'] as const;

const issueStates = ['Open', 'Closed'] as const;

/** Why an issue was closed, when it was not completed. */
const closedReasons: Record<string, string> = { NOT_PLANNED: 'Not planned', DUPLICATE: 'Duplicate' };

const isPerson = (person: GitHubActor | null, login: string) => person?.login.toLowerCase() === login.toLowerCase();

/** `open` is undefined while the open issues of the repository are not known. */
function IssueStateIcon({ open }: { open?: boolean }) {
  const Icon = open === false ? CircleCheck : CircleDot;
  return (
    <Icon role="img" aria-label={open === undefined ? 'State not known' : open ? 'Open' : 'Closed'}
      className={cn('size-4 shrink-0', open === undefined ? 'text-muted-foreground' : PULL_COLOR[open ? 'Open' : 'Merged'])} />
  );
}

export function IssuesView() {
  const githubAccount = useUiStore((state) => state.githubAccount);
  const issueToOpen = useUiStore((state) => state.issueToOpen);
  const setIssueToOpen = useUiStore((state) => state.setIssueToOpen);
  const desktop = isTauri();
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<{ issue: ListedIssue; toComment: boolean }>();
  const searchInput = useRef<HTMLInputElement>(null);
  const detailTrigger = useRef<HTMLButtonElement | null>(null);
  const detailTitle = useRef<HTMLHeadingElement>(null);
  const [view, setView] = useState<View>('assigned');
  const [readFilter, setReadFilter] = useState<ReadFilter>('Unread');
  const [activity, setActivity] = useState<typeof activities[number]>('Any activity');
  const [issueState, setIssueState] = useState<typeof issueStates[number]>('Open');
  const scroll = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (scroll.current) scroll.current.scrollTop = 0;
  }, [view]);
  const folds = useFolds();
  const [selection, setSelection] = useState<Set<string>>(() => new Set());
  useEffect(() => setSelection(new Set()), [view, readFilter, activity, issueState, githubAccount]);
  const select = (keys: string[], on: boolean) => setSelection((old) => {
    const next = new Set(old);
    for (const key of keys) {
      if (on) next.add(key);
      else next.delete(key);
    }
    return next;
  });
  const mentions = useIssueMentions();
  const inbox = view === 'inbox';
  const closed = !inbox && issueState === 'Closed';
  const openLists = useIssueLists(false);
  const closedLists = useIssueLists(true, closed);
  const lists = closed ? closedLists : openLists;
  const query = inbox ? mentions : lists;
  const noun = closed ? 'closed issues' : 'issues';
  const read = useInboxRead(inboxName, mentions.data);
  useEffect(() => setSelected(undefined), [githubAccount]);

  /** Adds what called the user last, and the unread flag that all views share. */
  function flagged(issue: ListedIssue): ListedIssue {
    return { ...read.find(issue), ...issue, unread: read.isUnread(issue) };
  }
  function openDetails(issue: ListedIssue, from: View) {
    // An opened issue counts as read everywhere, so what is new in it has to be on screen.
    setSelected({ issue, toComment: issue.commentId != null && (from === 'inbox' || !!issue.unread) });
    if (issue.unread) void read.markRead([issue]);
  }
  useEffect(() => {
    if (!issueToOpen) return;
    if (typeof issueToOpen !== 'string') {
      setIssueToOpen(null);
      openDetails(flagged({ ...issueToOpen, title: `Issue #${issueToOpen.number}`, updatedAt: '' }), view);
      return;
    }
    if (!mentions.data) return;
    setIssueToOpen(null);
    setView('inbox');
    const mention = mentions.data.find(({ threadId }) => threadId === issueToOpen);
    if (mention) openDetails(flagged(mention), 'inbox');
  }, [issueToOpen, mentions.data]);

  /** In the Inbox, what called the user: the comment with the mention, if there is one. */
  const commentOf = ({ commentId }: ListedIssue) => inbox ? commentId : null;
  function linkOf(issue: ListedIssue) {
    const comment = commentOf(issue);
    return `https://github.com/${issue.repository}/issues/${issue.number}${comment == null ? '' : `#issuecomment-${comment}`}`;
  }
  async function openOnGitHub(issue: ListedIssue) {
    try {
      await api.issueMentionOpen(issue.repository, issue.number, commentOf(issue));
      if (issue.unread) void read.markRead([issue]);
    } catch (error) {
      toast(errMsg(error), 'error');
    }
  }
  const term = search.trim().toLowerCase();
  function issuesOf(key: View, lists = openLists): ListedIssue[] {
    if (key === 'inbox') return (mentions.data ?? []).map(flagged);
    return (lists.data ?? []).flatMap(({ account, repository, issues }) => (issues.data ?? [])
      .filter(({ author, assignees }) => key === 'overview'
        || (key === 'created' ? isPerson(author, account) : assignees.nodes.some((person) => isPerson(person, account))))
      .map((issue) => flagged({ ...issue, account, repository })));
  }
  function countOf(key: View) {
    if (key === 'inbox') return mentions.data && issuesOf(key).filter(({ unread }) => unread).length;
    return key === 'overview' ? undefined : openLists.data && issuesOf(key).length;
  }
  function isOpen({ repository, number }: ListedIssue) {
    if (!inbox) return !closed;
    return openLists.data?.find((list) => list.repository === repository)?.issues.data?.some((issue) => issue.number === number);
  }
  const activeKey = selected && itemKey(selected.issue);
  const listed = issuesOf(view, lists);
  const issues = listed.filter((issue) => {
    const { unread, reason, repository, number, title } = issue;
    // The open issue has become read, and stays in the list until its details close.
    const shown = !inbox || (matchesReadFilter(readFilter, !unread) || itemKey(issue) === activeKey)
      && (activity === 'Any activity' || (reason && reasons[reason].label) === activity);
    return shown && `${repository} #${number} ${title}`.toLowerCase().includes(term);
  });
  const chosen = issues.filter((issue) => selection.has(itemKey(issue)));
  const selecting = { keys: selection, active: chosen.length > 0, onChange: select };
  const chosenUnread = chosen.some(({ unread }) => unread);
  const failures = inbox ? [] : lists.data?.filter(({ issues }) => issues.error) ?? [];
  const activeIssue = selected && (listed.find((issue) => itemKey(issue) === activeKey) ?? flagged(selected.issue));

  return (
    <TooltipProvider delayDuration={300}>
    <GitHubListLayout kind="Issue" titleId="issues-title" title="Issues" Icon={CircleDot}
      views={views.map((item) => ({ ...item, count: countOf(item.key) }))}
      view={view} scrollRef={scroll}
      onViewChange={(next) => {
        setView(next);
        setSelected(undefined);
      }}
      toolbar={desktop && <>
        <Input ref={searchInput} aria-label="Search issues" type="search" placeholder="Search issues…" className="h-8 w-64 min-w-0" value={search} onChange={(event) => setSearch(event.target.value)} />
        <Button className="shrink-0" variant="outline" size="sm" disabled={query.isFetching} onClick={() => void query.refetch()}>
          <RefreshCw aria-hidden="true" data-icon="inline-start" className={query.isFetching ? 'motion-safe:animate-spin' : undefined} />
          {query.isFetching ? 'Refreshing…' : 'Refresh'}
        </Button>
      </>}
      drawer={
        <GitHubDetailDrawer key={githubAccount} kind="Issue" itemKey={activeKey} headingRef={detailTitle}
          triggerRef={detailTrigger} fallbackFocusRef={searchInput} className={listDrawerClass}
          onClose={() => setSelected(undefined)}>
          {activeIssue && (
            <IssueDetails key={`${activeKey}-${selected.toComment && selected.issue.commentId}`} issue={activeIssue}
              url={linkOf(activeIssue)} toComment={selected.toComment} headingRef={detailTitle}
              actions={<>
                <AddToChatDialog repository={activeIssue.repository} link={() => linkOf(activeIssue)} />
                <ReadButton unread={!!activeIssue.unread} name={`${activeIssue.repository} #${activeIssue.number}`} onClick={() => read.toggle(activeIssue)} />
              </>}
              onOpen={() => void openOnGitHub(activeIssue)} />
          )}
        </GitHubDetailDrawer>
      }>
      <div className="flex min-w-0 flex-col gap-3">
        {desktop && (
          <div className="flex flex-wrap items-center gap-2">
            {inbox ? <>
              <ReadFilterButtons label="Read status" value={readFilter} onChange={setReadFilter} />
              <FilterButtons label="Activity" filters={activities} value={activity} onChange={setActivity} />
            </> : <FilterButtons label="Issue state" filters={issueStates} value={issueState} onChange={setIssueState} />}
            {closed && (issues.length > 0 || term) && <p className="text-xs text-muted-foreground">Only the latest closed issues, not all of them.</p>}
            {chosen.length > 0 && (
              <div role="group" aria-label="Selected issue actions" className="ml-auto flex flex-wrap items-center gap-2">
                <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold tabular-nums">
                  <SelectBox label="Select all issues" keys={issues.map(itemKey)} selection={selecting} />
                  {chosen.length} selected
                </label>
                <Button variant="outline" size="xs" onClick={() => {
                  if (chosenUnread) void read.markRead(chosen);
                  else read.markUnread(chosen);
                  setSelection(new Set());
                }}>
                  {chosenUnread ? <MailOpen aria-hidden="true" data-icon="inline-start" /> : <Mail aria-hidden="true" data-icon="inline-start" />}
                  {chosenUnread ? 'Mark as read' : 'Mark as unread'}
                </Button>
                <AddToChatDialog quiet repository={chosen[0].repository} link={() => chosen.map(linkOf).join('\n')} />
                <Button variant="outline" size="xs" onClick={() => void copyLinks(...chosen.map(linkOf))}>
                  <Copy aria-hidden="true" data-icon="inline-start" />{chosen.length > 1 ? 'Copy links' : 'Copy link'}
                </Button>
              </div>
            )}
          </div>
        )}
        {query.isError && (
          <Alert variant={query.data ? 'default' : 'destructive'}><AlertDescription>{errMsg(query.error)}</AlertDescription></Alert>
        )}
        {failures.map(({ repository, issues }) => (
          <Alert key={repository} variant={issues.data ? 'default' : 'destructive'}>
            <AlertDescription>{repository} · {issues.data && 'Showing last known data. '}{issues.error?.message}</AlertDescription>
          </Alert>
        ))}
        {desktop && query.isPending && <p role="status" className="text-sm text-muted-foreground">Loading {noun}…</p>}
        {(!desktop || (query.data && issues.length === 0)) && (
          <Empty>
            <EmptyMedia><CircleDot aria-hidden="true" /></EmptyMedia>
            <EmptyDescription>
              {!desktop ? 'Issues are available in the desktop app.' :
                term || (inbox && (readFilter !== 'All' || activity !== 'Any activity')) ? `No ${noun} match your filters.` :
                  views.find(({ key }) => key === view)?.empty.replace('open', closed ? 'closed' : 'open')}
            </EmptyDescription>
          </Empty>
        )}
        {[...issues.reduce((groups, issue) => groups.set(issue.repository, [...(groups.get(issue.repository) ?? []), issue]), new Map<string, ListedIssue[]>())].map(([repository, items]) => (
          <RepositoryCard key={repository} noun="Issues" repository={repository} keys={items.map(itemKey)} selection={selecting} folds={folds}>
            {items.map((issue) => {
              const { account, number, title, unread, reason, actor, actedAt, createdAt, updatedAt, stateReason, author, comments } = issue;
              const key = itemKey(issue);
              const name = `${repository} #${number}`;
              const closedReason = closedReasons[stateReason ?? ''];
              const activity = reason && reasons[reason];
              const assignees = issue.assignees?.nodes.filter((person) => view !== 'assigned' || !isPerson(person, account)) ?? [];
              return (
                <GitHubRow key={key} rowKey={key} name={name} label={`${title} · ${name} · View issue details`}
                  icon={<IssueStateIcon open={isOpen(issue)} />} title={title} unread={!!unread} open={activeKey === key} selection={selecting}
                  onOpen={(trigger) => {
                    detailTrigger.current = trigger;
                    openDetails(issue, view);
                  }}
                  titleNote={<>
                    {inbox && <span className="font-mono text-xs text-muted-foreground">#{number}</span>}
                    {closedReason && <Badge>{closedReason}</Badge>}
                  </>}
                  metadata={inbox && activity ? <>
                    <Badge variant={unread ? 'warn' : 'outline'}><activity.Icon aria-hidden="true" />{activity.label}</Badge>
                    {actor && <span className="flex min-w-0 font-medium text-foreground"><PullRequestAuthor author={actor} /></span>}
                    <Ago at={actedAt} />
                  </> : <>
                    <span className="font-mono">#{number}</span>
                    {dot}
                    {view !== 'created' && author && <span className="flex min-w-0 font-medium text-foreground"><PullRequestAuthor author={author} /></span>}
                    <span>opened <Ago at={createdAt} /></span>
                    {dot}
                    <span>updated <Ago at={updatedAt} /></span>
                  </>}
                  summary={!inbox && <>
                    {!!comments?.totalCount && (
                      <span className="inline-flex items-center gap-1 tabular-nums" title="Comments"><MessageSquare aria-hidden="true" className="size-3.5" />{comments.totalCount}</span>
                    )}
                    {assignees.length > 0 && (
                      <span role="img" aria-label={`Assigned to ${assignees.map(({ login }) => login).join(', ')}`} className="flex items-center gap-0.5">
                        {assignees.slice(0, 3).map(({ login, avatarUrl }) => <GitHubAvatar key={login} avatarUrl={avatarUrl} className="size-5" />)}
                        {assignees.length > 3 && `+${assignees.length - 3}`}
                      </span>
                    )}
                  </>}
                  actions={<>
                    <ReadButton unread={!!issue.unread} name={name} onClick={() => read.toggle(issue)} />
                    <AddToChatDialog repository={repository} link={() => linkOf(issue)} label={`Add ${name} to chat`} />
                    <CopyGitHubLinkButton url={linkOf(issue)} label={name} />
                    <Tooltip content="Open on GitHub">
                      <Button variant="muted" size="icon-sm" aria-label={`Open ${name} on GitHub`} onClick={() => void openOnGitHub(issue)}>
                        <ExternalLink aria-hidden="true" />
                      </Button>
                    </Tooltip>
                  </>} />
              );
            })}
          </RepositoryCard>
        ))}
      </div>
    </GitHubListLayout>
    </TooltipProvider>
  );
}
