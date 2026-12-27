// A session with its real message box: where a question goes, and what is left when the user comes back.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { afterEach, beforeAll, expect, it } from 'vitest';
import { SessionView } from '@/components/conversation/SessionView';
import { TooltipProvider } from '@/components/ui/tooltip';
import type { AgentEvent, UserQuestion } from '@/lib/types';
import { useSessionStore } from '@/stores/useSessionStore';
import './messageBox';
import { testSession } from './testSession';

const session = testSession({ id: 'asks', status: 'blocked' });
const question = (id: string, values: Partial<UserQuestion> = {}): UserQuestion => ({ id, question: id, options: [], multiSelect: false, isSecret: false, ...values });
const request = (seq: number, tool: string, input: Record<string, unknown>) => ({ type: 'permission_request', seq, ts: seq, id: `perm_${seq}`, tool, cwd: '/', input }) as AgentEvent;
const apply = (events: AgentEvent[], synced = true) => act(() => { useSessionStore.getState().applyEvents('asks', events, { synced }); });
const box = () => screen.getByLabelText<HTMLTextAreaElement>('Your answer');

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});
afterEach(() => {
  cleanup();
  clearMocks();
});

async function show() {
  mockIPC((command) => command.endsWith('_list') || command === 'orchestration_workers' ? [] : null);
  const view = render(
    <QueryClientProvider client={new QueryClient()}>
      <TooltipProvider><SessionView session={session} /></TooltipProvider>
    </QueryClientProvider>,
  );
  await waitFor(() => expect(useSessionStore.getState().sessions.asks).toBeTruthy());
  return view;
}

it('leaves approvals and secrets in their cards and takes the question to the message box', async () => {
  await show();
  apply([
    request(1, 'Bash', { command: 'pnpm test' }),
    request(2, 'UserQuestion', { questions: [question('Which token?', { isSecret: true })] }),
    request(3, 'UserQuestion', { questions: [question('Which port?')] }),
  ]);
  const cards = within(document.querySelector<HTMLElement>('[data-slot="session-requests"]')!);
  expect(cards.getByRole('alertdialog', { name: 'Claude wants to run a command' })).toBeTruthy();
  expect(cards.getByLabelText<HTMLInputElement>('Your answer', { selector: 'input' }).type).toBe('password');
  expect(cards.queryByText('Which port?')).toBeNull();
  const form = within(document.querySelector<HTMLElement>('[data-slot="prompt-input"]')!);
  expect(form.getByRole('region', { name: 'Claude asks' }).textContent).toContain('Which port?');
});

it('has the answers again when the log is replayed after a visit to another project', async () => {
  const log = [
    request(1, 'UserQuestion', { questions: [question('An old one?')] }),
    { type: 'permission_resolved', seq: 2, ts: 2, id: 'perm_1', decision: 'allow', by: 'user', questions: [{ question: 'An old one?', answers: ['Yes'] }] } as AgentEvent,
    request(3, 'UserQuestion', { questions: [question('Which port?'), question('Which host?')] }),
  ];
  const first = await show();
  apply(log);
  fireEvent.change(box(), { target: { value: '3000' } });
  fireEvent.click(screen.getByRole('button', { name: 'Next' }));
  fireEvent.change(box(), { target: { value: 'local' } });
  first.unmount();

  await show();
  apply(log.slice(0, 1), false);
  expect(screen.queryByRole('region', { name: 'Claude asks' })).toBeNull();
  apply(log.slice(1));
  expect(screen.getByText('2 of 2')).toBeTruthy();
  expect(box().value).toBe('local');
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  expect(box().value).toBe('3000');

  // The agent has ended meanwhile, and the view is loaded again.
  act(() => { useSessionStore.getState().reset('asks'); });
  expect(screen.getByLabelText<HTMLTextAreaElement>('Message the agent').value).toBe('');
  apply(log);
  expect(box().value).toBe('3000');
  // The connection fails for a moment.
  act(() => { useSessionStore.getState().applyEvents('asks', [], { error: 'The connection was lost.' }); });
  expect(screen.queryByRole('region', { name: 'Claude asks' })).toBeNull();
  apply([]);
  expect(box().value).toBe('3000');
  apply([{ type: 'permission_resolved', seq: 4, ts: 4, id: 'perm_3', decision: 'cancelled', by: 'restart' } as AgentEvent]);
  expect(screen.getByLabelText<HTMLTextAreaElement>('Message the agent').value).toBe('3000\n\nlocal');
});
