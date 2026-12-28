import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { PropsWithChildren } from 'react';
import { Toaster } from '@/components/ui/toast';
import { useBackendEvents } from '@/lib/events';
import { usePanelStore } from '@/stores/usePanelStore';
import { useSessionStore } from '@/stores/useSessionStore';
import { NEW_SESSION, useUiStore } from '@/stores/useUiStore';
import { testSession } from './testSession';

const { listeners, send, granted, request, ack, nativeNotify, sessionGet } = vi.hoisted(() => ({
  nativeNotify: vi.fn(),
  sessionGet: vi.fn(),
  listeners: new Map<string, (event: { payload: unknown }) => void>(),
  send: vi.fn(),
  granted: vi.fn(),
  request: vi.fn(),
  ack: vi.fn(),
}));

vi.mock('@tauri-apps/api/event', () => ({
  listen: async (name: string, fn: (event: { payload: unknown }) => void) => {
    listeners.set(name, fn);
    return () => listeners.delete(name);
  },
}));
vi.mock('@tauri-apps/plugin-notification', () => ({
  isPermissionGranted: granted,
  requestPermission: request,
  sendNotification: send,
}));
const { openSession } = vi.hoisted(() => ({ openSession: vi.fn() }));
vi.mock('@/lib/actions', () => ({ openSession }));
const { sessionList } = vi.hoisted(() => ({ sessionList: vi.fn() }));
vi.mock('@/lib/api', () => ({ api: { sessionGet, sessionList, sessionAckEvents: ack, notify: nativeNotify } }));
vi.mock('@/lib/platform', () => ({ IS_MAC: true }));

function mountEvents() {
  const qc = new QueryClient();
  renderHook(useBackendEvents, {
    wrapper: ({ children }: PropsWithChildren) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>,
  });
  return qc;
}

function status(id: string, state: string, completion?: { seq: number; ts: number; title: string | null }, kind?: string) {
  listeners.get('status:changed')?.({ payload: { session_id: id, project_id: 'p', state, kind, completion } });
}

beforeEach(() => {
  vi.clearAllMocks();
  useUiStore.setState({ completionNotifications: true, completionSound: true, statuses: {} });
  granted.mockResolvedValue(true);
  request.mockResolvedValue('denied');
  nativeNotify.mockResolvedValue(false);
  sessionGet.mockResolvedValue({ title: 'Build project', project_id: 'p' });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it('tells which action failed in a new worktree and shows its terminal', async () => {
  const session = testSession({ id: 's1', work_dir: '/worktrees/login', worktree: true, branch: 'feature/login' });
  sessionList.mockResolvedValue([testSession({ id: 's2' }), session]);
  openSession.mockResolvedValue(undefined);
  useUiStore.setState({ rightOpen: false, selectedTerminals: {} });
  mountEvents();
  render(<Toaster />);
  const failed = (payload: object) => act(() => listeners.get('setup:failed')!({ payload: { name: 'Worktree setup', ...payload } }));
  failed({ folder: '/worktrees/login', error: 'Exit code 7.', address: 't9' });
  const notice = await screen.findByRole('alert');
  expect(notice.textContent).toContain('“Worktree setup” failed in feature/login. Exit code 7.');
  expect(nativeNotify).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Show terminal' }));
  expect(openSession).toHaveBeenCalledWith(expect.anything(), session);
  expect(useUiStore.getState()).toMatchObject({ rightOpen: true, selectedTerminals: { '/worktrees/login': 't9' } });
  expect(usePanelStore.getState().panels.s1?.terminal).toBeTruthy();

  // It could not start, so it has no terminal.
  failed({ folder: '/worktrees/other', error: 'could not run hc' });
  expect((await screen.findByText('“Worktree setup” failed in other. could not run hc'))).toBeTruthy();
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Show terminal' })).toBeNull());
  fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
});

it.each([
  ['merged', 'its pull request is merged'], ['unused', 'no thread used it for a while'],
])('says which worktree was deleted because it was %s', async (reason, text) => {
  const focus = vi.spyOn(document, 'hasFocus').mockReturnValue(reason === 'merged');
  mountEvents();
  render(<Toaster />);
  act(() => listeners.get('worktree:deleted')!({ payload: { branch: 'fix/login', reason } }));
  const body = `Deleted the worktree of fix/login, because ${text}. The branch stays.`;
  expect(await screen.findByText(body)).toBeTruthy();
  if (reason === 'merged') expect(send).not.toHaveBeenCalled();
  else await waitFor(() => expect(send).toHaveBeenCalledExactlyOnceWith({ title: 'Worktree deleted', body }));
  focus.mockRestore();
  fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
});

it('notifies once per successful turn with sound across focus and sessions', async () => {
  const focus = vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  mountEvents();
  const completed = { seq: 5, ts: Date.now(), title: 'Build project' };
  act(() => {
    status('first', 'idle', completed);
    status('first', 'idle', completed);
  });
  await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
  expect(send).toHaveBeenLastCalledWith({ title: 'Agent finished', body: 'Build project', sound: 'Tink' });

  focus.mockReturnValue(false);
  act(() => {
    status('second', 'idle', { ...completed, title: null });
    status('first', 'idle', { ...completed, seq: 9 });
    status('first', 'idle', completed);
  });
  await waitFor(() => expect(send).toHaveBeenCalledTimes(3));
  expect(nativeNotify).toHaveBeenCalledWith('Agent finished', 'Build project', true, 'second');
  expect(useUiStore.getState().statuses.first).toMatchObject({ completionSeq: 9, completionTs: completed.ts });
});

it('uses the session title when it is saved after the completion event', async () => {
  vi.useFakeTimers();
  mountEvents();
  sessionGet.mockResolvedValueOnce({ title: null });
  const completed = { seq: 1, ts: Date.now(), title: null };
  await act(async () => {
    status('late-title', 'idle', completed);
    status('late-title', 'idle', completed);
  });
  expect(nativeNotify).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1000);
  expect(nativeNotify).toHaveBeenCalledExactlyOnceWith('Agent finished', 'Build project', true, 'late-title');
});

it('still notifies when the session remains untitled', async () => {
  vi.useFakeTimers();
  mountEvents();
  sessionGet.mockResolvedValue({ title: null });
  await act(async () => status('untitled', 'idle', { seq: 1, ts: Date.now(), title: null }));
  await vi.advanceTimersByTimeAsync(6000);
  expect(nativeNotify).toHaveBeenCalledExactlyOnceWith('Agent finished', 'Thread', true, 'untitled');
});

it('notifies for a finished turn while a shell keeps the session working', async () => {
  mountEvents();
  const completion = { seq: 5, ts: Date.now(), title: 'Run checks' };
  act(() => {
    listeners.get('status:changed')?.({
      payload: { session_id: 'shell', project_id: 'p', state: 'working', kind: 'turn_complete', completion },
    });
  });
  await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
  expect(useUiStore.getState().statuses.shell.state).toBe('working');
  act(() => status('shell', 'idle', completion));
  expect(send).toHaveBeenCalledTimes(1);
});

it('ignores historical completion and terminal exit and respects denied permission', async () => {
  granted.mockResolvedValue(false);
  vi.spyOn(document, 'hasFocus').mockReturnValue(false);
  mountEvents();
  act(() => {
    status('old', 'idle', { seq: 17, ts: performance.timeOrigin - 1, title: 'Old task' });
    status('closing', 'working');
    status('closing', 'done');
  });
  expect(granted).not.toHaveBeenCalled();

  await act(async () => {
    status('denied', 'idle', { seq: 5, ts: Date.now(), title: null });
  });
  expect(request).toHaveBeenCalledOnce();
  expect(send).not.toHaveBeenCalled();
});

it('reports when hc stopped an unfinished agent and stays quiet for completed sessions', async () => {
  vi.spyOn(document, 'hasFocus').mockReturnValue(false);
  mountEvents();
  act(() => {
    status('restored-completed', 'done');
    listeners.get('status:changed')?.({
      payload: { session_id: 'restored-interrupted', project_id: 'p', state: 'error', kind: 'stopped_by_restart' },
    });
  });
  await waitFor(() => expect(send).toHaveBeenCalledExactlyOnceWith({
    title: 'Agent stopped when hc restarted', body: 'Build project',
  }));
});

it('keeps the steps of a session that starts again apart from those of a new session chat', () => {
  mountEvents();
  useUiStore.setState({ newSessions: { chat: { ...NEW_SESSION, startedAt: 1 } }, waking: {} });
  const step = (id: string, name: string, state: string, detail = '') =>
    act(() => listeners.get('session:starting')?.({ payload: { id, step: name, state, detail } }));
  step('chat', 'agent', 'running');
  step('s1', 'terminal', 'done');
  step('s1', 'agent', 'failed', 'No answer.');
  expect(useUiStore.getState().newSessions.chat?.steps).toEqual({ agent: { state: 'running', detail: '' } });
  expect(useUiStore.getState().waking).toEqual({
    s1: { terminal: { state: 'done', detail: '' }, agent: { state: 'failed', detail: 'No answer.' } },
  });
});

it('stays quiet when a session goes to sleep after its turn', async () => {
  vi.spyOn(document, 'hasFocus').mockReturnValue(false);
  mountEvents();
  await act(async () => {
    status('sleeper', 'idle', { seq: 3, ts: Date.now(), title: 'Build project' });
  });
  await waitFor(() => expect(send).toHaveBeenCalledOnce());
  await act(async () => {
    status('sleeper', 'done', undefined, 'asleep');
  });
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(send).toHaveBeenCalledOnce();
  expect(nativeNotify).toHaveBeenCalledTimes(1);
  expect(useUiStore.getState().statuses.sleeper).toMatchObject({ state: 'done', kind: 'asleep', completionSeq: 3 });
});

it('applies live preferences without replaying muted completions or suppressing approval alerts', async () => {
  vi.spyOn(document, 'hasFocus').mockReturnValue(false);
  mountEvents();
  const completion = { seq: 1, ts: Date.now(), title: 'Build project' };

  act(() => {
    status('preferences', 'working');
    useUiStore.getState().setCompletionSound(false);
    status('preferences', 'idle', completion);
  });
  await waitFor(() => expect(send).toHaveBeenCalledWith({ title: 'Agent finished', body: 'Build project' }));

  act(() => {
    useUiStore.getState().setCompletionNotifications(false);
    status('preferences', 'idle', { ...completion, seq: 2 });
    status('needs-approval', 'working');
    status('needs-approval', 'blocked');
  });
  await waitFor(() => expect(send).toHaveBeenCalledWith({ title: 'Agent needs your input', body: 'Build project' }));
  expect(send).toHaveBeenCalledTimes(2);
  expect(useUiStore.getState().statuses.preferences?.state).toBe('idle');

  act(() => {
    useUiStore.getState().setCompletionNotifications(true);
    status('preferences', 'idle', { ...completion, seq: 2 });
    status('preferences', 'idle', { ...completion, seq: 3 });
  });
  await waitFor(() => expect(send).toHaveBeenCalledTimes(3));
  expect(send).toHaveBeenLastCalledWith({ title: 'Agent finished', body: 'Build project' });
});

it('notifies on the completion metadata sent by the session stream', async () => {
  mountEvents();
  act(() => {
    const payload = {
      session_id: 'stream-completion', project_id: 'p', state: 'idle',
      kind: 'turn_complete', completion_seq: 7, completion_ts: Date.now(),
    };
    listeners.get('status:changed')?.({ payload });
    status('stream-completion', 'idle', { seq: 7, ts: payload.completion_ts, title: 'Build project' });
  });
  await waitFor(() => expect(send).toHaveBeenCalledExactlyOnceWith({
    title: 'Agent finished', body: 'Build project', sound: 'Tink',
  }));
});

it('alerts for attention in another session even when Herdsman is focused', async () => {
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  const { screen, projectId, sessionByProject } = useUiStore.getState();
  useUiStore.getState().showSession('p', 'visible');
  try {
    mountEvents();
    act(() => {
      status('visible', 'working');
      status('visible', 'blocked');
      status('waiting', 'blocked');
      status('waiting', 'blocked');
      status('failed', 'error');
    });
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    expect(send).toHaveBeenCalledWith({ title: 'Agent needs your input', body: 'Build project' });
    expect(send).toHaveBeenCalledWith({ title: 'Agent hit an error', body: 'Build project' });
  } finally {
    useUiStore.setState({ screen, projectId, sessionByProject });
  }
});

it('stays quiet about a side chat that the user sees beside its session, and about no other one', async () => {
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  const { screen, projectId, sessionByProject, rightOpen, panelMaximized } = useUiStore.getState();
  useUiStore.getState().showSession('p', 'visible');
  useUiStore.setState({ rightOpen: true, panelMaximized: true });
  usePanelStore.setState({ panels: { visible: { tabs: [{ kind: 'side', id: 'seen' }, { kind: 'side', id: 'behind' }], active: 'seen' } } });
  try {
    mountEvents();
    act(() => {
      status('seen', 'blocked');
      status('behind', 'blocked');
    });
    await waitFor(() => expect(send).toHaveBeenCalledOnce());
    act(() => {
      status('seen', 'working');
      useUiStore.setState({ rightOpen: false });
      status('seen', 'blocked');
    });
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    act(() => {
      status('seen', 'working');
      usePanelStore.getState().showTerminal({ projectId: 'p', sessionId: 'visible', path: '/project' }, 't1');
      status('seen', 'blocked');
    });
    await waitFor(() => expect(send).toHaveBeenCalledTimes(3));
  } finally {
    useUiStore.setState({ screen, projectId, sessionByProject, rightOpen, panelMaximized });
    usePanelStore.setState({ panels: {} });
  }
});

it('names a question, also one that the agent does not wait for, and only once', async () => {
  vi.spyOn(document, 'hasFocus').mockReturnValue(false);
  mountEvents();
  const titles = () => send.mock.calls.map(([{ title }]) => title);
  act(() => status('approval', 'blocked', undefined, 'permission'));
  await waitFor(() => expect(titles()).toEqual(['Agent needs your input']));
  act(() => {
    status('codex', 'working');
    status('codex', 'working', undefined, 'question');
    status('codex', 'working', undefined, 'question');
  });
  await waitFor(() => expect(titles()).toEqual(['Agent needs your input', 'Agent has a question']));
  act(() => {
    status('codex', 'working');
    status('codex', 'blocked', undefined, 'question');
    status('codex', 'blocked', undefined, 'question');
  });
  await waitFor(() => expect(titles()).toEqual(['Agent needs your input', 'Agent has a question', 'Agent has a question']));
});

it('acknowledges a delivery after its events have been applied', async () => {
  ack.mockImplementationOnce(async (id: string) => {
    expect(useSessionStore.getState().sessions[id]?.lastSeq).toBe(1);
  });
  mountEvents();
  act(() => {
    useSessionStore.getState().reset('slow-session');
    // Its log was read, so that new events show at once.
    useSessionStore.getState().applyEvents('slow-session', [], { synced: true });
    listeners.get('session:events')?.({
      payload: {
        session_id: 'slow-session',
        delivery_id: 'delivery-1',
        events: [{ seq: 1, ts: Date.now(), type: 'status', state: 'working' }],
      },
    });
  });
  expect(ack).toHaveBeenCalledExactlyOnceWith('slow-session', 'delivery-1', 1);
  await expect(ack.mock.results[0].value).resolves.toBeUndefined();
});

it('acknowledges the valid prefix after optional and malformed runtime events', async () => {
  ack.mockResolvedValue(undefined);
  mountEvents();
  act(() => {
    useSessionStore.getState().reset('runtime-contract');
    listeners.get('session:events')?.({
      payload: {
        session_id: 'runtime-contract',
        delivery_id: 'delivery-2',
        events: [
          { seq: 1, ts: 1, type: 'status', state: 'working' },
          { seq: 2, ts: 2, type: 'future_activity', provider_metadata: { source: 'test' } },
          { seq: 3, ts: 3, type: 'assistant_message', message_id: 'm3', blocks: [null] },
          { seq: 4, ts: 4, type: 'status', state: 'done' },
        ],
      },
    });
  });
  expect(ack).toHaveBeenCalledExactlyOnceWith('runtime-contract', 'delivery-2', 2);
  expect(useSessionStore.getState().sessions['runtime-contract']).toMatchObject({
    lastSeq: 2, status: 'working', syncError: expect.stringContaining('invalid'),
  });
});

it('uses the native macOS notification center when the app is bundled', async () => {
  nativeNotify.mockResolvedValue(true);
  mountEvents();
  act(() => status('native', 'idle', { seq: 3, ts: Date.now(), title: 'Ship it' }));
  await waitFor(() => expect(nativeNotify).toHaveBeenCalledWith('Agent finished', 'Ship it', true, 'native'));
  expect(send).not.toHaveBeenCalled();
});

it('opens the notified session when its notification is clicked', async () => {
  mountEvents();
  act(() => listeners.get('notification:open')?.({ payload: { session_id: 'clicked' } }));
  await waitFor(() => expect(openSession).toHaveBeenCalledWith(expect.anything(), { title: 'Build project', project_id: 'p' }));
});

it('shows the Issues screen when the notification of an issue is clicked', () => {
  mountEvents();
  act(() => listeners.get('notification:open')?.({ payload: { issue_thread: '42' } }));
  expect(useUiStore.getState()).toMatchObject({ screen: 'issue-mentions', issueToOpen: '42' });
  act(() => listeners.get('notification:open')?.({ payload: { pull_thread: '43' } }));
  expect(useUiStore.getState()).toMatchObject({ screen: 'pull-requests', pullToOpen: '43' });
  expect(openSession).not.toHaveBeenCalled();
});

it('reads the sessions and branches again when they change and when the window gets the focus, and the branches after a turn', async () => {
  const qc = mountEvents();
  await waitFor(() => expect(listeners.has('sessions:changed')).toBe(true));
  const refetch = vi.spyOn(qc, 'invalidateQueries');
  const reads = () => {
    const keys = refetch.mock.calls.map(([filters]) => filters?.queryKey?.[0]);
    refetch.mockClear();
    return keys;
  };
  act(() => { listeners.get('sessions:changed')?.({ payload: { project_id: 'p' } }); });
  expect(reads()).toEqual(['sessions', 'worktrees']);
  act(() => status('turn', 'working'));
  expect(reads()).toEqual(['sessions']);
  act(() => status('turn', 'idle'));
  expect(reads()).toEqual(['sessions', 'worktrees']);
  act(() => { window.dispatchEvent(new Event('focus')); });
  expect(reads()).toEqual(['sessions', 'worktrees']);
  act(() => { listeners.get('terminals:changed')?.({ payload: { folder: '/repo' } }); });
  expect(refetch).toHaveBeenCalledExactlyOnceWith({ queryKey: ['folder-terminals', '/repo'] });
});

it('reads the workers again when a session starts or stops waiting for the user', async () => {
  const qc = mountEvents();
  await waitFor(() => expect(listeners.has('status:changed')).toBe(true));
  const refetch = vi.spyOn(qc, 'invalidateQueries');
  const reads = () => refetch.mock.calls.filter(([filters]) => filters?.queryKey?.[0] === 'orchestration').length;
  act(() => status('worker', 'working'));
  expect(reads()).toBe(0);
  act(() => status('worker', 'blocked'));
  expect(reads()).toBe(1);
  act(() => status('worker', 'blocked'));
  expect(reads()).toBe(1);
  act(() => status('worker', 'working'));
  expect(reads()).toBe(2);
});
