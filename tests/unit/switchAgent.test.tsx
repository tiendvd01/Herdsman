// A session changes its provider from its message box: the draft stays, the messages keep their author, and an ended one goes on.
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SessionView } from '@/components/conversation/SessionView';
import { TooltipProvider } from '@/components/ui/tooltip';
import { qk, useSessionList } from '@/lib/queries';
import type { AgentEvent, Session } from '@/lib/types';
import { useProviderStore } from '@/stores/useProviderStore';
import { useSessionStore } from '@/stores/useSessionStore';
import { useUiStore } from '@/stores/useUiStore';
import { testProvider, testProviders, testSession } from './testSession';
import './messageBox';

afterEach(() => {
  clearMocks();
  vi.restoreAllMocks();
  useSessionStore.getState().release('s1');
  useProviderStore.setState(useProviderStore.getInitialState(), true);
  useUiStore.setState({ statuses: {} });
});

function View() {
  const session = useSessionList().data?.[0];
  return session ? <SessionView session={session} /> : null;
}

it('keeps the draft and the authors while a session goes from Claude to Codex', async () => {
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(120);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(800);
  Element.prototype.scrollIntoView ??= () => {};
  const session = testSession({ title: 'Login', model: 'claude-opus-5-5', engine_session_id: 'c1' });
  const switched: Session = {
    ...session, engine: 'codex', provider_id: 'codex', model: 'gpt-luna', engine_session_id: null, earlier_threads: [{ engine: 'claude', provider_id: 'claude', engine_session_id: 'c1' }],
  };
  let current = session;
  let finish = () => {};
  mockIPC((command) => {
    if (command === 'session_list') return [current];
    if (command === 'session_list_models') return { models: [{ value: current.model!, display_name: current.model!, description: '' }], current: current.model };
    if (command === 'model_catalog') return { models: [{ value: 'gpt-luna', display_name: 'Luna', description: '' }], current: null };
    if (command === 'session_list_commands') return { commands: [] };
    if (command === 'session_switch_agent') return new Promise((resolve) => { finish = () => { current = switched; resolve(switched); }; });
    if (['orchestration_workers', 'project_list', 'worktree_list', 'side_chat_list', 'session_background_tasks'].includes(command)) return [];
    return null;
  });
  const events = (...list: Record<string, unknown>[]) => act(() => {
    let seq = useSessionStore.getState().sessions.s1.lastSeq;
    useSessionStore.getState().applyEvents('s1', list.map((event) => ({ ts: 1, seq: ++seq, ...event }) as AgentEvent), { synced: true });
  });
  const start = (engine: string) => ({ type: 'session_started', engine, model: null, permission_mode: 'ask', cwd: '/', resumed: false });
  const say = (text: string) => ({ type: 'user_message', text, source: 'app' });
  const answer = (text: string) => ({ type: 'assistant_message', message_id: text, blocks: [{ kind: 'text', text }] });

  const client = new QueryClient();
  client.setQueryData(qk.sessionList, [session]);
  render(<QueryClientProvider client={client}><TooltipProvider><View /></TooltipProvider></QueryClientProvider>);
  await waitFor(() => expect(useSessionStore.getState().sessions.s1).toBeTruthy());
  events(start('claude'), say('Plan the login'), answer('Here is the plan'));
  const box = () => screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Message the agent' });
  await waitFor(() => expect(box().disabled).toBe(false));
  expect(await screen.findByRole('button', { name: 'Edit message' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Fork conversation' })).toBeTruthy();
  fireEvent.change(box(), { target: { value: 'Do step 2' } });

  fireEvent.click(screen.getByRole('button', { name: /^Model: / }));
  fireEvent.click(await screen.findByRole('button', { name: 'Codex' }));
  fireEvent.click(await screen.findByRole('option', { name: /Luna/ }));
  await waitFor(() => expect(box().disabled).toBe(true));
  expect([box().value, box().placeholder]).toEqual(['Do step 2', 'Changing the agent…']);
  events({ type: 'agent_switched', from: 'claude', to: 'codex', model: 'gpt-luna', seen_seq: 0 }, start('codex'));
  await act(async () => finish());
  await waitFor(() => expect(box().disabled).toBe(false));
  expect([box().value, box().placeholder]).toEqual(['Do step 2', expect.stringContaining('Message Codex')]);
  expect(screen.getByText('Switched from Claude to Codex')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Edit message' })).toBeNull();

  events(say('Do step 2'), answer('Step 2 is done'), { type: 'status', state: 'idle', kind: null });
  await screen.findByText('Step 2 is done');
  const author = (text: string) => screen.getByText(text).closest('[data-cite-author]')?.getAttribute('data-cite-author');
  expect([author('Here is the plan'), author('Step 2 is done')]).toEqual(['Claude', 'Codex']);
  expect(screen.getAllByRole('button', { name: 'Edit message' })).toHaveLength(1);
  const own = within(screen.getByRole('region', { name: 'Conversation' })).getByText('Do step 2');
  expect(own).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Fork conversation' })).toBeNull();
});

const start = (provider_id: string, engine = 'claude') => ({ type: 'session_started', engine, provider_id, model: null, permission_mode: 'ask', cwd: '/', resumed: false });
const say = (text: string) => ({ type: 'user_message', text, source: 'app' });
const answer = (text: string) => ({ type: 'assistant_message', message_id: text, blocks: [{ kind: 'text', text }] });
const go = (from_provider_id: string, to_provider_id: string, to = 'claude') => ({ type: 'agent_switched', from: 'claude', to, from_provider_id, to_provider_id, seen_seq: 0 });

/** Shows a session whose log has these events. `calls` has what the window asks the backend for, and `finish` ends a switch. */
async function show(session: Session, log: Record<string, unknown>[], { ended, switched }: { ended?: boolean; switched?: Session } = {}) {
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(120);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(800);
  Element.prototype.scrollIntoView ??= () => {};
  const calls: [string, unknown][] = [];
  let current = session;
  let resolve = (_: Session) => {};
  mockIPC((command, args) => {
    calls.push([command, args]);
    if (command === 'session_list') return current.listed ? [current] : [];
    if (command === 'model_catalog') return { models: [{ value: 'claude-opus-5-5', display_name: 'Opus 5.5', description: '' }], current: null };
    if (command === 'session_list_models') return { models: [], current: null };
    if (command === 'session_list_commands') return { commands: [] };
    if (command === 'session_switch_agent') return new Promise<Session>((done) => { resolve = done; });
    if (command === 'session_resume') return new Promise(() => {});
    if (['orchestration_workers', 'project_list', 'worktree_list', 'side_chat_list', 'session_background_tasks'].includes(command)) return [];
    return null;
  });
  const events = (list: Record<string, unknown>[], meta: object) => act(() => {
    let seq = useSessionStore.getState().sessions.s1.lastSeq;
    useSessionStore.getState().applyEvents('s1', list.map((event) => ({ ts: 1, seq: ++seq, ...event }) as AgentEvent), meta);
  });
  const client = new QueryClient();
  client.setQueryData(qk.sessionList, session.listed ? [session] : []);
  // A session that is not in the list comes from History.
  const Page = () => <SessionView session={useSessionList().data?.[0] ?? session} />;
  render(<QueryClientProvider client={client}><TooltipProvider><Page /></TooltipProvider></QueryClientProvider>);
  await waitFor(() => expect(useSessionStore.getState().sessions.s1).toBeTruthy());
  events(log, ended ? { closed: true } : { synced: true });
  const count = (command: string) => calls.filter(([name]) => name === command).length;
  const finish = () => act(async () => {
    current = switched!;
    resolve(current);
  });
  return { calls, count, events, finish, client };
}
const messageBox = () => screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Message the agent' });
const openPicker = () => fireEvent.click(screen.getByRole('button', { name: /^Model: / }));
const rail = (name: string) => within(screen.getByRole('group', { name: 'Agent' })).getByRole('button', { name });

it('says from which account to which one a session went, by their present names', async () => {
  useProviderStore.setState({ providers: testProviders() });
  await show(testSession({ provider_id: 'personal' }), [start('claude'), say('Plan it'), answer('The plan'), go('claude', 'personal'), start('personal'), say('Do step 1'), answer('Done')]);
  expect(await screen.findByText('Switched from Claude to Personal')).toBeTruthy();
  // The names of the accounts stay out of what goes to the agents.
  expect(screen.getByText('The plan').closest('[data-cite-author]')?.getAttribute('data-cite-author')).toBe('Claude');
  expect(screen.getByText('Done').closest('[data-cite-author]')?.getAttribute('data-cite-author')).toBe('Claude');
  await waitFor(() => expect(messageBox().placeholder).toContain('Message Claude'));
  // Only Personal can take a message back.
  expect(screen.getAllByRole('button', { name: 'Edit message' })).toHaveLength(1);

  act(() => useProviderStore.setState({ providers: testProviders([testProvider({ name: 'Family' })], { name: 'Work' }) }));
  expect(screen.getByText('Switched from Work to Family')).toBeTruthy();
  act(() => { screen.getByRole('region', { name: 'Conversation' }).closest('[data-find-in-view]')!.dispatchEvent(new Event('find-in-view')); });
  const find = screen.getByRole('searchbox', { name: 'Find in conversation' });
  fireEvent.change(find, { target: { value: 'to Family' } });
  expect(await screen.findByText('1 of 1 matches')).toBeTruthy();
});

describe('a session whose agent has ended', () => {
  const ended = (values: Partial<Session> = {}) => testSession({ status: 'done', model: 'claude-opus-5-5', ...values });
  const log = [start('claude'), say('Plan it'), answer('The plan')];

  it('goes on with another provider, and the view opens again so that a message can be sent', async () => {
    const session = ended();
    const { calls, count, events, finish } = await show(session, log, { ended: true, switched: { ...session, engine: 'codex', provider_id: 'codex', status: 'idle' } });
    expect(await screen.findByText('Resume to continue the conversation.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Resume' })).toBeTruthy();
    fireEvent.change(messageBox(), { target: { value: 'Do step 1' } });
    openPicker();
    expect(await screen.findByText('Resume the thread to change its model.')).toBeTruthy();
    fireEvent.click(rail('Codex'));
    expect(await screen.findByText('Codex gets the conversation so far.')).toBeTruthy();
    fireEvent.click(await screen.findByRole('option', { name: /Opus/ }));
    await waitFor(() => expect(calls).toContainEqual(['session_switch_agent', { id: 's1', provider: 'codex', model: 'claude-opus-5-5' }]));
    // Nothing else can start an agent meanwhile.
    await waitFor(() => expect(screen.getByRole<HTMLButtonElement>('button', { name: /^Model: / }).disabled).toBe(true));
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Resume' }).disabled).toBe(true);
    expect(count('session_open')).toBe(1);
    await finish();
    await waitFor(() => expect(count('session_open')).toBe(2));
    // The agent that has ended was not asked for anything, and not started either.
    expect(calls.slice(0, calls.findIndex(([name]) => name === 'session_switch_agent')).map(([name]) => name)).not.toContain('session_list_models');
    expect(count('session_resume')).toBe(0);

    events([...log, go('claude', 'codex', 'codex'), start('codex', 'codex')], { synced: true });
    expect(await screen.findByText('Switched from Claude to Codex')).toBeTruthy();
    await waitFor(() => expect(messageBox().disabled).toBe(false));
    expect(messageBox().value).toBe('Do step 1');
    fireEvent.keyDown(messageBox(), { key: 'Enter' });
    await waitFor(() => expect(calls).toContainEqual(['session_prompt_queue', { id: 's1', action: expect.objectContaining({ kind: 'enqueue', text: 'Do step 1' }) }]));
  });

  it('says that its provider was removed, and goes on from the picker', async () => {
    useProviderStore.setState({ providers: testProviders([testProvider({ removed: true })]) });
    // From History, so it is not in the list yet.
    const session = ended({ provider_id: 'personal', listed: false });
    const queue = { type: 'prompt_queue', reason: 'Agent session restarted.', entries: [{ id: 'q1', text: 'Then test it', attachments: [], state: 'waiting' }] };
    const { count, events, finish } = await show(session, [start('personal'), say('Plan it'), queue], { ended: true, switched: { ...session, provider_id: 'claude', status: 'idle', listed: true } });
    expect((await screen.findByText('Personal was removed')).closest('[role="status"]')?.textContent)
      .toBe('Personal was removedPick a model of another provider to continue the conversation.');
    expect(screen.queryByRole('button', { name: 'Resume' })).toBeNull();
    expect([messageBox().disabled, messageBox().placeholder]).toEqual([true, 'Pick a model of another provider to continue the conversation.']);
    // No agent could take a change of the queue.
    fireEvent.click(screen.getByText('1 queued · Paused').closest('summary')!);
    const removeQueued = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Remove queued message 1' });
    expect([removeQueued().disabled, screen.getByRole<HTMLButtonElement>('button', { name: 'Resume queue' }).disabled]).toEqual([true, true]);

    openPicker();
    expect(rail('Claude').getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(await screen.findByRole('option', { name: /Opus/ }));
    await waitFor(() => expect(count('session_switch_agent')).toBe(1));
    await finish();
    await waitFor(() => expect(count('session_open')).toBe(2));
    events([start('personal'), say('Plan it'), queue, go('personal', 'claude'), start('claude')], { synced: true });
    await waitFor(() => expect(messageBox().disabled).toBe(false));
    expect(removeQueued().disabled).toBe(false);
    expect(screen.queryByText('Personal was removed')).toBeNull();
    expect(screen.getByText('Switched from Personal to Claude')).toBeTruthy();
  });

  it('keeps the picker off while it resumes', async () => {
    await show(ended(), log, { ended: true });
    fireEvent.click(await screen.findByRole('button', { name: 'Resume' }));
    expect(await screen.findByRole('button', { name: /Resuming…/ })).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: /^Model: / }).disabled).toBe(true);
  });

  it('goes on from the picker when the agent of a removed provider cannot be reached', async () => {
    useProviderStore.setState({ providers: testProviders([testProvider({ removed: true })]) });
    // The agent is idle, but runs with another account.
    const { count, events } = await show(testSession({ provider_id: 'personal', model: 'claude-opus-5-5' }), [start('personal'), say('Plan it')]);
    const refused = 'The agent of this thread runs with another account. Resume the thread to start it with the right one.';
    events([], { closed: true, error: refused });
    expect(await screen.findByText(refused)).toBeTruthy();
    openPicker();
    expect(rail('Claude').getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(await screen.findByRole('option', { name: /Opus/ }));
    await waitFor(() => expect(count('session_switch_agent')).toBe(1));
  });

  it('asks to turn a provider on when there is no other one', async () => {
    useProviderStore.setState({ providers: testProviders([testProvider({ removed: true })], { enabled: false }, { enabled: false }) });
    await show(ended({ provider_id: 'personal' }), [start('personal'), say('Plan it')], { ended: true });
    expect((await screen.findByText('Personal was removed')).nextElementSibling?.textContent).toBe('Turn on a provider under Settings → Providers.');
  });

  it('leaves out the line of a provider that did not start, and keeps the model and the mode of its own one', async () => {
    const failed = { ...go('claude', 'codex', 'codex'), model: 'gpt-luna' };
    await show(ended({ permission_mode: 'accept_edits' }), [
      ...log, failed, { ...start('codex', 'codex'), permission_mode: 'auto' }, { type: 'error', code: 'agent', message: 'Codex did not start.', recoverable: true },
    ], { ended: true });
    expect(await screen.findByText('Codex did not start.')).toBeTruthy();
    expect(screen.queryByText(/Switched from/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Model: Opus 5.5, Permissions: Edit' })).toBeTruthy();
  });

  it('cannot change its provider without a project folder', async () => {
    const { client } = await show(ended({ folder_missing: true }), log, { ended: true });
    act(() => { client.setQueryData(qk.projects, [{ id: 'p1', name: 'Project', path: '/project', missing: true }]); });
    expect(await screen.findByText('The thread cannot continue without the project folder.')).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: /^Model: / }).disabled).toBe(true);
  });
});

it('keeps the picker off while the folder of a live agent is gone', async () => {
  await show(testSession({ folder_missing: true }), [start('claude'), say('Plan it')]);
  expect(await screen.findByText('The folder of this thread no longer exists')).toBeTruthy();
  expect(screen.getByRole<HTMLButtonElement>('button', { name: /^Model: / }).disabled).toBe(true);
});
