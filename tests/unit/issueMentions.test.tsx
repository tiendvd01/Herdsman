import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { TooltipProvider } from '@/components/ui/tooltip';
import { Composer, useDrafts } from '@/components/composer/Composer';
import { IssuesView, useIssueMentions } from '@/components/layout/Issues';
import type { IssueMention } from '@/lib/api';
import { useUiStore } from '@/stores/useUiStore';
import './messageBox';
import { testSession } from './testSession';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => true, invoke }));
vi.mock('@/lib/platform', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/platform')>(),
  IS_MAC: true,
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
  localStorage.clear();
  invoke.mockReset();
  useUiStore.getState().setGitHubAccount(null);
  useUiStore.setState({ projectId: null, sessionByProject: {}, screen: 'projects', issueToOpen: null });
  useDrafts.setState(new Map(), true);
});

/** The notification of an issue, by default an unread mention in a comment. */
const notification = (threadId: string, number: number, title: string, more: Partial<IssueMention> = {}): IssueMention => ({
  threadId, account: 'alice', repository: 'org/app', number, title, reason: 'mention', unread: true,
  updatedAt: '2026-12-01T02:15:00Z', actor: { login: 'bob' }, actedAt: '2026-12-01T02:15:00Z', commentId: 777, ...more,
});

/** The screen opens on the issues assigned to the user. */
async function openView(name: RegExp) {
  fireEvent.mouseDown(await screen.findByRole('tab', { name }), { button: 0, ctrlKey: false });
}

it('sends one macOS notification for a new mention and none for another update of the issue', async () => {
  const client = new QueryClient();
  const now = Date.now();
  const mention = notification('1', 42, 'New issue');
  invoke.mockImplementation(async (command) => command === 'issue_mentions' ? [{ ...mention }] : undefined);
  const { result } = renderHook(() => useIssueMentions(true), {
    wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  });
  await waitFor(() => expect(result.current.data).toEqual([mention]));
  expect(invoke.mock.calls.filter(([command]) => command === 'notify')).toHaveLength(0);

  mention.updatedAt = mention.actedAt = new Date(now).toISOString();
  await act(() => client.invalidateQueries({ queryKey: ['issue-mentions'] }));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith('notify', {
    title: 'GitHub issue mention', body: 'org/app #42 · New issue', sound: false, sessionId: null, issueThread: '1',
  }));
  mention.updatedAt = new Date(now + 1000).toISOString();
  await act(() => client.invalidateQueries({ queryKey: ['issue-mentions'] }));
  expect(invoke.mock.calls.filter(([command]) => command === 'notify')).toHaveLength(1);

  // An old mention that shows up with a new account or project is not news.
  mention.threadId = '2';
  mention.actedAt = new Date(now - 3_600_000).toISOString();
  await act(() => client.invalidateQueries({ queryKey: ['issue-mentions'] }));
  await waitFor(() => expect(result.current.data?.[0].threadId).toBe('2'));
  expect(invoke.mock.calls.filter(([command]) => command === 'notify')).toHaveLength(1);
});

it('loads mentions for the selected account and opens the issue matching both filters', async () => {
  useUiStore.getState().setGitHubAccount('alice');
  invoke.mockImplementation(async (command) => {
    if (command === 'issue_mentions') return [
      notification('1', 42, 'New issue'),
      notification('2', 43, 'Read issue', { reason: 'assign', unread: false, commentId: null }),
      notification('3', 2, 'Tools issue', { repository: 'org/tools' }),
    ];
  });

  render(<QueryClientProvider client={new QueryClient()}><IssuesView /></QueryClientProvider>);
  await openView(/^Inbox/);
  await screen.findByRole('heading', { name: 'New issue' });
  expect(invoke).toHaveBeenCalledWith('issue_mentions', { githubAccount: 'alice' });
  expect(screen.queryByRole('heading', { name: 'Read issue' })).toBeNull();

  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'org/app' } });
  expect(screen.getAllByRole('listitem')).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: 'Open org/app #42 on GitHub' }));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith('issue_mention_open', { repository: 'org/app', number: 42, commentId: 777 }));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith('issue_mention_mark_read', { account: 'alice', threadId: '1' }));
  await waitFor(() => expect(screen.queryByRole('heading', { name: 'New issue' })).toBeNull());

  fireEvent.click(screen.getByRole('button', { name: 'All' }));
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '' } });
  expect(screen.getAllByRole('listitem')).toHaveLength(3);
  fireEvent.click(screen.getByRole('button', { name: 'Mark org/tools #2 as read' }));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith('issue_mention_mark_read', { account: 'alice', threadId: '3' }));

  fireEvent.click(await screen.findByRole('button', { name: 'Mark org/app #43 as unread' }));
  expect(screen.getByRole('button', { name: 'Mark org/app #43 as read' })).toBeTruthy();
  expect(JSON.parse(localStorage.getItem('herdsman-issue-mentions-unread') ?? '[]')).toEqual(['org/app#43']);

  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
  await waitFor(() => expect(invoke.mock.calls.filter(([command]) => command === 'issue_mentions')).toHaveLength(2));
});

it('moves through the issues with the keyboard, and leaves the keys to the details and the search', async () => {
  invoke.mockImplementation(async (command) => command === 'issue_mentions'
    ? [notification('1', 1, 'One'), notification('2', 2, 'Two')] : null);
  render(<QueryClientProvider client={new QueryClient()}><main tabIndex={-1}><IssuesView /></main></QueryClientProvider>);
  await openView(/^Inbox/);
  const issue = (name: string) => screen.getByRole('button', { name: new RegExp(`^${name}.*View issue details`) });
  await screen.findByRole('heading', { name: 'One' });
  const press = (key: string) => {
    fireEvent.keyDown(document.activeElement!, { key });
    return document.activeElement;
  };
  const search = screen.getByRole('searchbox');
  search.focus();
  expect(press('j')).toBe(search);
  // The command palette leaves the focus here.
  const main = screen.getByRole('main');
  main.focus();
  expect(press('ArrowUp')).toBe(main);
  expect(press('ArrowDown')?.textContent).toContain('org/app');
  expect(press('ArrowDown')).toBe(issue('One'));
  expect(press('j')).toBe(issue('Two'));
  expect(press('k')).toBe(issue('One'));
  fireEvent.click(issue('One'));
  const heading = document.activeElement;
  expect(screen.getByRole('dialog', { name: 'Issue details' }).contains(heading)).toBe(true);
  expect(press('ArrowDown')).toBe(heading);
});

it('filters the notifications by what happened and closes the open one on a view change', async () => {
  invoke.mockImplementation(async (command) => command === 'issue_mentions' ? [
    notification('1', 1, 'Unread mention'),
    notification('2', 2, 'Read mention', { unread: false }),
    notification('3', 3, 'Unread assignment', { repository: 'org/tools', reason: 'assign', actor: { login: 'carol' }, commentId: null }),
  ] : null);
  const titles = () => screen.queryAllByRole('listitem').map((item) => within(item).getByRole('heading').textContent);

  render(<QueryClientProvider client={new QueryClient()}><IssuesView /></QueryClientProvider>);
  await openView(/^Inbox/);
  expect(await screen.findByRole('tab', { name: /^Inbox.*2$/, selected: true })).toBeTruthy();
  expect(titles()).toEqual(['Unread mention', 'Unread assignment']);
  const [mentioned, assigned] = screen.getAllByRole('listitem');
  expect(mentioned.textContent).toContain('Mentionedbob');
  expect(assigned.textContent).toContain('Assignedcarol');

  fireEvent.click(screen.getByRole('button', { name: 'Mentioned' }));
  expect(titles()).toEqual(['Unread mention']);
  fireEvent.click(screen.getByRole('button', { name: 'All' }));
  expect(titles()).toEqual(['Unread mention', 'Read mention']);
  fireEvent.click(screen.getByRole('button', { name: 'Assigned' }));
  expect(titles()).toEqual(['Unread assignment']);
  fireEvent.click(screen.getByRole('button', { name: 'Any activity' }));

  fireEvent.click(screen.getByRole('button', { name: /^Unread mention.*View issue details/ }));
  expect(screen.getByRole('dialog', { name: 'Issue details' })).toBeTruthy();
  await openView(/^Overview/);
  expect(screen.queryByRole('dialog', { name: 'Issue details' })).toBeNull();
});

it('lists the open issues of every account and acts on one as the account of its repository', async () => {
  const issue = { updatedAt: '2026-12-01T02:15:00Z', comments: { totalCount: 0 }, assignees: { nodes: [] }, author: { login: 'carol' } };
  const lists = () => [
    { repository: 'acme/api', account: 'work', issues: { data: [
      { ...issue, number: 1, title: 'Work for me', assignees: { nodes: [{ login: 'work' }] } },
      { ...issue, number: 2, title: 'Work of the other account', assignees: { nodes: [{ login: 'me' }] } },
    ] } },
    { repository: 'me/app', account: 'me', issues: { data: [{ ...issue, number: 3, title: 'Own idea', author: { login: 'Me' } }] } },
    { repository: 'me/closed', account: 'me', issues: { error: { code: 'access', message: 'No access.' } } },
  ];
  let offline = false;
  invoke.mockImplementation(async (command) => {
    if (command === 'issue_mentions') return [];
    if (command === 'issue_list') return offline ? lists().map((list) => ({ ...list, issues: { error: { code: 'offline', message: 'No answer.' } } })) : lists();
    if (command === 'issue_mention_context') return { viewer: 'work', title: 'Work for me', body: 'Fix it', comments: [], mentionedComment: null };
  });
  const titles = () => screen.queryAllByRole('listitem').map((item) => within(item).getByRole('heading').textContent);
  const titlesIn = async (name: RegExp) => {
    await openView(name);
    return titles();
  };

  render(<QueryClientProvider client={new QueryClient()}><IssuesView /></QueryClientProvider>);
  expect(await screen.findByRole('tab', { name: /^Assigned to Me.*1$/, selected: true })).toBeTruthy();
  expect(titles()).toEqual(['Work for me']);
  expect(screen.getByRole('alert').textContent).toBe('me/closed · No access.');
  expect(await titlesIn(/^Created by Me.*1$/)).toEqual(['Own idea']);
  expect(await titlesIn(/^Overview/)).toEqual(['Work for me', 'Work of the other account', 'Own idea']);
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'acme/api #1' } });
  expect(titles()).toEqual(['Work for me']);

  fireEvent.click(screen.getByRole('button', { name: /^Work for me.*View issue details/ }));
  const detail = within(screen.getByRole('dialog', { name: 'Issue details' }));
  expect(await detail.findByText('Fix it')).toBeTruthy();
  expect(detail.getByText('@work')).toBeTruthy();
  expect(detail.getByRole('button', { name: 'Mark acme/api #1 as unread' })).toBeTruthy();
  expect(invoke).toHaveBeenCalledWith('issue_mention_context', { account: 'work', repository: 'acme/api', number: 1 });
  expect(invoke).toHaveBeenCalledWith('github_item', { account: 'work', repository: 'acme/api', number: 1 });
  fireEvent.click(detail.getByRole('button', { name: 'Back to list' }));

  offline = true;
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
  expect(await screen.findByText('acme/api · Showing last known data. No answer.')).toBeTruthy();
  expect(titles()).toEqual(['Work for me']);
});

it('lists the latest closed issues on demand and keeps the numbers of the open ones', async () => {
  const issue = (number: number, title: string, stateReason: string | null = null) => ({
    number, title, stateReason, updatedAt: '2026-12-01T02:15:00Z', comments: { totalCount: 0 },
    assignees: { nodes: [{ login: 'me' }] }, author: { login: 'carol' },
  });
  let open = [issue(1, 'Open bug')];
  let done = [issue(4, 'Fixed bug', 'COMPLETED'), issue(3, 'Odd idea', 'NOT_PLANNED'), issue(2, 'Same bug', 'DUPLICATE')];
  let offline = false;
  invoke.mockImplementation(async (command, args) => {
    if (command === 'issue_mentions') return [
      notification('1', 9, 'Ping', { account: 'me', repository: 'me/app' }),
    ];
    if (command === 'issue_list') return [
      { repository: 'me/app', account: 'me', issues: args.closed && offline ? { error: { code: 'offline', message: 'No answer.' } } : { data: args.closed ? done : open } },
    ];
    if (command === 'issue_mention_context') return { viewer: 'me', title: 'Open bug', body: 'Fix it', comments: [], mentionedComment: null };
    if (command === 'github_item') return { viewerPermission: 'WRITE', item: {
      id: 'I_1', state: 'OPEN', viewerCanClose: true, viewerCanReopen: true, viewerCanLabel: true, viewerCanAssign: true, labels: { nodes: [] }, assignees: { nodes: [] },
    } };
    if (command === 'github_item_action') {
      done = [issue(1, 'Open bug', 'COMPLETED'), ...done];
      open = [];
    }
  });
  const titles = () => screen.queryAllByRole('listitem').map((item) => within(item).getByRole('heading', { level: 3 }).textContent);
  const reads = (closed: boolean) => invoke.mock.calls.filter(([command, args]) => command === 'issue_list' && args.closed === closed).length;
  const choose = (name: string) => fireEvent.click(within(screen.getByRole('group', { name: 'Issue state' })).getByRole('button', { name }));
  const hint = () => screen.queryByText('Only the latest closed issues, not all of them.');

  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { staleTime: 2000 } } })}><IssuesView /></QueryClientProvider>);
  expect(await screen.findByRole('heading', { name: 'Open bug' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Open', pressed: true })).toBeTruthy();
  expect(hint()).toBeNull();
  expect(reads(true)).toBe(0);

  choose('Closed');
  expect(screen.getByRole('status').textContent).toBe('Loading closed issues…');
  expect(await screen.findByRole('heading', { name: 'Fixed bug' })).toBeTruthy();
  expect(titles()).toEqual(['Fixed bug', 'Odd idea', 'Same bug']);
  expect(screen.getAllByRole('listitem').map((item) => within(item).queryByText(/^(Completed|Not planned|Duplicate)$/)?.textContent)).toEqual([undefined, 'Not planned', 'Duplicate']);
  expect(hint()).toBeTruthy();
  expect(screen.getByRole('tab', { name: /^Assigned to Me.*1$/, selected: true })).toBeTruthy();

  await openView(/^Created by Me.*0$/);
  expect(screen.getByText('No closed issues created by you.')).toBeTruthy();
  expect(hint()).toBeNull();
  await openView(/^Inbox.*1$/);
  expect(titles()).toEqual(['Ping']);
  expect(screen.queryByRole('group', { name: 'Issue state' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Unread', pressed: true })).toBeTruthy();
  await openView(/^Overview/);
  expect(titles()).toEqual(['Fixed bug', 'Odd idea', 'Same bug']);
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'nothing' } });
  expect(screen.getByText('No closed issues match your filters.')).toBeTruthy();
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '' } });
  expect(reads(true)).toBe(1);

  offline = true;
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
  expect(await screen.findByText('me/app · Showing last known data. No answer.')).toBeTruthy();
  expect(titles()).toEqual(['Fixed bug', 'Odd idea', 'Same bug']);
  offline = false;

  // A closed issue goes to the other list and its details stay.
  choose('Open');
  fireEvent.click(screen.getByRole('button', { name: /^Open bug.*View issue details/ }));
  const detail = within(screen.getByRole('dialog', { name: 'Issue details' }));
  fireEvent.click(await detail.findByRole('button', { name: 'Close issue' }));
  expect(await screen.findByRole('tab', { name: /^Assigned to Me.*0$/ }, { timeout: 3000 })).toBeTruthy();
  expect(titles()).toEqual([]);
  expect(detail.getByRole('heading', { name: 'Open bug' })).toBeTruthy();
  choose('Closed');
  expect(await screen.findByRole('button', { name: /^Open bug.*View issue details/, expanded: true })).toBeTruthy();
  expect(titles()).toEqual(['Open bug', 'Fixed bug', 'Odd idea', 'Same bug']);
  expect(screen.getByRole('dialog', { name: 'Issue details' })).toBeTruthy();
});

it('copies the link of the comment and keeps the mention unread', async () => {
  invoke.mockImplementation(async (command) => command === 'issue_mentions' ? [notification('1', 42, 'New issue')] : undefined);
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('navigator', { clipboard: { writeText } });

  render(<QueryClientProvider client={new QueryClient()}><IssuesView /></QueryClientProvider>);
  await openView(/^Inbox/);
  const copy = await screen.findByRole('button', { name: 'Copy link for org/app #42' });
  await act(async () => { fireEvent.click(copy); });

  expect(writeText).toHaveBeenCalledWith('https://github.com/org/app/issues/42#issuecomment-777');
  expect(screen.getByRole('button', { name: 'Mark org/app #42 as read' })).toBeTruthy();
  expect(invoke).not.toHaveBeenCalledWith('issue_mention_context', expect.anything());
  expect(invoke).not.toHaveBeenCalledWith('issue_mention_mark_read', expect.anything());
});

it('opens an issue of the Inbox on the comment with the mention and marks it as read', async () => {
  useUiStore.getState().setGitHubAccount('alice');
  invoke.mockImplementation(async (command) => {
    if (command === 'issue_mentions') return [notification('1', 42, 'Broken save button')];
    if (command === 'issue_mention_context') return {
      viewer: 'alice', title: 'Broken save button', body: '## Steps to reproduce\n\n1. Select **Save**.',
      comments: [{ databaseId: 778, author: { login: 'carol' }, body: 'Confirmed the behavior.' }],
      mentionedComment: { databaseId: 777, author: { login: 'bob' }, body: '@alice can you take a look?' },
    };
  });

  const shown = vi.fn();
  Element.prototype.scrollIntoView = function () { shown(this.textContent); };

  render(<QueryClientProvider client={new QueryClient()}><IssuesView /></QueryClientProvider>);
  await openView(/^Inbox/);
  const trigger = await screen.findByRole('button', { name: /^Broken save button.*View issue details/ });
  const search = screen.getByRole<HTMLInputElement>('searchbox');
  fireEvent.change(search, { target: { value: 'save' } });
  fireEvent.click(trigger);

  const dialog = screen.getByRole('dialog', { name: 'Issue details' });
  const detail = within(dialog);
  const timeline = within(detail.getByRole('tabpanel', { name: 'Timeline' }));
  expect(await timeline.findByText('@alice can you take a look?')).toBeTruthy();
  expect(timeline.getByText('Mentions you')).toBeTruthy();
  expect(timeline.getByText('Confirmed the behavior.')).toBeTruthy();
  expect(shown).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('@alice can you take a look?'));
  expect(document.activeElement).toBe(detail.getByRole('heading', { name: 'Broken save button' }));
  expect(invoke).toHaveBeenCalledWith('issue_mention_context', { account: 'alice', repository: 'org/app', number: 42 });

  expect(invoke).toHaveBeenCalledWith('issue_mention_mark_read', { account: 'alice', threadId: '1' });
  expect(detail.getByRole('button', { name: 'Mark org/app #42 as unread' })).toBeTruthy();
  fireEvent.click(detail.getByRole('button', { name: 'Open #42 on GitHub' }));
  expect(invoke).toHaveBeenCalledWith('issue_mention_open', { repository: 'org/app', number: 42, commentId: 777 });

  // The issue is read now, and leaves the list of unread ones when its details close.
  expect(trigger.isConnected).toBe(true);
  fireEvent.keyDown(dialog, { key: 'Escape' });
  expect(screen.queryByRole('dialog', { name: 'Issue details' })).toBeNull();
  expect(trigger.isConnected).toBe(false);
  expect(search.value).toBe('save');
  await waitFor(() => expect(document.activeElement).toBe(search));
});

it('keeps the issue preview available when details fail and reloads it on retry', async () => {
  let fail = true;
  invoke.mockImplementation(async (command) => {
    if (command === 'issue_mentions') return [notification('1', 28, 'Assigned issue', { reason: 'assign', commentId: null })];
    if (command === 'issue_mention_context') {
      if (fail) throw { message: 'Could not load the discussion.' };
      return { viewer: 'alice', title: 'Assigned issue', body: 'Updated description', comments: [], mentionedComment: null };
    }
  });

  render(<QueryClientProvider client={new QueryClient()}><IssuesView /></QueryClientProvider>);
  await openView(/^Inbox/);
  fireEvent.click(await screen.findByRole('button', { name: /^Assigned issue.*View issue details/ }));
  const detail = within(screen.getByRole('dialog', { name: 'Issue details' }));
  expect((await detail.findByRole('alert')).textContent).toContain('Could not load the discussion.');
  expect(detail.getByRole('button', { name: 'Open #28 on GitHub' })).toBeTruthy();
  fail = false;
  fireEvent.click(detail.getByRole('button', { name: 'Refresh details' }));
  expect(await detail.findByText('Updated description')).toBeTruthy();
  expect(detail.queryByRole('alert')).toBeNull();
});

it('shares the unread flag between the views and opens an unread mention on its comment in each', async () => {
  const issue = (number: number, title: string) => ({
    number, title, createdAt: '2026-11-30T02:15:00Z', updatedAt: '2026-12-01T02:15:00Z', stateReason: null,
    comments: { totalCount: 1 }, author: { login: 'alice' }, assignees: { nodes: [{ login: 'alice' }, { login: 'carol' }] },
  });
  invoke.mockImplementation(async (command) => {
    if (command === 'issue_mentions') return [notification('1', 1, 'New mention')];
    if (command === 'issue_list') return [{ repository: 'org/app', account: 'alice', issues: { data: [issue(1, 'New mention'), issue(2, 'Quiet issue')] } }];
    if (command === 'issue_mention_context') return { viewer: 'alice', title: 'New mention', body: '', comments: [], mentionedComment: { databaseId: 777, author: { login: 'bob' }, body: '@alice ping' } };
  });
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  const unread = () => screen.getAllByRole('listitem').filter((item) => within(item).queryByRole('img', { name: 'Unread' }))
    .map((item) => within(item).getByRole('heading').textContent);
  const actions = () => within(screen.getByRole('group', { name: 'Selected issue actions' }));

  render(<QueryClientProvider client={new QueryClient()}><IssuesView /></QueryClientProvider>);
  await screen.findByRole('heading', { name: 'New mention' });
  for (const view of [/^Overview/, /^Created by Me/, /^Assigned to Me/]) {
    await openView(view);
    await waitFor(() => expect(unread()).toEqual(['New mention']));
  }

  // The bar comes with the first selected issue and offers what fits the selection. A list copies the links of the issues.
  expect(screen.queryByRole('group', { name: 'Selected issue actions' })).toBeNull();
  fireEvent.click(screen.getByRole('checkbox', { name: 'Select org/app #1' }));
  expect(actions().getByText('1 selected')).toBeTruthy();
  fireEvent.click(actions().getByRole('checkbox', { name: 'Select all issues' }));
  expect(actions().getByText('2 selected')).toBeTruthy();
  await act(async () => { fireEvent.click(actions().getByRole('button', { name: 'Copy links' })); });
  expect(writeText).toHaveBeenCalledWith('https://github.com/org/app/issues/1\nhttps://github.com/org/app/issues/2');
  fireEvent.click(actions().getByRole('button', { name: 'Mark as read' }));
  await waitFor(() => expect(unread()).toEqual([]));
  expect(invoke.mock.calls.filter(([command]) => command === 'issue_mention_mark_read')).toEqual([['issue_mention_mark_read', { account: 'alice', threadId: '1' }]]);
  expect(screen.queryByRole('group', { name: 'Selected issue actions' })).toBeNull();

  // An issue without a notification takes the flag too.
  fireEvent.click(screen.getByRole('checkbox', { name: 'Select all issues in org/app' }));
  fireEvent.click(actions().getByRole('button', { name: 'Mark as unread' }));
  expect(unread()).toEqual(['New mention', 'Quiet issue']);
  fireEvent.click(screen.getByRole('checkbox', { name: 'Select org/app #1' }));
  await openView(/^Overview/);
  expect(screen.queryByRole('group', { name: 'Selected issue actions' })).toBeNull();
  expect(unread()).toEqual(['New mention', 'Quiet issue']);

  fireEvent.click(screen.getByRole('button', { name: /^New mention.*View issue details/ }));
  expect(screen.getByRole('tab', { name: 'Timeline', selected: true })).toBeTruthy();
  expect(await screen.findByText('@alice ping')).toBeTruthy();
  expect(unread()).toEqual(['Quiet issue']);
  fireEvent.click(screen.getByRole('button', { name: 'Back to list' }));
  fireEvent.click(screen.getByRole('button', { name: /^New mention.*View issue details/ }));
  expect(screen.getByRole('tab', { name: 'Summary', selected: true })).toBeTruthy();
});

it('opens the issue of a clicked macOS notification on its comment', async () => {
  invoke.mockImplementation(async (command) => {
    if (command === 'issue_mentions') return [notification('1', 1, 'Other'), notification('2', 2, 'Clicked')];
    if (command === 'issue_mention_context') return { viewer: 'alice', title: 'Clicked', body: '', comments: [], mentionedComment: { databaseId: 777, author: { login: 'bob' }, body: '@alice ping' } };
  });
  useUiStore.getState().setIssueToOpen('2');
  render(<QueryClientProvider client={new QueryClient()}><IssuesView /></QueryClientProvider>);
  const detail = within(await screen.findByRole('dialog', { name: 'Issue details' }));
  expect(detail.getByRole('heading', { name: 'Clicked' })).toBeTruthy();
  expect(await detail.findByText('@alice ping')).toBeTruthy();
  expect(screen.getByRole('tab', { name: /^Inbox/, selected: true })).toBeTruthy();
  expect(useUiStore.getState().issueToOpen).toBeNull();
});

it('opens the issue of a link in the conversation before any list is read', async () => {
  invoke.mockImplementation((command) => command === 'issue_mention_context'
    ? Promise.resolve({ viewer: 'alice', title: 'Linked', body: '', comments: [], mentionedComment: null }) : new Promise(() => {}));
  useUiStore.getState().setIssueToOpen({ account: 'alice', repository: 'me/app', number: 7 });
  render(<QueryClientProvider client={new QueryClient()}><IssuesView /></QueryClientProvider>);
  const detail = within(await screen.findByRole('dialog', { name: 'Issue details' }));
  expect(await detail.findByRole('heading', { name: 'Linked' })).toBeTruthy();
  expect(invoke).toHaveBeenCalledWith('issue_mention_context', { account: 'alice', repository: 'me/app', number: 7 });
  expect(useUiStore.getState().issueToOpen).toBeNull();
});

it.each([
  { reason: 'mention', commentId: 2, anchor: '#issuecomment-2' },
  { reason: 'mention', commentId: null, anchor: '' },
  { reason: 'assign', commentId: null, anchor: '' },
] as const)('adds only the link for a $reason with anchor "$anchor" to the session that the user picks', async ({ reason, commentId, anchor }) => {
  const ui = useUiStore.getState();
  ui.setGitHubAccount('alice');
  ui.setScreen('issue-mentions');
  const session = testSession({ id: 'picked', project_id: 'project', title: 'Fix the save' });
  invoke.mockImplementation(async (command) => {
    if (command === 'issue_mentions') return [notification('1', 42, 'Fix the issue', { reason, commentId })];
    if (command === 'project_list') return [{ id: 'project', name: 'App' }];
    if (command === 'session_list') return [session];
    if (command === 'session_list_models') return { models: [] };
    if (command === 'session_list_commands') return { commands: [] };
  });

  const client = new QueryClient();
  function View() {
    const screen = useUiStore((state) => state.screen);
    return screen === 'projects' ? <Composer session={session} status="idle" mode="ask" /> : <IssuesView />;
  }
  render(<QueryClientProvider client={client}><TooltipProvider><View /></TooltipProvider></QueryClientProvider>);
  await openView(/^Inbox/);
  fireEvent.click(await screen.findByRole('button', { name: 'Add org/app #42 to chat' }));
  const picker = await screen.findByRole('dialog', { name: 'Add to chat' });
  fireEvent.click(await within(picker).findByRole('button', { name: /^Chat/ }));
  fireEvent.click(screen.getByRole('option', { name: /^Fix the save/ }));
  fireEvent.click(within(picker).getByRole('button', { name: 'Add to chat' }));

  const draft = await screen.findByLabelText<HTMLTextAreaElement>('Message the agent');
  expect(draft.value).toBe(`https://github.com/org/app/issues/42${anchor}`);
  expect(invoke.mock.calls.some(([command]) => command === 'session_create' || String(command).startsWith('session_prompt'))).toBe(false);
});
