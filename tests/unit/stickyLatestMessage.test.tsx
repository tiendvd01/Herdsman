import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MessageList } from '@/components/conversation/MessageList';
import { SessionView } from '@/components/conversation/SessionView';
import { TooltipProvider } from '@/components/ui/tooltip';
import { api } from '@/lib/api';
import { openFindInView } from '@/lib/findInView';
import { saveSessionScroll, sessionScroll } from '@/lib/sessionScroll';
import type { AgentEvent, Session, Workspace } from '@/lib/types';
import { useSessionStore } from '@/stores/useSessionStore';
import { useUiStore } from '@/stores/useUiStore';

const jumpLabel = /^Jump to user message/;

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
    const offset = this.style.transform.match(/translateY\((.+)px\)/);
    const top = offset ? Number(offset[1]) - (viewport?.scrollTop ?? 0) : 0;
    return new DOMRect(0, top, 0, this.offsetHeight);
  });
  Object.defineProperty(HTMLDivElement.prototype, 'scrollTo', {
    configurable: true,
    value(this: HTMLDivElement, { top }: ScrollToOptions) {
      this.scrollTop = top ?? 0;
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

it('replaces the conversation viewport when Resume reloads chat history', async () => {
  const session: Session = {
    id: 'claude', workspace_id: 'workspace-a', engine: 'claude', status: 'done', permission_mode: 'ask',
    hc_terminal: null, title: null, model: null, engine_session_id: null, last_seen_seq: 0,
    pinned_tab: true, created_at: 0, updated_at: 0, ended_at: null,
  };
  const ws: Workspace = {
    id: session.workspace_id, project_id: 'project-a', dir_kind: 'worktree', work_dir: '/workspace',
    name: null, branch: null, base_branch: null, archived_at: null, worktree_removed: false, created_at: 0,
  };
  const history = [userMessage(1, 'Earlier prompt'), ...replies(2, 1)];
  const open = vi.fn().mockImplementationOnce(() => {
    useSessionStore.getState().applyEvents(session.id, history, { closed: true });
  });
  mockIPC((command) => {
    if (command === 'session_open') return open();
    if (command === 'session_list_commands') return { commands: [] };
    if (command === 'session_list_models') return { models: [] };
    if (command === 'orchestration_workers') return [];
  });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TooltipProvider>
        <SessionView session={session} ws={ws} />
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
  const previousViewport = screen.getByRole('region', { name: 'Conversation' });
  await act(async () => fireEvent.click(resume));
  expect(open).toHaveBeenCalledTimes(2);
  act(() => useSessionStore.getState().applyEvents(session.id, history, { synced: true }));

  expect(screen.getAllByRole('region', { name: 'Conversation' })).toHaveLength(1);
  expect(previousViewport.isConnected).toBe(false);
  expect(screen.getAllByText('Reply 0')).toHaveLength(1);
});

it.each(['claude', 'codex'] as const)('uses the active %s turn for Steer and keeps regular Enter queued', async (engine) => {
  const session: Session = {
    id: engine, workspace_id: 'workspace-a', engine, status: 'working', permission_mode: 'ask',
    hc_terminal: null, title: null, model: null, engine_session_id: null, last_seen_seq: 0,
    pinned_tab: true, created_at: 0, updated_at: 0, ended_at: null,
  };
  const ws: Workspace = {
    id: session.workspace_id, project_id: 'project-a', dir_kind: 'worktree', work_dir: '/workspace',
    name: null, branch: null, base_branch: null, archived_at: null, worktree_removed: false, created_at: 0,
  };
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
    if (command === 'session_list_models') return { models: [] };
    if (command === 'session_prompt_queue') return submit(args);
  });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TooltipProvider>
        <SessionView session={session} ws={ws} />
      </TooltipProvider>
    </QueryClientProvider>,
  );
  const box = screen.getByLabelText('Message the agent') as HTMLTextAreaElement;
  await waitFor(() => expect(box.disabled).toBe(false));

  fireEvent.change(box, { target: { value: 'Queue this' } });
  await act(async () => fireEvent.keyDown(box, { key: 'Enter' }));
  expect(submit).toHaveBeenCalledWith(expect.objectContaining({
    action: expect.objectContaining({ kind: 'enqueue', text: 'Queue this' }),
  }));

  submit.mockImplementationOnce(() => { throw { code: 'steer_unconfirmed', message: 'Unconfirmed' }; });
  fireEvent.change(box, { target: { value: 'Steer this' } });
  expect(screen.getByRole('button', { name: 'Steer' })).toBeTruthy();
  await act(async () => fireEvent.keyDown(box, { key: 'Enter', metaKey: true }));
  expect(submit).toHaveBeenLastCalledWith(expect.objectContaining({
    action: expect.objectContaining({ kind: 'steer', text: 'Steer this', expected_turn_id: 'turn-a' }),
  }));
  expect(box.value).toBe('Steer this');

  await act(async () => fireEvent.keyDown(box, { key: 'Enter' }));
  expect(submit).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getByRole('button', { name: 'Reply to message' }));
  fireEvent.change(box, { target: { value: 'Updated steer' } });
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Steer' })));
  expect(submit).toHaveBeenCalledTimes(3);
  expect(submit).toHaveBeenLastCalledWith(expect.objectContaining({
    action: expect.objectContaining({
      kind: 'steer', text: 'Updated steer\n\n> Replying to You:\n> Running prompt', expected_turn_id: 'turn-a',
    }),
  }));
  expect(box.value).toBe('');
});

it.each(['Quoting Codex', 'Replying to You'])('renders %s as a blockquote in message history', (attribution) => {
  useSessionStore.getState().applyEvents('codex', [userMessage(1,
    `Is 5 > 3?\n\n> ${attribution}:\n> User OAuth Token\n> \n> https://slack.com`,
  )]);
  const { container } = render(<MessageList sessionId="codex" working={false} agentName="Codex" />);

  const quote = container.querySelector('blockquote');
  expect(screen.getByText(attribution).closest('blockquote')).toBe(quote);
  expect(quote?.textContent).toBe(`${attribution}User OAuth Token\n\nhttps://slack.com`);
  expect(quote?.querySelector('a')?.getAttribute('href')).toBe('https://slack.com');
  expect(screen.getByText('Is 5 > 3?').closest('blockquote')).toBeNull();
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
  const session: Session = {
    id: 'claude', workspace_id: 'workspace-a', engine: 'claude', status, permission_mode: 'ask',
    hc_terminal: null, title: null, model: null, engine_session_id: null, last_seen_seq: 0,
    pinned_tab: true, created_at: 0, updated_at: 0, ended_at: null,
  };
  const ws: Workspace = {
    id: session.workspace_id, project_id: 'project-a', dir_kind: 'worktree', work_dir: '/workspace',
    name: null, branch: null, base_branch: null, archived_at: null, worktree_removed: false, created_at: 0,
  };
  const enqueue = vi.fn();
  mockIPC((command, args) => {
    if (command === 'session_open') useSessionStore.getState().applyEvents(session.id, replies(1, 19));
    if (command === 'session_list_commands') return { commands: [] };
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
        <SessionView session={session} ws={ws} />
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

it('quotes a delivered message or selection in the current draft and jumps back to its source', async () => {
  const session: Session = {
    id: 'claude', workspace_id: 'workspace-a', engine: 'claude', status: 'idle', permission_mode: 'ask',
    hc_terminal: null, title: null, model: null, engine_session_id: null, last_seen_seq: 0,
    pinned_tab: true, created_at: 0, updated_at: 0, ended_at: null,
  };
  const ws: Workspace = {
    id: session.workspace_id, project_id: 'project-a', dir_kind: 'worktree', work_dir: '/workspace',
    name: null, branch: null, base_branch: null, archived_at: null, worktree_removed: false, created_at: 0,
  };
  const enqueue = vi.fn();
  mockIPC((command, args) => {
    if (command === 'session_open') useSessionStore.getState().applyEvents(session.id, replies(1, 19));
    if (command === 'session_list_commands') return { commands: [] };
    if (command === 'session_list_models') return { models: [] };
    if (command === 'session_prompt_queue') enqueue(args);
  });
  const queryClient = new QueryClient();
  const { container } = render(
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <SessionView session={session} ws={ws} />
      </TooltipProvider>
    </QueryClientProvider>,
  );
  const composer = screen.getByLabelText('Message the agent') as HTMLTextAreaElement;
  await waitFor(() => expect(composer.disabled).toBe(false));
  const viewport = screen.getByRole('region', { name: 'Conversation' });
  scroll(viewport, 1440);

  fireEvent.change(composer, { target: { value: 'Can you expand?' } });
  const file = new File(['reference'], 'reference.txt', { type: 'text/plain' });
  fireEvent.change(container.querySelector('input[type="file"]')!, { target: { files: [file] } });
  await screen.findByRole('button', { name: 'Remove reference.txt' });
  const reply = within(screen.getByText('Reply 13').closest<HTMLElement>('[data-slot="message"]')!);
  fireEvent.click(reply.getByRole('button', { name: 'Reply to message' }));
  expect(screen.getByText('Replying to Claude')).toBeTruthy();
  expect(composer.value).toBe('Can you expand?');
  expect(document.activeElement).toBe(composer);
  scroll(viewport, 0);
  expect(within(viewport).queryByText('Reply 13')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Jump to quoted message' }));
  expect(viewport.scrollTop).toBeGreaterThan(0);
  expect(document.activeElement).toBe(viewport);
  fireEvent.scroll(viewport);

  fireEvent.click(screen.getByRole('button', { name: 'Remove quote' }));
  expect(screen.queryByRole('button', { name: 'Jump to quoted message' })).toBeNull();
  expect(composer.value).toBe('Can you expand?');

  const range = document.createRange();
  const copy = within(screen.getByText('Reply 13').closest<HTMLElement>('[data-slot="message"]')!).getByRole('button', { name: 'Copy message' });
  range.selectNodeContents(copy);
  window.getSelection()!.addRange(range);
  fireEvent(document, new Event('selectionchange'));
  expect(screen.queryByRole('button', { name: 'Add to chat' })).toBeNull();
  window.getSelection()!.removeAllRanges();
  const replyText = screen.getByText('Reply 13').firstChild!;
  range.setStart(replyText, 0);
  range.setEnd(replyText, 5);
  Object.assign(range, { getBoundingClientRect: () => new DOMRect(12, 80, 60, 16) });
  window.getSelection()!.addRange(range);
  fireEvent(document, new Event('selectionchange'));
  fireEvent.click(screen.getByRole('button', { name: 'Add to chat' }));
  expect(screen.getByText('Quoting Claude')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Remove reference.txt' })).toBeTruthy();
  expect(enqueue).not.toHaveBeenCalled();

  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Send' })));
  expect(enqueue).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    id: session.id,
    action: expect.objectContaining({
      kind: 'enqueue',
      text: 'Can you expand?\n\n> Quoting Claude:\n> Reply',
      files: [expect.objectContaining({ name: 'reference.txt' })],
    }),
  }));
  expect(screen.queryByRole('button', { name: 'Jump to quoted message' })).toBeNull();
  expect(composer.value).toBe('');
});

it('restores the reading position and the latest message across repeated workspace switches', () => {
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
    if (this.dataset.index === '0') return 150;
    return this.hasAttribute('data-index') ? 120 : 360;
  });
  const { projectId, workspaceId, recentWorkspaceIds, sessionLauncherOpen } = useUiStore.getState();
  const { applyEvents } = useSessionStore.getState();
  applyEvents('codex', replies(1, 19));
  applyEvents('claude', replies(1, 19));
  const view = (sessionId: string) => (
    <MessageList key={sessionId} sessionId={sessionId} workspaceId={sessionId} working={false} agentName={sessionId} />
  );
  const viewport = () => screen.getByRole('region', { name: 'Conversation' });
  useUiStore.getState().selectWorkspace('project-a', 'codex');
  const { rerender, unmount } = render(view('codex'));
  const switchTo = (project: string, session: string) => {
    useUiStore.getState().selectWorkspace(project, session);
    rerender(view(session));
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
    useUiStore.setState({ projectId, workspaceId, recentWorkspaceIds, sessionLauncherOpen });
  }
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
  ui.selectWorkspace('project-a', 'workspace-a');
  const chat = render(<MessageList sessionId="codex" workspaceId="workspace-a" working={false} agentName="Codex" />);
  try {
    scroll(screen.getByRole('region', { name: 'Conversation' }), 1097);
    if (closeFirst) await api.sessionClose('codex');
    ui.selectWorkspace('project-b', 'workspace-b');
    chat.unmount();
    if (!closeFirst) {
      expect(sessionScroll.get('codex')?.position).toBeDefined();
      await api.sessionClose('codex');
    }
    expect(sessionScroll.has('codex')).toBe(false);
  } finally {
    chat.unmount();
    useUiStore.setState({
      projectId: ui.projectId, workspaceId: ui.workspaceId,
      recentWorkspaceIds: ui.recentWorkspaceIds, sessionLauncherOpen: ui.sessionLauncherOpen,
    });
  }
});

it.each(['Codex', 'Claude'])('previews only the user message above the %s viewport and jumps back to it', async (agentName) => {
  const sessionId = agentName.toLowerCase();
  useSessionStore.getState().applyEvents(sessionId, [...replies(1, 2), userMessage(3, 'Review this change'), ...replies(4, 17)]);
  const { container } = render(<MessageList sessionId={sessionId} working={false} agentName={agentName} />);
  const viewport = container.querySelector<HTMLElement>('.overflow-y-auto')!;

  scroll(viewport, 0);
  expect(screen.queryByRole('button', { name: jumpLabel })).toBeNull();
  scroll(viewport, 359);
  expect(screen.queryByRole('button', { name: jumpLabel })).toBeNull();
  scroll(viewport, 360);
  expect(screen.getByRole('button', { name: jumpLabel }).textContent).toContain('Review this change');
  // The rendered row can still be visible when the virtualizer reports it above the viewport.
  const prompt = viewport.querySelector<HTMLElement>('[data-index="2"]')!;
  const rect = vi.spyOn(prompt, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, -119, 0, 120));
  scroll(viewport, 360);
  expect(screen.queryByRole('button', { name: jumpLabel })).toBeNull();
  rect.mockRestore();
  scroll(viewport, 1560);
  expect(screen.queryByText('Review this change', { selector: 'div' })).toBeNull();

  fireEvent.click(screen.getByRole('button', { name: jumpLabel }));
  expect(viewport.scrollTop).toBe(240);
  fireEvent.scroll(viewport);
  await waitFor(() => expect(screen.queryByRole('button', { name: jumpLabel })).toBeNull());
  expect(screen.getByText('Review this change')).toBeTruthy();
  expect(document.activeElement).toBe(viewport);
  fireEvent.click(screen.getByRole('button', { name: 'Jump to latest' }));
  expect(viewport.scrollTop).toBeGreaterThan(240);
  expect(screen.queryByRole('button', { name: 'Jump to latest' })).toBeNull();
});

it('follows the turn at the top of the viewport and handles image-only prompts', () => {
  const { applyEvents } = useSessionStore.getState();
  applyEvents('codex', [userMessage(1, 'Old prompt'), ...replies(2, 18)]);
  applyEvents('claude', [userMessage(1, '', [{ media_type: 'image/png' }]), ...replies(2, 18)]);
  const queryClient = new QueryClient();
  const view = (sessionId: string) => (
    <QueryClientProvider client={queryClient}>
      <MessageList sessionId={sessionId} working={false} agentName={sessionId} />
    </QueryClientProvider>
  );
  const { container, rerender } = render(view('codex'));
  const viewport = container.querySelector<HTMLElement>('.overflow-y-auto')!;
  scroll(viewport, 1080);
  expect(screen.getByRole('button', { name: jumpLabel }).textContent).toContain('Old prompt');

  act(() => applyEvents('codex', [userMessage(20, 'New prompt'), ...replies(21, 7)]));
  expect(screen.getByRole('button', { name: jumpLabel }).textContent).toContain('Old prompt');
  expect(viewport.scrollTop).toBe(1080);
  scroll(viewport, 2280);
  expect(screen.queryByRole('button', { name: jumpLabel })).toBeNull();
  scroll(viewport, 2400);
  expect(screen.getByRole('button', { name: jumpLabel }).textContent).toContain('New prompt');

  scroll(viewport, 1080);
  expect(screen.getByRole('button', { name: jumpLabel }).textContent).toContain('Old prompt');

  rerender(view('claude'));
  expect(screen.getByRole('button', { name: jumpLabel }).textContent).toContain('1 image');
  act(() => useSessionStore.getState().reset('claude'));
  expect(screen.queryByRole('button', { name: jumpLabel })).toBeNull();
});

it('keeps the original prompt in view after jumping to it near the bottom', () => {
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
    if (this.dataset.index === '2') return 40;
    if (this.dataset.index === '6') return 20;
    return this.hasAttribute('data-index') ? 120 : 360;
  });
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(660);
  const { applyEvents } = useSessionStore.getState();
  applyEvents('codex', [...replies(1, 2), userMessage(3, 'Nearby prompt'), ...replies(4, 3)]);
  render(<MessageList sessionId="codex" working agentName="Codex" />);
  const viewport = screen.getByRole('region', { name: 'Conversation' });

  scroll(viewport, 0);
  scroll(viewport, 290);
  fireEvent.click(screen.getByRole('button', { name: jumpLabel }));
  expect(viewport.scrollTop).toBe(240);
  fireEvent.scroll(viewport);
  act(() => applyEvents('codex', [{ type: 'delta', seq: 7, ts: 7, message_id: 'live', text: 'More' }]));
  expect(viewport.scrollTop).toBe(240);
});

it('does not resume following the latest message when a workspace restores near the bottom', () => {
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
    if (this.dataset.index === '2') return 40;
    if (this.dataset.index === '6') return 20;
    return this.hasAttribute('data-index') ? 120 : 360;
  });
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(660);
  const ui = useUiStore.getState();
  const { applyEvents } = useSessionStore.getState();
  applyEvents('codex', [...replies(1, 2), userMessage(3, 'Nearby prompt'), ...replies(4, 3)]);
  const view = <MessageList sessionId="codex" workspaceId="workspace-a" working agentName="Codex" />;
  const viewport = () => screen.getByRole('region', { name: 'Conversation' });
  ui.selectWorkspace('project-a', 'workspace-a');
  const { rerender, unmount } = render(view);
  try {
    scroll(viewport(), 0);
    scroll(viewport(), 290);
    fireEvent.click(screen.getByRole('button', { name: jumpLabel }));
    expect(viewport().scrollTop).toBe(240);
    ui.selectWorkspace('project-b', 'workspace-b');
    rerender(null);
    ui.selectWorkspace('project-a', 'workspace-a');
    rerender(view);
    expect(viewport().scrollTop).toBe(240);
    fireEvent.scroll(viewport());
    act(() => applyEvents('codex', replies(7, 1)));
    expect(viewport().scrollTop).toBe(240);
  } finally {
    unmount();
    useUiStore.setState({
      projectId: ui.projectId, workspaceId: ui.workspaceId,
      recentWorkspaceIds: ui.recentWorkspaceIds, sessionLauncherOpen: ui.sessionLauncherOpen,
    });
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

it('updates live text without measuring the sticky preview until Find needs the stream', () => {
  const { applyEvents } = useSessionStore.getState();
  applyEvents('codex', [
    userMessage(1, 'Review the needle'),
    { type: 'delta', seq: 2, ts: 2, message_id: 'live', text: 'Starting' },
  ]);
  render(<MessageList sessionId="codex" working agentName="Codex" />);
  const viewport = screen.getByRole('region', { name: 'Conversation' });
  const previewMeasure = vi.spyOn(viewport, 'getBoundingClientRect');

  act(() => applyEvents('codex', [{ type: 'delta', seq: 3, ts: 3, message_id: 'live', text: ' with a needle' }]));
  expect(screen.getByText('Starting with a needle')).toBeTruthy();
  expect(previewMeasure).not.toHaveBeenCalled();

  act(() => { openFindInView(viewport); });
  const input = screen.getByRole('searchbox', { name: 'Find in conversation' });
  fireEvent.change(input, { target: { value: 'needle' } });
  expect(screen.getByText('1 of 2 matches')).toBeTruthy();

  act(() => applyEvents('codex', [{ type: 'delta', seq: 4, ts: 4, message_id: 'live', text: ' and another needle' }]));
  expect(screen.getByText('1 of 3 matches')).toBeTruthy();
});
