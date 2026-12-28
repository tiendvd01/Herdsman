import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MessageList } from '@/components/conversation/MessageList';
import { TooltipProvider } from '@/components/ui/tooltip';
import { openFindInView } from '@/lib/findInView';
import type { AgentEvent } from '@/lib/types';
import { useSessionStore } from '@/stores/useSessionStore';

const sessionId = 'plans';
const store = useSessionStore.getState();
const events = (...list: Record<string, unknown>[]) => list.map((event, index) => ({ seq: index + 1, ts: index + 1, ...event }) as AgentEvent);
const show = () => render(
  <QueryClientProvider client={new QueryClient()}>
    <TooltipProvider><MessageList sessionId={sessionId} working={false} agentName="Claude" /></TooltipProvider>
  </QueryClientProvider>,
);

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return this.hasAttribute('data-index') ? 120 : 900;
  });
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(900);
});

afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
  store.release(sessionId);
});

it('keeps a plan in the conversation once the user has decided about it', () => {
  const plan = '# Keep the last row\n\n1. Write a test.';
  store.applyEvents(sessionId, events(
    { type: 'user_message', text: 'Plan it', source: 'app' },
    { type: 'tool_use', tool_use_id: 'p', tool: 'ExitPlanMode', input: { plan } },
    { type: 'activity_text', activity_id: 'p', activity: 'plan', sections: [plan], complete: true },
    { type: 'permission_request', id: 'ask', tool_use_id: 'p', tool: 'ExitPlanMode', input: { plan }, cwd: '/' },
  ));
  show();
  expect(screen.queryByRole('region', { name: 'Plan' })).toBeNull();

  act(() => store.applyEvents(sessionId, [
    { type: 'permission_resolved', seq: 5, ts: 5, id: 'ask', decision: 'allow', by: 'user' },
    { type: 'tool_result', seq: 6, ts: 6, tool_use_id: 'p', content: 'ok', is_error: false },
    { type: 'assistant_message', seq: 7, ts: 7, message_id: 'm', blocks: [{ kind: 'text', text: 'Done.' }] },
    { type: 'turn_end', seq: 8, ts: 8, interrupted: false, duration_ms: 1000 },
  ]));
  expect(screen.getByRole('button', { name: /Worked for/ }).getAttribute('aria-expanded')).toBe('false');
  expect(screen.getByRole('region', { name: 'Plan' }).querySelector('h1')?.textContent).toBe('Keep the last row');
  expect(screen.queryByRole('button', { name: 'Show full plan' })).toBeNull();
});

it('counts the finished steps of a plan that a turn leaves open', () => {
  store.applyEvents(sessionId, events(
    { type: 'user_message', text: 'Go', source: 'app' },
    { type: 'activity_text', activity_id: 'list', activity: 'checklist', steps: [{ step: 'One', status: 'completed' }, { step: 'Two', status: 'pending' }] },
  ));
  show();
  expect(screen.getByText('Plan progress · 1/2')).toBeTruthy();
  expect(screen.queryByText('Status unknown')).toBeNull();
});

it('cuts off a long message until the user or a search wants all of it', () => {
  const lines = Array.from({ length: 30 }, (_, index) => `line ${index}`).join('\n');
  store.applyEvents(sessionId, events(
    { type: 'user_message', text: lines, source: 'app' },
    { type: 'user_message', text: 'A short one\nof two lines', source: 'app' },
  ));
  show();
  const all = screen.getByRole('button', { name: 'Show full message' });
  expect(all.previousElementSibling?.className).toContain('mask-b');
  fireEvent.click(all);
  const less = screen.getByRole('button', { name: 'Show less' });
  expect(less.previousElementSibling?.className).not.toContain('mask-b');
  fireEvent.click(less);

  act(() => { openFindInView(screen.getByRole('region', { name: 'Conversation' })); });
  fireEvent.change(screen.getByRole('searchbox', { name: 'Find in conversation' }), { target: { value: 'line 29' } });
  expect(screen.getByRole('button', { name: 'Show less' })).toBeTruthy();
});

it('cuts off a long message while it is sent, and keeps the choice of the user once it has arrived', () => {
  const lines = Array.from({ length: 30 }, (_, index) => `line ${index}`).join('\n');
  const arrive = (id: string, seq: number) => act(() => {
    store.applyEvents(sessionId, [{ type: 'user_message', seq, ts: seq, text: lines, source: 'app', submission_id: id }] as AgentEvent[]);
  });
  store.startSendingPrompt(sessionId, { id: 'one', text: lines, attachments: [] });
  show();
  expect(screen.getByText('Sending…')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Show full message' })).toBeTruthy();
  arrive('one', 1);
  expect(screen.queryByText('Sending…')).toBeNull();
  expect(screen.getByRole('button', { name: 'Show full message' })).toBeTruthy();

  act(() => store.startSendingPrompt(sessionId, { id: 'two', text: lines, attachments: [] }));
  fireEvent.click(screen.getAllByRole('button', { name: 'Show full message' })[1]);
  arrive('two', 2);
  expect(screen.queryByText('Sending…')).toBeNull();
  expect(screen.getAllByRole('button', { name: 'Show less' })).toHaveLength(1);
});
