import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import * as composer from '@/components/composer/Composer';
import { AppShell } from '@/components/layout/AppShell';
import { Toaster } from '@/components/ui/toast';
import { TooltipProvider } from '@/components/ui/tooltip';
import { qk } from '@/lib/queries';
import { useProviderStore } from '@/stores/useProviderStore';
import { newSessionChats, useUiStore } from '@/stores/useUiStore';
import { testProvider, testProviders, testSession } from './testSession';

const native = vi.hoisted(() => ({ invoke: vi.fn(), mac: false }));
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
vi.mock('@tauri-apps/api/window', () => ({ getCurrentWindow: () => ({ onCloseRequested: async () => () => {} }) }));
vi.mock('@/components/layout/Sidebar', () => ({ Sidebar: () => <nav aria-label="Project sidebar" /> }));
vi.mock('@/components/session/SessionPane', () => ({ SessionPane: () => <section aria-label="Session on view" /> }));
vi.mock('@/components/panels/RightPanel', () => ({ RightPanel: () => <aside aria-label="Right panel" /> }));
vi.mock('@/components/settings/SettingsView', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/components/settings/SettingsView')>(),
  SettingsView: ({ section }: { section: string }) => <><h1>Settings</h1><h2>Settings: {section}</h2></>,
}));
vi.mock('@/components/settings/ProjectSkillsSection', () => ({ ProjectSkillsSection: ({ projectId }: { projectId: string }) => <p>Project skill configuration: {projectId}</p> }));
vi.mock('@/components/layout/ZoomIndicator', () => ({ ZoomIndicator: () => null }));
vi.mock('@/lib/zoomShortcuts', () => ({ useZoomEffect: () => {} }));
vi.mock('@/lib/queries', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/queries')>(),
  useAppInfo: () => ({ data: { hc_connected: true, node_path: '/bin/node' } }),
  useSavedProjects: () => ({ data: [
    { id: 'a', name: 'Project A', path: '/a' }, { id: 'b', name: 'Project B', path: '/b', closed: true }, { id: 'c', name: 'Local Folder', path: '/c' },
  ], isSuccess: true }),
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
  useProviderStore.setState(useProviderStore.getInitialState(), true);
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

it('filters and updates only selected PR notifications in the current scope', async () => {
  useUiStore.getState().setScreen('projects');
  useUiStore.getState().showSession('a', 'session-a');
  const a = { id: 'a', name: 'Project A' };
  const b = { id: 'b', name: 'Project B' };
  const snapshot = {
    projects: {
      a: { account: 'developer', repository: 'me/shared', pulls: [] },
      b: { account: 'developer', repository: 'me/shared', pulls: [] },
    },
    notifications: [
      { account: 'developer', repository: 'me/shared', projects: [a, b], event: { key: 'shared', title: 'Shared change', number: 1, kind: 'New comment', read: true } },
      { account: 'developer', repository: 'me/a', projects: [a], event: { key: 'same', title: 'Change A', number: 2, kind: 'New comment', read: true } },
      { account: 'developer', repository: 'me/b', projects: [b], event: { key: 'same', title: 'Change B', number: 3, kind: 'New comment', read: true } },
    ],
  };
  let fail = true;
  native.invoke.mockImplementation(async (command, params) => {
    if (command === 'pull_requests_refresh') return structuredClone(snapshot);
    if (command !== 'pull_requests_set_read' && command !== 'pull_requests_dismiss') return;
    if (fail) {
      // Fails after the confirmation has closed, while the Delete button is still disabled.
      if (command === 'pull_requests_dismiss') await new Promise((resolve) => setTimeout(resolve, 20));
      throw new Error('Write failed');
    }
    const selected = ({ repository, event }: typeof snapshot.notifications[number]) =>
      params.eventsByRepository[repository]?.includes(event.key);
    if (command === 'pull_requests_dismiss') {
      snapshot.notifications = snapshot.notifications.filter((item) => !selected(item));
    } else {
      for (const item of snapshot.notifications.filter(selected)) item.event.read = params.read;
    }
  });
  render(<QueryClientProvider client={new QueryClient()}><TooltipProvider><AppShell /><Toaster /></TooltipProvider></QueryClientProvider>);
  fireEvent.click(screen.getByRole('button', { name: 'Pull Requests' }));
  await screen.findByRole('tab', { name: /^Inbox.*0/ });
  chooseView(/^Inbox/);
  await filterByProject('Project A');
  const list = within(await screen.findByRole('region', { name: 'Inbox' }));
  const filter = within(list.getByRole('group', { name: 'Filter notifications' }));
  expect(filter.getByRole('button', { name: 'Unread', pressed: true })).toBeTruthy();
  await list.findByText('No unread PR notifications.');
  fireEvent.click(filter.getByRole('button', { name: 'Read' }));
  const selectAll = () => list.getByRole<HTMLInputElement>('checkbox', { name: 'Select all visible notifications' });
  fireEvent.click(list.getByRole('checkbox', { name: /^Select Change A/ }));
  expect(selectAll().indeterminate).toBe(true);
  const markUnread = list.getByRole<HTMLButtonElement>('button', { name: 'Mark as unread' });
  fireEvent.click(markUnread);
  const error = await screen.findByRole('alert');
  expect(error.textContent).toContain('Try again');
  fireEvent.click(within(error).getByRole('button', { name: 'Dismiss' }));
  expect(markUnread.disabled).toBe(false);
  expect(list.getByRole<HTMLInputElement>('checkbox', { name: /^Select Change A/ }).checked).toBe(true);

  fail = false;
  fireEvent.click(markUnread);
  expect(native.invoke).toHaveBeenLastCalledWith('pull_requests_set_read', {
    account: 'developer', read: false, eventsByRepository: { 'me/a': ['same'] },
  });
  await screen.findByRole('button', { name: 'Pull Requests, 1 unread' });
  expect(list.queryByRole('button', { name: /^Change A/ })).toBeNull();
  fireEvent.click(filter.getByRole('button', { name: 'Unread' }));
  fireEvent.click(selectAll());
  expect(selectAll().checked).toBe(true);
  expect(list.queryByRole('button', { name: /^Shared change/ })).toBeNull();
  fireEvent.click(list.getByRole('button', { name: 'Mark as read' }));
  expect(native.invoke).toHaveBeenLastCalledWith('pull_requests_set_read', {
    account: 'developer', read: true, eventsByRepository: { 'me/a': ['same'] },
  });
  await list.findByText('No unread PR notifications.');

  fireEvent.click(filter.getByRole('button', { name: 'All' }));
  fireEvent.click(selectAll());
  await filterByProject('All projects');
  expect(selectAll().checked).toBe(false);
  expect(list.queryByRole('button', { name: 'Delete' })).toBeNull();
  fireEvent.click(list.getByRole('checkbox', { name: /^Select Change B/ }));
  const deleteSelected = list.getByRole('button', { name: 'Delete' });
  fireEvent.click(deleteSelected);
  const dismissed = () => native.invoke.mock.calls.filter(([command]) => command === 'pull_requests_dismiss');
  let confirmation = within(screen.getByRole('alertdialog', { name: 'Delete notification?' }));
  expect(confirmation.getByText('Deleted notifications do not come back. New pull request activity still appears in the inbox.')).toBeTruthy();
  fireEvent.click(confirmation.getByRole('button', { name: 'Cancel' }));
  await waitFor(() => expect(document.activeElement).toBe(deleteSelected));
  expect(dismissed()).toHaveLength(0);
  expect(list.getByRole<HTMLInputElement>('checkbox', { name: /^Select Change B/ }).checked).toBe(true);

  fail = true;
  fireEvent.click(deleteSelected);
  fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Delete' }));
  const deleteError = await screen.findByRole('alert');
  expect(deleteError.textContent).toContain('Could not delete notifications');
  await waitFor(() => expect(document.activeElement).toBe(deleteSelected));
  expect(list.getByRole<HTMLInputElement>('checkbox', { name: /^Select Change B/ }).checked).toBe(true);
  fireEvent.click(within(deleteError).getByRole('button', { name: 'Dismiss' }));
  fail = false;
  native.invoke.mockClear();

  fireEvent.click(deleteSelected);
  expect(dismissed()).toHaveLength(0);
  fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Delete' }));
  expect(screen.queryByRole('alertdialog')).toBeNull();
  expect(native.invoke).toHaveBeenLastCalledWith('pull_requests_dismiss', {
    account: 'developer', eventsByRepository: { 'me/b': ['same'] },
  });
  await waitFor(() => expect(list.queryByRole('button', { name: /^Change B/ })).toBeNull());
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
  await screen.findByRole('button', { name: 'Refresh' });
  expect(list.queryByRole('button', { name: /^Change B/ })).toBeNull();
  expect(list.getByRole('button', { name: /^Change A/ })).toBeTruthy();

  fireEvent.click(list.getByRole('checkbox', { name: /^Select Shared change/ }));
  fireEvent.click(list.getByRole('button', { name: 'Delete: Change A' }));
  expect(dismissed()).toHaveLength(1);
  confirmation = within(screen.getByRole('alertdialog', { name: 'Delete notification?' }));
  fireEvent.click(confirmation.getByRole('button', { name: 'Delete' }));
  expect(native.invoke).toHaveBeenLastCalledWith('pull_requests_dismiss', {
    account: 'developer', eventsByRepository: { 'me/a': ['same'] },
  });
  await waitFor(() => expect(list.queryByRole('button', { name: /^Change A/ })).toBeNull());
  expect(list.getByRole<HTMLInputElement>('checkbox', { name: /^Select Shared change/ }).checked).toBe(true);
});

it('opens a separate PR screen, filters content and routes unread events without changing what is on view', async () => {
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
    notifications: [
      { account: 'developer', repository: 'me/b', projects: [{ id: 'b', name: 'Project B' }],
        event: { key: 'same-key', title: 'Requested change', number: 4, kind: 'Review requested', read: false } },
      { account: 'developer', repository: 'me/a', projects: [{ id: 'a', name: 'Project A' }],
        event: { key: 'same-key', title: 'Own change', number: 4, kind: 'New comment', read: false } },
    ],
  } : undefined);
  render(<QueryClientProvider client={new QueryClient()}><TooltipProvider><AppShell /></TooltipProvider></QueryClientProvider>);

  const icon = await screen.findByRole('button', { name: 'Pull Requests, 2 unread' });
  const projects = screen.getByRole('button', { name: 'Projects', current: 'page' });
  expect(screen.getByRole('navigation', { name: 'Views' }).querySelector('button')).toBe(projects);
  expect(icon.querySelector('[data-slot="unread-dot"]')).toBeTruthy();
  const collapse = screen.getByRole('button', { name: 'Collapse navigation' });
  expect(collapse.getAttribute('aria-expanded')).toBe('true');
  expect(projects.textContent).toBe('Projects');
  expect(icon.textContent).toBe('Pull Requests');
  expect(screen.getByRole('navigation', { name: 'Project sidebar' })).toBeTruthy();
  fireEvent.click(icon);
  expect(icon.getAttribute('aria-current')).toBe('page');
  expect(screen.queryByRole('navigation', { name: 'Project sidebar' })).toBeNull();
  expect(screen.queryByRole('navigation', { name: 'Select project' })).toBeNull();
  expect(icon.textContent).toBe('Pull Requests');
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
  expect(screen.getByRole('button', { name: 'me/a', expanded: true })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'me/b', expanded: true })).toBeTruthy();
  const ownRow = within(screen.getByRole('table', { name: 'me/a' })).getByRole('button', { name: /^Own change/ });
  expect(within(ownRow).getByText('CI failed')).toBeTruthy();
  expect(ownRow.querySelector('time')?.dateTime).toBe('2026-11-25T09:30:00Z');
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
  const toggleA = overview.getByRole('button', { name: 'me/a', expanded: true });
  fireEvent.click(toggleA);
  expect(toggleA.getAttribute('aria-expanded')).toBe('false');
  expect(overview.queryByRole('table', { name: 'me/a' })).toBeNull();
  expect(within(overview.getByRole('table', { name: 'me/b' })).getByRole('button', { name: /^Requested change/ })).toBeTruthy();
  const contributorRow = overview.getByRole('button', { name: /^Contributor change/ });
  expect(within(contributorRow).getByText('contributor')).toBeTruthy();
  expect(contributorRow.querySelector('img')?.getAttribute('src')).toBe('https://avatars.githubusercontent.com/u/2');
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
  fireEvent.click(reopenedOverview.getByRole('button', { name: 'me/a', expanded: false }));
  expect(within(reopenedOverview.getByRole('table', { name: 'me/a' })).getByRole('button', { name: /^Own change/ })).toBeTruthy();
  chooseView(/^Inbox.*2/);
  fireEvent.click(screen.getByRole('button', { name: /^Requested change.*Open on GitHub/ }));
  await screen.findByRole('button', { name: 'Pull Requests, 1 unread' });
  expect(icon.querySelector('[data-slot="unread-dot"]')).toBeTruthy();
  expect(native.invoke).toHaveBeenCalledWith('pull_request_open', { repository: 'me/b', number: 4 });
  expect(picker.textContent).toBe('All projects');
  expect(screen.getByRole('tab', { name: /^Inbox.*1/, selected: true })).toBeTruthy();
  expect(screen.queryByRole('article')).toBeNull();

  await filterByProject('Project A');
  expect(screen.queryByRole('button', { name: /^Requested change/ })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /^Own change.*Open on GitHub/ }));
  expect(native.invoke).toHaveBeenCalledWith('pull_request_open', { repository: 'me/a', number: 4 });
  await waitFor(() => expect(screen.getByRole('button', { name: 'Pull Requests' }).textContent).toBe(''));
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

it('keeps module headings in main and shows the Settings heading once', () => {
  useUiStore.getState().setScreen('projects');
  useUiStore.getState().showSession('a', 'session-a');
  native.invoke.mockResolvedValue({ projects: {}, notifications: [] });
  render(<QueryClientProvider client={new QueryClient()}><TooltipProvider><AppShell /></TooltipProvider></QueryClientProvider>);

  fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
  expect(screen.getByRole('button', { name: 'Settings', current: 'page' })).toBeTruthy();
  const main = screen.getByRole('main');
  const settingsNav = screen.getByRole('navigation', { name: 'Settings sections' });
  expect(main.contains(settingsNav)).toBe(false);
  expect(main.contains(screen.getByRole('heading', { name: 'Settings' }))).toBe(true);
  expect(within(settingsNav.parentElement!).queryByText('Settings')).toBeNull();
  expect(main.contains(screen.getByRole('heading', { name: 'Settings: appearance' }))).toBe(true);
  fireEvent.click(within(settingsNav).getByRole('button', { name: 'Notifications' }));
  expect(main.contains(screen.getByRole('heading', { name: 'Settings: notifications' }))).toBe(true);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.queryByRole('region', { name: 'Session on view' })).toBeNull();

  fireEvent.click(screen.getByRole('button', { name: 'Skills' }));
  expect(screen.getByRole('button', { name: 'Skills', current: 'page' })).toBeTruthy();
  const picker = within(screen.getByRole('navigation', { name: 'Select project' }));
  expect(picker.getByRole('button', { name: 'Project A', current: true })).toBeTruthy();
  expect(picker.queryByRole('button', { name: 'All projects' })).toBeNull();
  expect(picker.getByRole('button', { name: 'Local Folder' })).toBeTruthy();
  fireEvent.click(picker.getByRole('button', { name: 'Project B' }));
  expect(screen.getByRole('main').contains(screen.getByText('Project skill configuration: b'))).toBe(true);
  expect(useUiStore.getState()).toMatchObject({ projectId: 'a', sessionByProject: { a: 'session-a' } });
  expect(screen.queryByRole('navigation', { name: 'Settings sections' })).toBeNull();

  fireEvent.click(screen.getByRole('button', { name: 'Pull Requests' }));
  expect(screen.queryByRole('navigation', { name: 'Select project' })).toBeNull();
  const pullRequests = screen.getByRole('region', { name: 'Pull Requests' });
  const pullRequestsHeader = within(pullRequests).getByRole('heading', { name: 'Pull Requests' }).closest('header');
  expect(pullRequestsHeader?.contains(within(pullRequests).getByRole('combobox', { name: 'Filter by project' }))).toBe(true);
  const pullRequestsSidebar = within(pullRequests).getByRole('complementary', { name: 'Pull request navigation' });
  const views = within(pullRequestsSidebar).getByRole('tablist', { name: 'Pull request views' });
  expect(views.getAttribute('aria-orientation')).toBe('vertical');
  expect(within(views).getAllByRole('tab')).toHaveLength(4);
  expect(within(pullRequests).getByRole('button', { name: /Refresh/ })).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: 'Projects' }));
  expect(main.contains(screen.getByRole('heading', { name: 'Projects' }))).toBe(true);
});

it('keeps readable details through an offline refresh and removes them when access is lost', async () => {
  useUiStore.getState().setScreen('projects');
  useUiStore.getState().showSession('a', 'session-a');
  const snapshot = {
    projects: {
      a: { account: 'developer', repository: 'me/a', pulls: [{ number: 4, title: 'Private change', role: 'authored', isDraft: true,
        reviewDecision: null, ci: null, mergeStateStatus: 'UNKNOWN', baseRefName: 'main' }] },
    },
    notifications: [],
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

it('lists Inbox events once in time order and opens merged PRs without choosing a project', async () => {
  useUiStore.getState().setScreen('projects');
  useUiStore.getState().showSession('a', 'session-a');
  native.invoke.mockImplementation(async (command) => command === 'pull_requests_refresh' ? {
    projects: { a: { account: 'developer', repository: 'me/shared', pulls: [] }, b: { account: 'developer', repository: 'me/shared', pulls: [] } },
    notifications: [
      { account: 'developer', repository: 'me/shared', projects: [{ id: 'a', name: 'Project A' }, { id: 'b', name: 'Project B' }],
        event: { key: 'done', title: 'No longer tracked', number: 4, kind: 'New comment', read: false, at: '2026-12-12T11:00:00Z' } },
      { account: 'developer', repository: 'me/shared', projects: [{ id: 'b', name: 'Project B' }],
        event: { key: 'older', title: 'Older change', number: 3, kind: 'Approved', read: false, at: '2026-12-11T11:00:00Z' } },
      { account: 'developer', repository: 'me/shared', projects: [{ id: 'a', name: 'Project A' }],
        event: { key: 'oldest', title: 'Oldest change', number: 2, kind: 'Approved', read: false, at: '2026-12-10T11:00:00Z' } },
    ],
  } : undefined);
  render(<QueryClientProvider client={new QueryClient()}><TooltipProvider><AppShell /></TooltipProvider></QueryClientProvider>);
  fireEvent.click(await screen.findByRole('button', { name: 'Pull Requests, 3 unread' }));
  expect(screen.queryByRole('region', { name: 'Inbox' })).toBeNull();
  chooseView(/^Inbox/);
  const inbox = within(screen.getByRole('region', { name: 'Inbox' }));
  const titles = () => inbox.getAllByRole('button', { name: /Open on GitHub/ }).map((button) => button.textContent);
  expect(titles()).toEqual(['No longer tracked', 'Older change', 'Oldest change']);
  for (const name of ['No longer tracked · #4', 'Older change · #3', 'Oldest change · #2']) {
    const title = inbox.getByRole('button', { name: `${name} · Open on GitHub (Unread)` });
    expect(title.querySelector('svg.lucide-external-link')?.getAttribute('aria-hidden')).toBe('true');
  }
  await filterByProject('Project A');
  expect(titles()).toEqual(['No longer tracked', 'Oldest change']);
  await filterByProject('All projects');
  const notification = inbox.getByRole('button', { name: /^No longer tracked.*Open on GitHub/ });
  expect(notification.hasAttribute('aria-expanded')).toBe(false);
  fireEvent.click(notification);
  expect(native.invoke).toHaveBeenCalledWith('pull_request_open', { repository: 'me/shared', number: 4 });
  await screen.findByRole('button', { name: 'Pull Requests, 2 unread' });
  expect(native.invoke.mock.calls.some(([command]) => command === 'pull_request_detail')).toBe(false);
  expect(screen.queryByRole('group', { name: 'Choose a project' })).toBeNull();
  expect(screen.getByRole('tab', { name: /^Inbox/, selected: true })).toBeTruthy();
});

it.each([false, true])('delivers new PR notifications on the Projects screen (macOS: %s)', async (mac) => {
  native.mac = mac;
  useUiStore.getState().setScreen('projects');
  useUiStore.getState().showSession('a', 'session-a');
  const client = new QueryClient();
  const snapshot = {
    projects: {
      a: { account: 'developer', repository: 'me/a', pulls: [] },
      b: { account: 'developer', repository: 'me/b', pulls: [] },
    },
  };
  const notifications = [{ account: 'developer', repository: 'me/b', projects: [{ id: 'b', name: 'Project B' }],
    event: { key: 'review', title: 'Check permissions', number: 9, kind: 'Review requested', read: false } }];
  let hasUpdate = false;
  native.invoke.mockImplementation(async (command) => command === 'pull_requests_refresh'
    ? { ...snapshot, notifications: hasUpdate ? notifications : [] } : undefined);
  render(<QueryClientProvider client={client}><TooltipProvider><AppShell /><Toaster /></TooltipProvider></QueryClientProvider>);
  const navigation = within(screen.getByRole('navigation', { name: 'Views' }));
  fireEvent.click(navigation.getByRole('button', { name: 'Pull Requests' }));
  await screen.findByRole('tab', { name: /^Inbox.*0/ });
  fireEvent.click(navigation.getByRole('button', { name: 'Projects' }));
  expect(screen.getByRole('region', { name: 'Projects' })).toBeTruthy();
  hasUpdate = true;
  await act(() => client.invalidateQueries({ queryKey: ['pull-requests'] }));
  if (mac) {
    await waitFor(() => expect(native.invoke).toHaveBeenCalledWith('notify', {
      title: 'Pull request · Review requested', body: 'me/b #9 · Check permissions', sound: false, sessionId: null,
    }));
    expect(screen.queryByRole('button', { name: 'View' })).toBeNull();
    await act(() => client.invalidateQueries({ queryKey: ['pull-requests'] }));
    expect(native.invoke.mock.calls.filter(([command]) => command === 'notify')).toHaveLength(1);
    return;
  }
  fireEvent.click(await screen.findByRole('button', { name: 'View' }));
  expect(screen.getByRole('article', { name: 'Check permissions' })).toBeTruthy();
  const description = screen.getByRole('region', { name: 'Description' });
  expect(await within(description).findByText('Details are unavailable.')).toBeTruthy();
  expect(native.invoke.mock.calls.some(([command]) => command === 'pull_request_open')).toBe(false);
  expect(screen.getByRole('combobox', { name: 'Filter by project' }).textContent).toBe('Project B');
  await waitFor(() => expect(screen.getByRole('tab', { name: /^Inbox.*0/ })).toBeTruthy());
  fireEvent.click(screen.getByRole('button', { name: 'Back to list' }));
  expect(screen.getByRole('tab', { name: 'Overview', selected: true })).toBeTruthy();
});

it('shows event chips in Inbox and keeps type chips on toasts', async () => {
  useUiStore.getState().setScreen('projects');
  useUiStore.getState().showSession('a', 'session-a');
  const client = new QueryClient();
  const cases = [
    ['Review requested', 'Warning'],
    ['Changes requested', 'Warning'],
    ['Base branch update required', 'Warning'],
    ['Approved', 'Approved'],
    ['New comment', 'Info'],
    ['New review', 'Info'],
    ['Unknown event', 'Info'],
    ['CI failed', 'Error'],
  ];
  const chipColors: Record<string, string> = {
    Warning: 'bg-attention',
    Approved: 'bg-success',
    Info: 'bg-secondary',
    Error: 'bg-failed',
  };
  const notifications = cases.map(([kind], index) => ({
    account: 'developer',
    repository: 'me/a',
    projects: [{ id: 'a', name: 'Project A' }],
    event: { key: String(index), title: `Change ${index}`, number: index + 1, kind, read: false },
  }));
  let visible = 0;
  native.invoke.mockImplementation(async (command) => command === 'pull_requests_refresh' ? {
    projects: { a: { account: 'developer', repository: 'me/a', pulls: [] }, b: { account: 'developer', repository: 'me/b', pulls: [] } },
    notifications: notifications.slice(0, visible),
  } : undefined);
  render(<QueryClientProvider client={client}><TooltipProvider><AppShell /><Toaster /></TooltipProvider></QueryClientProvider>);
  fireEvent.click(screen.getByRole('button', { name: 'Pull Requests' }));
  await screen.findByRole('tab', { name: /^Inbox.*0/ });
  chooseView(/^Inbox/);
  const section = screen.getByRole('region', { name: 'Inbox' });

  for (const [index, [kind, label]] of cases.entries()) {
    visible += 1;
    await act(() => client.invalidateQueries({ queryKey: ['pull-requests'] }));
    const toast = await screen.findByRole('status');
    expect(within(toast).getByText(label, { exact: true })).toBeTruthy();
    expect(toast.textContent).toContain(kind);
    fireEvent.click(within(toast).getByRole('button', { name: 'Dismiss' }));
    const title = within(section).getByRole('button', { name: new RegExp(`^Change ${index} ·`) });
    expect(within(title.closest('li')!).getByText(kind, { exact: true }).classList.contains(chipColors[label])).toBe(true);
  }

});

it('reads and changes each repository as its own account', async () => {
  useUiStore.getState().setScreen('projects');
  useUiStore.getState().showSession('a', 'session-a');
  const client = new QueryClient();
  const pull = { number: 4, role: 'authored', isDraft: false, reviewDecision: null, ci: null, mergeStateStatus: 'CLEAN', baseRefName: 'main' };
  const event = (account: string, id: string, key: string) => ({
    account, repository: `me/${id}`, projects: [{ id, name: `Project ${id}` }],
    event: { key, title: `Change ${key}`, number: 4, kind: 'New comment', read: false },
  });
  const snapshot = {
    projects: {
      a: { account: 'me', repository: 'me/a', pulls: [{ ...pull, title: 'Change in A' }] },
      b: { account: 'work', repository: 'me/b', pulls: [{ ...pull, title: 'Change in B' }] },
    },
    notifications: [event('me', 'a', '1'), event('work', 'b', '1')],
  };
  native.invoke.mockImplementation(async (command) => command === 'pull_requests_refresh' ? structuredClone(snapshot) : undefined);
  render(<QueryClientProvider client={client}><TooltipProvider><AppShell /><Toaster /></TooltipProvider></QueryClientProvider>);
  fireEvent.click(await screen.findByRole('button', { name: 'Pull Requests, 2 unread' }));
  chooseView(/^Inbox/);
  fireEvent.click(screen.getByRole('checkbox', { name: 'Select all visible notifications' }));
  fireEvent.click(screen.getByRole('button', { name: 'Mark as read' }));
  await screen.findByRole('button', { name: 'Pull Requests' });
  expect(native.invoke.mock.calls.filter(([command]) => command === 'pull_requests_set_read').map(([, args]) => args)).toEqual([
    { account: 'me', read: true, eventsByRepository: { 'me/a': ['1'] } },
    { account: 'work', read: true, eventsByRepository: { 'me/b': ['1'] } },
  ]);

  // Another account reads the repository from now on. Only what happens after that is news.
  snapshot.projects.b.account = 'new';
  snapshot.notifications = [event('new', 'b', '2')];
  await act(() => client.invalidateQueries({ queryKey: ['pull-requests'] }));
  await screen.findByRole('button', { name: 'Pull Requests, 1 unread' });
  expect(screen.queryByRole('status')).toBeNull();
  snapshot.notifications = [event('new', 'b', '2'), event('new', 'b', '3')];
  await act(() => client.invalidateQueries({ queryKey: ['pull-requests'] }));
  expect((await screen.findByRole('status')).textContent).toContain('Change 3');

  chooseView(/^Authored by Me/);
  fireEvent.click(screen.getByRole('button', { name: /^Change in B/ }));
  expect(within(screen.getByRole('article', { name: 'Change in B' })).getByText('@new')).toBeTruthy();
  await waitFor(() => expect(native.invoke).toHaveBeenCalledWith('pull_request_detail', expect.objectContaining({ repository: 'me/b', account: 'new' })));
  expect(native.invoke).toHaveBeenCalledWith('github_item', { account: 'new', repository: 'me/b', number: 4 });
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
    notifications: [],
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
  fireEvent.keyDown(drawer, { key: 'Escape' });
  expect(drawer.style.width).toBe('600px');
  expect(pull.isConnected).toBe(true);
});

it('filters each project by PR state and opens a historical PR', async () => {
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
  const filters = within(await screen.findByRole('group', { name: 'PR status for me/a' }));
  expect(filters.getByRole('button', { name: 'Open', pressed: true })).toBeTruthy();
  fireEvent.click(filters.getByRole('button', { name: 'Merged' }));
  expect(screen.queryByRole('button', { name: /^Change in A/ })).toBeNull();
  expect(screen.getByRole('button', { name: /^Change in B/ })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /^Merged by me/ }));
  const detail = within(screen.getByRole('article', { name: 'Merged by me' }));
  expect(detail.getByText('Merged')).toBeTruthy();
  expect(detail.getByRole('button', { name: 'Add to chat' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Back to list' }));
  const projectFilter = () => within(screen.getByRole('group', { name: 'PR status for me/a' }));
  expect(projectFilter().getByRole('button', { name: 'Merged', pressed: true })).toBeTruthy();
  fireEvent.click(projectFilter().getByRole('button', { name: 'Closed' }));
  expect(screen.getByText('No recently closed pull requests.')).toBeTruthy();

  chooseView(/^Overview/);
  expect(projectFilter().getByRole('button', { name: 'Open', pressed: true })).toBeTruthy();
  fireEvent.click(projectFilter().getByRole('button', { name: 'Closed' }));
  expect(screen.getByRole('button', { name: /^Closed by contributor/ })).toBeTruthy();
  expect(screen.queryByRole('button', { name: /^Merged by me/ })).toBeNull();
  expect(within(screen.getByRole('group', { name: 'PR status for me/b' })).getByRole('button', { name: 'Open', pressed: true })).toBeTruthy();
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
  const review = within(drawer.getByRole('region', { name: 'Review Comments' }));
  expect(review.getByText('Review summary text')).toBeTruthy();
  expect(review.getByText('src/main.rs:5').closest('details')?.nextElementSibling?.textContent).toContain('src/old.rs:9');
  expect(review.getByText('Please split this check.').nextElementSibling).toBeNull();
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
  const shell = { address: 'hc:shell', kind: 'floating-terminal', name: 'Dev shell', cwd: '/dev/app', parent: null, created_ms: 43 };
  let terminals = [shell, { ...shell, address: agent.address, kind: 'session', name: agent.name }];
  let entries = [agent, leftover];
  native.invoke.mockImplementation(async (command) => {
    if (command === 'pull_requests_refresh') return { projects: {}, notifications: [] };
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
  const inventory = within(screen.getByRole('list', { name: 'Open HC terminals' }));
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

it.each([
  [false, 'main', '/worktrees/pr', ['feature']], [true, 'feature', 'new', ['feature']], [true, 'feature', '/worktrees/fork', ['feature', 'pr-4-feature']],
  // The list already knows it.
  ['listed', 'main', '/worktrees/pr', ['feature']], [undefined, 'feature', 'new', ['feature']],
])('opens a pull request in a worktree, and knows a fork (%s) from a branch with the same name', async (fromFork, current, preselected, branches) => {
  const snapshot = detailFixture();
  native.invoke.mockImplementation(async (command) => {
    if (command === 'pull_requests_refresh') return {
      ...snapshot, projects: { ...snapshot.projects, a: { ...snapshot.projects.a, pulls: [
        { ...snapshot.projects.a.pulls[0], reviewDecision: 'REVIEW_REQUIRED', headRefName: 'feature', mergeStateStatus: 'BEHIND' },
      ], worktreePulls: fromFork === 'listed' ? [{ number: 4, headRefName: 'feature', state: 'OPEN', isDraft: false }] : [] } },
    };
    if (command === 'pull_request_detail') return {
      ...emptyDetail, body: 'Improve the save flow.',
      summary: { title: 'Change in A', state: 'open', isDraft: false, baseRefName: 'main', headRefName: 'feature', fromFork: fromFork === 'listed' ? undefined : fromFork },
    };
    if (command === 'git_branches') return { is_repo: true, branches: ['main', 'feature'], checked_out: [], current };
    if (command === 'worktree_list') return branches.map((branch) => ({ path: branch === 'feature' ? '/worktrees/pr' : '/worktrees/fork', branch }));
  });
  renderDetailsShell();
  fireEvent.click(await screen.findByRole('button', { name: /^Change in A/ }));
  await screen.findByText('Improve the save flow.');
  fireEvent.click(screen.getByRole('button', { name: 'Rebase' }));
  const place = screen.getByLabelText<HTMLSelectElement>('Where to run');
  await waitFor(() => expect(place.value).toBe(preselected));
  // Where the branch is already, there is no new worktree to make.
  await waitFor(() => expect([...place.options].map(({ text }) => text))
    .toEqual(['Project folder', ...(preselected === 'new' ? ['New worktree of #4'] : []), ...branches]));
  expect(place.value).toBe(preselected);
  // Its number is another pull request in a project of another repository.
  fireEvent.change(screen.getByLabelText('Project'), { target: { value: 'b' } });
  await waitFor(() => expect([...place.options].map(({ text }) => text)).not.toContain('New worktree of #4'));
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

  fireEvent.click(screen.getByRole('button', { name: 'Open in worktree' }));
  await waitFor(() => expect(useUiStore.getState()).toMatchObject({ screen: 'projects', projectId: 'a', sessionByProject: { a: null } }));
  const ui = useUiStore.getState();
  expect(ui.newSessions[newSessionChats(ui, 'a').current]?.place).toEqual({ kind: 'pull_request', number: 4, branch: 'feature', account: 'developer' });
  // Nothing is made before the first message.
  expect(native.invoke.mock.calls.some(([command]) => command === 'session_create')).toBe(false);
});

it.each([
  { worktreeBranch: 'feature', projectBranch: 'main', preselected: '/worktrees/pr', sent: { kind: 'worktree', path: '/worktrees/pr' } },
  { worktreeBranch: 'other', projectBranch: 'main', preselected: 'new', sent: { kind: 'pull_request', number: 4, account: 'developer' } },
  { worktreeBranch: 'other', projectBranch: 'feature', preselected: '', sent: { kind: 'project' } },
])('prefills Rebase for a PR behind its base and runs it where its branch is ("$preselected")', async ({ worktreeBranch, projectBranch, preselected, sent }) => {
  const snapshot = detailFixture();
  const draft = vi.spyOn(composer, 'setComposerDraft').mockImplementation(() => {});
  native.invoke.mockImplementation(async (command, args) => {
    if (command === 'pull_requests_refresh') return {
      ...snapshot,
      projects: {
        ...snapshot.projects,
        a: { ...snapshot.projects.a, pulls: [
          { ...snapshot.projects.a.pulls[0], mergeStateStatus: 'BEHIND', headRefName: 'feature' },
          { ...snapshot.projects.a.pulls[0], number: 5, title: 'Clean PR', reviewDecision: 'APPROVED' },
        ] },
      },
    };
    if (command === 'pull_request_detail' && args?.number === 5) return { ...emptyDetail, body: 'Waiting for CI and review.' };
    if (command === 'pull_request_detail') return {
      ...emptyDetail,
      body: 'Improve the save flow.',
      summary: { title: 'Change in A', state: 'open', isDraft: false, baseRefName: 'main', headRefName: 'feature', fromFork: false },
    };
    if (command === 'worktree_list') return [{ path: '/worktrees/docs', branch: 'docs' }, { path: '/worktrees/pr', branch: worktreeBranch }];
    if (command === 'git_branches') return { is_repo: true, branches: ['main', 'feature'], checked_out: [], current: projectBranch };
    if (command === 'session_create') return testSession({ id: 'pr-rebase', project_id: 'a' });
  });

  try {
    renderDetailsShell();
    fireEvent.click(await screen.findByRole('button', { name: /^Clean PR/ }));
    await screen.findByText('Waiting for CI and review.');
    expect(screen.queryByRole('button', { name: 'Rebase' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Back to list' }));
    fireEvent.click(screen.getByRole('button', { name: /^Change in A/ }));
    await screen.findByText('Improve the save flow.');
    fireEvent.click(screen.getByRole('button', { name: 'Rebase' }));
    const place = screen.getByLabelText<HTMLSelectElement>('Where to run');
    await waitFor(() => expect([...place.options].map(({ text }) => text)).toEqual(['Project folder', ...(preselected === 'new' ? ['New worktree of #4'] : []), 'docs', worktreeBranch]));
    await waitFor(() => expect(place.value).toBe(preselected));
    expect(Boolean(screen.queryByText(/run on the code of the pull request/))).toBe(preselected === 'new');

    // The same providers as a new session chat.
    const provider = screen.getByLabelText<HTMLSelectElement>('Provider');
    const providers = () => [...provider.options].map(({ text }) => text);
    const open = screen.getByRole<HTMLButtonElement>('button', { name: 'Open session' });
    expect([provider.value, providers()]).toEqual(['claude', ['Claude', 'Codex']]);
    const setProviders = (...values: Parameters<typeof testProviders>) => act(() => useProviderStore.setState({ providers: testProviders(...values) }));
    setProviders([testProvider(), testProvider({ id: 'gone', name: 'Gone', removed: true })], { enabled: false });
    expect([provider.value, providers()]).toEqual(['personal', ['Personal', 'Codex']]);
    setProviders([], { enabled: false }, { enabled: false });
    expect([providers(), open.disabled]).toEqual([['Turn on a provider under Settings → Providers.'], true]);
    setProviders();
    fireEvent.change(provider, { target: { value: 'codex' } });

    fireEvent.click(open);
    await waitFor(() => expect(draft).toHaveBeenCalledWith('pr-rebase', expect.stringContaining('onto main')));
    expect(draft.mock.calls[0]?.[1]).toContain('https://github.com/me/a/pull/4');
    expect(native.invoke).toHaveBeenCalledWith('session_create', { projectId: 'a', place: sent, provider: 'codex', title: 'Rebase me/a #4' });
    expect(useUiStore.getState()).toMatchObject({ screen: 'projects', projectId: 'a', sessionByProject: { a: 'pr-rebase' } });
    expect(native.invoke.mock.calls.some(([command]) => String(command).startsWith('session_prompt'))).toBe(false);
  } finally {
    draft.mockRestore();
  }
});

it('adds only the link of a pull request to a session or a new session that the user picks', async () => {
  let projects: unknown[] = [];
  native.invoke.mockImplementation(async (command) => {
    if (command === 'pull_requests_refresh') return detailFixture();
    if (command === 'project_list') return projects;
    if (command === 'session_list') return [
      testSession({ id: 'session-c', project_id: 'c', title: 'Tidy the docs' }),
      testSession({ id: 'session-a', project_id: 'a', title: 'Fix the save', worktree: true, branch: 'fix-save', work_dir: '/a/fix-save' }),
    ];
  });
  const client = new QueryClient();
  render(<QueryClientProvider client={client}><TooltipProvider><AppShell /><Toaster /></TooltipProvider></QueryClientProvider>);
  fireEvent.click(screen.getByRole('button', { name: 'Pull Requests' }));
  async function openPicker() {
    if (!screen.queryByRole('button', { name: 'Add to chat' })) fireEvent.click(await screen.findByRole('button', { name: /^Change in A/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Add to chat' }));
    return screen.findByRole('dialog', { name: 'Add to chat' });
  }
  /** Opens the select of the chat, whose list sits outside the dialog. */
  function openChats(picker: HTMLElement) {
    fireEvent.click(within(picker).getByRole('button', { name: /^Chat/ }));
    return screen.getByRole('listbox', { name: 'Chats' });
  }

  // Without an open project there is no chat.
  await waitFor(() => expect(client.getQueryData(qk.projects)).toEqual([]));
  let picker = await openPicker();
  expect(within(picker).getByText('Open a project to add this to its chat.')).toBeTruthy();
  fireEvent.keyDown(picker, { key: 'Escape' });

  projects = [{ id: 'c', name: 'Local Folder', path: '/c' }, { id: 'a', name: 'Project A', path: '/a' }];
  await act(() => client.invalidateQueries({ queryKey: qk.projects }));
  picker = await openPicker();
  // The projects of the repository come first, and until the user picks, the chat is a new session of the first one.
  const project = within(picker).getByRole<HTMLSelectElement>('combobox', { name: 'Project' });
  expect([...project.options].map(({ text }) => text)).toEqual(['Project A', 'Local Folder']);
  expect(project.value).toBe('a');
  expect(within(picker).getByRole('button', { name: /^Chat/ }).textContent).toBe('New session');
  // Only the sessions of the chosen project. The search narrows them, and Enter picks the first match.
  expect(within(openChats(picker)).getAllByRole('option').map(({ textContent }) => textContent)).toEqual(['New session', 'Fix the savefix-save']);
  const search = screen.getByRole('combobox', { name: 'Search sessions' });
  fireEvent.change(search, { target: { value: 'SAVE' } });
  expect(within(screen.getByRole('listbox', { name: 'Chats' })).getAllByRole('option').map((option) => option.getAttribute('aria-selected'))).toEqual(['true']);
  expect(screen.getByRole('option', { name: /^Fix the save/ })).toBeTruthy();
  fireEvent.keyDown(search, { key: 'Enter' });
  expect(screen.queryByRole('listbox', { name: 'Chats' })).toBeNull();
  expect(within(picker).getByRole('button', { name: /^Chat/ }).textContent).toBe('Fix the savefix-save');
  fireEvent.click(within(picker).getByRole('button', { name: 'Add to chat' }));
  await waitFor(() => expect(useUiStore.getState()).toMatchObject({ screen: 'projects', projectId: 'a', sessionByProject: { a: 'session-a' } }));
  expect(composer.useDrafts.getState().get('session-a')?.text).toBe('https://github.com/me/a/pull/4');

  fireEvent.click(screen.getByRole('button', { name: 'Pull Requests' }));
  picker = await openPicker();
  fireEvent.change(within(picker).getByRole('combobox', { name: 'Project' }), { target: { value: 'c' } });
  expect(within(picker).getByRole('button', { name: /^Chat/ }).textContent).toBe('New session');
  fireEvent.click(within(picker).getByRole('button', { name: 'Add to chat' }));
  await waitFor(() => expect(useUiStore.getState()).toMatchObject({ screen: 'projects', projectId: 'c', sessionByProject: { c: null } }));
  expect(composer.useDrafts.getState().get(newSessionChats(useUiStore.getState(), 'c').current)?.text).toBe('https://github.com/me/a/pull/4');
  expect(composer.useDrafts.getState().get('session-c')).toBeUndefined();
  expect(native.invoke.mock.calls.some(([command]) => command === 'session_create')).toBe(false);
});
