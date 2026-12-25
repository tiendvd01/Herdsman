import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { TooltipProvider } from '@/components/ui/tooltip';
import { Composer } from '@/components/composer/Composer';
import { IssuesView, useIssueMentions } from '@/components/layout/Issues';
import { useProviderStore } from '@/stores/useProviderStore';
import { useUiStore } from '@/stores/useUiStore';
import { testProvider, testProviders, testSession } from './testSession';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => true, invoke }));
vi.mock('@/lib/platform', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/platform')>(),
  IS_MAC: true,
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
  invoke.mockReset();
  useUiStore.getState().setGitHubAccount(null);
  useUiStore.setState({ projectId: null, sessionByProject: {}, screen: 'projects' });
  useProviderStore.setState(useProviderStore.getInitialState(), true);
});

/** The screen opens on the issues assigned to the user. */
async function openView(name: RegExp) {
  fireEvent.mouseDown(await screen.findByRole('tab', { name }), { button: 0, ctrlKey: false });
}

it('sends one macOS notification for a new unread update to an issue thread', async () => {
  const client = new QueryClient();
  const now = Date.now();
  const mention = {
    threadId: '1', account: 'alice', repository: 'org/app', number: 42, title: 'New issue', reason: 'mention',
    unread: true, updatedAt: '2026-12-01T02:15:00Z',
  };
  invoke.mockImplementation(async (command) => command === 'issue_mentions' ? [{ ...mention }] : undefined);
  const { result } = renderHook(() => useIssueMentions(true), {
    wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  });
  await waitFor(() => expect(result.current.data).toEqual([mention]));
  expect(invoke.mock.calls.filter(([command]) => command === 'notify')).toHaveLength(0);

  mention.updatedAt = new Date(now).toISOString();
  await act(() => client.invalidateQueries({ queryKey: ['issue-mentions'] }));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith('notify', {
    title: 'GitHub issue mention', body: 'org/app #42 · New issue', sound: false, sessionId: null,
  }));
  await act(() => client.invalidateQueries({ queryKey: ['issue-mentions'] }));
  expect(invoke.mock.calls.filter(([command]) => command === 'notify')).toHaveLength(1);

  // An old mention that shows up with a new account or project is not news.
  mention.threadId = '2';
  mention.updatedAt = new Date(now - 3_600_000).toISOString();
  await act(() => client.invalidateQueries({ queryKey: ['issue-mentions'] }));
  await waitFor(() => expect(result.current.data?.[0].threadId).toBe('2'));
  expect(invoke.mock.calls.filter(([command]) => command === 'notify')).toHaveLength(1);
});

it('loads mentions for the selected account and opens the issue matching both filters', async () => {
  useUiStore.getState().setGitHubAccount('alice');
  invoke.mockImplementation(async (command) => {
    if (command === 'issue_mentions') return [
      { threadId: '1', account: 'alice', repository: 'org/app', number: 42, title: 'New issue', reason: 'mention', unread: true, updatedAt: '2026-12-01T02:15:00Z' },
      { threadId: '2', account: 'alice', repository: 'org/app', number: 43, title: 'Read issue', reason: 'assign', unread: false, updatedAt: '2026-12-01T02:10:00Z' },
      { threadId: '3', account: 'alice', repository: 'org/tools', number: 2, title: 'Tools issue', reason: 'mention', unread: true, updatedAt: '2026-12-01T02:00:00Z' },
    ];
    if (command === 'issue_mention_context') return {
      viewer: 'alice', title: 'New issue', body: '', comments: [],
      mentionedComment: { databaseId: 777, author: { login: 'bob' }, body: '@alice ping' },
    };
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
  expect(JSON.parse(localStorage.getItem('herdsman-issue-mentions-unread') ?? '[]')).toContain('2');

  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
  await waitFor(() => expect(invoke.mock.calls.filter(([command]) => command === 'issue_mentions')).toHaveLength(2));
});

it('filters the notifications by the view in the sidebar and closes the open one on a view change', async () => {
  invoke.mockImplementation(async (command) => command === 'issue_mentions' ? [
    { threadId: '1', account: 'alice', repository: 'org/app', number: 1, title: 'Unread mention', reason: 'mention', unread: true, updatedAt: '2026-12-01T02:15:00Z' },
    { threadId: '2', account: 'alice', repository: 'org/app', number: 2, title: 'Read mention', reason: 'mention', unread: false, updatedAt: '2026-12-01T02:10:00Z' },
    { threadId: '3', account: 'alice', repository: 'org/tools', number: 3, title: 'Unread assignment', reason: 'assign', unread: true, updatedAt: '2026-12-01T02:00:00Z' },
  ] : null);
  const titles = () => screen.queryAllByRole('listitem').map((item) => within(item).getByRole('heading').textContent);

  render(<QueryClientProvider client={new QueryClient()}><IssuesView /></QueryClientProvider>);
  await openView(/^Inbox/);
  // The counts are the unread issues of each view.
  expect(await screen.findByRole('tab', { name: /^Inbox.*2$/, selected: true })).toBeTruthy();
  expect(titles()).toEqual(['Unread mention', 'Unread assignment']);
  fireEvent.click(screen.getByRole('button', { name: /^Unread mention.*View issue details/ }));
  expect(screen.getByRole('dialog', { name: 'Issue details' })).toBeTruthy();

  await openView(/^Mentioned.*1$/);
  expect(screen.queryByRole('dialog', { name: 'Issue details' })).toBeNull();
  expect(titles()).toEqual(['Unread mention']);
  fireEvent.click(screen.getByRole('button', { name: 'Read' }));
  expect(titles()).toEqual(['Read mention']);
  fireEvent.click(screen.getByRole('button', { name: 'All' }));
  expect(titles()).toEqual(['Unread mention', 'Read mention']);
});

it('lists the open issues of every account and acts on one as the account of its repository', async () => {
  const issue = { updatedAt: '2026-12-01T02:15:00Z', labels: { nodes: [] }, comments: { totalCount: 0 }, assignees: { nodes: [] }, author: { login: 'carol' } };
  const lists = () => [
    { repository: 'acme/api', account: 'work', issues: { data: [
      { ...issue, number: 1, title: 'Work for me', assignees: { nodes: [{ login: 'work' }] }, labels: { nodes: [{ name: 'bug', color: 'd73a4a' }] } },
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
  expect(screen.getByText('bug')).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: /^Work for me.*View issue details/ }));
  const detail = within(screen.getByRole('dialog', { name: 'Issue details' }));
  expect(await detail.findByText('Fix it')).toBeTruthy();
  expect(detail.getByText('@work')).toBeTruthy();
  expect(detail.queryByRole('button', { name: /^Mark/ })).toBeNull();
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
    number, title, stateReason, updatedAt: '2026-12-01T02:15:00Z', labels: { nodes: [] }, comments: { totalCount: 0 },
    assignees: { nodes: [{ login: 'me' }] }, author: { login: 'carol' },
  });
  let open = [issue(1, 'Open bug')];
  let done = [issue(4, 'Fixed bug', 'COMPLETED'), issue(3, 'Odd idea', 'NOT_PLANNED'), issue(2, 'Same bug', 'DUPLICATE')];
  let offline = false;
  invoke.mockImplementation(async (command, args) => {
    if (command === 'issue_mentions') return [
      { threadId: '1', account: 'me', repository: 'me/app', number: 9, title: 'Ping', reason: 'mention', unread: true, updatedAt: '2026-12-01T02:15:00Z' },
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

it('copies the issue link and keeps the mention unread', async () => {
  invoke.mockImplementation(async (command) => command === 'issue_mentions' ? [{
    threadId: '1', account: 'alice', repository: 'org/app', number: 42, title: 'New issue', reason: 'mention',
    unread: true, updatedAt: '2026-12-01T02:15:00Z',
  }] : undefined);
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('navigator', { clipboard: { writeText } });

  render(<QueryClientProvider client={new QueryClient()}><IssuesView /></QueryClientProvider>);
  await openView(/^Inbox/);
  const copy = await screen.findByRole('button', { name: 'Copy link for org/app #42' });
  await act(async () => { fireEvent.click(copy); });

  expect(writeText).toHaveBeenCalledWith('https://github.com/org/app/issues/42');
  expect(screen.getByRole('button', { name: 'Mark org/app #42 as read' })).toBeTruthy();
  expect(invoke).not.toHaveBeenCalledWith('issue_mention_context', expect.anything());
  expect(invoke).not.toHaveBeenCalledWith('issue_mention_mark_read', expect.anything());
});

it('previews an issue and its mention in Herdsman, then returns focus to the filtered list', async () => {
  useUiStore.getState().setGitHubAccount('alice');
  invoke.mockImplementation(async (command) => {
    if (command === 'issue_mentions') return [{
      threadId: '1', account: 'alice', repository: 'org/app', number: 42, title: 'Broken save button', reason: 'mention',
      unread: true, updatedAt: '2026-12-01T02:15:00Z',
    }];
    if (command === 'issue_mention_context') return {
      viewer: 'alice', title: 'Broken save button', body: '## Steps to reproduce\n\n1. Select **Save**.',
      comments: [{ databaseId: 778, author: { login: 'carol' }, body: 'Confirmed the behavior.' }],
      mentionedComment: { databaseId: 777, author: { login: 'bob' }, body: '@alice can you take a look?' },
    };
  });

  render(<QueryClientProvider client={new QueryClient()}><IssuesView /></QueryClientProvider>);
  await openView(/^Inbox/);
  const trigger = await screen.findByRole('button', { name: /^Broken save button.*View issue details/ });
  const search = screen.getByRole<HTMLInputElement>('searchbox');
  fireEvent.change(search, { target: { value: 'save' } });
  fireEvent.click(trigger);

  const dialog = screen.getByRole('dialog', { name: 'Issue details' });
  const detail = within(dialog);
  expect(detail.getByRole('tab', { name: 'Summary', selected: true })).toBeTruthy();
  expect(await detail.findByRole('heading', { name: 'Steps to reproduce' })).toBeTruthy();
  expect(document.activeElement).toBe(detail.getByRole('heading', { name: 'Broken save button' }));
  expect(invoke).toHaveBeenCalledWith('issue_mention_context', { account: 'alice', repository: 'org/app', number: 42 });

  fireEvent.mouseDown(detail.getByRole('tab', { name: 'Timeline' }), { button: 0, ctrlKey: false });
  const timeline = within(detail.getByRole('tabpanel', { name: 'Timeline' }));
  expect(timeline.getByText('@alice can you take a look?')).toBeTruthy();
  expect(timeline.getByText('Mentions you')).toBeTruthy();
  expect(timeline.getByText('Confirmed the behavior.')).toBeTruthy();
  expect(invoke.mock.calls.some(([command]) => command === 'issue_mention_open' || command === 'issue_mention_mark_read')).toBe(false);

  fireEvent.keyDown(dialog, { key: 'Escape' });
  expect(screen.queryByRole('dialog', { name: 'Issue details' })).toBeNull();
  expect(search.value).toBe('save');
  await waitFor(() => expect(document.activeElement).toBe(trigger));

  fireEvent.click(trigger);
  const reopened = within(screen.getByRole('dialog', { name: 'Issue details' }));
  fireEvent.click(reopened.getByRole('button', { name: 'Open on GitHub' }));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith('issue_mention_open', { repository: 'org/app', number: 42, commentId: 777 }));
  expect(await reopened.findByRole('button', { name: 'Mark org/app #42 as unread' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: /^Broken save button.*View issue details/ })).toBeNull();
  fireEvent.click(reopened.getByRole('button', { name: 'Back to list' }));
  await waitFor(() => expect(document.activeElement).toBe(search));
});

it('keeps the issue preview available when details fail and reloads it on retry', async () => {
  let fail = true;
  invoke.mockImplementation(async (command) => {
    if (command === 'issue_mentions') return [{
      threadId: '1', account: 'alice', repository: 'org/app', number: 28, title: 'Assigned issue', reason: 'assign',
      unread: true, updatedAt: '2026-12-01T02:15:00Z',
    }];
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
  expect(detail.getByRole('button', { name: 'Open on GitHub' })).toBeTruthy();
  fail = false;
  fireEvent.click(detail.getByRole('button', { name: 'Refresh details' }));
  expect(await detail.findByText('Updated description')).toBeTruthy();
  expect(detail.queryByRole('alert')).toBeNull();
});

it.each([
  { reason: 'mention', comment: { databaseId: 2, url: 'https://github.com/org/app/issues/42#issuecomment-2' }, anchor: '#issuecomment-2' },
  { reason: 'mention', comment: { databaseId: 3 }, anchor: '#issuecomment-3' },
  { reason: 'mention', comment: null, anchor: '' },
  { reason: 'assign', comment: { databaseId: 2 }, anchor: '' },
])('opens an editable draft for $reason with link anchor "$anchor"', async ({ reason, comment, anchor }) => {
  const ui = useUiStore.getState();
  ui.setGitHubAccount('alice');
  ui.selectProject('project');
  ui.setScreen('issue-mentions');
  const session = testSession({ id: 'issue-check-session', project_id: 'project', engine: 'codex', title: 'Check org/app #42' });
  let fail = true;
  invoke.mockImplementation(async (command) => {
    if (command === 'issue_mentions') return [
      { threadId: '1', account: 'alice', repository: 'org/app', number: 42, title: 'Fix the issue', reason, unread: true },
    ];
    if (command === 'project_list') return [{ id: 'project', name: 'App' }];
    if (command === 'github_projects') return [{ id: 'project', name: 'App', repository: 'org/app' }];
    if (command === 'worktree_list') return [{ path: '/worktrees/feature', branch: 'feature' }, { path: '/worktrees/bisect', branch: null }];
    if (command === 'issue_mention_context') {
      if (fail) throw { message: 'GitHub is unavailable' };
      return {
        viewer: 'alice', title: 'Fix the issue', body: 'The save button is broken.',
        comments: [{ databaseId: 1, author: { login: 'carol' }, body: 'Earlier note' }],
        mentionedComment: comment && { ...comment, author: { login: 'bob' }, body: '@alice can you take a look?' },
      };
    }
    if (command === 'session_create') return session;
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
  fireEvent.click(await screen.findByRole('button', { name: 'Check with AI for org/app #42' }));
  await screen.findByRole('option', { name: 'App' });
  const open = screen.getByRole<HTMLButtonElement>('button', { name: 'Open session' });
  const place = screen.getByLabelText<HTMLSelectElement>('Where to run');
  await waitFor(() => expect([...place.options].map((option) => option.text)).toEqual(['Project folder', 'feature', 'bisect']));
  expect(place.value).toBe('');
  fireEvent.change(place, { target: { value: '/worktrees/feature' } });
  expect(place.value).toBe('/worktrees/feature');
  fireEvent.change(place, { target: { value: '' } });
  const provider = screen.getByLabelText<HTMLSelectElement>('Provider');
  const providers = () => [...provider.options].map((option) => option.text);
  expect([provider.value, providers()]).toEqual(['claude', ['Claude', 'Codex']]);
  const setProviders = (...values: Parameters<typeof testProviders>) => act(() => useProviderStore.setState({ providers: testProviders(...values) }));
  setProviders([testProvider(), testProvider({ id: 'gone', name: 'Gone', removed: true })], { enabled: false });
  expect([provider.value, providers()]).toEqual(['personal', ['Personal', 'Codex']]);
  setProviders([], { enabled: false }, { enabled: false });
  expect([providers(), open.disabled]).toEqual([['Turn on a provider under Settings → Providers.'], true]);
  setProviders();
  fireEvent.change(provider, { target: { value: 'codex' } });
  fireEvent.click(open);
  expect((await screen.findByRole('alert')).textContent).toContain('GitHub is unavailable');
  expect(invoke.mock.calls.some(([command]) => command === 'session_create')).toBe(false);

  fail = false;
  fireEvent.click(open);
  const draft = await screen.findByLabelText<HTMLTextAreaElement>('Message the agent');
  expect(draft.value.match(/https:\/\/[^\s]+/g)).toEqual([`https://github.com/org/app/issues/42${anchor}`]);
  expect(draft.value).not.toContain('The save button is broken.');
  expect(draft.value).not.toContain('@alice can you take a look?');
  expect(draft.value).not.toContain('Earlier note');
  expect(invoke).toHaveBeenCalledWith('issue_mention_context', { account: 'alice', repository: 'org/app', number: 42 });
  expect(invoke).toHaveBeenCalledWith('session_create', {
    projectId: 'project', place: { kind: 'project' }, provider: 'codex', title: 'Check org/app #42',
  });
  expect(useUiStore.getState()).toMatchObject({ projectId: 'project', sessionByProject: { project: session.id } });
  expect(invoke.mock.calls.some(([command]) => String(command).startsWith('session_prompt'))).toBe(false);
  fireEvent.change(draft, { target: { value: 'Edited before sending' } });
  expect(draft.value).toBe('Edited before sending');
});

const tools = { id: 'tools', name: 'Tools', repository: 'org/tools' };
const app = { id: 'app', name: 'App', repository: 'org/app' };
const fork = { id: 'fork', name: 'App fork', repository: 'org/app' };

it.each([
  { scenario: 'a matching project while another is current', current: 'tools', projects: [tools, app], preselected: 'app' },
  { scenario: 'two matches with one current', current: 'fork', projects: [app, fork, tools], preselected: 'fork' },
  { scenario: 'two matches with none current', current: 'tools', projects: [app, fork, tools], preselected: '' },
  { scenario: 'no match', current: 'tools', projects: [tools], preselected: '' },
])('preselects the Check with AI project by the issue repository: $scenario', async ({ current, projects, preselected }) => {
  useUiStore.getState().selectProject(current);
  invoke.mockImplementation(async (command) => {
    if (command === 'issue_mentions') return [
      { threadId: '1', account: 'alice', repository: 'Org/App', number: 42, title: 'Fix the issue', reason: 'mention', unread: true },
    ];
    if (command === 'github_projects') return projects;
    if (command === 'worktree_list') return [];
  });
  const client = new QueryClient();
  render(<QueryClientProvider client={client}><IssuesView /></QueryClientProvider>);
  await openView(/^Inbox/);
  fireEvent.click(await screen.findByRole('button', { name: 'Check with AI for Org/App #42' }));
  const project = screen.getByLabelText<HTMLSelectElement>('Project');
  await waitFor(() => expect(client.isFetching()).toBe(0));
  expect([...project.options].map((option) => option.text)).toEqual(['Choose a project', ...projects.map(({ name }) => name)]);
  expect(project.value).toBe(preselected);
  const open = screen.getByRole<HTMLButtonElement>('button', { name: 'Open session' });
  expect(open.disabled).toBe(!preselected);

  fireEvent.change(project, { target: { value: 'tools' } });
  expect(project.value).toBe('tools');
  await waitFor(() => expect(open.disabled).toBe(false));
});
