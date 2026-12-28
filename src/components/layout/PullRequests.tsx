import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AtSign, Check, Copy, ExternalLink, Eye, GitPullRequest, GitPullRequestArrow, Inbox, LayoutGrid, Mail, MailOpen, MessageSquare, MessageSquareWarning, ScanEye, UserRoundCheck } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { toast } from '@/components/ui/toast';
import { Tooltip, TooltipProvider } from '@/components/ui/tooltip';
import { api, errMsg, type PullRequestUpdate } from '@/lib/api';
import { pullRequestsQuery, qk, useGitHubProjects } from '@/lib/queries';
import { readProjectOrder } from '@/lib/useNavigationOrder';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/useUiStore';
import { AddToChatDialog } from './AddToChatDialog';
import { CopyGitHubLinkButton, copyLinks } from './CopyGitHubLinkButton';
import { GitHubDetailDrawer } from './GitHubDetailDrawer';
import { dot, FilterButtons, GitHubListLayout, GitHubRow, listDrawerClass, ListError, ListLoading, ListMessage, ListSearch, matchesReadFilter, ReadButton, ReadFilterButtons, RefreshButton, RepositoryCard, SelectBox, useFolds, type ReadFilter } from './GitHubListLayout';
import { Ago } from './GitHubTimeline';
import { PullRequestStatusChip, pullRequestDetailKey, type TimelineStart } from './PullRequestActivity';
import { PullRequestAuthor, PullRequestDetails, pullRequestProgress, type PullRequest } from './PullRequestDetails';
import { PULL_COLOR } from './pullState';
import { useInbox, useInboxRead } from './useInbox';
import { t, translated } from '@/lib/i18n';

/** A repository as one account reads it. */
function sourceKey({ account, repository }: { account?: string; repository?: string }) {
  return `${account}:${repository}`;
}

const reasons = {
  review_requested: { label: 'Review requested', activity: 'Review requested', variant: 'warn', Icon: Eye },
  changes_requested: { label: 'Changes requested', activity: 'Reviewed', variant: 'warn', Icon: MessageSquareWarning },
  approved: { label: 'Approved', activity: 'Reviewed', variant: 'success', Icon: Check },
  mention: { label: 'Mentioned', activity: 'Commented', variant: 'warn', Icon: AtSign },
  comment: { label: 'Commented', activity: 'Commented', variant: 'outline', Icon: MessageSquare },
  assign: { label: 'Assigned', activity: undefined, variant: 'warn', Icon: UserRoundCheck },
} as const;
const activities = ['Any activity', 'Review requested', 'Reviewed', 'Commented'] as const;

export type WorktreePull = {
  number: number;
  headRefName: string;
  headRefOid?: string;
  state: 'OPEN' | 'MERGED' | 'CLOSED';
  isDraft: boolean;
};

export interface PullRequestSnapshot {
  error?: string;
  projects: Record<string, { repository?: string; account?: string; error?: string; stale?: boolean; pulls: PullRequest[]; recentPulls?: PullRequest[]; worktreePulls?: WorktreePull[] }>;
}

export const allProjects = 'all';
const views = [
  { key: 'overview', label: 'Overview', Icon: LayoutGrid },
  { key: 'authored', label: 'Authored by Me', Icon: GitPullRequestArrow },
  { key: 'requested', label: 'Review Requested', Icon: ScanEye },
  { key: 'inbox', label: 'Inbox', Icon: Inbox },
] as const;
type ContentView = typeof views[number]['key'];
type Target = { projectId: string; repository: string; number: number; account: string; notificationTitle?: string; start?: TimelineStart };

function rowId(projectId: string, repository: string, number: number) {
  return `pull-request-${projectId}-${repository}-${number}`;
}

export async function openOriginal(repository: string, number: number) {
  try {
    await invoke('pull_request_open', { repository, number });
    return true;
  } catch (error) {
    toast(errMsg(error), 'error');
    return false;
  }
}

const inboxName = 'pull-request-inbox';
const notifyUpdate = ({ reason, repository, number, title, threadId }: PullRequestUpdate) =>
  api.notify(t('Pull request · {label}', { label: t(reasons[reason].label) }), `${repository} #${number} · ${title}`, false, undefined, { pullThread: threadId });

/** What the Timeline of a pull request starts at. An assignment and a mention in the description are not in it. */
function startOf({ reason, commentId, unread, lastReadAt, actedAt }: PullRequestUpdate, isUnread: boolean): TimelineStart | undefined {
  if (reason === 'assign' || (reason === 'mention' && commentId == null)) return undefined;
  return { since: Date.parse((unread && lastReadAt) || actedAt), unread: isUnread };
}

export function usePullRequests() {
  const projectQuery = useGitHubProjects();
  const { data: projects = [], isSuccess } = projectQuery;
  const githubAccount = useUiStore((s) => s.githubAccount);
  const screen = useUiStore((s) => s.screen);
  const [projectFilter, setProjectFilter] = useState(allProjects);
  const [view, setView] = useState<ContentView>('authored');
  const [target, setTarget] = useState<Target>();
  const client = useQueryClient();
  const inbox = useInbox(inboxName, api.pullRequestInbox, notifyUpdate);
  const read = useInboxRead(inboxName, inbox.data);
  const pullToOpen = useUiStore((s) => s.pullToOpen);
  const setPullToOpen = useUiStore((s) => s.setPullToOpen);
  const query = useQuery({
    ...pullRequestsQuery(githubAccount),
    enabled: isTauri() && isSuccess,
    refetchInterval: 60_000,
    refetchIntervalInBackground: true,
    gcTime: 0,
    retry: false,
  });
  const projectRepositories = projects.map(({ id, repository }) => `${id}:${repository}`).sort().join(',');
  useEffect(() => {
    if (isSuccess && isTauri()) void client.invalidateQueries({ queryKey: qk.pullRequests });
  }, [projectRepositories, isSuccess, client]);

  useEffect(() => {
    setTarget(undefined);
  }, [githubAccount]);

  const data = query.data;
  useEffect(() => {
    const readable = new Set(Object.values(data?.projects ?? {}).filter((project) => !project.error || project.stale).map(sourceKey));
    client.removeQueries({
      queryKey: [pullRequestDetailKey],
      type: 'inactive',
      predicate: ({ queryKey: [, account, repository] }) => !readable.has(`${account}:${repository}`),
    });
  }, [client, data]);
  const error = query.isError ? errMsg(query.error) : data?.error;
  const stale = query.isError && Boolean(data && !data.error);
  const projectId = projects.some((project) => project.id === projectFilter) ? projectFilter : allProjects;
  useEffect(() => {
    if (screen === 'pull-requests' && isSuccess) setProjectFilter(projectId);
  }, [screen, isSuccess, projectId]);
  useEffect(() => {
    if (screen !== 'pull-requests') {
      setView('authored');
      setTarget(undefined);
    }
  }, [screen]);

  const visibleProjects = projectId === allProjects ? projects : projects.filter((project) => project.id === projectId);
  const projectLists = visibleProjects.map((project) => ({ ...project, current: data?.projects[project.id] }));
  const current = target && projectLists.find(({ id }) => id === target.projectId)?.current;
  const validTarget = target && current?.repository === target.repository && current.account === target.account
    && (!current.error || current.stale) && !data?.error ? target : undefined;
  const pull = validTarget && (current?.pulls.find((item) => item.number === validTarget.number)
    ?? current?.recentPulls?.find((item) => item.number === validTarget.number));
  const detail = validTarget && (pull || validTarget.notificationTitle !== undefined)
    ? { ...validTarget, pull, error: current?.error } : undefined;
  const hasDetail = detail !== undefined;
  useEffect(() => {
    if (target && !hasDetail) setTarget(undefined);
  }, [target, hasDetail]);

  const unread = inbox.data?.filter(read.isUnread).length ?? 0;
  /** Like an issue: from the Inbox, or when it is unread, a pull request opens at the news. */
  function openDetail(id: string, item: { repository: string; number: number; title: string }, from: ContentView = view) {
    const account = data?.projects[id]?.account;
    if (!account) return;
    const update = read.find(item);
    const isUnread = read.isUnread(item);
    const start = update && (from === 'inbox' || isUnread) ? startOf(update, isUnread) : undefined;
    setTarget({ projectId: id, repository: item.repository, number: item.number, account, notificationTitle: item.title, start });
    // An opened pull request counts as read everywhere.
    if (isUnread) void read.markRead([item]);
  }
  useEffect(() => {
    if (!pullToOpen || !data) return;
    const projectOf = (repository: string) => projects.find(({ id }) => data.projects[id]?.repository === repository);
    if (typeof pullToOpen !== 'string') {
      setPullToOpen(null);
      setProjectFilter(allProjects);
      setView('overview');
      const project = projectOf(pullToOpen.repository);
      if (project) openDetail(project.id, { ...pullToOpen, title: t('Pull request #{number}', { number: pullToOpen.number }) }, 'overview');
      return;
    }
    if (!inbox.data) return;
    setPullToOpen(null);
    setProjectFilter(allProjects);
    setView('inbox');
    const update = inbox.data.find(({ threadId }) => threadId === pullToOpen);
    const project = update && projectOf(update.repository);
    if (project) openDetail(project.id, update, 'inbox');
  }, [pullToOpen, inbox.data, data]);

  return { projectQuery, projects, projectId, projectLists, view, unread, detail, inbox, read,
    githubAccount,
    worktreePullsByProject: data && !data.error ? data.projects : undefined,
    selectView: (next: ContentView) => {
      setView(next);
      setTarget(undefined);
    },
    openDetail,
    closeDetail: () => setTarget(undefined),
    selectProject: (id: string) => {
      setProjectFilter(id);
      setTarget(undefined);
    },
    error,
    stale,
    summaryUpdatedAt: query.dataUpdatedAt,
    loading: query.isFetching || inbox.isFetching,
    refresh: () => {
      void projectQuery.refetch();
      void query.refetch();
      void inbox.refetch();
    },
  };
}

type Tracker = ReturnType<typeof usePullRequests>;

const empty = {
  overview: { Open: 'No open pull requests to track.', Merged: 'No merged pull requests to track.', Closed: 'No closed pull requests to track.' },
  authored: { Open: 'No open pull requests authored by you.', Merged: 'No merged pull requests authored by you.', Closed: 'No closed pull requests authored by you.' },
} as const;

const pullStates = ['Open', 'Merged', 'Closed'] as const;
type PullState = typeof pullStates[number];

function messageFor(error: string, stale?: boolean) {
  return stale ? t('Showing last known data. {error}', { error }) : error;
}

interface Row {
  key: string;
  projectId: string;
  account: string;
  repository: string;
  number: number;
  title: string;
  /** The Inbox can have one that no list has. */
  pull?: PullRequest;
  update?: PullRequestUpdate;
  unread: boolean;
}

const nameOf = ({ repository, number }: Row) => `${repository} #${number}`;
const linkOf = ({ repository, number }: Row) => `https://github.com/${repository}/pull/${number}`;

export function PullRequestsView({ tracker }: { tracker: Tracker }) {
  const { detail, projects, projectLists, projectId, view, read } = tracker;
  const inbox = view === 'inbox';
  const projectsById = new Map(projects.map((project) => [project.id, project]));
  const projectOptions = readProjectOrder([...projectsById.keys()]).map((id) => projectsById.get(id)!);
  const projectNames = new Set<string>();
  const duplicateNames = new Set<string>();
  for (const { name } of projects) {
    if (projectNames.has(name)) duplicateNames.add(name);
    projectNames.add(name);
  }
  const [readFilter, setReadFilter] = useState<ReadFilter>('Unread');
  const [activity, setActivity] = useState<typeof activities[number]>('Any activity');
  const [pullState, setPullState] = useState<PullState>('Open');
  const [search, setSearch] = useState('');
  const folds = useFolds();
  const [selection, setSelection] = useState<Set<string>>(() => new Set());
  useEffect(() => setSelection(new Set()), [projectId, tracker.githubAccount, view, readFilter, activity, pullState]);
  // Only open pull requests wait for a review.
  const state = view === 'requested' ? 'Open' : pullState;

  const scroll = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const detailTrigger = useRef<HTMLButtonElement | null>(null);
  const detailKey = detail && `${rowId(detail.projectId, detail.repository, detail.number)}:${detail.account}`;

  const desktop = isTauri();
  const canShowSnapshot = desktop && (!tracker.error || tracker.stale);
  const waiting = desktop && (tracker.projectQuery.isPending || (!tracker.error && projectLists.some(({ current }) => !current)));
  const loaded = !waiting && projectLists.some(({ current }) => current?.repository && (!current.error || current.stale));
  const updates = (tracker.inbox.data ?? []).filter(({ repository }) => projectLists.some(({ current }) => current?.repository === repository));
  const counts = {
    overview: undefined,
    authored: loaded ? projectLists.reduce((total, { current }) => total + (current?.pulls.filter((pr) => pr.role === 'authored').length ?? 0), 0) : undefined,
    requested: loaded ? projectLists.reduce((total, { current }) => total + (current?.pulls.filter((pr) => pr.role === 'requested').length ?? 0), 0) : undefined,
    inbox: tracker.inbox.data && updates.filter(read.isUnread).length,
  };

  useLayoutEffect(() => {
    if (scroll.current) scroll.current.scrollTop = 0;
  }, [view, projectId]);

  const term = search.trim().toLowerCase();
  const matches = (repository: string, number: number, title: string) => `${repository} #${number} ${title}`.toLowerCase().includes(term);
  const isDetail = (item: { account: string; repository: string }, number: number) => detail?.account === item.account && detail.repository === item.repository && detail.number === number;
  /** The rows of each card, by the project, or in the Inbox by the repository. */
  const cards = new Map<string, Row[]>();
  const add = (card: string, row: Row) => cards.set(card, [...cards.get(card) ?? [], row]);
  if (!canShowSnapshot) {
    // Nothing to list.
  } else if (inbox) {
    for (const update of updates) {
      const { account, repository, number, title, reason } = update;
      const unread = read.isUnread(update);
      // The open pull request has become read, and stays in the list until its details close.
      if (!(matchesReadFilter(readFilter, !unread) || isDetail(update, number)) || !matches(repository, number, title)
        || (activity !== 'Any activity' && reasons[reason].activity !== activity)) continue;
      const project = projectLists.find(({ current }) => current?.repository === repository)!;
      const pull = [...project.current!.pulls, ...project.current!.recentPulls ?? []].find((item) => item.number === number);
      add(repository, { key: rowId(project.id, repository, number), projectId: project.id, account, repository, number, title, pull, update, unread });
    }
  } else {
    for (const { id, current } of projectLists) {
      const { account, repository } = current ?? {};
      if (!current || !account || !repository || (current.error && !current.stale)) continue;
      for (const pull of (state === 'Open' ? current.pulls : current.recentPulls) ?? []) {
        if ((view !== 'overview' && pull.role !== view) || (state !== 'Open' && pull.state?.toLowerCase() !== state.toLowerCase())
          || !matches(repository, pull.number, pull.title)) continue;
        const item = { repository, number: pull.number };
        add(id, { key: rowId(id, repository, pull.number), projectId: id, account, ...item, title: pull.title, pull, update: read.find(item), unread: read.isUnread(item) });
      }
    }
  }
  const rows = [...cards.values()].flat();
  const chosen = rows.filter(({ key }) => selection.has(key));
  const chosenUnread = chosen.some(({ unread }) => unread);
  const chosenLinks = [...new Set(chosen.map(linkOf))];
  const selecting = {
    keys: selection,
    active: chosen.length > 0,
    onChange: (keys: string[], on: boolean) => setSelection((old) => {
      const next = new Set(old);
      for (const key of keys) {
        if (on) next.add(key);
        else next.delete(key);
      }
      return next;
    }),
  };

  return (
    <TooltipProvider delayDuration={300}>
      <GitHubListLayout kind="Pull request" titleId="pull-requests-title" title={t('Pull Requests')}
        views={views.map((item) => ({ ...item, count: counts[item.key], attention: item.key === 'requested' }))}
        view={view} onViewChange={tracker.selectView} scrollRef={scroll}
        toolbar={<>
          {projectOptions.length > 0 && (
            <Select value={projectId} onValueChange={tracker.selectProject}>
              <SelectTrigger aria-label={t('Filter by project')} className="glass w-46 min-w-0 bg-transparent hover:bg-accent">
                <span className="truncate"><SelectValue>{projectsById.get(projectId)?.name ?? t('All projects')}</SelectValue></span>
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value={allProjects}>{t('All projects')}</SelectItem>
                  {projectOptions.map(({ id, name, path }) => (
                    <SelectItem key={id} value={id} title={path} className="h-auto min-h-7 py-1">
                      <span className="min-w-0 wrap-anywhere">
                        {name}
                        {duplicateNames.has(name) && <span className="block text-xs text-muted-foreground">{path}</span>}
                      </span>
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          )}
          {desktop && <ListSearch ref={searchInput} aria-label={t('Search pull requests')} placeholder={t('Search pull requests…')} value={search} onChange={(event) => setSearch(event.target.value)} />}
          <RefreshButton busy={tracker.loading} disabled={!desktop} onClick={tracker.refresh} />
        </>}
        drawer={
          <GitHubDetailDrawer kind="Pull request" itemKey={detailKey} headingRef={title}
            triggerRef={detailTrigger} fallbackFocusRef={searchInput}
            className={listDrawerClass} onClose={tracker.closeDetail}>
            {detail && (
              <PullRequestDetails
                key={`${detailKey}-${detail.start?.since}`}
                ref={title}
                account={detail.account}
                summaryUpdatedAt={tracker.summaryUpdatedAt}
                pull={detail.pull}
                number={detail.number}
                notificationTitle={detail.notificationTitle}
                repository={detail.repository}
                snapshotWarning={detail.error ? messageFor(detail.error, true) : undefined}
                readButton={<ReadButton unread={read.isUnread(detail)} name={`${detail.repository} #${detail.number}`} onClick={() => read.toggle(detail)} />}
                start={detail.start}
                onOpen={() => void openOriginal(detail.repository, detail.number)}
              />
            )}
          </GitHubDetailDrawer>
        }>
        <div className="flex min-w-0 flex-col gap-3">
          {canShowSnapshot && projectLists.length > 0 && (
            <div className="flex min-h-8 flex-wrap items-center gap-2">
              {inbox && <>
                <ReadFilterButtons label={t('Read status')} value={readFilter} onChange={setReadFilter} />
                <FilterButtons label={t('Activity')} filters={activities} value={activity} onChange={setActivity} />
              </>}
              {/* Keeps the line, so that the rows do not move when the actions for the selection come. */}
              {view === 'requested' && <p className="text-xs text-muted-foreground">{t('Open pull requests that wait for your review.')}</p>}
              {!inbox && view !== 'requested' && <FilterButtons label={t('Pull request state')} filters={pullStates} value={pullState} onChange={setPullState} />}
              {!inbox && state !== 'Open' && (rows.length > 0 || term) && <p className="text-xs text-muted-foreground">{t('Only the latest {state} pull requests, not all of them.', { state: t(state).toLowerCase() })}</p>}
              {chosen.length > 0 && (
                <div role="group" aria-label={t('Selected pull request actions')} className="ml-auto flex flex-wrap items-center gap-2">
                  <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold tabular-nums">
                    <SelectBox label={t('Select all pull requests')} keys={rows.map(({ key }) => key)} selection={selecting} />
                    {t('{count} selected', { count: chosen.length })}
                  </label>
                  <Button variant="outline" size="xs" onClick={() => {
                    if (chosenUnread) void read.markRead(chosen);
                    else read.markUnread(chosen);
                    setSelection(new Set());
                  }}>
                    {chosenUnread ? <MailOpen aria-hidden="true" data-icon="inline-start" /> : <Mail aria-hidden="true" data-icon="inline-start" />}
                    {chosenUnread ? t('Mark as read') : t('Mark as unread')}
                  </Button>
                  <AddToChatDialog quiet repository={chosen[0].repository} link={() => chosenLinks.join('\n')} />
                  <Button variant="outline" size="xs" onClick={() => void copyLinks(...chosenLinks)}>
                    <Copy aria-hidden="true" data-icon="inline-start" />{chosenLinks.length > 1 ? t('Copy links') : t('Copy link')}
                  </Button>
                </div>
              )}
            </div>
          )}
          {tracker.error && <ListError listed={tracker.stale}>{messageFor(tracker.error, tracker.stale)}</ListError>}
          {tracker.projectQuery.isError && (
            <ListError listed={projects.length > 0}>
              {t('Could not load projects.')} <Button variant="outline" size="xs" onClick={() => void tracker.projectQuery.refetch()}>{t('Retry')}</Button>
            </ListError>
          )}
          {canShowSnapshot && projectLists.map(({ id, name, current }) => current?.error && (
            <Alert key={id} variant={current.stale ? 'default' : 'destructive'}>
              <AlertDescription>{current.repository ?? name} · {messageFor(current.error, current.stale)}</AlertDescription>
            </Alert>
          ))}
          {inbox && tracker.inbox.isError && <ListError listed={!!tracker.inbox.data}>{errMsg(tracker.inbox.error)}</ListError>}
          {(waiting || (inbox && tracker.inbox.isLoading)) && <ListLoading listed={rows.length > 0}>{t('Loading pull requests…')}</ListLoading>}
          {(!desktop || (rows.length === 0 && !waiting && !tracker.projectQuery.isError && (projectLists.length === 0 || (loaded && (!inbox || tracker.inbox.data))))) && (
            <ListMessage Icon={GitPullRequest}>
              {!desktop ? t('Pull requests are available in the desktop app.') :
                projectLists.length === 0 ? t('Add a project with a GitHub origin to see its pull requests.') :
                  term || (inbox && (readFilter !== 'All' || activity !== 'Any activity')) ? t('No pull requests match your filters.') :
                    view === 'requested' ? t('No pull requests awaiting your review.') : view === 'inbox' ? t('No news in your pull requests in the last 30 days.')
                      : t(empty[view][state])}
            </ListMessage>
          )}
          {[...cards].map(([card, items]) => (
            <RepositoryCard key={card} noun="Pull requests" repository={items[0].repository} projectId={inbox ? undefined : card} keys={items.map(({ key }) => key)} selection={selecting} folds={folds}>
              {items.map((row) => {
                const { key, number, title, pull, update, unread } = row;
                const name = nameOf(row);
                const known = pull ?? (update?.state ? { ...update, state: update.state, reviewDecision: null, ci: null, mergeStateStatus: 'UNKNOWN', baseRefName: '' } : undefined);
                const [status, ...progress] = known ? pullRequestProgress(known) : [];
                const StateIcon = status?.icon ?? GitPullRequest;
                const type = inbox && update ? reasons[update.reason] : undefined;
                return (
                  <GitHubRow key={key} rowKey={key} name={name} label={t('{title} · {name} · View pull request details', { title, name })} title={title} unread={unread} selection={selecting}
                    open={isDetail(row, number) && detail!.projectId === row.projectId}
                    icon={<StateIcon role="img" aria-label={translated(status?.value ?? 'State not known')} className={cn('size-4 shrink-0', status ? PULL_COLOR[status.value] : 'text-muted-foreground')} />}
                    onOpen={(trigger) => {
                      detailTrigger.current = trigger;
                      tracker.openDetail(row.projectId, row);
                    }}
                    titleNote={inbox && <span className="font-mono text-xs text-muted-foreground">#{number}</span>}
                    metadata={update && type ? <>
                      <Badge variant={unread ? type.variant : 'outline'}><type.Icon aria-hidden="true" />{t(type.label)}</Badge>
                      {update.actor && <span className="flex min-w-0 font-medium text-foreground"><PullRequestAuthor author={update.actor} /></span>}
                      <Ago at={update.actedAt} />
                    </> : pull && <>
                      <span className="font-mono">#{number}</span>
                      {dot}
                      {view !== 'authored' && pull.author && <span className="flex min-w-0 font-medium text-foreground"><PullRequestAuthor author={pull.author} /></span>}
                      {pull.updatedAt && <span className="mr-1">{t('updated')} <Ago at={pull.updatedAt} /></span>}
                      {progress.map(({ label, ...status }) => {
                        if (status.value === 'No update reported' || status.value === 'Unknown') return null;
                        return <PullRequestStatusChip key={label} {...status} value={label === 'CI' ? `CI ${translated(status.value).toLowerCase()}` : status.value} />;
                      })}
                    </>}
                    actions={<>
                      <ReadButton unread={unread} name={name} onClick={() => read.toggle(row)} />
                      <AddToChatDialog repository={row.repository} link={() => linkOf(row)} label={t('Add {name} to chat', { name })} />
                      <CopyGitHubLinkButton url={linkOf(row)} label={name} />
                      <Tooltip content={t('Open on GitHub')}>
                        <Button variant="muted" size="icon-sm" aria-label={t('Open {name} on GitHub', { name })} onClick={async () => {
                          if (await openOriginal(row.repository, number)) void read.markRead([row]);
                        }}>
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
