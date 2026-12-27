// expand button in the composer — toggle, keeps text, Esc collapses before interrupt, send collapses.
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Provider as TooltipProvider } from '@radix-ui/react-tooltip';
import type { Session, SessionStatus } from '@/lib/types';

vi.mock('@/lib/api', () => ({
  api: {
    sessionCreate: vi.fn(),
    sessionClose: vi.fn(async () => {}),
    sessionRestoresWorktree: vi.fn(),
    sessionResume: vi.fn(),
    sessionList: vi.fn(async () => []),
    sessionFork: vi.fn(),
    sessionPrompt: vi.fn(async () => undefined),
    sessionPromptQueue: vi.fn(async () => undefined),
    sessionInterrupt: vi.fn(async () => undefined),
    sessionListCommands: vi.fn(async () => ({ commands: [] })),
  },
  errMsg: (e: unknown) => String(e),
  errCode: () => undefined,
}));
vi.mock('@/components/conversation/MessageList', () => ({ COLUMN: '' }));
vi.mock('@/components/composer/ModelSwitcher', () => ({ ModelSwitcher: () => null, useModelList: vi.fn(() => ({})) }));

import { api } from '@/lib/api';
import { useSessionStore } from '@/stores/useSessionStore';
import { qk } from '@/lib/queries';
import { useUiStore } from '@/stores/useUiStore';
import { Composer } from '@/components/composer/Composer';
import { useModelList } from '@/components/composer/ModelSwitcher';
import './messageBox';
import { testSession } from './testSession';

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

const session = testSession();

function renderComposer(status: SessionStatus = 'idle', disabled = false, engine: Session['engine'] = 'claude') {
  const qc = new QueryClient();
  const view = (status: SessionStatus) => (
    <QueryClientProvider client={qc}>
      <TooltipProvider>
        <Composer session={{ ...session, engine }} status={status} mode="ask" disabled={disabled} />
      </TooltipProvider>
    </QueryClientProvider>
  );
  const result = render(view(status));
  return { ...result, setStatus: (status: SessionStatus) => result.rerender(view(status)) };
}

const box = () => screen.getByLabelText('Message the agent') as HTMLTextAreaElement;
const field = () => box().closest<HTMLElement>('[data-slot="input-group-control"]')!;
const expandBtn = () => screen.getByRole('button', { name: 'Expand editor' });
const collapseBtn = () => screen.getByRole('button', { name: 'Collapse editor' });

beforeEach(() => {
  useSessionStore.getState().release(session.id);
  vi.mocked(api.sessionPromptQueue).mockReset().mockResolvedValue(undefined);
  vi.mocked(api.sessionCreate).mockReset();
  vi.mocked(api.sessionClose).mockReset().mockResolvedValue(null);
  useUiStore.setState({ sessionByProject: { p1: session.id } });
  vi.mocked(api.sessionPrompt).mockReset().mockResolvedValue(undefined as never);
  vi.mocked(api.sessionInterrupt).mockReset().mockResolvedValue(undefined as never);
  vi.mocked(api.sessionListCommands).mockReset().mockResolvedValue({ commands: [] });
});

it('focuses the message box once a newly opened session stops being disabled', async () => {
  const qc = new QueryClient();
  const view = (disabled: boolean) => (
    <QueryClientProvider client={qc}>
      <TooltipProvider>
        <Composer session={session} status="idle" mode="ask" disabled={disabled} visible />
      </TooltipProvider>
    </QueryClientProvider>
  );
  const { rerender } = render(view(true));
  await new Promise((resolve) => requestAnimationFrame(resolve));
  expect(document.activeElement).not.toBe(box());
  rerender(view(false));
  await waitFor(() => expect(document.activeElement).toBe(box()));
});

it('keeps Send and attachment controls in the same flex toolbar', () => {
  renderComposer();
  const footer = screen.getByRole('button', { name: 'Send' }).closest('[data-slot="input-group-addon"]');
  expect(footer?.classList.contains('flex')).toBe(true);
  expect(footer?.contains(screen.getByRole('button', { name: 'Attach files' }))).toBe(true);
});

it('shows context usage above the message field', () => {
  renderComposer();
  const context = screen.getByRole('status', { name: /^Context used/ });
  expect(context.closest('form')).toBe(box().closest('form'));
  expect(context.compareDocumentPosition(box()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

it('keeps each tab’s draft and clears it after a send succeeds in the background', async () => {
  const client = new QueryClient();
  const tab = (id: string) => (
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <Composer session={{ ...session, id }} status="idle" mode="ask" />
      </TooltipProvider>
    </QueryClientProvider>
  );
  const { rerender } = render(tab('draft-a'));
  fireEvent.change(box(), { target: { value: 'Draft for A' } });
  rerender(tab('draft-b'));
  expect(box().value).toBe('');
  fireEvent.change(box(), { target: { value: 'Draft for B' } });
  rerender(tab('draft-a'));
  expect(box().value).toBe('Draft for A');
  let finishSend!: () => void;
  vi.mocked(api.sessionPromptQueue).mockImplementationOnce(() => new Promise((resolve) => { finishSend = resolve; }));
  fireEvent.keyDown(box(), { key: 'Enter' });
  rerender(tab('draft-b'));
  expect(box().value).toBe('Draft for B');
  await act(async () => finishSend());
  expect(box().value).toBe('Draft for B');
  rerender(tab('draft-a'));
  expect(box().value).toBe('');
});

it('keeps the message when the agent cannot wake for it', async () => {
  const wake = vi.fn(async () => { throw new Error('Could not start the agent.'); });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TooltipProvider><Composer session={session} status="done" mode="ask" onNeedResume={wake} /></TooltipProvider>
    </QueryClientProvider>,
  );
  fireEvent.change(box(), { target: { value: 'Go on' } });
  fireEvent.keyDown(box(), { key: 'Enter' });
  await waitFor(() => expect(wake).toHaveBeenCalledOnce());
  await waitFor(() => expect(screen.getByRole('button', { name: 'Send' })).toBeTruthy());
  expect(api.sessionPromptQueue).not.toHaveBeenCalled();
  expect(box().value).toBe('Go on');
});

it('shows a single usage limit banner above the composer and keeps duplicate warnings dismissed', () => {
  renderComposer();
  const message = 'Claude weekly limit almost reached. 92% used.';
  const warn = (seq: number, notice: string, usage_limit?: { resets_at?: number } | null) => {
    act(() => {
      useSessionStore.getState().applyEvents(session.id, [
        { seq, ts: Date.now(), type: 'session_notice', tone: 'warning', message: notice, usage_limit },
      ]);
    });
  };
  warn(1, message);
  warn(2, message, {});
  const banner = screen.getByText(message);
  expect(banner.compareDocumentPosition(box()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(useSessionStore.getState().sessions[session.id].items).toEqual([]);

  fireEvent.click(screen.getByRole('button', { name: 'Dismiss usage limit warning' }));
  warn(3, message, {});
  expect(screen.queryByText(message)).toBeNull();

  const updated = 'Claude weekly limit almost reached. 96% used.';
  warn(4, updated, {});
  expect(screen.getByText(updated)).toBeTruthy();
  warn(5, '', null);
  expect(screen.queryByText(updated)).toBeNull();
});

it('keeps a dismissed usage limit warning away in every session until the limit resets', () => {
  const resetsAt = Date.now() + 86_400_000;
  const warn = (id: string, seq: number, message: string, resets_at: number, tone: 'warning' | 'error' = 'warning') => act(() => {
    useSessionStore.getState().applyEvents(id, [{ seq, ts: Date.now(), type: 'session_notice', tone, message, usage_limit: { resets_at } }]);
  });
  const almost = (pct: number) => `Claude weekly limit almost reached. ${pct}% used.`;
  const view = renderComposer();
  warn(session.id, 1, almost(85), resetsAt);
  fireEvent.click(screen.getByRole('button', { name: 'Dismiss usage limit warning' }));
  expect(screen.queryByText(almost(85))).toBeNull();
  expect(JSON.parse(localStorage.getItem('herdsman-ui')!).state.dismissedLimits)
    .toEqual({ 'Claude weekly limit almost reached': resetsAt });
  view.unmount();

  render(
    <QueryClientProvider client={new QueryClient()}>
      <TooltipProvider><Composer session={{ ...session, id: 's2' }} status="idle" mode="ask" /></TooltipProvider>
    </QueryClientProvider>,
  );
  warn('s2', 1, almost(92), resetsAt);
  expect(screen.queryByText(almost(92))).toBeNull();
  const blocked = 'Claude weekly limit reached. Requests are blocked.';
  warn('s2', 2, blocked, resetsAt, 'error');
  expect(screen.getByText(blocked)).toBeTruthy();
  warn('s2', 3, almost(80), resetsAt + 7 * 86_400_000);
  expect(screen.getByText(almost(80))).toBeTruthy();
});

it('keeps a usage limit warning away only in the sessions of the provider for which it was dismissed', () => {
  const resetsAt = Date.now() + 86_400_000;
  const message = 'Claude weekly limit almost reached. 92% used.';
  const show = (id: string, provider_id: string) => {
    const view = render(
      <QueryClientProvider client={new QueryClient()}>
        <TooltipProvider><Composer session={{ ...session, id, provider_id }} status="idle" mode="ask" /></TooltipProvider>
      </QueryClientProvider>,
    );
    act(() => { useSessionStore.getState().applyEvents(id, [{ seq: 1, ts: Date.now(), type: 'session_notice', tone: 'warning', message, usage_limit: { resets_at: resetsAt } }]); });
    const shown = !!screen.queryByText(message);
    if (shown) fireEvent.click(screen.getByRole('button', { name: 'Dismiss usage limit warning' }));
    view.unmount();
    return shown;
  };
  useUiStore.setState({ dismissedLimits: {} });
  expect([show('one', 'claude'), show('two', 'claude')]).toEqual([true, false]);
  expect([show('three', 'personal'), show('four', 'personal')]).toEqual([true, false]);
  expect(show('five', 'claude')).toBe(false);
  // What was dismissed before there were added accounts keeps its name.
  expect(Object.keys(useUiStore.getState().dismissedLimits)).toEqual(['Claude weekly limit almost reached', 'personal: Claude weekly limit almost reached']);
});

it.each(['working', 'blocked'] as const)('replaces Send with Queue message and a separate Stop when %s', async (status) => {
  const view = renderComposer();
  fireEvent.change(box(), { target: { value: 'Next message' } });
  expect(screen.getByRole('button', { name: 'Send' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull();
  view.setStatus(status);
  expect(screen.queryByRole('button', { name: 'Send' })).toBeNull();
  const stop = screen.getByRole('button', { name: 'Stop' });
  const queue = screen.getByRole('button', { name: 'Queue message' });
  expect(stop.compareDocumentPosition(queue) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  await act(async () => { fireEvent.click(queue); });
  expect(api.sessionPromptQueue).toHaveBeenCalledExactlyOnceWith('s1', {
    kind: 'enqueue', message_id: expect.any(String), text: 'Next message', images: [],
  });
  expect(api.sessionInterrupt).not.toHaveBeenCalled();
  expect(box().value).toBe('');
  expect(screen.queryByRole('button', { name: 'Queue message' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Stop' })).toBeTruthy();
});

it.each(['/clear Next task', '/compact'])('labels %s Send while working, since it does not join the queue', (value) => {
  renderComposer('working');
  fireEvent.change(box(), { target: { value } });
  expect(screen.getByRole('button', { name: 'Send' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Queue message' })).toBeNull();
  // Drafts outlive the component; leave none for the next test.
  fireEvent.change(box(), { target: { value: '' } });
});

it.each([
  ['working', 'Agent is working — your message will be queued…'],
  ['blocked', 'Agent is waiting for your answer — your message will be queued…'],
] as const)('makes Stop the main button of an empty box and says why the message waits when %s', (status, placeholder) => {
  renderComposer(status);
  expect(box().placeholder).toBe(placeholder);
  expect(screen.getByRole('button', { name: 'Stop' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: /^(Send|Queue message)$/ })).toBeNull();
});

it('sends a message right away while the agent only waits for a background task', () => {
  useSessionStore.getState().applyEvents('s1', [{ type: 'status', state: 'working', kind: 'turn_complete', waiting: true, seq: 1, ts: 1 }]);
  renderComposer('working');
  expect(box().placeholder).toBe('Agent is waiting for a background task — your message will be sent right away…');
  fireEvent.change(box(), { target: { value: 'Next' } });
  expect(screen.getByRole('button', { name: 'Send' })).toBeTruthy();
  fireEvent.change(box(), { target: { value: '' } });
});

it('stops from the separate Stop button, keeps the draft and returns focus to the message box', async () => {
  const view = renderComposer('working');
  fireEvent.change(box(), { target: { value: 'Keep this' } });
  const stop = screen.getByRole('button', { name: 'Stop' });
  act(() => stop.focus());
  await act(async () => { fireEvent.click(stop); });
  expect(api.sessionInterrupt).toHaveBeenCalledExactlyOnceWith('s1');
  expect(api.sessionPromptQueue).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(box());
  view.setStatus('idle');
  expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Send' })).toBeTruthy();
  expect(box().value).toBe('Keep this');
  expect(document.activeElement).toBe(box());
  fireEvent.change(box(), { target: { value: '' } });
});

it.each(['', 'Next message'])('names Esc in the tooltip of Stop with %j in the box', async (value) => {
  renderComposer('working');
  fireEvent.change(box(), { target: { value } });
  const stop = screen.getByRole('button', { name: 'Stop' });
  expect(stop.getAttribute('aria-keyshortcuts')).toBe('Escape');
  expect(stop.hasAttribute('title')).toBe(false);
  act(() => stop.focus());
  expect((await screen.findByRole('tooltip')).textContent).toBe('Stop (Esc)');
  fireEvent.change(box(), { target: { value: '' } });
});

it('steers on Enter, queues on Cmd+Enter and stops on Esc while working with a draft', async () => {
  act(() => useSessionStore.getState().applyEvents('s1', [
    { type: 'user_message', seq: 1, ts: 1, text: 'Running prompt', source: 'app', agent_turn_id: 'turn-a' },
  ]));
  renderComposer('working');
  fireEvent.change(box(), { target: { value: 'Steer this' } });
  expect(screen.getByRole('button', { name: 'Steer' })).toBeTruthy();
  await act(async () => { fireEvent.keyDown(box(), { key: 'Enter' }); });
  expect(api.sessionPromptQueue).toHaveBeenLastCalledWith('s1', {
    kind: 'steer', message_id: expect.any(String), expected_turn_id: 'turn-a', text: 'Steer this', images: [],
  });
  const { message_id } = vi.mocked(api.sessionPromptQueue).mock.lastCall![1] as { message_id: string };
  act(() => useSessionStore.getState().applyEvents('s1', [
    { type: 'user_message', seq: 2, ts: 2, text: 'Steer this', source: 'steer', submission_id: message_id },
  ]));
  fireEvent.change(box(), { target: { value: 'Queue this' } });
  expect(screen.getByRole('button', { name: 'Queue' })).toBeTruthy();
  await act(async () => { fireEvent.keyDown(box(), { key: 'Enter', metaKey: true }); });
  expect(api.sessionPromptQueue).toHaveBeenLastCalledWith('s1', {
    kind: 'enqueue', message_id: expect.any(String), text: 'Queue this', images: [],
  });
  fireEvent.change(box(), { target: { value: 'Keep this' } });
  await act(async () => { fireEvent.keyDown(box(), { key: 'Escape' }); });
  expect(api.sessionInterrupt).toHaveBeenCalledExactlyOnceWith('s1');
  expect(api.sessionPromptQueue).toHaveBeenCalledTimes(2);
  expect(box().value).toBe('Keep this');
  fireEvent.change(box(), { target: { value: '' } });
});

it('queues a command while a turn could be steered', async () => {
  act(() => useSessionStore.getState().applyEvents('s1', [
    { type: 'user_message', seq: 1, ts: 1, text: 'Running prompt', source: 'app', agent_turn_id: 'turn-a' },
  ]));
  renderComposer('working');
  fireEvent.change(box(), { target: { value: '/review the login' } });
  expect(screen.queryByRole('button', { name: 'Steer' })).toBeNull();
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Queue message' })); });
  expect(api.sessionPromptQueue).toHaveBeenLastCalledWith('s1', expect.objectContaining({ kind: 'enqueue', text: '/review the login' }));
});

it('queues a follow-up without interrupting and exposes remove and resume actions', async () => {
  const view = renderComposer('working');
  fireEvent.change(box(), { target: { value: 'Follow up' } });
  expect(screen.queryByRole('button', { name: /^Queue$/ })).toBeNull();
  await act(async () => { fireEvent.keyDown(box(), { key: 'Enter' }); });
  expect(api.sessionPromptQueue).toHaveBeenCalledWith('s1', {
    kind: 'enqueue', message_id: expect.any(String), text: 'Follow up', images: [],
  });
  expect(box().value).toBe('');
  expect(api.sessionInterrupt).not.toHaveBeenCalled();
  const entries = [{ id: 'follow-up', text: 'Follow up', attachments: [], state: 'waiting' as const }];
  act(() => useSessionStore.getState().applyEvents('s1', [
    { type: 'prompt_queue', seq: 1, ts: 1, entries, reason: 'Stopped by you.' },
  ]));
  view.setStatus('idle');
  const summary = screen.getByText('1 queued · Paused').closest('summary')!;
  const disclosure = summary.closest('details')!;
  expect(disclosure.open).toBe(false);
  fireEvent.click(summary);
  expect(disclosure.open).toBe(true);
  expect(screen.getByText('Follow up')).toBeTruthy();
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Remove queued message 1' })); });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Resume queue' })); });
  expect(api.sessionPromptQueue).toHaveBeenCalledWith('s1', { kind: 'cancel', message_id: 'follow-up' });
  expect(api.sessionPromptQueue).toHaveBeenCalledWith('s1', { kind: 'resume' });
});

it('shows only messages waiting behind an immediate send', () => {
  renderComposer();
  const sending = { id: 'first', text: 'Send now', attachments: [], state: 'waiting' as const };
  const waiting = { ...sending, id: 'second', text: 'Wait for first turn' };
  act(() => useSessionStore.getState().applyEvents('s1', [{
    type: 'prompt_queue', seq: 1, ts: 1, reason: null, immediate_id: sending.id, entries: [sending],
  }]));
  expect(screen.queryByRole('region', { name: 'Message queue' })).toBeNull();
  act(() => useSessionStore.getState().applyEvents('s1', [{
    type: 'prompt_queue', seq: 2, ts: 2, reason: null, immediate_id: sending.id,
    entries: [{ ...sending, state: 'dispatching' }, waiting],
  }]));
  fireEvent.click(screen.getByText('1 queued').closest('summary')!);
  expect(screen.getByText(waiting.text)).toBeTruthy();
  expect(screen.queryByText(sending.text)).toBeNull();
});

it('requires confirmation before retrying a message with unconfirmed delivery', async () => {
  renderComposer();
  act(() => useSessionStore.getState().applyEvents('s1', [{
    type: 'prompt_queue', seq: 1, ts: 1, reason: 'Agent session restarted.',
    entries: [{ id: 'uncertain-id', text: 'Possibly sent', attachments: [], state: 'uncertain' }],
  }]));
  fireEvent.click(screen.getByText('1 queued · Delivery unconfirmed').closest('summary')!);
  expect(screen.queryByRole('button', { name: 'Resume queue' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  expect(screen.getByRole('alertdialog').textContent).toMatch(/may repeat tool actions/);
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(api.sessionPromptQueue).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Retry message' })); });
  expect(api.sessionPromptQueue).toHaveBeenCalledExactlyOnceWith('s1', { kind: 'retry', message_id: 'uncertain-id' });
});

it('allows another Stop request after the current request fails', async () => {
  let reject!: (error: Error) => void;
  vi.mocked(api.sessionInterrupt).mockImplementationOnce(() => new Promise((_, fail) => { reject = fail; }));
  renderComposer('working');
  const stop = screen.getByRole('button', { name: 'Stop' }) as HTMLButtonElement;
  fireEvent.click(stop);
  expect(stop.disabled).toBe(true);
  fireEvent.click(stop);
  expect(api.sessionInterrupt).toHaveBeenCalledTimes(1);
  reject(new Error('Could not stop'));
  await waitFor(() => expect(stop.disabled).toBe(false));
  await act(async () => { fireEvent.click(stop); });
  expect(api.sessionInterrupt).toHaveBeenCalledTimes(2);
});

describe('Composer expand', () => {
  it('toggles between normal and expanded, keeping the text and focus', () => {
    renderComposer();
    fireEvent.change(box(), { target: { value: 'line 1\nline 2' } });
    expect(expandBtn().getAttribute('aria-pressed')).toBe('false');
    expect(field().className).toContain('max-h-60');

    fireEvent.click(expandBtn());
    expect(collapseBtn().getAttribute('aria-pressed')).toBe('true');
    expect(field().style.height).toBe('300px');
    expect(box().value).toBe('line 1\nline 2');
    expect(document.activeElement).toBe(box());

    fireEvent.click(collapseBtn());
    expect(field().className).toContain('max-h-60');
    expect(box().value).toBe('line 1\nline 2');
  });

  it('Esc collapses without interrupting a working agent', async () => {
    renderComposer('working');
    fireEvent.click(expandBtn());
    await act(async () => { fireEvent.keyDown(box(), { key: 'Escape' }); });
    expect(expandBtn()).toBeTruthy();
    expect(api.sessionInterrupt).not.toHaveBeenCalled();

    await act(async () => { fireEvent.keyDown(box(), { key: 'Escape' }); });
    expect(api.sessionInterrupt).toHaveBeenCalledWith('s1');
  });

  it('Esc closes the slash list before collapsing', () => {
    renderComposer();
    fireEvent.click(expandBtn());
    fireEvent.change(box(), { target: { value: '/' } });
    expect(screen.getByRole('listbox')).toBeTruthy();
    fireEvent.keyDown(box(), { key: 'Escape' });
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(collapseBtn()).toBeTruthy();
  });

  it('slash list shows the engine-reported skills, project ones first', async () => {
    vi.mocked(api.sessionListCommands).mockResolvedValue({
      commands: [
        { name: 'compact', description: 'Compact context', argument_hint: '', builtin: true },
        { name: 'feature-plan', description: 'Plan the feature', argument_hint: '', builtin: false },
      ],
    });
    renderComposer();
    fireEvent.change(box(), { target: { value: '/' } });
    await waitFor(() => expect(screen.getByRole('option', { name: /feature-plan/ })).toBeTruthy());
    const opts = screen.getAllByRole('option').map((o) => o.textContent);
    expect(opts[0]).toContain('/feature-plan');
    expect(opts[1]).toContain('/compact');

    fireEvent.change(box(), { target: { value: '/feat' } });
    fireEvent.keyDown(box(), { key: 'Enter' });
    expect(box().value).toBe('/feature-plan ');
  });

  it('falls back to the built-in list when the engine cannot report commands', async () => {
    vi.mocked(api.sessionListCommands).mockRejectedValue({ code: 'unsupported', message: 'old agent' });
    renderComposer();
    fireEvent.change(box(), { target: { value: '/' } });
    expect(screen.getByRole('option', { name: /\/compact/ })).toBeTruthy();
    expect(screen.getByRole('option', { name: /\/init/ })).toBeTruthy();
  });

  it('finds Codex skills from either prefix and sends the native skill name with the request', async () => {
    vi.mocked(api.sessionListCommands).mockResolvedValue({
      commands: [{ name: 'feature-plan', description: 'Plan the feature', argument_hint: '', builtin: false }],
    });
    renderComposer('idle', false, 'codex');
    fireEvent.change(box(), { target: { value: '/feat' } });
    expect(await screen.findByRole('option', { name: /\$feature-plan.*Plan the feature/ })).toBeTruthy();
    fireEvent.keyDown(box(), { key: 'Enter' });
    expect(box().value).toBe('$feature-plan ');
    fireEvent.change(box(), { target: { value: '$feature-plan include milestones' } });
    fireEvent.keyDown(box(), { key: 'Enter' });
    await waitFor(() => expect(api.sessionPromptQueue).toHaveBeenNthCalledWith(1, 's1', {
      kind: 'enqueue', message_id: expect.any(String), text: '$feature-plan include milestones', images: [],
    }));
    await waitFor(() => expect(box().value).toBe(''));

    fireEvent.change(box(), { target: { value: '$feature-plan' } });
    expect(screen.getByRole('option', { name: /\$feature-plan/ })).toBeTruthy();
    fireEvent.keyDown(box(), { key: 'Enter' });
    await waitFor(() => expect(api.sessionPromptQueue).toHaveBeenNthCalledWith(2, 's1', {
      kind: 'enqueue', message_id: expect.any(String), text: '$feature-plan', images: [],
    }));
  });

  it('sending collapses the editor; a failed send keeps it expanded', async () => {
    renderComposer();
    fireEvent.click(expandBtn());
    fireEvent.change(box(), { target: { value: 'hello' } });
    vi.mocked(api.sessionPromptQueue).mockRejectedValueOnce('boom');
    fireEvent.keyDown(box(), { key: 'Enter' });
    await waitFor(() => expect(api.sessionPromptQueue).toHaveBeenCalledTimes(1));
    expect(collapseBtn()).toBeTruthy();
    expect(box().value).toBe('hello');

    fireEvent.keyDown(box(), { key: 'Enter' });
    await waitFor(() => expect(expandBtn()).toBeTruthy());
    expect(box().value).toBe('');
    expect(vi.mocked(api.sessionPromptQueue).mock.calls[1][1]).toEqual(vi.mocked(api.sessionPromptQueue).mock.calls[0][1]);
  });

  it('is disabled when the composer is disabled', () => {
    renderComposer('idle', true);
    expect((expandBtn() as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('/clear', () => {
  const onView = () => useUiStore.getState().sessionByProject.p1;

  it('shows a named session in the same folder and closes the old one, whose workers go on', async () => {
    vi.mocked(api.sessionListCommands).mockResolvedValue({
      commands: [{ name: 'clear', description: 'Engine command', argument_hint: '', builtin: true }],
    });
    const qc = new QueryClient();
    const other = { ...session, id: 'other' };
    const current = { ...session, provider_id: 'personal', worktree: true, work_dir: '/worktrees/login' };
    vi.mocked(api.sessionCreate).mockResolvedValue({ ...current, id: 'named', title: 'Sửa bộ lọc' });
    qc.setQueryData(qk.sessionList, [current, other]);
    const resume = vi.fn();
    render(
      <QueryClientProvider client={qc}>
        <TooltipProvider>
          <Composer session={current} status="blocked" mode="ask" onNeedResume={resume} />
        </TooltipProvider>
      </QueryClientProvider>,
    );
    fireEvent.change(box(), { target: { value: '/cl' } });
    fireEvent.click(screen.getByRole('option', { name: /\/clear.*\[name\]/ }));
    expect(box().value).toBe('/clear ');
    fireEvent.change(box(), { target: { value: '/clear   Sửa bộ lọc   ' } });
    fireEvent.keyDown(box(), { key: 'Enter' });
    await waitFor(() => expect(onView()).toBe('named'));
    expect(api.sessionCreate).toHaveBeenCalledExactlyOnceWith({
      projectId: 'p1', place: { kind: 'worktree', path: '/worktrees/login' }, provider: 'personal', title: 'Sửa bộ lọc',
    });
    await waitFor(() => expect(box().value).toBe(''));
    expect(api.sessionClose).toHaveBeenCalledExactlyOnceWith('s1', { keep_children: true });
    expect(vi.mocked(api.sessionClose).mock.invocationCallOrder[0]).toBeGreaterThan(vi.mocked(api.sessionCreate).mock.invocationCallOrder[0]);
    expect(qc.getQueryData<Session[]>(qk.sessionList)?.map(({ id }) => id)).toEqual(['other', 'named']);
    expect(api.sessionPrompt).not.toHaveBeenCalled();
    expect(api.sessionInterrupt).not.toHaveBeenCalled();
    expect(resume).not.toHaveBeenCalled();
  });

  it.each([true, false])('starts in the deleted worktree only when it can be made again (%s)', async (restores) => {
    const gone = { ...session, worktree: true, folder_missing: true, listed: false, work_dir: '/worktrees/login' };
    vi.mocked(api.sessionRestoresWorktree).mockResolvedValue(restores ? 'fix-login' : null);
    vi.mocked(api.sessionResume).mockReset().mockResolvedValue({ ...gone, folder_missing: false, listed: true });
    vi.mocked(api.sessionCreate).mockResolvedValue({ ...gone, id: 'cleared', worktree: restores, folder_missing: false, listed: true });
    const qc = new QueryClient();
    qc.setQueryData(qk.sessionList, []);
    render(
      <QueryClientProvider client={qc}>
        <TooltipProvider><Composer session={gone} status="done" mode="ask" /></TooltipProvider>
      </QueryClientProvider>,
    );
    fireEvent.change(box(), { target: { value: '/clear' } });
    fireEvent.keyDown(box(), { key: 'Enter' });
    await waitFor(() => expect(onView()).toBe('cleared'));
    expect(vi.mocked(api.sessionCreate).mock.lastCall![0].place).toEqual(restores ? { kind: 'worktree', path: '/worktrees/login' } : { kind: 'project' });
    await waitFor(() => expect(box().value).toBe(''));
    expect(vi.mocked(api.sessionClose).mock.calls).toEqual(restores ? [['s1', { keep_children: true }]] : []);
  });

  it('shows the new session context window before its first message', async () => {
    const next = { ...session, id: 'cleared' };
    vi.mocked(api.sessionCreate).mockResolvedValue(next);
    const modelList = vi.mocked(useModelList);
    modelList.mockImplementation((id) => ({
      data: id === next.id ? { models: [], current: null, default_model: null, context_window: 400_000 } : undefined,
    }) as ReturnType<typeof useModelList>);
    try {
      const client = new QueryClient();
      const panel = (current: Session) => <QueryClientProvider client={client}>
        <TooltipProvider><Composer session={current} status="idle" mode="ask" /></TooltipProvider>
      </QueryClientProvider>;
      const { rerender } = render(panel(session));
      fireEvent.change(box(), { target: { value: '/clear' } });
      fireEvent.keyDown(box(), { key: 'Enter' });
      await waitFor(() => expect(onView()).toBe(next.id));
      rerender(panel(next));
      expect(screen.getByText('— / 400K')).toBeTruthy();
    } finally {
      modelList.mockImplementation(() => ({}) as ReturnType<typeof useModelList>);
    }
  });

  it.each(['/clear', '/clear   '])('uses default naming for %j', async (command) => {
    vi.mocked(api.sessionCreate).mockResolvedValue({ ...session, id: 'unnamed' });
    renderComposer();
    fireEvent.change(box(), { target: { value: command } });
    fireEvent.keyDown(box(), { key: 'Enter' });
    await waitFor(() => expect(box().value).toBe(''));
    expect(api.sessionCreate).toHaveBeenCalledWith({ projectId: 'p1', place: { kind: 'project' }, provider: 'claude', title: undefined });
  });

  it('does not take the view from a session that was opened while the new one started', async () => {
    const next = { ...session, id: 'replacement' };
    vi.mocked(api.sessionCreate).mockImplementationOnce(async () => {
      useUiStore.getState().showSession('p1', 'other');
      return next;
    });
    renderComposer();
    fireEvent.change(box(), { target: { value: '/clear' } });
    fireEvent.keyDown(box(), { key: 'Enter' });
    await waitFor(() => expect(box().value).toBe(''));
    expect(api.sessionClose).toHaveBeenCalledExactlyOnceWith('s1', { keep_children: true });
    expect(onView()).toBe('other');
  });

  it('keeps the old session and the command when the new one cannot start, and still sends similar prefixes as prompts', async () => {
    vi.mocked(api.sessionCreate).mockRejectedValue(new Error('startup failed'));
    renderComposer();
    fireEvent.change(box(), { target: { value: '/clear Test' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(api.sessionCreate).toHaveBeenCalledTimes(1));
    await waitFor(() => expect((screen.getByRole('button', { name: 'Send' }) as HTMLButtonElement).disabled).toBe(false));
    expect(box().value).toBe('/clear Test');
    expect(onView()).toBe('s1');
    expect(api.sessionClose).not.toHaveBeenCalled();

    fireEvent.change(box(), { target: { value: '/clearance' } });
    fireEvent.keyDown(box(), { key: 'Enter' });
    await waitFor(() => expect(api.sessionPromptQueue).toHaveBeenCalledWith('s1', {
      kind: 'enqueue', message_id: expect.any(String), text: '/clearance', images: [],
    }));
  });
});

it('opens a draft image and closes it without changing the draft', async () => {
  const { container } = renderComposer();
  // The box takes focus in the next frame; wait for it, so that frame cannot pull focus off the preview later.
  await waitFor(() => expect(document.activeElement).toBe(box()));
  const original = Object.getOwnPropertyDescriptor(URL, 'createObjectURL');
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: () => 'blob:draft-image' });
  try {
    fireEvent.change(box(), { target: { value: 'Look at this' } });
    const file = new File(['image'], 'example.png', { type: 'image/png' });
    fireEvent.change(container.querySelector('input[type="file"]')!, { target: { files: [file] } });
    const preview = await screen.findByRole('button', { name: 'View example.png' });
    fireEvent.click(preview);
    expect(screen.getByRole('img', { name: 'example.png' }).getAttribute('src')).toBe('blob:draft-image');
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(preview));
    expect(box().textContent).toBe('Look at this example.png ');
    fireEvent.click(screen.getByRole('button', { name: 'Remove example.png' }));
    expect(screen.queryByRole('group', { name: 'Attachments' })).toBeNull();
    expect(box().value).toBe('Look at this ');
  } finally {
    if (original) Object.defineProperty(URL, 'createObjectURL', original);
    else Reflect.deleteProperty(URL, 'createObjectURL');
  }
});

it('submits a prompt with its dropped image exactly once', async () => {
  renderComposer();
  const original = Object.getOwnPropertyDescriptor(URL, 'createObjectURL');
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: () => 'blob:send-image' });
  try {
    fireEvent.change(box(), { target: { value: 'Look at this' } });
    const file = new File(['image'], 'example.png', { type: 'image/png' });
    const dataTransfer = { types: ['Files'], files: [file], dropEffect: 'none' };
    expect(fireEvent.dragOver(box(), { dataTransfer })).toBe(false);
    expect(dataTransfer.dropEffect).toBe('copy');
    expect(fireEvent.drop(box(), { dataTransfer })).toBe(false);
    await screen.findByRole('button', { name: 'Remove example.png' });
    expect(api.sessionPromptQueue).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(api.sessionPromptQueue).toHaveBeenCalledTimes(1));
    expect(api.sessionPromptQueue).toHaveBeenCalledWith('s1', {
      kind: 'enqueue', message_id: expect.any(String), text: 'Look at this [Image #1]',
      images: [{ name: 'example.png', media_type: 'image/png', data_b64: 'aW1hZ2U=' }],
    });
  } finally {
    if (original) Object.defineProperty(URL, 'createObjectURL', original);
    else Reflect.deleteProperty(URL, 'createObjectURL');
  }
});

it('tells the agent where in the text each image is, also when they were added in another order', async () => {
  renderComposer();
  const original = Object.getOwnPropertyDescriptor(URL, 'createObjectURL');
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: () => 'blob:image' });
  const paste = async (content: string, name: string) => {
    // Every picture from the clipboard has this name.
    fireEvent.paste(box(), { clipboardData: { files: [new File([content], 'image.png', { type: 'image/png' })] } });
    await screen.findByRole('button', { name: `Remove ${name}` });
  };
  try {
    fireEvent.change(box(), { target: { value: 'Drop , keep ' } });
    await paste('second', 'image.png');
    box().selectionStart = 'Drop '.length;
    await paste('first', 'image-2.png');
    box().selectionStart = box().value.length;
    await paste('apart', 'image-3.png');
    expect(box().textContent).toBe('Drop image-2.png , keep image.png image-3.png ');
    // Without its name in the text, an image is still attached.
    fireEvent.change(box(), { target: { value: box().value.replace(/ \[Image #\d+\] $/, '') } });
    expect(screen.getByRole('button', { name: 'Remove image-3.png' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(api.sessionPromptQueue).toHaveBeenCalledTimes(1));
    expect(api.sessionPromptQueue).toHaveBeenCalledWith('s1', {
      kind: 'enqueue', message_id: expect.any(String), text: 'Drop [Image #1] , keep [Image #2]',
      images: [['image-2.png', 'first'], ['image.png', 'second'], ['image-3.png', 'apart']]
        .map(([name, content]) => ({ name, media_type: 'image/png', data_b64: btoa(content) })),
    });
  } finally {
    if (original) Object.defineProperty(URL, 'createObjectURL', original);
    else Reflect.deleteProperty(URL, 'createObjectURL');
  }
});

it('keeps distinct non-image attachments and sends their bytes after a failed submission', async () => {
  const { container } = renderComposer();
  fireEvent.change(box(), { target: { value: 'Inspect these files' } });
  const files = [
    new File([new Uint8Array([0, 255])], 'archive.zip', { type: 'application/zip' }),
    new File(['keep'], 'README'),
    new File(['remove'], 'README'),
  ];
  const input = container.querySelector<HTMLInputElement>('input[type="file"]')!;
  expect(input.accept).toBe('');
  fireEvent.change(input, { target: { files: files.slice(0, 1) } });
  await screen.findByText('archive.zip');
  fireEvent.drop(box(), { dataTransfer: { types: ['Files'], files: files.slice(1) } });
  await waitFor(() => expect(screen.getAllByRole('button', { name: 'Remove README' })).toHaveLength(2));
  fireEvent.click(screen.getAllByRole('button', { name: 'Remove README' })[1]);
  vi.mocked(api.sessionPromptQueue).mockRejectedValueOnce(new Error('Storage unavailable'));
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  await waitFor(() => expect(api.sessionPromptQueue).toHaveBeenCalledTimes(1));
  await waitFor(() => expect((screen.getByRole('button', { name: 'Send' }) as HTMLButtonElement).disabled).toBe(false));
  expect(box().value).toBe('Inspect these files');
  expect(screen.getByText('archive.zip')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  await waitFor(() => expect(api.sessionPromptQueue).toHaveBeenCalledTimes(2));
  const [, request] = vi.mocked(api.sessionPromptQueue).mock.calls[0];
  expect(request).toEqual({
    kind: 'enqueue', message_id: expect.any(String), text: 'Inspect these files', images: [],
    files: [{ name: 'archive.zip', data_b64: 'AP8=' }, { name: 'README', data_b64: 'a2VlcA==' }],
  });
  expect(vi.mocked(api.sessionPromptQueue).mock.calls[1][1]).toEqual(request);
  await waitFor(() => expect(box().value).toBe(''));
});


it('forks through the selected message without submitting or replacing the composer draft', async () => {
  const forkRef = { current: null as ((throughSeq: number) => Promise<void>) | null };
  const fork = { ...session, id: 'new-fork' };
  vi.mocked(api.sessionFork).mockResolvedValueOnce(fork);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TooltipProvider>
        <Composer session={session} status="idle" mode="ask" forkRef={forkRef} />
      </TooltipProvider>
    </QueryClientProvider>,
  );

  fireEvent.change(box(), { target: { value: 'Keep this draft' } });
  await act(async () => { await forkRef.current?.(12); });
  expect(api.sessionFork).toHaveBeenCalledWith(session.id, expect.any(String), 12);
  expect(useUiStore.getState().sessionByProject.p1).toBe(fork.id);
  expect(api.sessionPromptQueue).not.toHaveBeenCalled();
  expect(box().value).toBe('Keep this draft');
  fireEvent.change(box(), { target: { value: '' } });
});

it('shows an immediate prompt before enqueue resolves and removes it if enqueue fails', async () => {
  let rejectEnqueue!: (error: Error) => void;
  vi.mocked(api.sessionPromptQueue).mockReturnValueOnce(new Promise((_, reject) => {
    rejectEnqueue = reject;
  }));
  renderComposer();
  fireEvent.change(box(), { target: { value: 'Try sending' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  expect(api.sessionPromptQueue).toHaveBeenCalledOnce();
  expect(useSessionStore.getState().sendingPrompts[session.id]?.text).toBe('Try sending');
  await act(async () => rejectEnqueue(new Error('Queue unavailable')));
  expect(useSessionStore.getState().sendingPrompts[session.id]).toBeUndefined();
  expect(box().value).toBe('Try sending');
});
