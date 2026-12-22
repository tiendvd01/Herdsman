import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Content as DialogPanel, Title as DialogTitle } from '@radix-ui/react-dialog';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ChevronRight, CircleCheck, CircleX, GitPullRequest, GitPullRequestArrow, Inbox, Info, LayoutGrid, Mail, MailOpen, RefreshCw, ScanEye, Trash2, TriangleAlert } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogClose } from '@/components/ui/dialog';
import { Empty, EmptyDescription, EmptyMedia } from '@/components/ui/empty';
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { toast } from '@/components/ui/toast';
import { api, errCode, errMsg } from '@/lib/api';
import { IS_MAC } from '@/lib/platform';
import { useGitHubProjects } from '@/lib/queries';
import { readProjectOrder } from '@/lib/useNavigationOrder';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/useUiStore';
import { CopyGitHubLinkButton } from './CopyGitHubLinkButton';
import { PullRequestStatusChip, pullRequestDetailKey } from './PullRequestActivity';
import { PullRequestAuthor, PullRequestDetails, PullRequestUpdated, pullRequestProgress, type PullRequest } from './PullRequestDetails';
import { ResizeHandle } from './ResizeHandle';

interface Notification {
  repository: string;
  projects: { id: string; name: string }[];
  event: { key: string; title: string; number: number; kind: string; read: boolean; at?: string };
}

type NotificationFilter = 'Unread' | 'Read' | 'All';
type NotificationAction = 'read' | 'unread' | 'delete';

const inboxCheckboxClass = [
  'grid size-4 shrink-0 appearance-none place-items-center rounded-[2px] border border-input bg-muted text-primary',
  'hover:border-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50',
  'checked:border-primary/60 checked:bg-primary/15 checked:before:h-1.5 checked:before:w-2.5 checked:before:-translate-y-px checked:before:-rotate-45 checked:before:border-b-2 checked:before:border-l-2 checked:before:border-current checked:before:content-[""]',
  'indeterminate:border-primary/60 indeterminate:bg-primary/15 indeterminate:before:h-0.5 indeterminate:before:w-2.5 indeterminate:before:bg-current indeterminate:before:content-[""]',
  'forced-colors:appearance-auto forced-colors:before:hidden',
].join(' ');

function notificationKey({ repository, event }: Notification) {
  return JSON.stringify([repository, event.key]);
}

const notificationTypes = {
  warning: { label: 'Warning', variant: 'warn', Icon: TriangleAlert },
  approved: { label: 'Approved', variant: 'success', Icon: CircleCheck },
  info: { label: 'Info', variant: 'info', Icon: Info },
  error: { label: 'Error', variant: 'danger', Icon: CircleX },
} as const;

const notificationTypeByEvent = new Map<string, keyof typeof notificationTypes>([
  ['Review requested', 'warning'],
  ['Changes requested', 'warning'],
  ['Base branch update required', 'warning'],
  ['Approved', 'approved'],
  ['CI failed', 'error'],
]);

function getNotificationType(kind: string) {
  return notificationTypes[notificationTypeByEvent.get(kind) ?? 'info'];
}

function NotificationTypeBadge({ kind }: { kind: string }) {
  const { label, variant, Icon } = getNotificationType(kind);
  return <Badge variant={variant}><Icon aria-hidden="true" />{label}</Badge>;
}

const notificationTimeFormatter = new Intl.DateTimeFormat('en', {
  month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
});

function NotificationTime({ at }: { at?: string }) {
  if (!at) return null;
  const date = new Date(at);
  if (!Number.isFinite(date.getTime())) return null;
  return <time dateTime={at} title={date.toLocaleString('en')}>{notificationTimeFormatter.format(date)}</time>;
}

export type WorktreePull = {
  number: number;
  headRefName: string;
  state: 'OPEN' | 'MERGED' | 'CLOSED';
  isDraft: boolean;
};

interface Snapshot {
  account?: string;
  error?: string;
  projects: Record<string, { repository?: string; error?: string; stale?: boolean; pulls: PullRequest[]; recentPulls?: PullRequest[]; worktreePulls?: WorktreePull[] }>;
  notifications: Notification[];
}

const queryKey = ['pull-requests'] as const;
export const allProjects = 'all';
const views = [
  { key: 'overview', label: 'Overview', countVariant: 'muted', Icon: LayoutGrid },
  { key: 'authored', label: 'Authored by Me', countVariant: 'success', Icon: GitPullRequestArrow },
  { key: 'requested', label: 'Review Requested', countVariant: 'info', Icon: ScanEye },
  { key: 'notifications', label: 'Inbox', countVariant: 'warn', Icon: Inbox },
] as const;
type ContentView = typeof views[number]['key'];
type Target = { projectId: string; repository: string; number: number; account: string; notificationTitle?: string };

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

export function usePullRequests() {
  const projectQuery = useGitHubProjects();
  const { data: projects = [], isSuccess } = projectQuery;
  const githubAccount = useUiStore((s) => s.githubAccount);
  const accountQueryKey = [...queryKey, githubAccount] as const;
  const screen = useUiStore((s) => s.screen);
  const setScreen = useUiStore((s) => s.setScreen);
  const [projectFilter, setProjectFilter] = useState(allProjects);
  const [view, setView] = useState<ContentView>('authored');
  const [target, setTarget] = useState<Target>();
  const [choice, setChoice] = useState<Notification>();
  const [updatingNotifications, setUpdatingNotifications] = useState(false);
  const client = useQueryClient();
  const previous = useRef<{ account?: string; keys: Set<string> }>();
  const openNotification = useRef<(item: Notification, account?: string) => void>();
  const query = useQuery({
    queryKey: accountQueryKey,
    queryFn: async (): Promise<Snapshot> => {
      try {
        return await invoke<Snapshot>('pull_requests_refresh', { githubAccount });
      } catch (error) {
        if (errCode(error) === 'offline') throw error;
        return { error: errMsg(error), projects: {}, notifications: [] };
      }
    },
    enabled: isTauri() && isSuccess,
    refetchInterval: 60_000,
    refetchIntervalInBackground: true,
    gcTime: 0,
    retry: false,
  });
  const projectRepositories = projects.map(({ id, repository }) => `${id}:${repository}`).sort().join(',');
  useEffect(() => {
    if (isSuccess && isTauri()) void client.invalidateQueries({ queryKey });
  }, [projectRepositories, isSuccess, client]);

  useEffect(() => {
    setTarget(undefined);
    setChoice(undefined);
  }, [githubAccount]);

  const data = query.data;
  useEffect(() => {
    const inaccessible = new Set(Object.values(data?.projects ?? {})
      .filter((project) => project.error && !project.stale)
      .map((project) => project.repository));
    client.removeQueries({
      queryKey: [pullRequestDetailKey],
      type: 'inactive',
      predicate: ({ queryKey: [, selected, account, repository] }) => selected !== githubAccount
        || Boolean(data?.error || (data?.account && account !== data.account))
        || (typeof repository === 'string' && inaccessible.has(repository)),
    });
  }, [client, data, githubAccount]);
  const error = query.isError ? errMsg(query.error) : data?.error;
  const stale = query.isError && Boolean(data?.account);
  const projectId = projects.some((project) => project.id === projectFilter) ? projectFilter : allProjects;
  useEffect(() => {
    if (screen === 'pull-requests' && isSuccess) setProjectFilter(projectId);
  }, [screen, isSuccess, projectId]);
  useEffect(() => {
    if (screen !== 'pull-requests') {
      setView('authored');
      setTarget(undefined);
      setChoice(undefined);
    }
  }, [screen]);

  const visibleProjects = projectId === allProjects ? projects : projects.filter((project) => project.id === projectId);
  const projectLists = visibleProjects.map((project) => ({ ...project, current: data?.projects[project.id] }));
  const current = target && target.account === data?.account
    ? projectLists.find(({ id }) => id === target.projectId)?.current : undefined;
  const validTarget = target && current?.repository === target.repository && (!current.error || current.stale)
    && !data?.error ? target : undefined;
  const pull = validTarget && (current?.pulls.find((item) => item.number === validTarget.number)
    ?? current?.recentPulls?.find((item) => item.number === validTarget.number));
  const detail = validTarget && (pull || validTarget.notificationTitle !== undefined)
    ? { ...validTarget, pull, error: current?.error } : undefined;
  const hasDetail = detail !== undefined;
  useEffect(() => {
    if (target && !hasDetail) setTarget(undefined);
  }, [target, hasDetail]);

  const notifications = (data?.notifications ?? []).flatMap((item) => {
    const eligible = item.projects.filter((candidate) => projects.some((project) => project.id === candidate.id));
    return eligible.length ? [{ ...item, projects: eligible }] : [];
  });
  const unread = notifications.filter(({ event }) => !event.read).length;
  const visibleNotifications = notifications.filter((item) =>
    projectId === allProjects || item.projects.some((project) => project.id === projectId));
  async function updateNotifications(items: Notification[], action: NotificationAction) {
    const account = data?.account;
    if (!account || updatingNotifications || !items.length) return false;
    const eventsByRepository = new Map<string, Set<string>>();
    for (const { repository, event } of items) {
      const events = eventsByRepository.get(repository) ?? new Set<string>();
      events.add(event.key);
      eventsByRepository.set(repository, events);
    }

    setUpdatingNotifications(true);
    try {
      const scope = {
        account,
        eventsByRepository: Object.fromEntries(
          Array.from(eventsByRepository, ([repository, events]) => [repository, [...events]]),
        ),
      };
      const read = action === 'read';
      if (action === 'delete') await invoke('pull_requests_dismiss', scope);
      else await invoke('pull_requests_set_read', { ...scope, read });
      if (useUiStore.getState().githubAccount !== githubAccount) return false;
      await client.cancelQueries({ queryKey: accountQueryKey, exact: true });
      client.setQueryData<Snapshot>(accountQueryKey, (snapshot) => {
        if (!snapshot || snapshot.account !== account) return snapshot;
        return {
          ...snapshot,
          notifications: snapshot.notifications.flatMap((notification) => {
            if (!eventsByRepository.get(notification.repository)?.has(notification.event.key)) return [notification];
            return action === 'delete' ? [] : [{ ...notification, event: { ...notification.event, read } }];
          }),
        };
      });
      if (action === 'delete') {
        setChoice((current) => current && eventsByRepository.get(current.repository)?.has(current.event.key) ? undefined : current);
      }
      return true;
    } catch (error) {
      const message = action === 'delete' ? 'delete notifications' : `mark notifications as ${action}`;
      toast(`Could not ${message}. Try again. ${errMsg(error)}`, 'error');
      return false;
    } finally {
      setUpdatingNotifications(false);
    }
  }

  async function showNotification(item: Notification, destination?: string, fromToast = false) {
    if (!data?.account) return;
    const id = destination ?? item.projects.find((project) => project.id === projectId)?.id
      ?? (item.projects.length === 1 ? item.projects[0].id : undefined);
    setScreen('pull-requests');
    if (fromToast) setView(id ? 'overview' : 'notifications');
    if (!id) {
      setProjectFilter(allProjects);
      setTarget(undefined);
      setChoice(item);
      return;
    }
    setChoice(undefined);
    setProjectFilter(id);
    setTarget({ projectId: id, repository: item.repository, number: item.event.number, account: data.account, notificationTitle: item.event.title });
    await markNotificationRead(item);
  }

  async function markNotificationRead(item: Notification) {
    const account = data?.account;
    if (!account || item.event.read || useUiStore.getState().githubAccount !== githubAccount) return;
    try {
      await invoke('pull_requests_read', { account, repository: item.repository, eventKey: item.event.key });
      await client.cancelQueries({ queryKey: accountQueryKey, exact: true });
      client.setQueryData<Snapshot>(accountQueryKey, (snapshot) => {
        if (!snapshot || snapshot.account !== account) return snapshot;
        return {
          ...snapshot,
          notifications: snapshot.notifications.map((notification) =>
            notification.repository === item.repository && notification.event.key === item.event.key
              ? { ...notification, event: { ...notification.event, read: true } }
              : notification),
        };
      });
    } catch (error) {
      toast(errMsg(error), 'error');
    }
  }

  useEffect(() => {
    openNotification.current = (item, account) => {
      if (data?.account !== account) return;
      const latest = notifications.find((candidate) => candidate.repository === item.repository && candidate.event.key === item.event.key);
      if (latest) void showNotification(latest, undefined, true);
    };
  });
  useEffect(() => {
    if (!data) return;
    const last = previous.current;
    const keys = last?.account === data.account ? new Set(last?.keys) : new Set<string>();
    for (const item of data.notifications) {
      if (last && last.account === data.account && !keys.has(notificationKey(item)) && !item.event.read) {
        const name = item.projects.map((project) => project.name).join(', ');
        if (IS_MAC) {
          void api.notify(`Pull request · ${item.event.kind}`, `${item.repository} #${item.event.number} · ${item.event.title}`, false)
            .catch((error) => console.error('Could not send pull request notification', error));
        } else {
          toast(`${name} · #${item.event.number} ${item.event.title} · ${item.event.kind}`, 'info', {
            label: 'View',
            run: () => openNotification.current?.(item, data.account),
          }, <NotificationTypeBadge kind={item.event.kind} />);
        }
      }
      keys.add(notificationKey(item));
    }
    previous.current = { account: data.account, keys };
  }, [data]);

  return { projectQuery, projects, projectId, projectLists, view, unread, detail, choice, showNotification,
    openNotificationOnGitHub: async (item: Notification) => {
      if (await openOriginal(item.repository, item.event.number)) await markNotificationRead(item);
    },
    githubAccount, updatingNotifications, updateNotifications,
    worktreePullsByProject: data?.account && !data.error ? data.projects : undefined,
    selectView: (next: ContentView) => {
      setView(next);
      setTarget(undefined);
      setChoice(undefined);
    },
    openDetail: (id: string, repository: string, number: number) => {
      if (!data?.account) return;
      setTarget({ projectId: id, repository, number, account: data.account });
      setChoice(undefined);
    },
    closeDetail: () => setTarget(undefined),
    notifications: visibleNotifications,
    selectProject: (id: string) => {
      setProjectFilter(id);
      setTarget(undefined);
      setChoice(undefined);
    },
    error,
    stale,
    summaryUpdatedAt: query.dataUpdatedAt,
    loading: query.isFetching,
    refresh: () => {
      void projectQuery.refetch();
      void query.refetch();
    },
  };
}

type Tracker = ReturnType<typeof usePullRequests>;

const emptyPulls = {
  overview: 'No open pull requests to track.',
  authored: 'No open pull requests authored by you.',
  requested: 'No pull requests awaiting your review.',
};

const pullStates = ['Open', 'Merged', 'Closed'] as const;
type PullState = typeof pullStates[number];

function messageFor(error: string, stale?: boolean) {
  return stale ? `Showing last known data. ${error}` : error;
}

export function PullRequestsView({ tracker }: { tracker: Tracker }) {
  const { detail, projects, projectLists, projectId, notifications, choice, view } = tracker;
  const projectsById = new Map(projects.map((project) => [project.id, project]));
  const projectOptions = readProjectOrder([...projectsById.keys()]).map((id) => projectsById.get(id)!);
  const projectNames = new Set<string>();
  const duplicateNames = new Set<string>();
  for (const { name } of projects) {
    if (projectNames.has(name)) duplicateNames.add(name);
    projectNames.add(name);
  }
  const [notificationFilter, setNotificationFilter] = useState<NotificationFilter>('Unread');
  const [selection, setSelection] = useState<Set<string>>(new Set());
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const [projectStates, setProjectStates] = useState<Record<string, PullState>>({});
  const [closingDetail, setClosingDetail] = useState<Tracker['detail']>();
  const [detailWidth, setDetailWidth] = useState<number>();
  const [detailAreaWidth, setDetailAreaWidth] = useState(0);
  const toggleProject = (id: string) => setCollapsed((old) => {
    const next = new Set(old);
    if (!next.delete(id)) next.add(id);
    return next;
  });
  const filteredNotifications = notifications.filter(({ event }) =>
    notificationFilter === 'All' || event.read === (notificationFilter === 'Read'));
  const selectedNotifications = filteredNotifications.filter((item) => selection.has(notificationKey(item)));
  const allSelected = filteredNotifications.length > 0 && selectedNotifications.length === filteredNotifications.length;

  useEffect(() => {
    setSelection(new Set());
  }, [tracker.projectId, tracker.githubAccount, view]);

  async function updateSelection(action: NotificationAction) {
    if (await tracker.updateNotifications(selectedNotifications, action)) setSelection(new Set());
  }
  const scroll = useRef<HTMLDivElement>(null);
  const detailArea = useRef<HTMLDivElement>(null);
  const detailScroll = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const listTitle = useRef<HTMLHeadingElement>(null);
  const destination = useRef<HTMLButtonElement>(null);
  const detailTrigger = useRef<HTMLButtonElement | null>(null);
  const detailKey = detail && rowId(detail.projectId, detail.repository, detail.number);
  const displayedDetail = detail ?? closingDetail;
  const hasDisplayedDetail = Boolean(displayedDetail);
  const minDetailWidth = Math.min(480, detailAreaWidth);
  const defaultDetailWidth = detailAreaWidth < 768 ? detailAreaWidth : Math.min(768, Math.round(detailAreaWidth * 0.78));
  const visibleDetailWidth = Math.min(detailAreaWidth, Math.max(minDetailWidth, detailWidth ?? defaultDetailWidth));
  const desktop = isTauri();
  const canShowSnapshot = desktop && (!tracker.error || tracker.stale);
  const waiting = desktop && (tracker.projectQuery.isPending || (!tracker.error && projectLists.some(({ current }) => !current)));
  const loaded = !waiting && projectLists.some(({ current }) => current?.repository && (!current.error || current.stale));
  const showNotifications = canShowSnapshot && (waiting || loaded || notifications.length > 0)
    && projectLists.length > 0 && view === 'notifications';
  const counts = {
    overview: undefined,
    authored: loaded ? projectLists.reduce((total, { current }) => total + (current?.pulls.filter((pr) => pr.role === 'authored').length ?? 0), 0) : undefined,
    requested: loaded ? projectLists.reduce((total, { current }) => total + (current?.pulls.filter((pr) => pr.role === 'requested').length ?? 0), 0) : undefined,
    notifications: loaded ? notifications.filter(({ event }) => !event.read).length : undefined,
  };

  useLayoutEffect(() => {
    if (scroll.current) scroll.current.scrollTop = 0;
  }, [view, projectId]);

  useLayoutEffect(() => {
    const area = detailArea.current;
    if (!area) return;
    const measure = () => setDetailAreaWidth(area.clientWidth);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(area);
    return () => observer.disconnect();
  }, [hasDisplayedDetail]);

  useLayoutEffect(() => {
    if (!detailKey) return;
    setClosingDetail(undefined);
    if (detailScroll.current) detailScroll.current.scrollTop = 0;
    title.current?.focus({ preventScroll: true });
  }, [detailKey]);

  useLayoutEffect(() => {
    if (choice) destination.current?.focus();
  }, [choice]);

  return (
    <section aria-labelledby="pull-requests-title" className="flex min-h-0 min-w-0 flex-1 flex-col">
      <Tabs value={view} orientation="vertical" onValueChange={(value) => tracker.selectView(value as ContentView)}
        className="grid min-h-0 min-w-0 flex-1 grid-cols-[auto_minmax(0,1fr)] grid-rows-[auto_minmax(0,1fr)]">
        <header className="col-span-full flex min-h-14 items-center border-b border-border bg-surface">
          <div className="w-full px-4">
            <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 py-2">
              <h1 id="pull-requests-title" className="flex items-center gap-2 text-sm font-semibold">
                <GitPullRequest aria-hidden="true" className="size-4 shrink-0 text-git-rename-fg" />
                Pull Requests
              </h1>
              <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
                {projectOptions.length > 0 && (
                  <Select value={projectId} onValueChange={tracker.selectProject}>
                    <SelectTrigger aria-label="Filter by project" className="min-w-0 max-w-full sm:w-52">
                      <span className="truncate"><SelectValue>{projectsById.get(projectId)?.name ?? 'All projects'}</SelectValue></span>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        <SelectItem value={allProjects}>All projects</SelectItem>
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
                <Button variant="outline" size="sm" disabled={tracker.loading || !desktop} onClick={tracker.refresh}>
                  <RefreshCw aria-hidden="true" data-icon="inline-start" className={tracker.loading ? 'motion-safe:animate-spin' : undefined} />
                  {tracker.loading ? 'Refreshing…' : 'Refresh'}
                </Button>
              </div>
            </div>
          </div>
        </header>

        <aside aria-label="Pull request navigation" className="col-start-1 row-start-2 min-h-0 w-14 overflow-y-auto border-r border-border bg-surface px-1 py-3 xl:w-52 xl:px-2">
          <TabsList aria-label="Pull request views" className="flex h-auto w-full flex-col items-stretch gap-1 bg-transparent p-0">
            {views.map(({ key, label, countVariant, Icon }) => (
              <TabsTrigger key={key} value={key} title={label}
                className="h-auto min-h-9 flex-col justify-center gap-0.5 px-1 py-1.5 text-left hover:bg-accent focus-visible:ring-inset aria-selected:bg-accent xl:flex-row xl:justify-start xl:gap-2 xl:px-2">
                <Icon aria-hidden="true" className="shrink-0" />
                <span className="sr-only xl:not-sr-only xl:flex-1">{label}</span>
                {counts[key] !== undefined && (
                  <Badge variant={counts[key] ? countVariant : 'muted'} className="h-auto rounded-full px-1 tabular-nums">{counts[key]}</Badge>
                )}
              </TabsTrigger>
            ))}
          </TabsList>
        </aside>

        <TabsContent ref={scroll} value={view} className="col-start-2 row-start-2 grid min-h-0 min-w-0 grid-cols-[minmax(0,69rem)] content-start justify-center overflow-x-hidden overflow-y-auto px-4 py-6 sm:px-6 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
          {tracker.error && (
            <Alert variant={tracker.stale ? 'default' : 'destructive'} className="mb-4">
              <AlertDescription>{messageFor(tracker.error, tracker.stale)}</AlertDescription>
            </Alert>
          )}
            <div className="flex min-w-0 flex-col gap-4">
              <h2 ref={listTitle} tabIndex={-1} className="sr-only">{views.find(({ key }) => key === view)?.label} list</h2>
              {tracker.projectQuery.isError && (
                <Alert variant="destructive">
                  <AlertDescription className="flex flex-wrap items-center gap-2">
                    Could not load projects.
                    <Button variant="outline" size="xs" onClick={() => void tracker.projectQuery.refetch()}>Retry</Button>
                  </AlertDescription>
                </Alert>
              )}
              {desktop && tracker.projectQuery.isPending && <p role="status" className="text-sm text-muted-foreground">Loading projects…</p>}
              {!tracker.projectQuery.isPending && !tracker.projectQuery.isError && projectLists.length === 0 && (
                <Empty><EmptyMedia><GitPullRequest /></EmptyMedia><EmptyDescription>Add a project with a GitHub origin to see its pull requests.</EmptyDescription></Empty>
              )}
              {!desktop && (
                <Empty><EmptyMedia><GitPullRequest /></EmptyMedia><EmptyDescription>Pull requests are available in the desktop app.</EmptyDescription></Empty>
              )}
              {canShowSnapshot && view !== 'notifications' && projectLists.length > 0 && (
                <div className="flex min-w-0 flex-col">
                  {projectLists.map(({ id, name, current }) => {
                    const repository = current?.repository;
                    const expanded = !collapsed.has(id);
                    const headingId = `pull-project-name-${id}`;
                    const panelId = `pull-project-list-${id}`;
                    const filterKey = `${view}:${id}`;
                    const state = view === 'requested' ? 'Open' : projectStates[filterKey] ?? 'Open';
                    const source = state === 'Open' ? current?.pulls : current?.recentPulls;
                    const pulls = source?.filter((pr) => (view === 'overview' || pr.role === view)
                      && (state === 'Open' || pr.state?.toLowerCase() === state.toLowerCase())) ?? [];
                    const available = repository && current && (!current.error || current.stale);
                    return (
                      <section key={id} aria-labelledby={headingId} className={cn('min-w-0', expanded && 'mb-4 last:mb-0')}>
                        <h3>
                          <button type="button" aria-expanded={expanded} aria-controls={panelId} aria-labelledby={headingId}
                            onClick={() => toggleProject(id)}
                            className={cn('group flex w-full min-w-0 cursor-pointer items-center gap-3 px-3 text-left text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
                              expanded ? 'py-2' : 'h-8')}>
                            <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground motion-safe:transition-transform group-aria-expanded:rotate-90" />
                            <span id={headingId} title={name} className="truncate text-sm font-semibold">{repository ?? name}</span>
                          </button>
                        </h3>
                        <div id={panelId} hidden={!expanded} className="overflow-hidden rounded-lg border border-border bg-card">
                          {expanded && <>
                            {current?.error && (
                              <Alert variant={current.stale ? 'default' : 'destructive'} className="m-3">
                                <AlertDescription>{messageFor(current.error, current.stale)}</AlertDescription>
                              </Alert>
                            )}
                            {!current && <p role="status" className="px-3 py-3 text-sm text-muted-foreground">Loading pull requests…</p>}
                            {available && view !== 'requested' && (
                              <div role="group" aria-label={`PR status for ${repository}`} className="flex flex-wrap gap-1 border-b border-border bg-surface px-3 py-1.5">
                                {pullStates.map((option) => (
                                  <Button key={option} size="xs" variant={state === option ? 'secondary' : 'ghost'} aria-pressed={state === option}
                                    onClick={() => setProjectStates((previous) => ({ ...previous, [filterKey]: option }))}>
                                    {option}
                                  </Button>
                                ))}
                              </div>
                            )}
                            {available && (pulls.length === 0 ? (
                              <p className="px-3 py-3 text-sm text-muted-foreground">
                                {state === 'Open' ? emptyPulls[view] : `No recently ${state.toLowerCase()} pull requests.`}
                              </p>
                            ) : (
                              <table aria-labelledby={headingId} className="w-full table-fixed">
                                <tbody className="divide-y divide-border">
                                  {pulls.map((pr) => {
                                    const idForRow = rowId(id, repository, pr.number);
                                    const [{ icon: StateIcon, value: state }, ...progress] = pullRequestProgress(pr);
                                    return (
                                      <tr key={pr.number} className="hover:bg-muted">
                                        <td className="p-0">
                                          <button type="button" id={idForRow} aria-haspopup="dialog" data-pr-detail-trigger
                                            className="flex w-full min-w-0 cursor-pointer items-start gap-2 px-3 py-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                                            onClick={(event) => {
                                              detailTrigger.current = event.currentTarget;
                                              tracker.openDetail(id, repository, pr.number);
                                            }}>
                                            <StateIcon aria-hidden="true" className={cn('mt-0.5 size-4 shrink-0', state === 'Open' ? 'text-diff-add-fg' : 'text-muted-foreground')} />
                                            <span className="flex min-w-0 flex-1 flex-col gap-1">
                                              <span className="line-clamp-2 wrap-anywhere text-sm font-semibold">{pr.title}</span>
                                              <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                                                <span className="font-mono">#{pr.number}</span>
                                                <span className="sr-only">{state}</span>
                                                <PullRequestAuthor author={pr.author} />
                                                <PullRequestUpdated updatedAt={pr.updatedAt} />
                                                {progress.map(({ label, ...status }) => {
                                                  if (status.value === 'No update reported') return null;
                                                  const text = label === 'CI' || status.value === 'Unknown' ? `${label} ${status.value.toLowerCase()}` : status.value;
                                                  return <PullRequestStatusChip key={label} {...status} value={text} />;
                                                })}
                                              </span>
                                            </span>
                                          </button>
                                        </td>
                                        <td className="w-10 p-0">
                                          <CopyGitHubLinkButton url={`https://github.com/${repository}/pull/${pr.number}`} label={`${repository} #${pr.number}`} />
                                        </td>
                                      </tr>
                                    );
                                  })}
                                </tbody>
                              </table>
                            ))}
                          </>}
                        </div>
                      </section>
                    );
                  })}
                </div>
              )}
              {canShowSnapshot && view === 'notifications' && projectLists.map(({ id, name, current }) => current?.error && (
                <Alert key={id} variant={current?.stale ? 'default' : 'destructive'}>
                  <AlertDescription>{name} · {messageFor(current.error, current.stale)}</AlertDescription>
                </Alert>
              ))}
              {showNotifications && (
                <section aria-labelledby="pull-request-inbox-title" className="flex min-w-0 flex-col gap-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2">
                    <h3 id="pull-request-inbox-title" className="flex items-center gap-2 text-sm font-semibold">
                      <Inbox aria-hidden="true" className="size-4 text-muted-foreground" />
                      Inbox
                    </h3>
                    <div role="group" aria-label="Filter notifications" className="flex gap-1 rounded-md bg-muted p-1">
                      {(['Unread', 'Read', 'All'] as const).map((filter) => (
                        <Button key={filter} variant={notificationFilter === filter ? 'outline' : 'ghost'} size="xs"
                          aria-pressed={notificationFilter === filter}
                          disabled={tracker.updatingNotifications}
                          onClick={() => {
                            if (filter === notificationFilter) return;
                            setNotificationFilter(filter);
                            setSelection(new Set());
                          }}>
                          {filter}
                        </Button>
                      ))}
                    </div>
                  </div>
                  {choice && (
                    <div role="group" aria-label="Choose a project" className="flex flex-wrap items-center gap-2 rounded-md border border-border px-3 py-2">
                      <span className="text-xs text-muted-foreground">{choice.event.title}</span>
                      {choice.projects.map((project, i) => (
                        <Button key={project.id} ref={i === 0 ? destination : undefined} variant="outline" size="xs"
                          onClick={() => void tracker.showNotification(choice, project.id)}>
                          {project.name}
                        </Button>
                      ))}
                    </div>
                  )}
                  {filteredNotifications.length > 0 && (
                    <div className="flex flex-wrap items-center justify-between gap-2 px-3">
                      <label className="flex min-h-7 cursor-pointer items-center gap-2 text-xs text-muted-foreground">
                        <input type="checkbox" className={inboxCheckboxClass}
                          aria-label="Select all visible notifications"
                          checked={allSelected}
                          disabled={tracker.updatingNotifications}
                          ref={(input) => { if (input) input.indeterminate = selectedNotifications.length > 0 && !allSelected; }}
                          onChange={(event) => setSelection(new Set(event.target.checked ? filteredNotifications.map(notificationKey) : []))} />
                        {selectedNotifications.length > 0 ? `${selectedNotifications.length} selected` : 'Select all'}
                      </label>
                      {selectedNotifications.length > 0 && (
                        <div role="group" aria-label="Selected notification actions" className="flex flex-wrap gap-1">
                          <Button variant="ghost" size="xs" disabled={tracker.updatingNotifications || selectedNotifications.every(({ event }) => event.read)}
                            onClick={() => void updateSelection('read')}>Mark as read</Button>
                          <Button variant="ghost" size="xs" disabled={tracker.updatingNotifications || selectedNotifications.every(({ event }) => !event.read)}
                            onClick={() => void updateSelection('unread')}>Mark as unread</Button>
                          <Button variant="ghost" size="xs" className="text-destructive" disabled={tracker.updatingNotifications}
                            onClick={() => void updateSelection('delete')}>Delete</Button>
                        </div>
                      )}
                    </div>
                  )}
                  {filteredNotifications.length === 0 && (
                    <Empty>
                      <EmptyMedia><Inbox /></EmptyMedia>
                      <EmptyDescription>{waiting ? 'Loading notifications…' : notificationFilter === 'All' ? 'No PR notifications.' : `No ${notificationFilter.toLowerCase()} PR notifications.`}</EmptyDescription>
                    </Empty>
                  )}
                  {filteredNotifications.length > 0 && (
                    <ul className="@container min-w-0 divide-y divide-border overflow-hidden rounded-lg border bg-card">
                      {filteredNotifications.map((item) => {
                        const { event, repository } = item;
                        const { variant, Icon } = getNotificationType(event.kind);
                        const key = notificationKey(item);

                        return (
                          <li key={key} className={`group ${event.read ? '' : 'bg-primary/5'}`}>
                            <div className="flex min-w-0 items-center gap-2 px-3 py-2 @max-[22rem]:grid @max-[22rem]:grid-cols-[auto_minmax(0,1fr)] @max-[22rem]:items-start">
                              <input type="checkbox" className={inboxCheckboxClass}
                                aria-label={`Select ${event.title} · ${repository}#${event.number}`}
                                checked={selection.has(key)}
                                disabled={tracker.updatingNotifications}
                                onChange={(input) => {
                                  const checked = input.target.checked;
                                  setSelection((current) => {
                                    const next = new Set(current);
                                    if (checked) next.add(key);
                                    else next.delete(key);
                                    return next;
                                  });
                                }} />
                              <div className="flex min-w-0 flex-1 flex-col items-start gap-1 @[42rem]:flex-row @[42rem]:items-center @[42rem]:gap-3">
                                <button type="button"
                                  aria-label={`${event.title} · #${event.number} · Open on GitHub${event.read ? '' : ' (Unread)'}`}
                                  className={`min-h-6 min-w-0 max-w-full cursor-pointer truncate rounded-sm text-left text-sm hover:text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring @max-[22rem]:line-clamp-2 @max-[22rem]:wrap-anywhere @max-[22rem]:whitespace-normal @[42rem]:flex-1 ${event.read ? 'font-normal' : 'font-semibold'}`}
                                  title={event.title}
                                  onClick={() => void tracker.openNotificationOnGitHub(item)}>
                                  {event.title}
                                </button>
                                <div className="flex max-w-full flex-wrap items-center gap-x-2 gap-y-1 @[42rem]:max-w-[45%] @[42rem]:flex-nowrap">
                                  <span className="min-w-0 truncate font-mono text-xs text-muted-foreground" title={`${repository}#${event.number}`}>
                                    {repository}#{event.number}
                                  </span>
                                  <Badge variant={variant} className="h-auto min-h-5 max-w-full whitespace-normal">
                                    <Icon aria-hidden="true" />{event.kind}
                                  </Badge>
                                  {event.at && (
                                    <span className="text-xs text-muted-foreground @[42rem]:hidden"><NotificationTime at={event.at} /></span>
                                  )}
                                </div>
                                {!event.read && <span className="sr-only">Unread</span>}
                              </div>
                              <div className="grid shrink-0 items-center @max-[22rem]:col-start-2 @max-[22rem]:justify-self-end @[42rem]:w-28">
                                {event.at && (
                                  <span className="col-start-1 row-start-1 hidden text-right text-xs tabular-nums text-muted-foreground group-hover:invisible group-focus-within:invisible @[42rem]:block">
                                    <NotificationTime at={event.at} />
                                  </span>
                                )}
                                <div role="group" aria-label="Notification actions"
                                  className="pointer-events-none col-start-1 row-start-1 flex items-center justify-end gap-0.5 opacity-0 group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100 @max-[22rem]:pointer-events-auto @max-[22rem]:opacity-100">
                                  <Button variant="ghost" size="icon-sm" disabled={tracker.updatingNotifications}
                                    aria-label={`${event.read ? 'Mark as unread' : 'Mark as read'}: ${event.title}`} title={event.read ? 'Mark as unread' : 'Mark as read'}
                                    onClick={() => void tracker.updateNotifications([item], event.read ? 'unread' : 'read')}>
                                    {event.read ? <Mail /> : <MailOpen />}
                                  </Button>
                                  <Button variant="ghost" size="icon-sm" className="text-destructive" disabled={tracker.updatingNotifications}
                                    aria-label={`Delete: ${event.title}`} title="Delete"
                                    onClick={() => void tracker.updateNotifications([item], 'delete')}>
                                    <Trash2 />
                                  </Button>
                                </div>
                              </div>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </section>
              )}
            </div>
        </TabsContent>

        {displayedDetail && (
          <div ref={detailArea} className="pointer-events-none relative col-start-2 row-start-2 min-h-0 overflow-hidden">
            <Dialog modal={false} open={!!detail} onOpenChange={(open) => {
              if (open || !detail) return;
              setClosingDetail(detail);
              tracker.closeDetail();
            }}>
              <DialogPanel aria-describedby={undefined}
                ref={(panel) => { if (panel) panel.inert = !detail; }}
                className="pointer-events-auto absolute inset-y-0 right-0 flex w-full flex-col border-l border-border bg-background shadow-xl outline-none data-[state=closed]:pointer-events-none motion-safe:data-[state=open]:animate-[pr-detail-enter_220ms_ease-out_both] motion-safe:data-[state=closed]:animate-[pr-detail-exit_160ms_ease-in_both]"
                style={{ width: visibleDetailWidth || undefined }}
                onFocusOutside={(event) => event.preventDefault()}
                onPointerDownOutside={(event) => {
                  if (event.target instanceof Element && event.target.closest('[data-pr-detail-trigger]')) event.preventDefault();
                }}
                onOpenAutoFocus={(event) => {
                  event.preventDefault();
                  title.current?.focus({ preventScroll: true });
                }}
                onCloseAutoFocus={(event) => {
                  event.preventDefault();
                  setClosingDetail(undefined);
                  if (title.current?.isConnected) return;
                  const trigger = detailTrigger.current;
                  detailTrigger.current = null;
                  if (document.activeElement !== document.body) return;
                  (trigger?.isConnected ? trigger : listTitle.current)?.focus({ preventScroll: true });
                }}>
                {detail && minDetailWidth < detailAreaWidth && (
                  <ResizeHandle side="right" label="Resize pull request details"
                    value={visibleDetailWidth} min={minDetailWidth} max={detailAreaWidth}
                    onChange={setDetailWidth} onReset={() => setDetailWidth(undefined)} />
                )}
                <div className="shrink-0 border-b border-border bg-surface px-3 py-2">
                  <DialogTitle className="sr-only">Pull request details</DialogTitle>
                  <DialogClose asChild>
                    <Button variant="ghost" size="sm">
                      <ArrowLeft aria-hidden="true" data-icon="inline-start" />
                      Back to list
                    </Button>
                  </DialogClose>
                </div>
                <div ref={detailScroll} className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 sm:p-6">
                  {displayedDetail.error && (
                    <Alert className="mb-4"><AlertDescription>{messageFor(displayedDetail.error, true)}</AlertDescription></Alert>
                  )}
                  <PullRequestDetails
                    key={rowId(displayedDetail.projectId, displayedDetail.repository, displayedDetail.number) + ':' + displayedDetail.account}
                    ref={title}
                    projectId={displayedDetail.projectId}
                    account={displayedDetail.account}
                    summaryUpdatedAt={tracker.summaryUpdatedAt}
                    pull={displayedDetail.pull}
                    number={displayedDetail.number}
                    notificationTitle={displayedDetail.notificationTitle}
                    repository={displayedDetail.repository}
                    onOpen={() => void openOriginal(displayedDetail.repository, displayedDetail.number)}
                  />
                </div>
              </DialogPanel>
            </Dialog>
          </div>
        )}
      </Tabs>
    </section>
  );
}
