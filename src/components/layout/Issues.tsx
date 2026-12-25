import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { isTauri } from '@tauri-apps/api/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AtSign, ChevronDown, CircleCheck, CircleDot, Copy, ExternalLink, FolderGit2, Inbox, LayoutGrid, Mail, MailOpen, MessageSquare, PenLine, RefreshCw, UserRoundCheck } from 'lucide-react';
import { ProjectIcon } from '@/components/project/ProjectsView';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge, Count } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Empty, EmptyDescription, EmptyMedia } from '@/components/ui/empty';
import { Input } from '@/components/ui/input';
import { toast } from '@/components/ui/toast';
import { Tooltip, TooltipProvider } from '@/components/ui/tooltip';
import { api, errMsg, type GitHubActor, type IssueMention, type RepositoryIssues } from '@/lib/api';
import { IS_MAC } from '@/lib/platform';
import { useGitHubProjects, useProjects } from '@/lib/queries';
import { cn, timeAgo } from '@/lib/utils';
import { useUiStore } from '@/stores/useUiStore';
import { AddToChatDialog } from './AddToChatDialog';
import { CopyGitHubLinkButton, copyLinks } from './CopyGitHubLinkButton';
import { GitHubDetailDrawer } from './GitHubDetailDrawer';
import { GitHubAvatar } from './GitHubAvatar';
import { FilterButtons, GitHubListLayout, listDrawerClass, matchesReadFilter, ReadFilterButtons, type ReadFilter } from './GitHubListLayout';
import { IssueDetails, type ListedIssue } from './IssueDetails';
import { keepWhileOffline } from './PullRequestActivity';
import { PULL_COLOR, PullRequestAuthor } from './PullRequestDetails';

// GitHub has no API to mark a notification unread, so "Mark as unread" is kept locally, by `issueKey`.
const UNREAD_KEY = 'herdsman-issue-mentions-unread';
function readLocalUnread(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(UNREAD_KEY) ?? '[]'));
  } catch {
    return new Set();
  }
}
function writeLocalUnread(keys: Set<string>) {
  try {
    localStorage.setItem(UNREAD_KEY, JSON.stringify([...keys]));
  } catch {
    /* storage unavailable: the flag lasts until the next refresh */
  }
}

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

export function useIssueMentions(notify = false) {
  const account = useUiStore((state) => state.githubAccount);
  const query = useQuery({
    queryKey: ['issue-mentions', account],
    queryFn: () => api.issueMentions(account),
    enabled: isTauri(),
    retry: false,
    staleTime: 60_000,
    refetchInterval: 60_000,
    refetchIntervalInBackground: true,
  });
  const previous = useRef<{ account: typeof account; at: number; updates: Map<string, string> }>();
  const mentions = query.data;
  const readAt = query.dataUpdatedAt;
  useEffect(() => {
    if (!notify || !IS_MAC || !mentions) return;
    const last = previous.current;
    const sameAccount = last?.account === account;
    const updates = sameAccount ? new Map(last.updates) : new Map<string, string>();
    for (const item of mentions) {
      // A new project or account brings old mentions, which are not news. GitHub can take minutes to list one.
      const recent = !!last && Date.parse(item.actedAt) > last.at - 10 * 60_000;
      if (sameAccount && recent && item.unread && updates.get(item.threadId) !== item.actedAt) {
        const title = item.reason === 'assign' ? 'GitHub issue assignment' : 'GitHub issue mention';
        void api.notify(title, `${item.repository} #${item.number} · ${item.title}`, false, undefined, item.threadId)
          .catch((error) => console.error('Could not send issue notification', error));
      }
      updates.set(item.threadId, item.actedAt);
    }
    previous.current = { account, at: readAt, updates };
  }, [account, mentions, notify, readAt]);
  return query;
}

function IssueReadButton({ issue, onClick }: { issue: ListedIssue; onClick: () => void }) {
  const { unread, number, repository } = issue;
  const Icon = unread ? MailOpen : Mail;
  return (
    <Tooltip content={unread ? 'Mark as read' : 'Mark as unread'}>
      <Button variant="muted" size="icon-sm"
        aria-label={`Mark ${repository} #${number} as ${unread ? 'read' : 'unread'}`} onClick={onClick}>
        <Icon aria-hidden="true" />
      </Button>
    </Tooltip>
  );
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

function issueKey({ repository, number }: Pick<ListedIssue, 'repository' | 'number'>) {
  return `${repository}#${number}`;
}

const isPerson = (person: GitHubActor | null, login: string) => person?.login.toLowerCase() === login.toLowerCase();

function Ago({ at }: { at?: string }) {
  const date = new Date(at ?? NaN);
  return Number.isFinite(date.getTime()) && <time dateTime={at} title={dateFormat.format(date)}>{timeAgo(date.getTime())}</time>;
}

interface SelectBoxProps {
  label: string;
  keys: string[];
  selection: Set<string>;
  className?: string;
  onChange: (keys: string[], on: boolean) => void;
}

/** Selects the issues of `keys`, or clears them. */
function SelectBox({ label, keys, selection, className, onChange }: SelectBoxProps) {
  const count = keys.filter((key) => selection.has(key)).length;
  const all = count > 0 && count === keys.length;
  return (
    <Checkbox aria-label={label} className={className} checked={all}
      ref={(input) => { if (input) input.indeterminate = count > 0 && !all; }}
      onChange={(event) => onChange(keys, event.target.checked)} />
  );
}

/** The icon of a `group`. Its box takes the place under the pointer, with the focus and while `selecting`. */
function SelectIcon({ icon, selecting, className, ...box }: SelectBoxProps & { icon: ReactNode; selecting: boolean }) {
  return (
    <label className={cn('relative z-1 -m-2 grid shrink-0 cursor-pointer place-items-center p-2 *:col-start-1 *:row-start-1', className)}>
      <span className={cn('pointer-events-none grid h-5 w-4.5 place-items-center', selecting ? 'opacity-0' : 'group-hover:opacity-0 group-has-focus-visible:opacity-0')}>{icon}</span>
      <SelectBox {...box} className={selecting ? undefined : 'opacity-0 group-hover:opacity-100 group-has-focus-visible:opacity-100'} />
    </label>
  );
}

/** The icon of the project that has the repository. */
function RepositoryIcon({ repository }: { repository: string }) {
  const id = useGitHubProjects().data?.find((project) => project.repository.toLowerCase() === repository.toLowerCase())?.id;
  const project = useProjects().data?.find((item) => item.id === id);
  return project ? <ProjectIcon project={project} className="size-4.5 text-xs" /> : <FolderGit2 aria-hidden="true" className="size-4 text-muted-foreground" />;
}

/** `open` is undefined while the open issues of the repository are not known. */
function IssueStateIcon({ open }: { open?: boolean }) {
  const Icon = open === false ? CircleCheck : CircleDot;
  return (
    <Icon role="img" aria-label={open === undefined ? 'State not known' : open ? 'Open' : 'Closed'}
      className={cn('size-4 shrink-0', open === undefined ? 'text-muted-foreground' : PULL_COLOR[open ? 'Open' : 'Merged'])} />
  );
}

const dot = <span aria-hidden="true">·</span>;

export function IssuesView() {
  const githubAccount = useUiStore((state) => state.githubAccount);
  const issueToOpen = useUiStore((state) => state.issueToOpen);
  const setIssueToOpen = useUiStore((state) => state.setIssueToOpen);
  const desktop = isTauri();
  const qc = useQueryClient();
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
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const toggleRepository = (repository: string) => setCollapsed((old) => {
    const next = new Set(old);
    if (!next.delete(repository)) next.add(repository);
    return next;
  });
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
  const [localUnread, setLocalUnread] = useState(readLocalUnread);
  useEffect(() => setSelected(undefined), [githubAccount]);

  const notifications = new Map(mentions.data?.map((mention) => [issueKey(mention), mention]));
  /** Adds what called the user last, and the unread flag that all views share. */
  function flagged(issue: ListedIssue): ListedIssue {
    const mention = notifications.get(issueKey(issue));
    return { ...mention, ...issue, unread: !!mention?.unread || localUnread.has(issueKey(issue)) };
  }
  function setUnreadLocally(issues: ListedIssue[], on: boolean) {
    setLocalUnread((prev) => {
      const next = new Set(prev);
      for (const key of issues.map(issueKey)) {
        if (on) next.add(key);
        else next.delete(key);
      }
      writeLocalUnread(next);
      return next;
    });
  }
  async function markRead(issues: ListedIssue[]) {
    setUnreadLocally(issues, false);
    const unread = issues.flatMap((issue) => notifications.get(issueKey(issue)) ?? []).filter((mention) => mention.unread);
    if (!unread.length) return;
    const queryKey = ['issue-mentions', githubAccount];
    await qc.cancelQueries({ queryKey });
    const threads = new Set(unread.map(({ threadId }) => threadId));
    qc.setQueryData<IssueMention[]>(queryKey, (old) =>
      old?.map((item) => threads.has(item.threadId) ? { ...item, unread: false } : item));
    try {
      // One after the other, because each one starts a process.
      for (const { account, threadId } of unread) await api.issueMentionMarkRead(account, threadId);
    } catch (error) {
      toast(errMsg(error), 'error');
      void qc.invalidateQueries({ queryKey });
    }
  }
  function toggleRead(issue: ListedIssue) {
    if (issue.unread) void markRead([issue]);
    else setUnreadLocally([issue], true);
  }
  function openDetails(issue: ListedIssue, from: View) {
    // An opened issue counts as read everywhere, so what is new in it has to be on screen.
    setSelected({ issue, toComment: issue.commentId != null && (from === 'inbox' || !!issue.unread) });
    if (issue.unread) void markRead([issue]);
  }
  useEffect(() => {
    if (!issueToOpen || !mentions.data) return;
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
      if (issue.unread) void markRead([issue]);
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
  const activeKey = selected && issueKey(selected.issue);
  const listed = issuesOf(view, lists);
  const issues = listed.filter((issue) => {
    const { unread, reason, repository, number, title } = issue;
    // The open issue has become read, and stays in the list until its details close.
    const shown = !inbox || (matchesReadFilter(readFilter, !unread) || issueKey(issue) === activeKey)
      && (activity === 'Any activity' || (reason && reasons[reason].label) === activity);
    return shown && `${repository} #${number} ${title}`.toLowerCase().includes(term);
  });
  const chosen = issues.filter((issue) => selection.has(issueKey(issue)));
  const chosenUnread = chosen.some(({ unread }) => unread);
  const failures = inbox ? [] : lists.data?.filter(({ issues }) => issues.error) ?? [];
  const activeIssue = selected && (listed.find((issue) => issueKey(issue) === activeKey) ?? flagged(selected.issue));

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
                <IssueReadButton issue={activeIssue} onClick={() => toggleRead(activeIssue)} />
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
                  <SelectBox label="Select all issues" keys={issues.map(issueKey)} selection={selection} onChange={select} />
                  {chosen.length} selected
                </label>
                <Button variant="outline" size="xs" onClick={() => {
                  if (chosenUnread) void markRead(chosen);
                  else setUnreadLocally(chosen, true);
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
          <section key={repository} aria-labelledby={`issues-${repository}`} className="overflow-hidden rounded-lg border-[1.5px] border-edge bg-surface">
            <div className="group relative flex min-h-9 items-center gap-3 bg-code px-3 hover:bg-accent">
              <SelectIcon selecting={chosen.length > 0} icon={<RepositoryIcon repository={repository} />} label={`Select all issues in ${repository}`} keys={items.map(issueKey)} selection={selection} onChange={select} />
              <h2 id={`issues-${repository}`} className="min-w-0 flex-1 text-sm font-semibold">
                <button type="button" aria-expanded={!collapsed.has(repository)} onClick={() => toggleRepository(repository)}
                  className="flex w-full min-w-0 cursor-pointer items-center gap-2 text-left after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring">
                  <span className="wrap-anywhere">{repository}</span>
                  <Count>{items.length}</Count>
                  <ChevronDown aria-hidden="true" className={`ml-auto size-4 shrink-0 text-muted-foreground transition-transform ${collapsed.has(repository) ? '-rotate-90' : ''}`} />
                </button>
              </h2>
            </div>
          {!collapsed.has(repository) && <ul aria-label={`Issues in ${repository}`} className="flex flex-col divide-y divide-edge/30 border-t border-edge/30">
            {items.map((issue) => {
              const { account, number, title, unread, reason, actor, actedAt, createdAt, updatedAt, stateReason, author, comments } = issue;
              const key = issueKey(issue);
              const name = `${repository} #${number}`;
              const closedReason = closedReasons[stateReason ?? ''];
              const activity = reason && reasons[reason];
              const assignees = issue.assignees?.nodes.filter((person) => view !== 'assigned' || !isPerson(person, account)) ?? [];
              return (
                <li key={key} className="group relative flex min-w-0 items-center gap-3 p-3 outline-edge hover:bg-muted has-checked:bg-selected has-aria-expanded:z-10 has-aria-expanded:bg-selected has-aria-expanded:outline-[1.5px]">
                  <button
                    type="button"
                    aria-label={`${title} · ${name} · View issue details`}
                    aria-haspopup="dialog"
                    aria-expanded={activeKey === key}
                    data-github-detail-trigger
                    className="absolute inset-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                    onClick={(event) => {
                      detailTrigger.current = event.currentTarget;
                      openDetails(issue, view);
                    }}
                  />
                  <SelectIcon selecting={chosen.length > 0} icon={<IssueStateIcon open={isOpen(issue)} />} label={`Select ${name}`} keys={[key]} selection={selection} onChange={select} className="self-start" />
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <h3 className={cn('wrap-anywhere text-sm', unread && 'font-bold')}>{title}</h3>
                      {unread && <span role="img" aria-label="Unread" className="size-2.5 shrink-0 rounded-full border-[1.5px] border-edge bg-attention" />}
                      {inbox && <span className="font-mono text-xs text-muted-foreground">#{number}</span>}
                      {closedReason && <Badge>{closedReason}</Badge>}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-muted-foreground">
                      {inbox && activity ? <>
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
                    </div>
                  </div>
                  <div className="grid shrink-0 items-center justify-items-end">
                    {!inbox && (
                      <div className="col-start-1 row-start-1 flex items-center gap-3 text-xs text-muted-foreground group-hover:invisible group-has-focus-visible:invisible">
                        {!!comments?.totalCount && (
                          <span className="inline-flex items-center gap-1 tabular-nums" title="Comments"><MessageSquare aria-hidden="true" className="size-3.5" />{comments.totalCount}</span>
                        )}
                        {assignees.length > 0 && (
                          <span role="img" aria-label={`Assigned to ${assignees.map(({ login }) => login).join(', ')}`} className="flex items-center gap-0.5">
                            {assignees.slice(0, 3).map(({ login, avatarUrl }) => <GitHubAvatar key={login} avatarUrl={avatarUrl} className="size-5" />)}
                            {assignees.length > 3 && `+${assignees.length - 3}`}
                          </span>
                        )}
                      </div>
                    )}
                    <div className="pointer-events-none relative col-start-1 row-start-1 flex gap-1 opacity-0 group-hover:pointer-events-auto group-hover:opacity-100 group-has-focus-visible:pointer-events-auto group-has-focus-visible:opacity-100">
                      <IssueReadButton issue={issue} onClick={() => toggleRead(issue)} />
                      <AddToChatDialog repository={repository} link={() => linkOf(issue)} label={`Add ${name} to chat`} />
                      <CopyGitHubLinkButton url={linkOf(issue)} label={name} />
                      <Tooltip content="Open on GitHub">
                        <Button variant="muted" size="icon-sm" aria-label={`Open ${name} on GitHub`} onClick={() => void openOnGitHub(issue)}>
                          <ExternalLink aria-hidden="true" />
                        </Button>
                      </Tooltip>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>}
          </section>
        ))}
      </div>
    </GitHubListLayout>
    </TooltipProvider>
  );
}
