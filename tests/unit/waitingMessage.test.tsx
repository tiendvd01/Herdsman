// A message that the agent does not have yet: how it shows, and that the user can take it back.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { PromptQueue } from '@/components/composer/PromptQueue';
import { SessionView } from '@/components/conversation/SessionView';
import { TooltipProvider } from '@/components/ui/tooltip';
import type { AgentEvent, Engine } from '@/lib/types';
import { selectSendingPrompt, useSessionStore } from '@/stores/useSessionStore';
import { testSession } from './testSession';

let seq = 0;
let queued: unknown[] = [];
const store = () => useSessionStore.getState();
const waiting = () => selectSendingPrompt(store(), 's1')?.id;
const apply = (...events: Record<string, unknown>[]) => act(() => { store().applyEvents('s1', events.map((event) => ({ seq: ++seq, ts: 1, ...event }) as AgentEvent)); });
const queue = (entries: string[], reason: string | null = null) => apply({ type: 'prompt_queue', reason,
  entries: entries.map((id) => ({ id, text: id, attachments: [], state: 'waiting', source: 'app' })) });
const compacts = { type: 'activity_status', activity_id: 'c1', label: 'Compacting context', status: 'running' };

beforeEach(() => {
  // Without a layout the conversation shows no messages.
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(120);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(800);
  seq = 0;
  queued = [];
  useSessionStore.setState({ sessions: {}, sendingPrompts: {} });
  mockIPC((command, args) => {
    if (command === 'session_prompt_queue') queued.push((args as { action: unknown }).action);
    if (command === 'session_list_commands') return { commands: [] };
    if (command === 'session_list_models') return { models: [] };
    return ['side_chat_list', 'orchestration_workers', 'worktree_list'].includes(command) ? [] : null;
  });
});
afterEach(() => {
  cleanup();
  clearMocks();
  vi.restoreAllMocks();
});

function show(engine: Engine = 'claude') {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TooltipProvider><SessionView session={testSession({ id: 's1', engine, provider_id: engine, status: 'working' })} /></TooltipProvider>
    </QueryClientProvider>,
  );
  apply({ type: 'status', state: 'working', kind: null }, { type: 'user_message', text: 'Earlier', source: 'app' });
}

it('waits below the compaction until Claude has it', () => {
  store().startSendingPrompt('s1', { id: 'm1', text: 'm1', attachments: [], waits: {} });
  apply({ type: 'user_message', text: '/compact', source: 'app' });
  queue(['m1']);
  expect(waiting()).toBeUndefined();
  apply(compacts);
  expect(waiting()).toBe('m1');
  apply({ type: 'user_message', text: 'm1', source: 'app', submission_id: 'm1' });
  expect(waiting()).toBeUndefined();
});

it('goes to the queue when that stops, and goes away when it is taken back', () => {
  store().startSendingPrompt('s1', { id: 'm1', text: 'm1', attachments: [], waits: {} });
  apply(compacts);
  queue(['m1']);
  queue(['m1'], 'Stopped by you.');
  expect(waiting()).toBeUndefined();

  store().startSendingPrompt('s1', { id: 'm2', text: 'm2', attachments: [], waits: {} });
  apply(compacts);
  queue(['m2']);
  expect(waiting()).toBe('m2');
  queue([]);
  expect(waiting()).toBeUndefined();
});

it('is not in the strip of the queue while the conversation shows it', () => {
  const entry = { id: 'm1', text: 'm1', attachments: [], state: 'waiting' as const, source: 'app' };
  const strip = (shown?: string) => <PromptQueue queue={{ entries: [entry], reason: null }} shown={shown} sessionId="s1"
    blocked={false} updating={false} updateQueue={async () => true} onSelect={() => {}} />;
  const { rerender } = render(strip('m1'));
  expect(screen.queryByRole('region', { name: 'Message queue' })).toBeNull();
  rerender(strip());
  expect(screen.getByText('1 queued')).toBeTruthy();
});

it.each([
  ['that waits for a compaction', { waits: { shown: true } }],
  ['with which the user steers Claude', { source: 'steer' }],
])('can be taken back: a message %s', async (_, values) => {
  show();
  act(() => store().startSendingPrompt('s1', { id: 'm1', text: 'Not yet', attachments: [], ...values }));
  expect(await screen.findByText('Not yet')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Cancel message' }));
  await waitFor(() => expect(queued).toEqual([{ kind: 'cancel', message_id: 'm1' }]));
});

it('has no cross where the agent has it at once', async () => {
  show('codex');
  act(() => store().startSendingPrompt('s1', { id: 'm1', text: 'Not yet', attachments: [], source: 'steer' }));
  expect(await screen.findByText('Not yet')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Cancel message' })).toBeNull();
});

it('shows a compaction as a line, without the command that the app sent', async () => {
  show();
  apply({ type: 'user_message', text: '/compact', source: 'app' }, compacts);
  expect(await screen.findByText('Compacting context…')).toBeTruthy();
  expect(screen.queryByText('/compact')).toBeNull();
  apply({ type: 'activity_status', activity_id: 'c1', label: 'Context compacted', status: 'completed' }, { type: 'turn_end', ts: 9, interrupted: false, usage: null });
  expect(screen.getByText('Context compaction')).toBeTruthy();
  expect(screen.queryByText(/Worked for/)).toBeNull();
});

it('leaves out that a sleeping agent was resumed, and says it for one that had stopped', () => {
  const resumed = { type: 'session_started', engine: 'claude', model: null, cwd: '/', permission_mode: 'ask', resumed: true };
  const notices = () => store().sessions.s1.items.filter(({ kind }) => kind === 'notice').length;
  apply({ type: 'user_message', text: 'Earlier', source: 'app' }, { type: 'status', state: 'done', kind: 'asleep' }, resumed);
  expect(notices()).toBe(0);
  apply({ type: 'status', state: 'done', kind: null }, resumed);
  expect(notices()).toBe(1);
});
