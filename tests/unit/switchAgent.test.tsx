// A session changes its agent from its message box: the draft stays, and the messages keep their author.
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { afterEach, expect, it, vi } from 'vitest';
import { SessionView } from '@/components/conversation/SessionView';
import { TooltipProvider } from '@/components/ui/tooltip';
import { qk, useSessionList } from '@/lib/queries';
import type { AgentEvent, Session } from '@/lib/types';
import { useSessionStore } from '@/stores/useSessionStore';
import { testSession } from './testSession';

afterEach(() => {
  clearMocks();
  vi.restoreAllMocks();
  useSessionStore.getState().release('s1');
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
    ...session, engine: 'codex', model: 'gpt-luna', engine_session_id: null, earlier_threads: [{ engine: 'claude', engine_session_id: 'c1' }],
  };
  let current = session;
  let finish = () => {};
  mockIPC((command) => {
    if (command === 'session_list') return [current];
    if (command === 'session_list_models') return { models: [{ value: current.model!, display_name: current.model!, description: '' }], current: current.model };
    if (command === 'model_catalog') return { models: [{ value: 'gpt-luna', display_name: 'Luna', description: '' }], current: null };
    if (command === 'session_list_commands') return { commands: [] };
    if (command === 'session_switch_agent') return new Promise((resolve) => { finish = () => { current = switched; resolve(switched); }; });
    if (['orchestration_workers', 'project_list', 'worktree_list', 'session_background_tasks'].includes(command)) return [];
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
  const author = (text: string) => screen.getByText(text).closest('[data-quote-author]')?.getAttribute('data-quote-author');
  expect([author('Here is the plan'), author('Step 2 is done')]).toEqual(['Claude', 'Codex']);
  expect(screen.getAllByRole('button', { name: 'Edit message' })).toHaveLength(1);
  const own = within(screen.getByRole('region', { name: 'Conversation' })).getByText('Do step 2');
  expect(own).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Fork conversation' })).toBeNull();
});
