import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { TooltipProvider } from '@/components/ui/tooltip';
import { Composer } from '@/components/composer/Composer';
import type { Session } from '@/lib/types';
import { IssueMentionsView, useIssueMentions } from '@/components/layout/IssueMentions';
import { useUiStore } from '@/stores/useUiStore';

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
  useUiStore.getState().selectWorkspace('project', null);
  useUiStore.getState().setScreen('projects');
});

it('sends one macOS notification for a new unread update to an issue thread', async () => {
  const client = new QueryClient();
  const mention = {
    threadId: '1', repository: 'org/app', number: 42, title: 'New issue', reason: 'mention',
    unread: true, updatedAt: '2026-12-01T02:15:00Z',
  };
  invoke.mockImplementation(async (command) => command === 'issue_mentions' ? [{ ...mention }] : undefined);
  const { result } = renderHook(() => useIssueMentions(true), {
    wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  });
  await waitFor(() => expect(result.current.data).toEqual([mention]));
  expect(invoke.mock.calls.filter(([command]) => command === 'notify')).toHaveLength(0);

  mention.updatedAt = '2026-12-01T02:16:00Z';
  await act(() => client.invalidateQueries({ queryKey: ['issue-mentions'] }));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith('notify', {
    title: 'GitHub issue mention', body: 'org/app #42 · New issue', sound: false, sessionId: null,
  }));
  await act(() => client.invalidateQueries({ queryKey: ['issue-mentions'] }));
  expect(invoke.mock.calls.filter(([command]) => command === 'notify')).toHaveLength(1);
});

it('loads mentions for the selected account and opens the issue matching both filters', async () => {
  useUiStore.getState().setGitHubAccount('alice');
  invoke.mockImplementation(async (command) => {
    if (command === 'issue_mentions') return [
      { threadId: '1', repository: 'org/app', number: 42, title: 'New issue', reason: 'mention', unread: true, updatedAt: '2026-12-01T02:15:00Z' },
      { threadId: '2', repository: 'org/app', number: 43, title: 'Read issue', reason: 'assign', unread: false, updatedAt: '2026-12-01T02:10:00Z' },
      { threadId: '3', repository: 'org/tools', number: 2, title: 'Tools issue', reason: 'mention', unread: true, updatedAt: '2026-12-01T02:00:00Z' },
    ];
    if (command === 'issue_mention_context') return {
      viewer: 'alice', title: 'New issue', body: '', comments: [],
      mentionedComment: { databaseId: 777, author: { login: 'bob' }, body: '@alice ping' },
    };
  });

  render(<QueryClientProvider client={new QueryClient()}><IssueMentionsView /></QueryClientProvider>);
  await screen.findByRole('heading', { name: 'New issue' });
  expect(invoke).toHaveBeenCalledWith('issue_mentions', { githubAccount: 'alice' });
  expect(screen.queryByRole('heading', { name: 'Read issue' })).toBeNull();

  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'org/app' } });
  expect(screen.getAllByRole('listitem')).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: 'Open org/app #42 on GitHub' }));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith('issue_mention_open', { repository: 'org/app', number: 42, commentId: 777 }));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith('issue_mention_mark_read', { githubAccount: 'alice', threadId: '1' }));
  await waitFor(() => expect(screen.queryByRole('heading', { name: 'New issue' })).toBeNull());

  fireEvent.change(screen.getByRole('combobox', { name: 'Read status' }), { target: { value: 'all' } });
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '' } });
  expect(screen.getAllByRole('listitem')).toHaveLength(3);
  fireEvent.click(screen.getByRole('button', { name: 'Mark org/tools #2 as read' }));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith('issue_mention_mark_read', { githubAccount: 'alice', threadId: '3' }));

  fireEvent.click(await screen.findByRole('button', { name: 'Mark org/app #43 as unread' }));
  expect(screen.getByRole('button', { name: 'Mark org/app #43 as read' })).toBeTruthy();
  expect(JSON.parse(localStorage.getItem('herdsman-issue-mentions-unread') ?? '[]')).toContain('2');

  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
  await waitFor(() => expect(invoke.mock.calls.filter(([command]) => command === 'issue_mentions')).toHaveLength(2));
});

it('copies the issue link and keeps the mention unread', async () => {
  invoke.mockImplementation(async (command) => command === 'issue_mentions' ? [{
    threadId: '1', repository: 'org/app', number: 42, title: 'New issue', reason: 'mention',
    unread: true, updatedAt: '2026-12-01T02:15:00Z',
  }] : undefined);
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('navigator', { clipboard: { writeText } });

  render(<QueryClientProvider client={new QueryClient()}><IssueMentionsView /></QueryClientProvider>);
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
      threadId: '1', repository: 'org/app', number: 42, title: 'Broken save button', reason: 'mention',
      unread: true, updatedAt: '2026-12-01T02:15:00Z',
    }];
    if (command === 'issue_mention_context') return {
      viewer: 'alice', title: 'Broken save button', body: '## Steps to reproduce\n\n1. Select **Save**.',
      comments: [{ databaseId: 778, author: { login: 'carol' }, body: 'Confirmed the behavior.' }],
      mentionedComment: { databaseId: 777, author: { login: 'bob' }, body: '@alice can you take a look?' },
    };
  });

  render(<QueryClientProvider client={new QueryClient()}><IssueMentionsView /></QueryClientProvider>);
  const trigger = await screen.findByRole('button', { name: /^Broken save button.*View issue details/ });
  const search = screen.getByRole<HTMLInputElement>('searchbox');
  fireEvent.change(search, { target: { value: 'save' } });
  fireEvent.click(trigger);

  const dialog = screen.getByRole('dialog', { name: 'Issue details' });
  const detail = within(dialog);
  expect(detail.getByRole('tab', { name: 'Summary', selected: true })).toBeTruthy();
  expect(await detail.findByRole('heading', { name: 'Steps to reproduce' })).toBeTruthy();
  expect(document.activeElement).toBe(detail.getByRole('heading', { name: 'Broken save button' }));
  expect(invoke).toHaveBeenCalledWith('issue_mention_context', { githubAccount: 'alice', repository: 'org/app', number: 42 });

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
      threadId: '1', repository: 'org/app', number: 28, title: 'Assigned issue', reason: 'assign',
      unread: true, updatedAt: '2026-12-01T02:15:00Z',
    }];
    if (command === 'issue_mention_context') {
      if (fail) throw { message: 'Could not load the discussion.' };
      return { viewer: 'alice', title: 'Assigned issue', body: 'Updated description', comments: [], mentionedComment: null };
    }
  });

  render(<QueryClientProvider client={new QueryClient()}><IssueMentionsView /></QueryClientProvider>);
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
  ui.selectWorkspace('project', null);
  ui.setScreen('issue-mentions');
  const session: Session = {
    id: 'issue-check-session', workspace_id: 'w1', engine: 'codex', hc_terminal: null,
    title: 'Check org/app #42', status: 'idle', permission_mode: 'ask', model: null,
    engine_session_id: null, last_seen_seq: 0, pinned_tab: true, created_at: 0, updated_at: 0, ended_at: null,
  };
  let fail = true;
  invoke.mockImplementation(async (command) => {
    if (command === 'issue_mentions') return [
      { threadId: '1', repository: 'org/app', number: 42, title: 'Fix the issue', reason, unread: true },
    ];
    if (command === 'project_list') return [{ id: 'project', name: 'App' }];
    if (command === 'github_projects') return [{ id: 'project', name: 'App', repository: 'org/app' }];
    if (command === 'workspace_list') return [
      { id: 'w1', project_id: 'project', name: 'Feature' },
      { id: 'w2', project_id: 'project', name: 'Main' },
    ];
    if (command === 'issue_mention_context') {
      if (fail) throw { message: 'GitHub is unavailable' };
      return {
        viewer: 'alice', title: 'Fix the issue', body: 'The save button is broken.',
        comments: [{ databaseId: 1, author: { login: 'carol' }, body: 'Earlier note' }],
        mentionedComment: comment && { ...comment, author: { login: 'bob' }, body: '@alice can you take a look?' },
      };
    }
    if (command === 'workspace_create') return { workspace: { id: 'w3', project_id: 'project', name: 'Check org/app #42' }, session: { ...session, workspace_id: 'w3' } };
    if (command === 'session_list_models') return { models: [] };
    if (command === 'session_list_commands') return { commands: [] };
  });

  const client = new QueryClient();
  function View() {
    const screen = useUiStore((state) => state.screen);
    return screen === 'projects' ? <Composer session={session} status="idle" mode="ask" /> : <IssueMentionsView />;
  }
  render(<QueryClientProvider client={client}><TooltipProvider><View /></TooltipProvider></QueryClientProvider>);
  fireEvent.click(await screen.findByRole('button', { name: 'Check with AI for org/app #42' }));
  await screen.findByRole('option', { name: 'App' });
  const open = screen.getByRole<HTMLButtonElement>('button', { name: 'Open session' });
  const target = screen.getByLabelText<HTMLSelectElement>('Workspace');
  expect(target.value).toBe('__new__');
  expect([...target.options].map((option) => option.text)).toEqual(['New workspace', 'Feature', 'Main']);
  fireEvent.change(target, { target: { value: 'w1' } });
  expect(target.value).toBe('w1');
  fireEvent.change(target, { target: { value: '__new__' } });
  fireEvent.change(screen.getByLabelText('Engine'), { target: { value: 'codex' } });
  fireEvent.click(open);
  expect((await screen.findByRole('alert')).textContent).toContain('GitHub is unavailable');
  expect(invoke.mock.calls.some(([command]) => command === 'workspace_create')).toBe(false);

  fail = false;
  fireEvent.click(open);
  const draft = await screen.findByLabelText<HTMLTextAreaElement>('Message the agent');
  expect(draft.value.match(/https:\/\/[^\s]+/g)).toEqual([`https://github.com/org/app/issues/42${anchor}`]);
  expect(draft.value).not.toContain('The save button is broken.');
  expect(draft.value).not.toContain('@alice can you take a look?');
  expect(draft.value).not.toContain('Earlier note');
  expect(invoke).toHaveBeenCalledWith('issue_mention_context', { githubAccount: 'alice', repository: 'org/app', number: 42 });
  expect(invoke).toHaveBeenCalledWith('workspace_create', {
    projectId: 'project', name: 'Check org/app #42', dir: { kind: 'project' }, engine: 'codex',
  });
  expect(useUiStore.getState().sessionByWorkspace.w3).toBe(session.id);
  expect(invoke.mock.calls.some(([command]) => command === 'session_prompt')).toBe(false);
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
  useUiStore.getState().selectWorkspace(current, null);
  invoke.mockImplementation(async (command) => {
    if (command === 'issue_mentions') return [
      { threadId: '1', repository: 'Org/App', number: 42, title: 'Fix the issue', reason: 'mention', unread: true },
    ];
    if (command === 'github_projects') return projects;
    if (command === 'workspace_list') return [];
  });
  const client = new QueryClient();
  render(<QueryClientProvider client={client}><IssueMentionsView /></QueryClientProvider>);
  fireEvent.click(await screen.findByRole('button', { name: 'Check with AI for Org/App #42' }));
  const project = screen.getByLabelText<HTMLSelectElement>('Project');
  await waitFor(() => expect(client.isFetching()).toBe(0));
  expect([...project.options].map((option) => option.text)).toEqual(['Choose a project', ...projects.map(({ name }) => name)]);
  expect(project.value).toBe(preselected);
  const open = screen.getByRole<HTMLButtonElement>('button', { name: 'Open session' });
  expect(open.disabled).toBe(!preselected);

  fireEvent.change(project, { target: { value: 'tools' } });
  expect(project.value).toBe('tools');
  expect(open.disabled).toBe(false);
});
