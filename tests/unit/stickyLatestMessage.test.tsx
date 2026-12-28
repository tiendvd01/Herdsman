import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MessageList } from '@/components/conversation/MessageList';
import { SessionView } from '@/components/conversation/SessionView';
import { TooltipProvider } from '@/components/ui/tooltip';
import { api } from '@/lib/api';
import { readCitations, withCitations } from '@/lib/citations';
import { Toaster } from '@/components/ui/toast';
import { openFindInView } from '@/lib/findInView';
import { saveSessionScroll, sessionScroll } from '@/lib/sessionScroll';
import type { AgentEvent } from '@/lib/types';
import { useSessionStore } from '@/stores/useSessionStore';
import { useUiStore } from '@/stores/useUiStore';
import './messageBox';
import { testSession } from './testSession';

function userMessage(seq: number, text: string, images?: Extract<AgentEvent, { type: 'user_message' }>['images']): AgentEvent {
  return { type: 'user_message', seq, ts: seq, text, source: 'app', images };
}

function replies(start: number, count: number): AgentEvent[] {
  return Array.from({ length: count }, (_, index) => ({
    type: 'assistant_message',
    seq: start + index,
    ts: start + index,
    message_id: String(start + index),
    blocks: [{ kind: 'text', text: 'Reply ' + index }],
  }));
}

function scroll(container: HTMLElement, top: number) {
  container.scrollTop = top;
  fireEvent.scroll(container);
}

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return this.hasAttribute('data-index') ? 120 : 360;
  });
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(360);
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(2400);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const viewport = this.closest('[aria-label="Conversation"]');
    const offset = this.style.transform.match(/translate3d\([^,]+, (.+?)px/);
    const top = offset ? Number(offset[1]) - (viewport?.scrollTop ?? 0) : 0;
    return new DOMRect(0, top, 0, this.offsetHeight);
  });
  Object.defineProperty(HTMLDivElement.prototype, 'scrollTo', {
    configurable: true,
    value(this: HTMLDivElement, { top }: ScrollToOptions) {
      // A browser stops at the end.
      this.scrollTop = Math.min(top ?? 0, this.scrollHeight - this.clientHeight);
    },
  });
});

afterEach(() => {
  cleanup();
  clearMocks();
  sessionScroll.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(HTMLDivElement.prototype, 'scrollTo');
  useSessionStore.getState().release('codex');
  useSessionStore.getState().release('claude');
});

it('keeps the conversation on view while Resume starts the agent', async () => {
  const session = testSession({ id: 'claude', status: 'done' });
  const history = [userMessage(1, 'Earlier prompt'), ...replies(2, 1)];
  const open = vi.fn().mockImplementationOnce(() => {
    useSessionStore.getState().applyEvents(session.id, history, { closed: true });
  });
  mockIPC((command) => {
    if (command === 'session_open') return open();
    if (command === 'session_resume') return session;
    if (command === 'session_list_commands') return { commands: [] };
    if (command === 'side_chat_list') return [];
    if (command === 'session_list_models') return { models: [] };
    if (command === 'orchestration_workers') return [];
  });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TooltipProvider>
        <SessionView session={session} />
      </TooltipProvider>
    </QueryClientProvider>,
  );

  const resume = await screen.findByRole('button', { name: 'Resume' });
  expect(screen.getByText('The agent is stopped')).toBeTruthy();
  const { statuses } = useUiStore.getState();
  try {
    act(() => useUiStore.getState().setStatus(session.id, { state: 'error', kind: 'stopped_by_restart' }));
    expect(screen.getByText('The agent stopped when hc restarted')).toBeTruthy();
  } finally {
    act(() => useUiStore.setState({ statuses }));
  }
  const viewport = screen.getByRole('region', { name: 'Conversation' });
  await act(async () => fireEvent.click(resume));
  expect(open).toHaveBeenCalledTimes(2);
  expect(screen.getAllByText('Reply 0')).toHaveLength(1);
  // The agent sends its log from the start.
  act(() => useSessionStore.getState().applyEvents(session.id, history, { synced: true }));

  expect(screen.getByRole('region', { name: 'Conversation' })).toBe(viewport);
  expect(screen.getAllByText('Reply 0')).toHaveLength(1);
});

it.each(['claude', 'codex'] as const)('steers the active %s turn on Enter and queues on Cmd+Enter', async (engine) => {
  const session = testSession({ id: engine, engine, status: 'working' });
  const submit = vi.fn();
  mockIPC((command, args) => {
    if (command === 'session_open') {
      useSessionStore.getState().applyEvents(engine, [
        { type: 'status', state: 'working', kind: null, seq: 1, ts: 1 },
        { type: 'user_message', seq: 2, ts: 2, text: 'Running prompt', source: 'app',
          ...(engine === 'claude' ? { agent_turn_id: 'turn-a' } : { codex_turn_id: 'turn-a' }) },
      ]);
    }
    if (command === 'session_list_commands') return { commands: [] };
    if (command === 'side_chat_list') return [];
    if (command === 'session_list_models') return { models: [] };
    if (command === 'session_prompt_queue') {
      submit(args);
      const { action } = args as { action: { kind: string; message_id: string; text: string } };
      if (action.kind === 'steer') {
        const seq = useSessionStore.getState().sessions[engine].lastSeq + 1;
        useSessionStore.getState().applyEvents(engine, [
          { type: 'user_message', seq, ts: seq, text: action.text, source: 'steer', submission_id: action.message_id },
        ]);
      }
    }
  });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TooltipProvider>
        <SessionView session={session} />
      </TooltipProvider>
    </QueryClientProvider>,
  );
  const box = screen.getByLabelText('Message the agent') as HTMLTextAreaElement;
  await waitFor(() => expect(box.disabled).toBe(false));

  fireEvent.change(box, { target: { value: 'Queue this' } });
  await act(async () => fireEvent.keyDown(box, { key: 'Enter', metaKey: true }));
  expect(submit).toHaveBeenCalledWith(expect.objectContaining({
    action: expect.objectContaining({ kind: 'enqueue', text: 'Queue this' }),
  }));

  submit.mockImplementationOnce(() => { throw { code: 'steer_unconfirmed', message: 'Unconfirmed' }; });
  fireEvent.change(box, { target: { value: 'Steer this' } });
  expect(screen.getByRole('button', { name: 'Steer' })).toBeTruthy();
  await act(async () => fireEvent.keyDown(box, { key: 'Enter' }));
  expect(submit).toHaveBeenLastCalledWith(expect.objectContaining({
    action: expect.objectContaining({ kind: 'steer', text: 'Steer this', expected_turn_id: 'turn-a' }),
  }));
  expect(box.value).toBe('Steer this');

  await act(async () => fireEvent.keyDown(box, { key: 'Enter' }));
  expect(submit).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getAllByRole('button', { name: 'Reply to message' })[0]);
  fireEvent.change(box, { target: { value: 'Updated steer' } });
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Steer' })));
  expect(submit).toHaveBeenCalledTimes(3);
  const steered = () => (submit.mock.lastCall![0] as { action: { kind: string; text: string; expected_turn_id: string } }).action;
  expect(steered()).toMatchObject({ kind: 'steer', expected_turn_id: 'turn-a' });
  expect(readCitations(steered().text)).toEqual({
    text: 'Updated steer', citations: [{ id: '1', source: expect.any(String), author: 'You', text: 'Running prompt' }],
  });
  expect(box.value).toBe('');

  // Citations alone steer the turn too.
  fireEvent.click(screen.getAllByRole('button', { name: 'Reply to message' })[0]);
  expect(screen.queryByRole('button', { name: 'Stop' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Steer' })).toBeTruthy();
  await act(async () => fireEvent.keyDown(box, { key: 'Enter' }));
  expect(submit).toHaveBeenCalledTimes(4);
  expect(steered().kind).toBe('steer');
  expect(readCitations(steered().text)).toMatchObject({ text: '', citations: [{ author: 'You', text: 'Running prompt' }] });
  expect(within(box.closest('form')!).queryByRole('list', { name: 'Citations' })).toBeNull();
});

it('marks a message as being steered until the agent has it, and queues one that the turn cannot take', async () => {
  const session = testSession({ id: 'steering', engine: 'claude', status: 'working' });
  const answers: { action: { kind: string; message_id: string; text: string }; resolve: () => void; reject: (error: unknown) => void }[] = [];
  mockIPC((command, args) => {
    if (command === 'session_open') {
      useSessionStore.getState().applyEvents('steering', [
        { type: 'status', state: 'working', kind: null, seq: 1, ts: 1 },
        { type: 'user_message', seq: 2, ts: 2, text: 'Running prompt', source: 'app', agent_turn_id: 'turn-a' },
      ]);
    }
    if (command === 'session_list_commands') return { commands: [] };
    if (command === 'side_chat_list') return [];
    if (command === 'session_list_models') return { models: [] };
    if (command === 'session_prompt_queue') {
      return new Promise<void>((resolve, reject) => answers.push({ ...(args as Pick<typeof answers[0], 'action'>), resolve, reject }));
    }
  });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TooltipProvider>
        <SessionView session={session} />
      </TooltipProvider>
    </QueryClientProvider>,
  );
  const box = screen.getByLabelText('Message the agent') as HTMLTextAreaElement;
  await waitFor(() => expect(box.disabled).toBe(false));

  fireEvent.change(box, { target: { value: 'Use the other file' } });
  await act(async () => fireEvent.keyDown(box, { key: 'Enter' }));
  expect(box.value).toBe('');
  expect(screen.getByText('Steering…').parentElement!.textContent).toContain('Use the other file');
  fireEvent.change(box, { target: { value: 'Written meanwhile' } });
  await act(async () => {
    useSessionStore.getState().applyEvents('steering', [
      { type: 'user_message', seq: 3, ts: 3, text: 'Use the other file', source: 'steer', submission_id: answers[0].action.message_id },
    ]);
    answers[0].resolve();
  });
  expect(screen.queryByText('Steering…')).toBeNull();
  expect(screen.getByText('Steered').parentElement!.textContent).toContain('Use the other file');
  expect(screen.getAllByText('Use the other file')).toHaveLength(1);
  expect(box.value).toBe('Written meanwhile');

  await act(async () => fireEvent.keyDown(box, { key: 'Enter' }));
  await act(async () => answers[1].reject({ code: 'agent_busy', message: 'The turn has ended' }));
  expect(answers[2].action).toMatchObject({ kind: 'enqueue', message_id: answers[1].action.message_id, text: 'Written meanwhile' });
  expect(screen.queryByText('Steering…')).toBeNull();
  // Nothing is lost when the queue does not take it either.
  fireEvent.change(box, { target: { value: 'And this' } });
  await act(async () => answers[2].reject({ code: 'message_storage', message: 'No space' }));
  expect(box.value).toBe('Written meanwhile\n\nAnd this');
  fireEvent.change(box, { target: { value: '' } });
});

it.each([['Quoting Codex', 'Codex'], ['Replying to You', 'You']])('shows a quote sent before citations, %s, as a card', (attribution, author) => {
  useSessionStore.getState().applyEvents('codex', [userMessage(1,
    `Is 5 > 3?\n\n> ${attribution}:\n> User OAuth Token\n> \n> https://slack.com`,
  )]);
  render(<MessageList sessionId="codex" working={false} agentName="Codex" />);

  const cards = within(screen.getByRole('list', { name: 'Citations' })).getAllByRole('listitem');
  expect(cards.map((card) => card.textContent)).toEqual([`${author}User OAuth Token\n\nhttps://slack.com`]);
  expect(within(cards[0]).queryByRole('button')).toBeNull();
  expect(screen.getByText('Is 5 > 3?')).toBeTruthy();
  expect(screen.queryByText(attribution, { exact: false })).toBeNull();
});

it('shows each citation of a sent message as a card that leads back to its passage', async () => {
  const highlights = new Map<string, Set<Range>>();
  vi.stubGlobal('CSS', { ...globalThis.CSS, highlights });
  vi.stubGlobal('Highlight', Set);
  const writeText = vi.fn(async () => undefined);
  vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
  const { applyEvents } = useSessionStore.getState();
  applyEvents('codex', replies(1, 2));
  const source = (seq: number) => {
    const { rows } = useSessionStore.getState().sessions.codex!.items.reduce((found, item, index) =>
      item.kind === 'assistant' && item.seq === seq ? { rows: [index] } : found, { rows: [] as number[] });
    return `${rows[0]}:${useSessionStore.getState().sessions.codex!.items[rows[0]].key}:text:0`;
  };
  const text = withCitations('Fix both', [
    { id: 'a', source: source(1), author: 'Codex', text: 'Reply', after: ' 0', comment: 'Too short' },
    { id: 'b', source: 'gone', author: 'Codex', text: 'missing passage' },
  ]);
  applyEvents('codex', [userMessage(3, text)]);
  render(<><MessageList sessionId="codex" working={false} agentName="Codex" /><Toaster /></>);
  const message = within(screen.getByText('Fix both').closest<HTMLElement>('[data-slot="message"]')!);
  const cards = within(message.getByRole('list', { name: 'Citations' })).getAllByRole('listitem');
  expect(cards.map((card) => card.textContent)).toEqual(['CodexReply 0…Too short', 'Codexmissing passage']);
  expect(message.queryByText(/citations|source|"author"/)).toBeNull();

  // Find counts a passage where it was written, and a comment where it shows.
  const viewport = screen.getByRole('region', { name: 'Conversation' });
  act(() => { openFindInView(viewport); });
  const input = screen.getByRole('searchbox', { name: 'Find in conversation' });
  fireEvent.change(input, { target: { value: 'missing' } });
  expect(screen.getByText('No matches')).toBeTruthy();
  fireEvent.change(input, { target: { value: 'too short' } });
  expect(screen.getByText('1 of 1 matches')).toBeTruthy();
  expect([...highlights.get('conversation-find') ?? []].map(String)).toEqual(['Too short']);
  fireEvent.keyDown(input, { key: 'Escape' });

  vi.useFakeTimers();
  fireEvent.click(within(cards[0]).getByRole('button'));
  expect([...highlights.get('conversation-citation') ?? []].map(String)).toEqual(['Reply']);
  expect(document.activeElement).toBe(viewport);
  act(() => vi.advanceTimersByTime(2000));
  expect(highlights.has('conversation-citation')).toBe(false);
  vi.useRealTimers();

  fireEvent.click(within(cards[1]).getByRole('button'));
  expect(screen.getByText('The cited message is no longer in this conversation.')).toBeTruthy();

  await act(async () => fireEvent.click(message.getByRole('button', { name: 'Copy message' })));
  expect(writeText).toHaveBeenCalledExactlyOnceWith('Fix both\n\nCodex:\n> Reply\nToo short\n\nCodex:\n> missing passage');
});

it('edits only the text of a message with citations and resends it with the same citations', async () => {
  const session = testSession({ id: 'claude' });
  const edit = vi.fn();
  const citations = [{ id: '1', source: 'row', author: 'Claude', text: 'Reply 0', comment: 'Why?' }];
  mockIPC((command, args) => {
    if (command === 'session_open') {
      useSessionStore.getState().applyEvents(session.id, [...replies(1, 1), userMessage(2, withCitations('Explain', citations))]);
    }
    if (command === 'session_list_commands') return { commands: [] };
    if (command === 'side_chat_list') return [];
    if (command === 'session_list_models') return { models: [] };
    if (command === 'session_edit_prompt') {
      const { beforeSeq, text, editId } = args as { beforeSeq: number; text: string; editId: string };
      edit(args);
      useSessionStore.getState().applyEvents(session.id, [
        { seq: 3, ts: 3, type: 'history_rewind', before_seq: beforeSeq, edit_id: editId },
        { type: 'user_message', seq: 4, ts: 4, text, source: 'app', submission_id: editId },
      ]);
    }
  });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TooltipProvider>
        <SessionView session={session} />
      </TooltipProvider>
    </QueryClientProvider>,
  );
  await waitFor(() => expect((screen.getByLabelText('Message the agent') as HTMLTextAreaElement).disabled).toBe(false));
  fireEvent.click(screen.getByRole('button', { name: 'Edit message' }));
  const dialog = within(screen.getByRole('dialog', { name: 'Edit message' }));
  const field = dialog.getByRole<HTMLTextAreaElement>('textbox', { name: 'Message' });
  expect(field.value).toBe('Explain');
  expect(within(dialog.getByRole('list', { name: 'Citations' })).getAllByRole('listitem').map((card) => card.textContent))
    .toEqual(['ClaudeReply 0Why?']);
  fireEvent.change(field, { target: { value: '' } });
  expect(dialog.getByRole<HTMLButtonElement>('button', { name: 'Resend' }).disabled).toBe(false);
  fireEvent.change(field, { target: { value: 'Explain more' } });
  await act(async () => fireEvent.click(dialog.getByRole('button', { name: 'Resend' })));
  expect(edit).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: session.id, beforeSeq: 2, text: withCitations('Explain more', citations) }));
});

it('closes the editor as soon as a message is resent, and opens it again with the text when that fails', async () => {
  const session = testSession({ id: 'claude' });
  const { applyEvents } = useSessionStore.getState();
  let settle!: { resolve: (value: null) => void; reject: (error: unknown) => void };
  const edit = vi.fn();
  mockIPC((command, args) => {
    if (command === 'session_open') applyEvents(session.id, [userMessage(1, 'First'), userMessage(2, 'Old question'), ...replies(3, 1)]);
    if (command === 'session_list_commands') return { commands: [] };
    if (command === 'side_chat_list') return [];
    if (command === 'session_list_models') return { models: [] };
    if (command === 'session_edit_prompt') {
      edit(args);
      return new Promise((resolve, reject) => { settle = { resolve, reject }; });
    }
  });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TooltipProvider>
        <SessionView session={session} />
        <Toaster />
      </TooltipProvider>
    </QueryClientProvider>,
  );
  const box = await screen.findByLabelText<HTMLTextAreaElement>('Message the agent');
  await waitFor(() => expect(box.disabled).toBe(false));
  const conversation = within(screen.getByLabelText('Conversation'));
  fireEvent.click(conversation.getAllByRole('button', { name: 'Edit message' }).slice(-1)[0]);
  fireEvent.change(screen.getByRole('textbox', { name: 'Message' }), { target: { value: 'New question' } });
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Resend' })));

  expect(screen.queryByRole('dialog')).toBeNull();
  expect(conversation.getByText('First')).toBeTruthy();
  expect(conversation.getByText('New question')).toBeTruthy();
  expect(conversation.queryByText('Old question')).toBeNull();
  expect(conversation.queryByText('Reply 3')).toBeNull();
  // The agent takes no other message until it has this one.
  fireEvent.change(box, { target: { value: 'Next' } });
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Send' }).disabled).toBe(true);

  await act(async () => settle.reject({ code: 'agent_busy', message: 'The agent is busy.' }));
  expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Message' }).value).toBe('New question');
  expect(screen.getByText('The agent is busy.')).toBeTruthy();
  expect(conversation.getByText('Old question')).toBeTruthy();

  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Resend' })));
  const { editId } = edit.mock.lastCall![0];
  // The reply of the command can come before the events.
  await act(async () => settle.resolve(null));
  expect(conversation.queryByText('Old question')).toBeNull();
  act(() => applyEvents(session.id, [
    { seq: 4, ts: 4, type: 'history_rewind', before_seq: 2, edit_id: editId },
    { type: 'user_message', seq: 5, ts: 5, text: 'New question', source: 'app', submission_id: editId },
  ]));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(conversation.getAllByText('New question')).toHaveLength(1);
  expect(useSessionStore.getState().sendingPrompts[session.id]).toBeUndefined();
});

it('animates a newly appended message when following the conversation', () => {
  const { applyEvents } = useSessionStore.getState();
  applyEvents('codex', [userMessage(1, 'Previous message')]);
  const { container } = render(<MessageList sessionId="codex" working={false} agentName="Codex" />);
  const history = container.querySelector<HTMLElement>('[data-index="0"] > div');
  expect(history?.style.opacity).toBe('1');

  act(() => applyEvents('codex', [userMessage(2, 'New message')]));

  const appended = container.querySelector<HTMLElement>('[data-index="1"] > div');
  expect(appended?.style.opacity).toBe('0.65');
  expect(history?.style.opacity).toBe('1');
});

it.each(['idle', 'working'] as const)('jumps to the latest when submitting from an older message while %s', async (status) => {
  const session = testSession({ id: 'claude', status });
  const enqueue = vi.fn();
  mockIPC((command, args) => {
    if (command === 'session_open') useSessionStore.getState().applyEvents(session.id, replies(1, 19));
    if (command === 'session_list_commands') return { commands: [] };
    if (command === 'side_chat_list') return [];
    if (command === 'session_list_models') return { models: [] };
    if (command === 'session_prompt_queue') enqueue(args);
  });
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) {
    const content = this.firstElementChild as HTMLElement | null;
    return Number.parseFloat(content?.style.height || '0');
  });
  const queryClient = new QueryClient();
  render(
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <SessionView session={session} />
      </TooltipProvider>
    </QueryClientProvider>,
  );
  const composer = screen.getByLabelText('Message the agent') as HTMLTextAreaElement;
  await waitFor(() => expect(composer.disabled).toBe(false));
  const viewport = screen.getByRole('region', { name: 'Conversation' });
  scroll(viewport, 720);
  expect(screen.getByRole('button', { name: 'Jump to latest' })).toBeTruthy();

  fireEvent.change(composer, { target: { value: 'Follow up' } });
  await act(async () => {
    if (status === 'idle') fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    else fireEvent.keyDown(composer, { key: 'Enter' });
  });

  expect(enqueue).toHaveBeenCalledOnce();
  expect(viewport.scrollTop).toBe(viewport.scrollHeight - viewport.clientHeight);
  expect(screen.queryByRole('button', { name: 'Jump to latest' })).toBeNull();
  expect(document.activeElement).toBe(composer);

  const { sendingPrompts, finishSendingPrompt } = useSessionStore.getState();
  const sending = sendingPrompts[session.id];
  if (sending) act(() => finishSendingPrompt(session.id, sending.id));
});

it('cites a delivered message and selected passages in the current draft and jumps back to their source', async () => {
  const session = testSession({ id: 'claude' });
  const enqueue = vi.fn();
  mockIPC((command, args) => {
    if (command === 'session_open') useSessionStore.getState().applyEvents(session.id, replies(1, 19));
    if (command === 'session_list_commands') return { commands: [] };
    if (command === 'side_chat_list') return [];
    if (command === 'session_list_models') return { models: [] };
    if (command === 'session_prompt_queue') enqueue(args);
  });
  const queryClient = new QueryClient();
  const { container } = render(
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <SessionView session={session} />
      </TooltipProvider>
    </QueryClientProvider>,
  );
  const composer = screen.getByLabelText('Message the agent') as HTMLTextAreaElement;
  await waitFor(() => expect(composer.disabled).toBe(false));
  const viewport = screen.getByRole('region', { name: 'Conversation' });
  scroll(viewport, 1440);
  const chips = () => within(screen.getByRole('list', { name: 'Citations' })).getAllByRole('listitem');
  const field = () => screen.queryByLabelText<HTMLTextAreaElement>('Comment on cited passage');
  const message = (text: string) => screen.getByText(text).closest<HTMLElement>('[data-slot="message"]')!;
  /** Selects characters `start` to `end` of the element with `text`, over the text nodes it is made of. */
  const select = (text: string, start: number, end: number) => {
    window.getSelection()!.removeAllRanges();
    const range = document.createRange();
    const walker = document.createTreeWalker(screen.getByText(text), NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode() as Text | null, at = 0; node; at += node.length, node = walker.nextNode() as Text | null) {
      if (start >= at && start <= at + node.length) range.setStart(node, start - at);
      if (end >= at && end <= at + node.length) range.setEnd(node, end - at);
    }
    Object.assign(range, { getBoundingClientRect: () => new DOMRect(12, 80, 60, 16) });
    window.getSelection()!.addRange(range);
    fireEvent(document, new Event('selectionchange'));
  };

  fireEvent.change(composer, { target: { value: 'Can you expand?' } });
  const file = new File(['reference'], 'reference.txt', { type: 'text/plain' });
  fireEvent.change(container.querySelector('input[type="file"]')!, { target: { files: [file] } });
  await screen.findByRole('button', { name: 'Remove reference.txt' });
  fireEvent.click(within(message('Reply 13')).getByRole('button', { name: 'Reply to message' }));
  expect(chips().map((chip) => chip.textContent)).toEqual(['Claude: Reply 13']);
  expect(field()).toBeNull();
  expect(composer.value).toBe('Can you expand?');
  expect(document.activeElement).toBe(composer);
  scroll(viewport, 0);
  expect(within(viewport).queryByText('Reply 13')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Claude: Reply 13' }));
  expect(viewport.scrollTop).toBeGreaterThan(0);
  expect(document.activeElement).toBe(viewport);
  fireEvent.scroll(viewport);

  fireEvent.click(within(chips()[0]).getByRole('button', { name: 'Remove citation' }));
  expect(screen.queryByRole('list', { name: 'Citations' })).toBeNull();
  expect(composer.value).toBe('Can you expand?');

  // Nothing to cite on a button.
  const range = document.createRange();
  range.selectNodeContents(within(message('Reply 13')).getByRole('button', { name: 'Copy message' }));
  window.getSelection()!.addRange(range);
  fireEvent(document, new Event('selectionchange'));
  expect(screen.queryByRole('button', { name: 'Cite' })).toBeNull();

  select('Reply 13', 0, 5);
  fireEvent.click(screen.getByRole('button', { name: 'Cite' }));
  expect(document.activeElement).toBe(field());
  fireEvent.change(field()!, { target: { value: 'Too short' } });
  await act(async () => fireEvent.keyDown(field()!, { key: 'Enter' }));
  expect(field()).toBeNull();
  select('Reply 14', 6, 8);
  fireEvent.click(screen.getByRole('button', { name: 'Cite' }));
  await act(async () => fireEvent.keyDown(field()!, { key: 'Escape' }));
  expect(chips().map((chip) => chip.textContent)).toEqual(['Claude: Reply', 'Claude: 14']);

  // The same passage again opens its comment.
  select('Reply 13', 0, 5);
  fireEvent.click(screen.getByRole('button', { name: 'Cite' }));
  expect(field()!.value).toBe('Too short');
  await act(async () => fireEvent.keyDown(field()!, { key: 'Escape' }));
  expect(chips()).toHaveLength(2);

  vi.spyOn(Selection.prototype, 'toString').mockReturnValue('x'.repeat(8001));
  select('Reply 13', 0, 8);
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Selection is too long to cite' }).disabled).toBe(true);
  vi.mocked(Selection.prototype.toString).mockRestore();
  window.getSelection()!.removeAllRanges();
  fireEvent(document, new Event('selectionchange'));
  expect(screen.getByRole('button', { name: 'Remove reference.txt' })).toBeTruthy();
  expect(enqueue).not.toHaveBeenCalled();

  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Send' })));
  expect(enqueue).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    id: session.id,
    action: expect.objectContaining({ kind: 'enqueue', files: [expect.objectContaining({ name: 'reference.txt' })] }),
  }));
  const { action } = enqueue.mock.calls[0][0] as { action: { text: string } };
  expect(readCitations(action.text)).toEqual({
    text: 'Can you expand?',
    citations: [
      { id: '1', source: expect.stringContaining(':text:'), author: 'Claude', text: 'Reply', after: ' 13', comment: 'Too short' },
      { id: '2', source: expect.stringContaining(':text:'), author: 'Claude', text: '14', before: 'Reply ' },
    ],
  });
  // The message being sent shows its cards; the message box has none left.
  const lists = screen.getAllByRole('list', { name: 'Citations' });
  expect(lists).toHaveLength(1);
  expect(viewport.contains(lists[0])).toBe(true);
  expect(within(lists[0]).getAllByRole('listitem').map((card) => card.textContent)).toEqual(['ClaudeReply 13…Too short', 'Claude…Reply 14']);
  expect(composer.value).toBe('');
});

it('renders the end of a long conversation without its first messages', () => {
  useSessionStore.getState().applyEvents('claude', replies(1, 60));
  const added: string[] = [];
  // The rows mount with the list, or are added to it later.
  const append = vi.spyOn(Node.prototype, 'appendChild').mockImplementation(function (this: Node, node) {
    if (node instanceof HTMLElement && node.dataset.index) added.push(node.dataset.index);
    return Node.prototype.insertBefore.call(this, node, null) as typeof node;
  });
  render(<MessageList sessionId="claude" projectId="project-a" working={false} agentName="Claude" />);
  append.mockRestore();
  expect(added).toContain('60');
  expect(added).not.toContain('0');
});

it('restores the reading position and the latest message across repeated switches of the session', () => {
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
    if (this.dataset.index === '0') return 150;
    return this.hasAttribute('data-index') ? 120 : 360;
  });
  const { projectId, sessionByProject } = useUiStore.getState();
  const { applyEvents } = useSessionStore.getState();
  applyEvents('codex', replies(1, 19));
  applyEvents('claude', replies(1, 19));
  const view = (sessionId: string, project = 'project-a') => (
    <MessageList key={sessionId} sessionId={sessionId} projectId={project} working={false} agentName={sessionId} />
  );
  const viewport = () => screen.getByRole('region', { name: 'Conversation' });
  useUiStore.getState().showSession('project-a', 'codex');
  const { rerender, unmount } = render(view('codex'));
  const switchTo = (project: string, session: string) => {
    useUiStore.getState().showSession(project, session);
    rerender(view(session, project));
  };

  try {
    scroll(viewport(), 0);
    scroll(viewport(), 1127);
    switchTo('project-b', 'claude');
    expect(viewport().scrollTop).toBe(2040);
    scroll(viewport(), 2040);

    switchTo('project-a', 'codex');
    expect(viewport().scrollTop).toBe(1127);
    const anchor = viewport().querySelector<HTMLElement>('[data-index="9"]')!;
    expect(anchor.getBoundingClientRect().top).toBe(-17);
    // The row is drawn lower after content above it finishes laying out.
    const bounds = anchor.getBoundingClientRect.bind(anchor);
    vi.spyOn(anchor, 'getBoundingClientRect').mockImplementation(() => {
      const rect = bounds();
      return new DOMRect(rect.x, rect.y + 24, rect.width, rect.height);
    });
    rerender(view('codex'));
    expect(viewport().scrollTop).toBe(1151);
    expect(anchor.getBoundingClientRect().top).toBe(-17);
    switchTo('project-b', 'claude');
    expect(viewport().scrollTop).toBe(2040);
    switchTo('project-a', 'codex');
    expect(viewport().scrollTop).toBe(1127);
    fireEvent.wheel(viewport(), { deltaY: 100 });
    scroll(viewport(), 1227);
    rerender(view('codex'));
    expect(viewport().scrollTop).toBe(1227);
  } finally {
    unmount();
    useUiStore.setState({ projectId, sessionByProject });
  }
});

it('goes on following the latest message when a change of size scrolls the conversation out of view', () => {
  useSessionStore.getState().applyEvents('claude', replies(1, 20));
  const view = (visible: boolean) => <TooltipProvider><MessageList sessionId="claude" visible={visible} working={false} agentName="Claude" /></TooltipProvider>;
  const { rerender } = render(view(true));
  const viewport = screen.getByRole('region', { name: 'Conversation' });
  const latest = () => screen.queryByRole('button', { name: 'Jump to latest' });
  scroll(viewport, 2040);
  rerender(view(false));
  scroll(viewport, 1500);
  rerender(view(true));
  expect(latest()).toBeNull();
  scroll(viewport, 1000);
  expect(latest()).toBeTruthy();
});

it('evicts the oldest saved positions while keeping a mounted session registered', () => {
  const mounted = {};
  sessionScroll.set('mounted', mounted);
  const position = { key: 'message', offset: 17, measurements: [] };
  for (let index = 0; index < 33; index++) {
    saveSessionScroll(`session-${index}`, position);
  }
  expect(sessionScroll.has('session-0')).toBe(false);
  expect(sessionScroll.get('session-1')?.position).toBe(position);
  expect(sessionScroll.get('session-32')?.position).toBe(position);
  expect(sessionScroll.get('mounted')).toBe(mounted);
});

it.each([true, false])('clears a closed session even when its chat unmounts after close: %s', async (closeFirst) => {
  const ui = useUiStore.getState();
  mockIPC((command) => {
    expect(command).toBe('session_close');
  });
  useSessionStore.getState().applyEvents('codex', replies(1, 19));
  ui.showSession('project-a', 'codex');
  const chat = render(<MessageList sessionId="codex" projectId="project-a" working={false} agentName="Codex" />);
  try {
    scroll(screen.getByRole('region', { name: 'Conversation' }), 1097);
    if (closeFirst) await api.sessionClose('codex');
    ui.showSession('project-b', 'claude');
    chat.unmount();
    if (!closeFirst) {
      expect(sessionScroll.get('codex')?.position).toBeDefined();
      await api.sessionClose('codex');
    }
    expect(sessionScroll.has('codex')).toBe(false);
  } finally {
    chat.unmount();
    useUiStore.setState({ projectId: ui.projectId, sessionByProject: ui.sessionByProject });
  }
});

it('highlights each matching phrase separately and navigates beyond the virtualized viewport', () => {
  const highlights = new Map<string, Set<Range>>();
  vi.stubGlobal('CSS', { ...globalThis.CSS, highlights });
  vi.stubGlobal('Highlight', Set);
  const activeMatch = () => [...(highlights.get('conversation-find') ?? [])][0];
  useSessionStore.getState().applyEvents('codex', [
    userMessage(1, 'Review the Needle beside another needle'), ...replies(2, 17), userMessage(19, 'Another needle'),
  ]);
  render(<MessageList sessionId="codex" working={false} agentName="Codex" />);
  const viewport = screen.getByRole('region', { name: 'Conversation' });
  scroll(viewport, 1800);
  expect(screen.queryByText('Review the Needle beside another needle', { selector: 'div' })).toBeNull();

  act(() => { openFindInView(viewport); });
  const input = screen.getByRole('searchbox', { name: 'Find in conversation' });
  expect(document.activeElement).toBe(input);
  fireEvent.change(input, { target: { value: 'NEEDLE' } });
  expect(screen.getByText('1 of 3 matches')).toBeTruthy();
  expect(viewport.scrollTop).toBe(0);
  fireEvent.scroll(viewport);
  expect(activeMatch().toString()).toBe('Needle');

  fireEvent.keyDown(input, { key: 'Enter' });
  expect(screen.getByText('2 of 3 matches')).toBeTruthy();
  expect(viewport.scrollTop).toBe(0);
  expect(activeMatch().toString()).toBe('needle');
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(screen.getByText('3 of 3 matches')).toBeTruthy();
  expect(viewport.scrollTop).toBeGreaterThan(0);
  fireEvent.keyDown(input, { key: 'Enter', shiftKey: true });
  expect(viewport.scrollTop).toBe(0);
  fireEvent.keyDown(input, { key: 'Escape' });
  expect(screen.queryByRole('searchbox')).toBeNull();
  expect(activeMatch()).toBeUndefined();
  expect(document.activeElement).toBe(viewport);
});

it('updates live text and counts Find matches in the stream', () => {
  const { applyEvents } = useSessionStore.getState();
  applyEvents('codex', [
    userMessage(1, 'Review the needle'),
    { type: 'delta', seq: 2, ts: 2, message_id: 'live', text: 'Starting' },
  ]);
  render(<MessageList sessionId="codex" working agentName="Codex" />);
  const viewport = screen.getByRole('region', { name: 'Conversation' });

  act(() => applyEvents('codex', [{ type: 'delta', seq: 3, ts: 3, message_id: 'live', text: ' with a needle' }]));
  expect(screen.getByText('Starting with a needle')).toBeTruthy();

  act(() => { openFindInView(viewport); });
  const input = screen.getByRole('searchbox', { name: 'Find in conversation' });
  fireEvent.change(input, { target: { value: 'needle' } });
  expect(screen.getByText('1 of 2 matches')).toBeTruthy();

  act(() => applyEvents('codex', [{ type: 'delta', seq: 4, ts: 4, message_id: 'live', text: ' and another needle' }]));
  expect(screen.getByText('1 of 3 matches')).toBeTruthy();
});
