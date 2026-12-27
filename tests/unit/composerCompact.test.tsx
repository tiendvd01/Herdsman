// The first message after a long break: when it compacts a large conversation first, what the box says before, and what it sends.
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Provider as TooltipProvider } from '@radix-ui/react-tooltip';
import type { AgentEvent, Session } from '@/lib/types';

vi.mock('@/lib/api', () => ({
  api: {
    sessionClose: vi.fn(async () => {}),
    sessionCreate: vi.fn(),
    sessionFork: vi.fn(),
    sessionList: vi.fn(async () => []),
    sessionPrompt: vi.fn(),
    sessionPromptQueue: vi.fn(),
    sessionListCommands: vi.fn(async () => ({ commands: [] })),
  },
  errMsg: (error: unknown) => String(error),
  errCode: () => undefined,
}));
vi.mock('@/components/conversation/MessageList', () => ({ COLUMN: '' }));
vi.mock('@/components/composer/ModelSwitcher', () => ({ ModelSwitcher: () => null, useModelList: vi.fn(() => ({})) }));
vi.mock('@/components/ui/toast', () => ({ toast: vi.fn() }));
vi.mock('@/lib/actions', () => ({ closeSession: vi.fn(), createSession: vi.fn(async () => ({ id: 's2' })), listSession: vi.fn(), openSideChat: vi.fn(async () => true) }));

import { api } from '@/lib/api';
import { createSession, openSideChat } from '@/lib/actions';
import { toast } from '@/components/ui/toast';
import { clearComposerDraft, Composer } from '@/components/composer/Composer';
import { useProviderStore } from '@/stores/useProviderStore';
import { selectSendingPrompt, useSessionStore } from '@/stores/useSessionStore';
import { testProvider, testProviders, testSession } from './testSession';
import './messageBox';

const MINUTE = 60_000;
const NIGHT = 10 * 60 * MINUTE;
/** What the agent and the message box did, in order. */
let calls: string[];

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

beforeEach(() => {
  vi.clearAllMocks();
  calls = [];
  vi.mocked(api.sessionPrompt).mockImplementation(async (_, text) => { calls.push(text); return false; });
  vi.mocked(api.sessionPromptQueue).mockImplementation(async (_, action) => { calls.push(`queue ${action.kind === 'enqueue' ? action.text : action.kind}`); });
  vi.mocked(api.sessionFork).mockResolvedValue(testSession({ id: 's2' }));
  useProviderStore.setState({ providers: testProviders([testProvider({ compact_idle: false })]) });
  useSessionStore.getState().release('s1');
  useSessionStore.getState().finishSendingPrompt('s1', useSessionStore.getState().sendingPrompts.s1?.id ?? '');
  clearComposerDraft('s1');
});

let seq = 0;
const apply = (...events: Record<string, unknown>[]) => act(() => {
  useSessionStore.getState().applyEvents('s1', events.map((event) => ({ seq: ++seq, ts: Date.now(), ...event }) as AgentEvent));
});
/** A turn that ended some time ago, and what the conversation holds since. */
const turn = (ago: number, used = 287_000, end: Record<string, unknown> = {}) => {
  const ts = Date.now() - ago;
  apply({ type: 'usage_snapshot', ts, context_tokens: { used, max: 1_000_000 }, limits: null }, { type: 'turn_end', ts, interrupted: false, ...end });
};

function show(session: Partial<Session> = {}, onNeedResume?: () => Promise<void>) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TooltipProvider delayDuration={0}>
        <Composer session={testSession(session)} status="idle" mode="ask" onNeedResume={onNeedResume} />
      </TooltipProvider>
    </QueryClientProvider>,
  );
}
const type = (text: string) => fireEvent.change(screen.getByLabelText('Message the agent'), { target: { value: text } });
const button = (name: string) => screen.getByRole('button', { name });
const first = () => screen.queryByRole('button', { name: 'Compact first' });

describe('a large conversation after a night', () => {
  it('says that it compacts first, wakes the agent, compacts, and queues the message behind', async () => {
    turn(NIGHT);
    show({ status: 'done', asleep: true }, async () => { calls.push('wake'); });
    expect(first()!.getAttribute('aria-pressed')).toBe('true');
    fireEvent.focus(first()!);
    expect((await screen.findByRole('tooltip')).textContent).toMatch(/holds 287K tokens.*read all of them again, so it compacts them first/);

    type('Go on');
    fireEvent.click(button('Compact and send'));
    await waitFor(() => expect(calls).toEqual(['wake', '/compact', 'queue Go on']));
    // The message stays in the box until the conversation shows the compaction, and then waits below that.
    const box = screen.getByLabelText('Message the agent') as HTMLTextAreaElement;
    const waiting = () => selectSendingPrompt(useSessionStore.getState(), 's1');
    expect([box.value, waiting()]).toEqual(['Go on', undefined]);
    apply({ type: 'activity_status', activity_id: 'c1', label: 'Compacting context', status: 'running' });
    expect(waiting()?.text).toBe('Go on');
    await waitFor(() => expect((screen.getByLabelText('Message the agent') as HTMLTextAreaElement).value).toBe(''));

    // The agent has answered, so nothing has to be read again.
    turn(0, 24_000);
    calls = [];
    expect(first()).toBeNull();
    type('And now?');
    fireEvent.click(button('Send'));
    await waitFor(() => expect(calls).toEqual(['wake', 'queue And now?']));
  });

  it('keeps the full history for one message', async () => {
    turn(NIGHT);
    show();
    type('Go on');
    fireEvent.click(first()!);
    expect(first()!.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(button('Send'));
    await waitFor(() => expect(calls).toEqual(['queue Go on']));

    turn(NIGHT);
    expect(first()!.getAttribute('aria-pressed')).toBe('true');
  });

  it('leaves the message in the box when the compaction cannot start', async () => {
    turn(NIGHT);
    vi.mocked(api.sessionPrompt).mockRejectedValueOnce('The agent did not start.');
    show();
    type('Go on');
    fireEvent.click(button('Compact and send'));
    await waitFor(() => expect(toast).toHaveBeenCalledWith('The agent did not start.', 'error'));
    expect(calls).toEqual([]);
    expect((screen.getByLabelText('Message the agent') as HTMLTextAreaElement).value).toBe('Go on');
    expect(button('Compact and send')).toBeTruthy();
  });

  it('runs commands of the app without a compaction in front of them', async () => {
    turn(NIGHT);
    show();
    for (const [command, done] of [
      ['/compact', () => expect(calls).toEqual(['/compact'])],
      ['/side why?', () => expect(openSideChat).toHaveBeenCalledOnce()],
      ['/fork', () => expect(api.sessionFork).toHaveBeenCalledOnce()],
      ['/clear', () => expect(createSession).toHaveBeenCalledOnce()],
    ] as const) {
      calls = [];
      type(command);
      expect(first(), command).toBeNull();
      fireEvent.click(button('Send'));
      await waitFor(done);
      if (command !== '/compact') expect(calls, command).toEqual([]);
      await waitFor(() => expect(screen.getByLabelText('Message the agent')).toHaveProperty('value', ''));
    }
    // Other commands are messages to the agent.
    type('/review the diff');
    expect(button('Compact and send')).toBeTruthy();
  });

  it('queues as usual behind messages that wait', async () => {
    turn(NIGHT);
    apply({ type: 'prompt_queue', reason: 'Stopped by you.', entries: [{ id: 'q1', text: 'Before', attachments: [], state: 'waiting' }] });
    show();
    type('Go on');
    expect(first()).toBeNull();
    fireEvent.click(button('Queue message'));
    await waitFor(() => expect(calls).toEqual(['queue Go on']));
  });
});

it.each<[string, () => void, Partial<Session>]>([
  ['after a short break', () => turn(20 * MINUTE), {}],
  ['with a small conversation', () => turn(NIGHT, 60_000), {}],
  ['when a turn was stopped ten minutes ago', () => { turn(NIGHT); turn(10 * MINUTE, 287_000, { interrupted: true }); }, {}],
  ['in a Codex session', () => turn(NIGHT), { engine: 'codex' }],
  ['with a provider for which it is off', () => turn(NIGHT), { provider_id: 'personal' }],
  ['before the first turn', () => {}, {}],
])('sends at once %s', async (_, before, session) => {
  before();
  show(session);
  type('Go on');
  expect(first()).toBeNull();
  fireEvent.click(button('Send'));
  await waitFor(() => expect(calls).toEqual(['queue Go on']));
});
