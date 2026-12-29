import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import * as composer from '@/components/composer/Composer';
import { AppShell } from '@/components/layout/AppShell';
import { Toaster } from '@/components/ui/toast';
import { TooltipProvider } from '@/components/ui/tooltip';
import { qk } from '@/lib/queries';
import type { PullRequestUpdate } from '@/lib/api';
import { newSessionChats, useUiStore } from '@/stores/useUiStore';
import { testSession } from './testSession';

const native = vi.hoisted(() => ({ invoke: vi.fn(), mac: false }));
const saved = vi.hoisted(() => ({ projects: [
  { id: 'a', name: 'Project A', path: '/a' }, { id: 'b', name: 'Project B', path: '/b', closed: true }, { id: 'c', name: 'Local Folder', path: '/c' },
] }));
vi.mock('@/lib/platform', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/platform')>(),
  get IS_MAC() { return native.mac; },
}));
vi.mock('@tauri-apps/api/core', () => ({
  isTauri: () => true,
  invoke: native.invoke,
  Channel: class {
    constructor(public onmessage: (body: string) => void) {}
  },
}));
vi.mock('@tauri-apps/api/event', () => ({ listen: async () => () => {} }));
vi.mock('@tauri-apps/api/window', () => ({ getCurrentWindow: () => ({ onCloseRequested: async () => () => {}, setBadgeCount: async () => {} }) }));
vi.mock('@/components/layout/Sidebar', () => ({ Sidebar: () => <nav aria-label="Project sidebar" /> }));
vi.mock('@/components/session/SessionPane', () => ({ SessionPane: () => <section aria-label="Session on view" /> }));
vi.mock('@/components/panels/RightPanel', () => ({ RightPanel: () => <aside aria-label="Right panel" /> }));
vi.mock('@/components/settings/ProjectSkillsSection', () => ({ ProjectSkillsSection: ({ projectId }: { projectId: string }) => <p>Project skill configuration: {projectId}</p> }));
vi.mock('@/components/layout/ZoomIndicator', () => ({ ZoomIndicator: () => null }));
vi.mock('@/lib/zoomShortcuts', () => ({ useZoomEffect: () => {} }));
vi.mock('@/lib/queries', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/queries')>(),
  useAppInfo: () => ({ data: { hc_connected: true, node_path: '/bin/node' } }),
  useSavedProjects: () => ({ data: saved.projects, isSuccess: true }),
  useGitHubProjects: () => ({ data: [
    { id: 'a', name: 'Project A', repository: 'me/a' }, { id: 'b', name: 'Project B', repository: 'me/b', closed: true },
  ], isSuccess: true, refetch: async () => {} }),
}));

beforeAll(() => {
  Element.prototype.scrollIntoView ??= () => {};
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  native.invoke.mockReset();
  native.mac = false;
  localStorage.removeItem('herdsman-pull-request-inbox-unread');
  composer.useDrafts.setState(new Map(), true);
});

function chooseView(label: RegExp) {
  const tab = screen.getByRole('tab', { name: label });
  fireEvent.mouseDown(tab, { button: 0, ctrlKey: false });
  expect(tab.getAttribute('aria-selected')).toBe('true');
}

async function filterByProject(name: string) {
  fireEvent.keyDown(screen.getByRole('combobox', { name: 'Filter by project' }), { key: 'ArrowDown' });
  fireEvent.click(await screen.findByRole('option', { name }));
}

/** A pull request in the notifications of GitHub. */
function update(threadId: string, number: number, title: string, more: Partial<PullRequestUpdate> = {}): PullRequestUpdate {
  return {
    threadId, number, title, account: 'developer', repository: 'me/a', reason: 'comment', unread: true, updatedAt: '2026-12-05T02:00:00Z',
    actor: { login: 'reviewer' }, actedAt: '2026-12-05T02:00:00Z', commentId: 7, lastReadAt: null, state: 'OPEN', isDraft: false, ...more,
  };
}

it('lists a pull request once in the Inbox and keeps its read state in every view', async () => {
  const pull = { isDraft: false, reviewDecision: null, ci: null, mergeStateStatus: 'CLEAN', baseRefName: 'main', role: 'authored' };
  const inbox = [
    update('11', 4, 'Own change', { reason: 'changes_requested' }),
    update('12', 5, 'Merged change', { reason: 'approved', unread: false, state: 'MERGED' }),
    update('13', 6, 'Change in B', { repository: 'me/b', account: 'work', reason: 'review_requested' }),
    update('14', 7, 'Unknown state', { repository: 'me/b', account: 'work', reason: 'mention', state: null, actor: null }),
    update('15', 8, 'Of another project', { repository: 'me/other' }),
  ];
  native.invoke.mockImplementation(async (command) => command === 'pull_requests_refresh' ? {
    projects: {
      a: { account: 'developer', repository: 'me/a', pulls: [{ ...pull, number: 4, title: 'Own change' }] },
      b: { account: 'work', repository: 'me/b', pulls: [] },
    },
  } : command === 'pull_request_inbox' ? structuredClone(inbox) : undefined);
  renderDetailsShell();
  const own = () => screen.getByRole('button', { name: /^Own change/ }).closest('li')!;
  await waitFor(() => expect(within(own()).getByRole('img', { name: 'Unread' })).toBeTruthy());
  chooseView(/^Inbox.*3/);
  const titles = () => screen.getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent);
  expect(titles()).toEqual(['Own change', 'Change in B', 'Unknown state']);
  expect(own().textContent).toContain('Changes requestedreviewer');
  expect(within(own()).getByText('Changes requested').classList.contains('bg-attention/20')).toBe(true);
  expect(screen.getByRole('img', { name: 'State not known' })).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: 'Reviewed' }));
  expect(titles()).toEqual(['Own change']);
  fireEvent.click(screen.getByRole('button', { name: 'All' }));
  expect(titles()).toEqual(['Own change', 'Merged change']);
  expect(screen.getByRole('img', { name: 'Merged' })).toBeTruthy();
  // What was read is grey, whatever it was.
  expect(screen.getByText('Approved').classList.contains('bg-secondary')).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Any activity' }));
  fireEvent.click(screen.getByRole('button', { name: 'Unread' }));
  fireEvent.change(screen.getByRole('searchbox', { name: 'Search pull requests' }), { target: { value: 'me/b' } });
  expect(titles()).toEqual(['Change in B', 'Unknown state']);
  fireEvent.change(screen.getByRole('searchbox', { name: 'Search pull requests' }), { target: { value: '' } });

  // Each account reads its own notifications.
  fireEvent.click(screen.getByRole('checkbox', { name: 'Select me/a #4' }));
  fireEvent.click(screen.getByRole('checkbox', { name: 'Select all pull requests in me/b' }));
  const actions = within(screen.getByRole('group', { name: 'Selected pull request actions' }));
  expect(actions.getByText('3 selected')).toBeTruthy();
  fireEvent.click(actions.getByRole('button', { name: 'Mark as read' }));
  await screen.findByText('No pull requests match your filters.');
  await waitFor(() => expect(native.invoke.mock.calls.filter(([command]) => command === 'issue_mention_mark_read').map(([, args]) => args)).toEqual([
    { account: 'developer', threadId: '11' }, { account: 'work', threadId: '13' }, { account: 'work', threadId: '14' },
  ]));
  expect(screen.queryByRole('group', { name: 'Selected pull request actions' })).toBeNull();

  // GitHub cannot take that back, so the mark stays in the app.
  chooseView(/^Overview/);
  expect(within(own()).queryByRole('img', { name: 'Unread' })).toBeNull();
  fireEvent.click(within(own()).getByRole('button', { name: 'Mark me/a #4 as unread' }));
  expect(within(own()).getByRole('img', { name: 'Unread' })).toBeTruthy();
  expect(localStorage.getItem('herdsman-pull-request-inbox-unread')).toBe('["me/a#4"]');
  expect(screen.getByRole('tab', { name: /^Inbox.*1/ })).toBeTruthy();
});

it('shows the icon of a project on its card, also when the project is closed', async () => {
  Object.assign(URL, { createObjectURL: () => 'blob:logo-of-b' });
  native.invoke.mockImplementation(async (command, args) => {
    // Only the open projects have a tab.
    if (command === 'project_list') return [{ id: 'a', name: 'Project A', path: '/a', sort: 1 }];
    if (command === 'project_icon') return args.projectId === 'b' ? new Uint8Array([137, 80, 78, 71]).buffer : new ArrayBuffer(0);
    if (command === 'pull_requests_refresh') return detailFixture();
    if (command === 'pull_request_inbox') return [update('1', 4, 'News in A'), update('2', 4, 'News in B', { repository: 'me/b' })];
  });
  renderDetailsShell();
  // By its project here, and by its repository in the Inbox.
  for (const view of [/^Overview/, /^Inbox/]) {
    chooseView(view);
    const card = await screen.findByRole('region', { name: /^me\/b/ });
    await waitFor(() => expect(card.querySelector('img')?.getAttribute('src')).toBe('blob:logo-of-b'));
    expect(within(screen.getByRole('region', { name: /^me\/a/ })).getByText('P')).toBeTruthy();
  }
});

it('says why the Inbox cannot be read', async () => {
  native.invoke.mockImplementation(async (command) => {
    if (command === 'pull_requests_refresh') return detailFixture();
    if (command === 'pull_request_inbox') throw { code: 'access', message: 'GitHub access is unavailable.' };
  });
  renderDetailsShell();
  await screen.findByRole('button', { name: /^Change in A/ });
  expect(screen.queryByText('GitHub access is unavailable.')).toBeNull();
  chooseView(/^Inbox/);
  expect(await screen.findByText('GitHub access is unavailable.')).toBeTruthy();
  expect(screen.queryByText(/No news/)).toBeNull();
});

it('opens a separate PR screen and filters content without changing what is on view', async () => {
  useUiStore.getState().setScreen('projects');
  useUiStore.getState().showSession('a', 'session-a');
  const pr = { number: 4, isDraft: false, reviewDecision: null, ci: 'FAILURE', mergeStateStatus: 'BEHIND', baseRefName: 'main', headRefName: 'feature/work', updatedAt: '2026-11-25T09:30:00Z' };
  native.invoke.mockImplementation(async (command) => command === 'project_list' ? [{ id: 'a', name: 'Project A', path: '/a', sort: 1 }] : command === 'pull_requests_refresh' ? {
    projects: {
      a: { account: 'developer', repository: 'me/a', pulls: [{ ...pr, role: 'authored', title: 'Own change' }] },
      b: { account: 'developer', repository: 'me/b', pulls: [
        { ...pr, role: 'requested', title: 'Requested change' },
        { ...pr, number: 5, role: '', title: 'Contributor change',
          author: { login: 'contributor', avatarUrl: 'https://avatars.githubusercontent.com/u/2' } },
      ] },
    },
  } : command === 'pull_request_inbox' ? [
    update('1', 4, 'Requested change', { repository: 'me/b', reason: 'review_requested' }), update('2', 4, 'Own change'),
  ] : undefined);
  render(<QueryClientProvider client={new QueryClient()}><TooltipProvider><AppShell /></TooltipProvider></QueryClientProvider>);

  const icon = await screen.findByRole('button', { name: 'Pull Requests, 2 unread' });
  const projects = screen.getByRole('button', { name: 'Projects', current: 'page' });
  expect(screen.getByRole('navigation', { name: 'Views' }).querySelector('button')).toBe(projects);
  const collapse = screen.getByRole('button', { name: 'Collapse navigation' });
  expect(collapse.getAttribute('aria-expanded')).toBe('true');
  expect(projects.textContent).toBe('Projects');
  expect(icon.textContent).toBe('Pull Requests2');
  expect(screen.getByRole('navigation', { name: 'Project sidebar' })).toBeTruthy();
  fireEvent.click(icon);
  expect(icon.getAttribute('aria-current')).toBe('page');
  expect(screen.queryByRole('navigation', { name: 'Project sidebar' })).toBeNull();
  expect(screen.queryByRole('navigation', { name: 'Select project' })).toBeNull();
  expect(icon.textContent).toBe('Pull Requests2');
  fireEvent.click(collapse);
  expect(icon.textContent).toBe('');
  expect(icon.querySelector('[data-slot="unread-dot"]')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Expand navigation' }).getAttribute('aria-expanded')).toBe('false');
  expect(screen.queryByRole('region', { name: 'Session on view' })).toBeNull();
  expect(screen.queryByRole('complementary', { name: 'Right panel' })).toBeNull();
  const picker = screen.getByRole('combobox', { name: 'Filter by project' });
  expect(picker.textContent).toBe('All projects');
  expect(screen.getByRole('tab', { name: /^Authored by Me/, selected: true })).toBeTruthy();
  expect(screen.queryByRole('button', { name: /^Contributor change/ })).toBeNull();
  chooseView(/^Overview/);
  expect(screen.getByRole('button', { name: 'me/a1', expanded: true })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'me/b2', expanded: true })).toBeTruthy();
  const ownRow = within(screen.getByRole('list', { name: 'Pull requests in me/a' })).getByRole('button', { name: /^Own change/ });
  expect(within(ownRow.closest('li')!).getByText('CI failed')).toBeTruthy();
  expect(ownRow.closest('li')!.querySelector('time')?.dateTime).toBe('2026-11-25T09:30:00Z');
  const prPanel = screen.getByRole('tabpanel', { name: 'Overview' });
  prPanel.scrollTop = 180;
  fireEvent.click(ownRow);
  const detailPanel = screen.getByRole('dialog', { name: 'Pull request details' });
  expect(within(detailPanel).getByRole('article', { name: 'Own change' })).toBeTruthy();
  expect(prPanel.scrollTop).toBe(180);
  expect(prPanel.contains(ownRow)).toBe(true);
  const back = within(detailPanel).getByRole('button', { name: 'Back to list' });
  expect(prPanel.contains(back)).toBe(false);
  back.focus();
  expect(document.activeElement).toBe(back);
  fireEvent.click(back);
  expect(screen.queryByRole('button', { name: 'Back to list' })).toBeNull();
  expect(prPanel.scrollTop).toBe(180);
  await waitFor(() => expect(document.activeElement).toBe(ownRow));
  const overview = within(prPanel);
  const toggleA = overview.getByRole('button', { name: 'me/a1', expanded: true });
  fireEvent.click(toggleA);
  expect(toggleA.getAttribute('aria-expanded')).toBe('false');
  expect(overview.queryByRole('list', { name: 'Pull requests in me/a' })).toBeNull();
  expect(within(overview.getByRole('list', { name: 'Pull requests in me/b' })).getByRole('button', { name: /^Requested change/ })).toBeTruthy();
  const contributorRow = overview.getByRole('button', { name: /^Contributor change/ });
  expect(within(contributorRow.closest('li')!).getByText('contributor')).toBeTruthy();
  expect(contributorRow.closest('li')!.querySelector('img')?.getAttribute('src')).toBe('https://avatars.githubusercontent.com/u/2');
  fireEvent.click(contributorRow);
  const article = screen.getByRole('article', { name: 'Contributor change' });
  expect(within(article).getByText('contributor')).toBeTruthy();
  fireEvent.keyDown(article, { key: 'Escape' });
  expect(screen.queryByRole('dialog', { name: 'Pull request details' })).toBeNull();
  await waitFor(() => expect(document.activeElement).toBe(contributorRow));
  fireEvent.click(contributorRow);
  expect(screen.getByRole('dialog', { name: 'Pull request details' })).toBeTruthy();
  await waitFor(() => {
    const outside = screen.getByRole('heading', { name: 'Pull Requests' });
    fireEvent.pointerDown(outside, { button: 0, pointerType: 'mouse' });
    fireEvent.click(outside);
    expect(screen.queryByRole('dialog', { name: 'Pull request details' })).toBeNull();
  });
  chooseView(/^Review Requested.*1/);
  expect(screen.getByRole('tab', { name: /^Authored by Me.*1/ })).toBeTruthy();
  expect(screen.queryByRole('button', { name: /^Own change/ })).toBeNull();
  expect(screen.queryByRole('button', { name: /^Contributor change/ })).toBeNull();
  expect(screen.getByRole('button', { name: /^Requested change/ })).toBeTruthy();
  chooseView(/^Overview/);
  const reopenedOverview = within(screen.getByRole('tabpanel', { name: 'Overview' }));
  fireEvent.click(reopenedOverview.getByRole('button', { name: 'me/a1', expanded: false }));
  expect(within(reopenedOverview.getByRole('list', { name: 'Pull requests in me/a' })).getByRole('button', { name: /^Own change/ })).toBeTruthy();
  // The own change was opened from the list, so it is read in the Inbox too.
  chooseView(/^Inbox.*1/);
  expect(icon.querySelector('[data-slot="unread-dot"]')).toBeTruthy();
  const requestedRow = screen.getByRole('button', { name: /^Requested change/ });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Open me/b #4 on GitHub' })); });
  expect(native.invoke).toHaveBeenCalledWith('pull_request_open', { repository: 'me/b', number: 4 });
  await screen.findByRole('button', { name: 'Pull Requests' });
  expect(requestedRow.isConnected).toBe(false);
  expect(icon.textContent).toBe('');

  fireEvent.click(screen.getByRole('button', { name: 'Read' }));
  expect(screen.getByRole('button', { name: /^Requested change/ })).toBeTruthy();
  await filterByProject('Project A');
  expect(screen.queryByRole('button', { name: /^Requested change/ })).toBeNull();
  expect(screen.getByRole('button', { name: /^Own change/ })).toBeTruthy();
  fireEvent.click(projects);
  expect(projects.getAttribute('aria-current')).toBe('page');
  const saved = within(screen.getByRole('region', { name: 'Projects' })).getByRole('list', { name: 'Open projects' });
  expect(within(saved).getAllByRole('button')).toHaveLength(2);
  expect(screen.queryByRole('navigation', { name: 'Project sidebar' })).toBeNull();
  expect(screen.queryByRole('region', { name: 'Session on view' })).toBeNull();
  fireEvent.click(within(saved).getByRole('button', { name: /Project A/ }));
  expect(await screen.findByRole('navigation', { name: 'Project sidebar' })).toBeTruthy();
  expect(projects.getAttribute('aria-current')).toBe('page');
  expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'Project A', selected: true }));
  expect(screen.getByRole('region', { name: 'Session on view' })).toBeTruthy();
  expect(screen.getByRole('complementary', { name: 'Right panel' })).toBeTruthy();
  expect(useUiStore.getState()).toMatchObject({ projectId: 'a', sessionByProject: { a: 'session-a' } });
  fireEvent.click(icon);
  expect(screen.getByRole('tab', { name: /^Authored by Me/, selected: true })).toBeTruthy();

  try {
    act(() => useUiStore.getState().setGitHubAccount('work-account'));
    await waitFor(() => expect(native.invoke).toHaveBeenCalledWith('pull_requests_refresh', { githubAccount: 'work-account' }));
  } finally {
    act(() => useUiStore.getState().setGitHubAccount(null));
  }
});

it('opens Settings over the session on view and keeps module headings in main', () => {
  useUiStore.getState().setScreen('projects');
  useUiStore.getState().showSession('a', 'session-a');
  native.invoke.mockImplementation(async (command) => command === 'theme_files' ? [] : command === 'pull_request_inbox' ? [] : { projects: {} });
  render(<QueryClientProvider client={new QueryClient()}><TooltipProvider><AppShell /></TooltipProvider></QueryClientProvider>);

  fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
  const settings = screen.getByRole('dialog', { name: 'Settings General' });
  expect(useUiStore.getState()).toMatchObject({ screen: 'projects', sessionByProject: { a: 'session-a' } });
  fireEvent.keyDown(settings, { key: 'Escape' });
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.getByRole('region', { name: 'Session on view' })).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: 'Skills' }));
  expect(screen.getByRole('button', { name: 'Skills', current: 'page' })).toBeTruthy();
  const picker = within(screen.getByRole('navigation', { name: 'Select project' }));
  expect(picker.getByRole('button', { name: 'Project A', current: true })).toBeTruthy();
  expect(picker.queryByRole('button', { name: 'All projects' })).toBeNull();
  expect(picker.getByRole('button', { name: 'Local Folder' })).toBeTruthy();
  fireEvent.click(picker.getByRole('button', { name: 'Project B' }));
  expect(screen.getByRole('main').contains(screen.getByText('Project skill configuration: b'))).toBe(true);
  expect(useUiStore.getState()).toMatchObject({ projectId: 'a', sessionByProject: { a: 'session-a' } });

  fireEvent.click(screen.getByRole('button', { name: 'Pull Requests' }));
  expect(screen.queryByRole('navigation', { name: 'Select project' })).toBeNull();
  const pullRequests = screen.getByRole('region', { name: 'Pull Requests' });
  const pullRequestsHeader = within(pullRequests).getByRole('heading', { name: 'Pull Requests' }).closest('header');
  expect(pullRequestsHeader?.contains(within(pullRequests).getByRole('combobox', { name: 'Filter by project' }))).toBe(true);
  const views = within(pullRequestsHeader!).getByRole('tablist', { name: 'Pull request views' });
  expect(views.getAttribute('aria-orientation')).toBe('horizontal');
  expect(within(views).getAllByRole('tab')).toHaveLength(4);
  expect(within(pullRequests).getByRole('button', { name: /Refresh/ })).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: 'Projects' }));
  expect(screen.getByRole('main').contains(screen.getByRole('heading', { name: 'Projects' }))).toBe(true);
});

it('keeps readable details through an offline refresh and removes them when access is lost', async () => {
  useUiStore.getState().setScreen('projects');
  useUiStore.getState().showSession('a', 'session-a');
  const snapshot = {
    projects: {
      a: { account: 'developer', repository: 'me/a', pulls: [{ number: 4, title: 'Private change', role: 'authored', isDraft: true,
        reviewDecision: null, ci: null, mergeStateStatus: 'UNKNOWN', baseRefName: 'main' }] },
    },
  };
  let failure: { code: string; message: string } | undefined;
  native.invoke.mockImplementation(async (command) => {
    if (command !== 'pull_requests_refresh') return;
    if (failure) throw failure;
    return snapshot;
  });
  render(<QueryClientProvider client={new QueryClient()}><TooltipProvider><AppShell /></TooltipProvider></QueryClientProvider>);

  fireEvent.click(screen.getByRole('button', { name: 'Pull Requests' }));
  fireEvent.click(await screen.findByRole('button', { name: /^Private change/ }));
  expect(screen.getByText('Unknown → main')).toBeTruthy();
  failure = { code: 'offline', message: 'Could not refresh from GitHub.' };
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
  expect(await screen.findByText('Showing last known data. Could not refresh from GitHub.')).toBeTruthy();
  expect(screen.getByRole('article', { name: 'Private change' })).toBeTruthy();

  failure = { code: 'access', message: 'GitHub access is unavailable.' };
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
  expect(await screen.findByText('GitHub access is unavailable.')).toBeTruthy();
  expect(screen.queryByText('Private change')).toBeNull();
  expect(screen.getByRole('tab', { name: 'Authored by Me' })).toBeTruthy();

  failure = { code: 'offline', message: 'Still offline.' };
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
  expect(await screen.findByText('Still offline.')).toBeTruthy();
  expect(screen.queryByText('Private change')).toBeNull();
});

it('tells macOS about news, and a click on that opens the pull request in the Inbox', async () => {
  native.mac = true;
  useUiStore.getState().setScreen('projects');
  useUiStore.getState().showSession('a', 'session-a');
  const client = new QueryClient();
  // It is in no list, such as one that was merged long ago.
  const news = update('9', 9, 'Check permissions', { repository: 'me/b', reason: 'review_requested', actedAt: new Date().toISOString() });
  let hasUpdate = false;
  native.invoke.mockImplementation(async (command) => command === 'pull_requests_refresh' ? detailFixture()
    : command === 'pull_request_inbox' ? (hasUpdate ? [{ ...news }] : []) : undefined);
  render(<QueryClientProvider client={client}><TooltipProvider><AppShell /></TooltipProvider></QueryClientProvider>);
  await waitFor(() => expect(client.getQueryData(['pull-request-inbox', null])).toEqual([]));
  hasUpdate = true;
  await act(() => client.invalidateQueries({ queryKey: ['pull-request-inbox'] }));
  await waitFor(() => expect(native.invoke).toHaveBeenCalledWith('notify', {
    title: 'Pull request · Review requested', body: 'me/b #9 · Check permissions', sound: false, sessionId: null, pullThread: '9',
  }));
  await act(() => client.invalidateQueries({ queryKey: ['pull-request-inbox'] }));
  expect(native.invoke.mock.calls.filter(([command]) => command === 'notify')).toHaveLength(1);

  act(() => {
    useUiStore.getState().setPullToOpen('9');
    useUiStore.getState().setScreen('pull-requests');
  });
  const article = await screen.findByRole('article', { name: 'Check permissions' });
  expect(within(article).getByRole('tab', { name: 'Timeline', selected: true })).toBeTruthy();
  expect(screen.getByRole('tab', { name: /^Inbox/, selected: true })).toBeTruthy();
  expect(useUiStore.getState().pullToOpen).toBeNull();
  await waitFor(() => expect(native.invoke).toHaveBeenCalledWith('issue_mention_mark_read', { account: 'developer', threadId: '9' }));
  // It has become read, and stays in the list of unread ones until its details close.
  expect(screen.getByRole('button', { name: /^Check permissions/ })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Back to list' }));
  await waitFor(() => expect(screen.queryByRole('button', { name: /^Check permissions/ })).toBeNull());
});

it('opens the pull request of a link in the conversation, also when no list has it', async () => {
  native.invoke.mockImplementation(async (command) => command === 'pull_requests_refresh' ? detailFixture() : undefined);
  render(<QueryClientProvider client={new QueryClient()}><TooltipProvider><AppShell /></TooltipProvider></QueryClientProvider>);
  act(() => {
    useUiStore.getState().setPullToOpen({ account: 'developer', repository: 'me/b', number: 9 });
    useUiStore.getState().setScreen('pull-requests');
  });
  expect(await screen.findByRole('article', { name: 'Pull request #9' })).toBeTruthy();
  expect(screen.getByRole('tab', { name: /^Overview/, selected: true })).toBeTruthy();
  expect(useUiStore.getState().pullToOpen).toBeNull();
});

it('opens a pull request of the Inbox at what is new in the Timeline', async () => {
  const at = (hour: number) => `2026-12-05T0${hour}:00:00Z`;
  const review = (id: number, hour: number, login: string, state: string, body = '') => ({ id, submitted_at: at(hour), user: { login }, state, body });
  const inbox = [
    update('1', 4, 'Change in A', { reason: 'changes_requested', actedAt: at(5), lastReadAt: at(3) }),
    update('2', 4, 'Change in B', { repository: 'me/b', reason: 'assign', commentId: null }),
  ];
  const scrolledTo: (string | null)[] = [];
  const scroll = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function (this: Element) { scrolledTo.push(this.textContent); });
  native.invoke.mockImplementation(async (command) => {
    if (command === 'pull_requests_refresh') return detailFixture();
    if (command === 'pull_request_inbox') return structuredClone(inbox);
    if (command === 'github_events') return [
      { __typename: 'ReviewRequestedEvent', id: 'E1', createdAt: at(1), actor: { login: 'developer' }, requestedReviewer: { login: 'reviewer' } },
      { __typename: 'LabeledEvent', id: 'E2', createdAt: at(6), actor: { login: 'reviewer' }, label: { name: 'bug' } },
    ];
    if (command === 'pull_request_detail') return {
      ...emptyDetail,
      reviews: { data: [review(1, 2, 'reviewer', 'APPROVED'), review(2, 5, 'reviewer', 'CHANGES_REQUESTED', 'Two things first.'), review(3, 7, 'developer', 'COMMENTED', 'I am on it.')] },
      threads: { data: [
        // Written before the last read and published with the review after it.
        { id: 'T1', path: 'src/a.ts', line: 3, isResolved: false, comments: [{ id: 'c1', author: { login: 'reviewer' }, createdAt: at(2), publishedAt: at(4), body: 'This is empty.' }] },
      ] },
    };
  });
  try {
    renderDetailsShell();
    await screen.findByRole('button', { name: 'Pull Requests, 2 unread' });
    chooseView(/^Inbox.*2/);
    fireEvent.click(screen.getByRole('button', { name: /^Change in A/ }));
    const activity = within(await screen.findByRole('region', { name: 'Activity' }));
    await activity.findByText(/added the/);
    const entries = activity.getAllByRole('listitem');
    expect(entries.map((entry) => [entry.textContent?.match(/requested a review|Approved|This is empty|Two things first|added the|I am on it/)?.[0], entry.hasAttribute('data-marked')])).toEqual([
      ['requested a review', false], ['Approved', false], ['This is empty', true], ['Two things first', true], ['added the', false], ['I am on it', false],
    ]);
    expect(activity.getAllByText('New')).toHaveLength(2);
    expect(scrolledTo[scrolledTo.length - 1]).toContain('This is empty.');
    fireEvent.click(screen.getByRole('button', { name: 'Back to list' }));

    // An assignment is no entry to go to.
    fireEvent.click(screen.getByRole('button', { name: /^Change in B/ }));
    expect(screen.getByRole('tab', { name: 'Summary', selected: true })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Back to list' }));

    // From another list a read pull request opens as usual.
    chooseView(/^Authored by Me/);
    fireEvent.click(screen.getByRole('button', { name: /^Change in A/ }));
    expect(screen.getByRole('tab', { name: 'Summary', selected: true })).toBeTruthy();
  } finally {
    scroll.mockRestore();
  }
});

it('reads each repository as its own account', async () => {
  const pull = { number: 4, role: 'authored', isDraft: false, reviewDecision: null, ci: null, mergeStateStatus: 'CLEAN', baseRefName: 'main' };
  native.invoke.mockImplementation(async (command) => command === 'pull_requests_refresh' ? {
    projects: {
      a: { account: 'me', repository: 'me/a', pulls: [{ ...pull, title: 'Change in A' }] },
      b: { account: 'work', repository: 'me/b', pulls: [{ ...pull, title: 'Change in B' }] },
    },
  } : undefined);
  renderDetailsShell();
  fireEvent.click(await screen.findByRole('button', { name: /^Change in B/ }));
  expect(within(screen.getByRole('article', { name: 'Change in B' })).getByText('@work')).toBeTruthy();
  await waitFor(() => expect(native.invoke).toHaveBeenCalledWith('pull_request_detail', expect.objectContaining({ repository: 'me/b', account: 'work' })));
  expect(native.invoke).toHaveBeenCalledWith('github_item', { account: 'work', repository: 'me/b', number: 4 });
});

const emptyDetail = {
  headSha: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
  body: '',
  checks: { data: { state: null, items: [] } },
  workflows: { data: [] },
  threads: { data: [] },
  reviews: { data: [] },
};

function detailFixture() {
  const pull = { number: 4, isDraft: false, reviewDecision: 'REVIEW_REQUIRED', ci: 'PENDING',
    mergeStateStatus: 'CLEAN', baseRefName: 'main', role: 'authored', headRefOid: emptyDetail.headSha };
  return {
    projects: {
      a: { account: 'developer', repository: 'me/a', pulls: [{ ...pull, title: 'Change in A' }] },
      b: { account: 'developer', repository: 'me/b', pulls: [{ ...pull, title: 'Change in B' }] },
    },
  };
}

function renderDetailsShell() {
  useUiStore.getState().setScreen('projects');
  useUiStore.getState().showSession('a', 'session-a');
  render(<QueryClientProvider client={new QueryClient()}><TooltipProvider><AppShell /></TooltipProvider></QueryClientProvider>);
  fireEvent.click(screen.getByRole('button', { name: 'Pull Requests' }));
}

it('resizes and expands the PR detail drawer while keeping the list available', async () => {
  native.invoke.mockImplementation(async (command) => command === 'pull_requests_refresh' ? detailFixture() : undefined);
  renderDetailsShell();
  const pull = await screen.findByRole('button', { name: /^Change in A/ });
  const clientWidth = vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(1000);
  try {
    fireEvent.click(pull);
  } finally {
    clientWidth.mockRestore();
  }

  const drawer = screen.getByRole('dialog', { name: 'Pull request details' });
  const handle = within(drawer).getByRole('separator', { name: 'Resize pull request details' });
  expect(drawer.style.width).toBe('600px');

  fireEvent.pointerDown(handle, { button: 0, clientX: 400, pointerId: 1 });
  fireEvent.pointerMove(handle, { clientX: 300, pointerId: 1 });
  fireEvent.pointerUp(handle, { pointerId: 1 });
  expect(drawer.style.width).toBe('700px');

  fireEvent.keyDown(handle, { key: 'Home' });
  expect(drawer.style.width).toBe('480px');
  fireEvent.doubleClick(handle);
  expect(drawer.style.width).toBe('600px');

  fireEvent.click(within(drawer).getByRole('button', { name: 'Expand pull request details' }));
  expect(drawer.style.width).toBe('1000px');
  fireEvent.keyDown(drawer, { key: 'Enter', ctrlKey: true });
  expect(drawer.style.width).toBe('600px');
  // In the comment the same key sends.
  fireEvent.keyDown(within(drawer).getByPlaceholderText(/^Comment as/), { key: 'Enter', ctrlKey: true });
  expect(drawer.style.width).toBe('600px');
  fireEvent.keyDown(drawer, { key: 'Enter', ctrlKey: true });
  fireEvent.keyDown(drawer, { key: 'Escape' });
  expect(pull.getAttribute('aria-expanded')).toBe('false');
});

it('filters every project by PR state and opens a historical PR', async () => {
  const snapshot = detailFixture();
  const { a, b } = snapshot.projects;
  native.invoke.mockImplementation(async (command) => command === 'pull_requests_refresh' ? {
    ...snapshot,
    projects: {
      a: {
        ...a,
        recentPulls: [
          { ...a.pulls[0], number: 5, title: 'Merged by me', state: 'MERGED' },
          { ...a.pulls[0], number: 6, title: 'Closed by contributor', state: 'CLOSED', role: '' },
        ],
      },
      b,
    },
  } : undefined);
  renderDetailsShell();
  await screen.findByRole('button', { name: /^Change in A/ });
  const filters = within(screen.getByRole('group', { name: 'Pull request state' }));
  expect(filters.getByRole('button', { name: 'Open', pressed: true })).toBeTruthy();
  fireEvent.click(filters.getByRole('button', { name: 'Merged' }));
  expect(screen.queryByRole('button', { name: /^Change in/ })).toBeNull();
  expect(screen.getByText('Only the latest merged pull requests, not all of them.')).toBeTruthy();
  // A repository without one does not show.
  expect(screen.queryByRole('region', { name: /^me\/b/ })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /^Merged by me/ }));
  const detail = within(screen.getByRole('article', { name: 'Merged by me' }));
  expect(detail.getByText('Merged')).toBeTruthy();
  expect(detail.getByRole('button', { name: 'Add to chat' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Back to list' }));
  fireEvent.click(filters.getByRole('button', { name: 'Closed' }));
  expect(screen.getByText('No closed pull requests authored by you.')).toBeTruthy();

  chooseView(/^Overview/);
  expect(screen.getByRole('button', { name: /^Closed by contributor/ })).toBeTruthy();
  expect(screen.queryByRole('button', { name: /^Merged by me/ })).toBeNull();
  chooseView(/^Review Requested/);
  expect(screen.queryByRole('group', { name: 'Pull request state' })).toBeNull();
  expect(screen.getByText('No pull requests awaiting your review.')).toBeTruthy();
});

it('copies the PR link and keeps the list open', async () => {
  native.invoke.mockImplementation(async (command) => command === 'pull_requests_refresh' ? detailFixture() : undefined);
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('navigator', { clipboard: { writeText } });

  renderDetailsShell();
  const copy = await screen.findByRole('button', { name: 'Copy link for me/a #4' });
  await act(async () => { fireEvent.click(copy); });

  expect(writeText).toHaveBeenCalledWith('https://github.com/me/a/pull/4');
  expect(screen.getByRole('button', { name: /^Change in A/ })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Back to list' })).toBeNull();
});

it('shows the description before CI and review details finish loading', async () => {
  let finishDetails!: (detail: typeof emptyDetail) => void;
  const pendingDetails = new Promise<typeof emptyDetail>((resolve) => { finishDetails = resolve; });
  native.invoke.mockImplementation(async (command, params) => {
    if (command === 'pull_requests_refresh') return detailFixture();
    if (command !== 'pull_request_detail') return;
    params.description.onmessage('Early PR description');
    return pendingDetails;
  });

  renderDetailsShell();
  fireEvent.click(await screen.findByRole('button', { name: /^Change in A/ }));
  const description = screen.getByRole('region', { name: 'Description' });
  expect(await within(description).findByText('Early PR description')).toBeTruthy();
  expect(within(description).queryByRole('status')).toBeNull();
  expect(screen.getAllByText('Loading details…').length).toBeGreaterThan(0);

  await act(async () => finishDetails({ ...emptyDetail, body: 'Latest PR description' }));
  expect(await within(description).findByText('Latest PR description')).toBeTruthy();
});

it.each(['loading', 'failed'])('returns to the list when PR detail status is %s', async (state) => {
  native.invoke.mockImplementation(async (command) => {
    if (command === 'pull_requests_refresh') return detailFixture();
    if (command !== 'pull_request_detail') return;
    if (state === 'failed') throw new Error('Details unavailable');
    return new Promise(() => {});
  });
  renderDetailsShell();
  fireEvent.click(await screen.findByRole('button', { name: /^Change in A/ }));
  const message = state === 'failed' ? 'Details unavailable' : 'Loading details…';
  expect((await screen.findAllByText(message)).length).toBeGreaterThan(0);
  fireEvent.click(screen.getByRole('button', { name: 'Back to list' }));
  expect(screen.queryByRole('article', { name: 'Change in A' })).toBeNull();
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: /^Change in A/ })));
});

it('shows Markdown, review activity and CI steps in the PR detail tabs', async () => {
  let attempt = 1;
  native.invoke.mockImplementation(async (command) => {
    if (command === 'pull_requests_refresh') return detailFixture();
    if (command !== 'pull_request_detail') return;
    return {
      ...emptyDetail,
      body: '## How to test\n\n- Run tests\n\n```sh\ncheck-pr\n```\n\n[Docs](https://example.org/docs) [Unsafe](javascript:alert%281%29) <script>hidden()</script>',
      checks: { data: { state: 'PENDING', items: [{ id: 'lint', context: 'External lint', state: 'SUCCESS', targetUrl: 'https://example.org/ci' }] } },
      workflows: { data: [{
        id: 1, name: 'Test workflow', run_attempt: attempt, html_url: 'https://github.com/me/a/actions/runs/1',
        status: 'in_progress', jobs: { data: [
          { id: 2, name: 'macOS', status: 'in_progress', steps: [
            { number: 1, name: 'Install', status: 'completed', conclusion: 'success' },
            { number: 2, name: attempt === 1 ? 'Unit tests' : 'Rerun unit tests', status: 'in_progress' },
          ] },
          { id: 3, name: 'Linux', status: 'in_progress', steps: [{ number: 1, name: 'Integration tests', status: 'in_progress' }] },
        ] },
      }] },
      threads: { data: [
        { id: 'open', path: 'src/main.rs', line: 5, isResolved: false, comments: [
          { id: 'comment', author: { login: 'reviewer' }, body: 'Please split this check.' },
          { id: 'reply', author: { login: 'developer' }, body: 'I will update it.' },
        ] },
        { id: 'closed', path: 'src/old.rs', originalLine: 9, isResolved: true, isOutdated: true, comments: [
          { id: 'closed-comment', body: 'Resolved behavior' },
        ] },
      ] },
      reviews: { data: [{ id: 1, body: 'Review summary text', user: { login: 'lead' }, state: 'CHANGES_REQUESTED' }] },
    };
  });
  renderDetailsShell();
  fireEvent.click(await screen.findByRole('button', { name: /^Change in A/ }));
  const drawer = within(screen.getByRole('dialog', { name: 'Pull request details' }));
  expect(drawer.getByRole('tab', { name: 'Summary', selected: true })).toBeTruthy();
  const description = within(drawer.getByRole('region', { name: 'Description' }));
  expect(await description.findByRole('heading', { name: 'How to test' })).toBeTruthy();
  expect(description.getByText('check-pr').tagName).toBe('CODE');
  expect(description.getByRole('link', { name: 'Docs' }).getAttribute('href')).toBe('https://example.org/docs');
  expect(description.queryByRole('link', { name: 'Unsafe' })).toBeNull();
  expect(description.queryByText('hidden()')).toBeNull();

  chooseView(/^Timeline$/);
  expect(drawer.queryByRole('region', { name: 'Description' })).toBeNull();
  const review = within(drawer.getByRole('region', { name: 'Activity' }));
  expect(review.getByText('Review summary text')).toBeTruthy();
  expect(review.getByText('src/main.rs:5').closest('li')?.nextElementSibling?.textContent).toContain('src/old.rs:9');
  expect(review.getByText('I will update it.')).toBeTruthy();
  expect(review.getByText('Outdated')).toBeTruthy();

  chooseView(/^Checks$/);
  const checks = within(drawer.getByRole('region', { name: 'CI checks' }));
  const workflow = checks.getByText('Test workflow').closest('details')!;
  const mac = checks.getByText('macOS').closest('details')!;
  workflow.open = true;
  mac.open = true;
  expect(checks.getByText('Unit tests (2/2)')).toBeTruthy();
  expect(checks.getByText('Integration tests (1/1)')).toBeTruthy();
  expect(checks.getByText('External lint')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Refresh details' }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Refresh details' })).toBeTruthy());
  expect(workflow.open && mac.open).toBe(true);
  attempt = 2;
  fireEvent.click(screen.getByRole('button', { name: 'Refresh details' }));
  expect(await checks.findByText('Attempt 2')).toBeTruthy();
  expect(checks.queryByText('Unit tests (2/2)', { exact: true })).toBeNull();
  expect(checks.getByText('Rerun unit tests (2/2)')).toBeTruthy();
});

it('drops late results from another repository and removes details on access loss', async () => {
  let finishA: (value: typeof emptyDetail) => void = () => {};
  let revoked = false;
  native.invoke.mockImplementation(async (command, args) => {
    if (command === 'pull_requests_refresh') return detailFixture();
    if (command !== 'pull_request_detail') return;
    if (args.repository === 'me/a') return new Promise((resolve) => { finishA = resolve; });
    if (revoked) throw { code: 'access', message: 'Access denied.' };
    return { ...emptyDetail, body: 'Details from B', workflows: { error: { code: 'access', message: 'Actions unavailable' } } };
  });
  renderDetailsShell();
  fireEvent.click(await screen.findByRole('button', { name: /^Change in A/ }));
  await waitFor(() => expect(native.invoke).toHaveBeenCalledWith('pull_request_detail', expect.objectContaining({ repository: 'me/a' })));
  await filterByProject('Project B');
  fireEvent.click(screen.getByRole('button', { name: /^Change in B/ }));
  expect(await screen.findByText('Details from B')).toBeTruthy();
  await act(async () => finishA({ ...emptyDetail, body: 'Private details from A' }));
  expect(screen.queryByText('Private details from A')).toBeNull();
  revoked = true;
  fireEvent.click(screen.getByRole('button', { name: 'Refresh details' }));
  await waitFor(() => expect(screen.queryByText('Details from B')).toBeNull());
});

it('reuses review details when reopening a PR and polls while it is open', async () => {
  let polls = 0;
  native.invoke.mockImplementation(async (command) => {
    if (command === 'pull_requests_refresh') return detailFixture();
    if (command === 'pull_request_detail') return { ...emptyDetail, body: `Details revision ${++polls}` };
  });
  renderDetailsShell();
  fireEvent.click(await screen.findByRole('button', { name: /^Change in A/ }));
  expect(await screen.findByText('Details revision 1')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Back to list' }));
  fireEvent.click(screen.getByRole('button', { name: /^Change in A/ }));
  expect(screen.getByText('Details revision 1')).toBeTruthy();
  expect(polls).toBe(1);
  expect(await screen.findByText('Details revision 2', {}, { timeout: 6500 })).toBeTruthy();
}, 9000);

it('shows open HC terminals apart from Resources, which lists the share of each agent session', async () => {
  useUiStore.getState().setScreen('projects');
  const agent = {
    address: 'hc:agent', leftover: false, name: 'Build agent',
    project: 'App', session: null, cwd: '/dev/app', created_ms: 42, pid: 1234,
    usage: [
      { pid: 1234, cpu_percent: 1, memory_bytes: 128 * 1024 ** 2 },
      { pid: 4321, cpu_percent: 4, memory_bytes: 384 * 1024 ** 2 },
    ],
  };
  const leftover = {
    ...agent, address: 'hc:leftover', leftover: true, name: 'Old agent', project: null, pid: 5678,
    usage: [{ pid: 5678, cpu_percent: null, memory_bytes: 1024 ** 3 }],
  };
  const shell = { address: 'hc:shell', kind: 'floating-terminal', project_id: null, name: 'Dev shell', cwd: '/dev/app', parent: null, created_ms: 43 };
  let terminals = [shell, { ...shell, address: agent.address, kind: 'session', name: agent.name }];
  let entries = [agent, leftover];
  native.invoke.mockImplementation(async (command) => {
    if (command === 'pull_requests_refresh') return command === 'pull_request_inbox' ? [] : { projects: {} };
    if (command === 'issue_mentions') return [];
    if (command === 'hc_terminal_list') return terminals;
    if (command === 'managed_process_list') return { processes: entries, total_memory_bytes: 8 * 1024 ** 3 };
    if (command === 'system_usage') return {
      cpu_percent: 31, logical_cpus: 8, used_memory_bytes: 4 * 1024 ** 3, total_memory_bytes: 8 * 1024 ** 3,
      disk_available_bytes: 100 * 1024 ** 3, disk_total_bytes: 400 * 1024 ** 3,
    };
    if (command === 'managed_process_stop') entries = [leftover];
  });

  render(<QueryClientProvider client={new QueryClient()}><TooltipProvider><AppShell /></TooltipProvider></QueryClientProvider>);
  const views = within(screen.getByRole('navigation', { name: 'Views' }));
  fireEvent.click(views.getByRole('button', { name: 'HC Terminals' }));
  expect(screen.getByRole('heading', { name: 'HC Terminals' })).toBeTruthy();
  expect(await screen.findByText('2 open HC terminals')).toBeTruthy();
  const inventory = within(screen.getByRole('region', { name: 'Other terminals' }));
  expect(inventory.getByText('Dev shell')).toBeTruthy();
  expect(inventory.getByText('Build agent')).toBeTruthy();
  expect(screen.queryByRole('region', { name: 'System' })).toBeNull();
  expect(native.invoke).not.toHaveBeenCalledWith('managed_process_list');

  terminals = terminals.filter(({ address }) => address !== shell.address);
  fireEvent.click(screen.getByRole('button', { name: 'Refresh HC terminals' }));
  expect(await screen.findByText('1 open HC terminal')).toBeTruthy();
  expect(inventory.queryByText('Dev shell')).toBeNull();

  fireEvent.click(views.getByRole('button', { name: 'Resources' }));
  expect(screen.getByRole('heading', { name: 'Resources' })).toBeTruthy();
  expect(screen.queryByRole('heading', { name: 'HC Terminals' })).toBeNull();
  const system = within(await screen.findByRole('region', { name: 'System' }));
  expect(system.getByText('31%')).toBeTruthy();
  expect(system.getByText('4.0 GiB / 8.0 GiB')).toBeTruthy();
  expect(system.getByText('100.0 GiB free of 400.0 GiB')).toBeTruthy();
  // Each session in one row: its share of the CPU and of the memory, and no commands.
  const sessions = within(await screen.findByRole('region', { name: 'Agent sessions' }));
  expect(sessions.getByText('Build agent')).toBeTruthy();
  expect(sessions.getByText('App')).toBeTruthy();
  expect(sessions.getByText('CPU 5.0%')).toBeTruthy();
  expect(sessions.getByText('Memory 6.3%').getAttribute('title')).toBe('512.0 MiB');
  const old = within(screen.getByRole('region', { name: 'Leftover agent processes' }));
  expect(old.getByText('/dev/app')).toBeTruthy();
  expect(old.getByText('CPU —')).toBeTruthy();
  expect(old.getByText('Memory 12.5%')).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: 'Stop Build agent' }));
  const dialog = screen.getByRole('alertdialog', { name: 'Stop agent session?' });
  expect(native.invoke.mock.calls.some(([command]) => command === 'managed_process_stop')).toBe(false);
  fireEvent.click(within(dialog).getByRole('button', { name: 'Stop session' }));
  await waitFor(() => expect(screen.queryByRole('region', { name: 'Agent sessions' })).toBeNull());
  expect(screen.getByText('Old agent')).toBeTruthy();
  expect(native.invoke).toHaveBeenCalledWith('managed_process_stop', { address: 'hc:agent', createdMs: 42 });
});

it('adds only the link of a pull request to a session or a new session that the user picks', async () => {
  const all = saved.projects;
  let open = [{ id: 'c', name: 'Local Folder', path: '/c' }, { id: 'a', name: 'Project A', path: '/a' }];
  native.invoke.mockImplementation(async (command) => {
    if (command === 'pull_requests_refresh') return detailFixture();
    if (command === 'project_list') return open;
    if (command === 'project_restore') open = [...open, { id: 'b', name: 'Project B', path: '/b' }];
    if (command === 'session_list') return [
      testSession({ id: 'session-c', project_id: 'c', title: 'Tidy the docs' }),
      testSession({ id: 'session-a', project_id: 'a', title: 'Fix the save', worktree: true, branch: 'fix-save', work_dir: '/a/fix-save' }),
    ];
  });
  const client = new QueryClient();
  render(<QueryClientProvider client={client}><TooltipProvider><AppShell /><Toaster /></TooltipProvider></QueryClientProvider>);
  async function openPicker(title: RegExp) {
    fireEvent.click(screen.getByRole('button', { name: 'Pull Requests' }));
    if (!screen.queryByRole('button', { name: 'Add to chat' })) fireEvent.click(await screen.findByRole('button', { name: title }));
    fireEvent.click(screen.getByRole('button', { name: 'Add to chat' }));
    return screen.findByRole('dialog', { name: 'Add to chat' });
  }
  /** Opens a select, whose list sits outside the dialog. */
  function openSelect(picker: HTMLElement, label: 'Project' | 'Chat') {
    fireEvent.click(select(picker, label));
    return screen.getByRole('listbox', { name: `${label}s` });
  }
  const select = (picker: HTMLElement, label: 'Project' | 'Chat') => within(picker).getByRole('button', { name: new RegExp(`^${label}`) });
  const options = (list: HTMLElement) => within(list).getAllByRole('option').map(({ textContent }) => textContent);
  await waitFor(() => expect(client.getQueryData(qk.projects)).toHaveLength(2));

  // Without a project there is no chat.
  saved.projects = [];
  let picker = await openPicker(/^Change in A/);
  expect(within(picker).getByText('Add a project to add this to its chat.')).toBeTruthy();
  fireEvent.keyDown(picker, { key: 'Escape' });
  saved.projects = [all[1], all[2], all[0]];

  picker = await openPicker(/^Change in A/);
  // The project of the repository is chosen and comes first, then the open ones. Until the user picks, the chat is a new session.
  expect(select(picker, 'Project').textContent).toBe('Project A');
  expect(options(openSelect(picker, 'Project'))).toEqual(['Project A', 'Local Folder', 'Project BClosed']);
  fireEvent.keyDown(screen.getByRole('combobox', { name: 'Search projects' }), { key: 'Enter' });
  expect(select(picker, 'Chat').textContent).toBe('New thread');
  // Only the sessions of the chosen project. The search narrows them, and Enter picks the first match.
  expect(options(openSelect(picker, 'Chat'))).toEqual(['New thread', 'Fix the savefix-save']);
  const search = screen.getByRole('combobox', { name: 'Search threads' });
  fireEvent.change(search, { target: { value: 'SAVE' } });
  expect(within(screen.getByRole('listbox', { name: 'Chats' })).getAllByRole('option').map((option) => option.getAttribute('aria-selected'))).toEqual(['true']);
  expect(screen.getByRole('option', { name: /^Fix the save/ })).toBeTruthy();
  fireEvent.keyDown(search, { key: 'Enter' });
  expect(screen.queryByRole('listbox', { name: 'Chats' })).toBeNull();
  expect(select(picker, 'Chat').textContent).toBe('Fix the savefix-save');
  fireEvent.click(within(picker).getByRole('button', { name: 'Add to chat' }));
  await waitFor(() => expect(useUiStore.getState()).toMatchObject({ screen: 'projects', projectId: 'a', sessionByProject: { a: 'session-a' } }));
  expect(composer.useDrafts.getState().get('session-a')?.text).toBe('https://github.com/me/a/pull/4');

  // The search finds a project by its path too.
  picker = await openPicker(/^Change in A/);
  openSelect(picker, 'Project');
  fireEvent.change(screen.getByRole('combobox', { name: 'Search projects' }), { target: { value: '/C' } });
  fireEvent.click(screen.getByRole('option', { name: 'Local Folder' }));
  expect(select(picker, 'Chat').textContent).toBe('New thread');
  fireEvent.click(within(picker).getByRole('button', { name: 'Add to chat' }));
  await waitFor(() => expect(useUiStore.getState()).toMatchObject({ screen: 'projects', projectId: 'c', sessionByProject: { c: null } }));
  expect(composer.useDrafts.getState().get(newSessionChats(useUiStore.getState(), 'c').current)?.text).toBe('https://github.com/me/a/pull/4');
  expect(composer.useDrafts.getState().get('session-c')).toBeUndefined();
  expect(native.invoke).not.toHaveBeenCalledWith('project_restore', expect.anything());

  // A closed project of the repository is chosen too, and opens again.
  picker = await openPicker(/^Change in B/);
  expect(select(picker, 'Project').textContent).toBe('Project BClosed');
  fireEvent.click(within(picker).getByRole('button', { name: 'Add to chat' }));
  await waitFor(() => expect(useUiStore.getState()).toMatchObject({ screen: 'projects', projectId: 'b', sessionByProject: { b: null } }));
  expect(native.invoke).toHaveBeenCalledWith('project_restore', { id: 'b' });
  expect(composer.useDrafts.getState().get(newSessionChats(useUiStore.getState(), 'b').current)?.text).toBe('https://github.com/me/b/pull/4');
  expect(native.invoke.mock.calls.some(([command]) => command === 'session_create')).toBe(false);
  saved.projects = all;
});
