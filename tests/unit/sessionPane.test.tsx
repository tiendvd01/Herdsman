// The centre of the screen of a project: the title line, the sessions that stay mounted, and a session whose folder is gone.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { SessionPane } from '@/components/session/SessionPane';
import { Toaster } from '@/components/ui/toast';
import { TooltipProvider } from '@/components/ui/tooltip';
import type { Project, Session } from '@/lib/types';
import { useSessionStore } from '@/stores/useSessionStore';
import { useUiStore } from '@/stores/useUiStore';
import './messageBox';
import { testSession } from './testSession';

vi.mock('@/components/session/NewSessionChat', () => ({ NewSessionChat: () => <div>New session chat</div> }));

const WORKTREE = '/worktrees/fix-login';
let projects: Project[];
let sessions: Session[];
let calls: { command: string; args: Record<string, unknown> }[];
/** Sessions without an open agent. */
let stopped: string[];
/** Whether a deleted worktree can be made again. */
let restores: string | null;
/** Why the agent does not start. */
let resumeError: string | null;
/** What happens while the agent starts. */
let starting: ((id: string) => Promise<void>) | null;

const sent = (...commands: string[]) => calls.filter(({ command }) => commands.includes(command));
const showSession = (projectId: string, id: string | null) => act(() => { useUiStore.getState().showSession(projectId, id); });
const title = () => screen.getByRole('heading', { level: 1 });
const titleLine = () => within(title().closest('header')!);
const messageBox = () => screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Message the agent' });
const chat = (text: string) => screen.getByText(text).closest<HTMLElement>('[data-slot="chat"]')!;

function renderPane() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TooltipProvider><main><SessionPane /></main><Toaster /></TooltipProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  // Without a layout the conversation shows no messages.
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(120);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(800);
  calls = [];
  stopped = [];
  restores = null;
  resumeError = null;
  starting = null;
  projects = [{ id: 'p1', name: 'Project', path: '/project' }, { id: 'p2', name: 'Other', path: '/other' }] as Project[];
  sessions = [
    testSession({ id: 's1', title: 'First' }),
    testSession({ id: 's2', title: 'Second' }),
    testSession({ id: 's3', title: 'Third', work_dir: WORKTREE, worktree: true, branch: 'fix-login' }),
  ];
  mockIPC((command, payload) => {
    const args = payload as Record<string, unknown>;
    const id = args?.id as string;
    calls.push({ command, args });
    if (command === 'project_list') return projects;
    if (command === 'session_list') return sessions;
    if (command === 'session_restores_worktree') return restores;
    if (command === 'session_get') return sessions.find((session) => session.id === id);
    if (command === 'worktree_list') return [{ path: WORKTREE, branch: 'fix-login-again' }];
    if (command === 'session_open') {
      queueMicrotask(() => act(() => {
        useSessionStore.getState().applyEvents(id, [
          { type: 'assistant_message', seq: 1, ts: 1, message_id: 'm1', blocks: [{ kind: 'text', text: `Answer in ${id}` }] },
        ], { closed: stopped.includes(id) });
      }));
    }
    if (command === 'session_resume') {
      return (async () => {
        await starting?.(id);
        if (resumeError) throw resumeError;
        stopped = stopped.filter((other) => other !== id);
        const session: Session = {
          ...sessions.find((session) => session.id === id)!,
          status: 'idle', work_dir: '/project', worktree: false, branch: null, folder_missing: false,
        };
        sessions = sessions.map((other) => other.id === id ? session : other);
        return session;
      })();
    }
    return command.endsWith('_list') || command === 'orchestration_workers' ? [] : null;
  });
  useUiStore.setState({ projectId: 'p1', sessionByProject: { p1: 's1' }, screen: 'projects', statuses: {}, viewedCompletions: {} });
});

afterEach(() => {
  cleanup();
  clearMocks();
  vi.restoreAllMocks();
  useSessionStore.setState({ sessions: {}, sendingPrompts: {} });
});

it('shows one session with its title, where it works and its menu, without tabs', async () => {
  renderPane();
  expect((await screen.findByRole('heading', { level: 1 })).textContent).toBe('First');
  expect(titleLine().getByText('Project folder')).toBeTruthy();
  expect(titleLine().getByRole('button', { name: 'Options for thread First' })).toBeTruthy();
  expect(titleLine().getByRole('button', { name: /sidebar$/ })).toBeTruthy();
  expect(screen.queryByRole('tab')).toBeNull();

  showSession('p1', 's3');
  expect(title().textContent).toBe('Third');
  // The branch that Git has checked out there now.
  expect(await titleLine().findByText('fix-login-again')).toBeTruthy();

  showSession('p1', null);
  expect(title().textContent).toBe('New thread');
  expect(screen.getByText('New session chat')).toBeTruthy();
  expect(titleLine().queryByRole('button', { name: /^Options for thread/ })).toBeNull();
});

it('keeps the sessions that were on view mounted, but out of reach', async () => {
  renderPane();
  await screen.findByText('Answer in s1');
  const first = chat('Answer in s1');
  showSession('p1', 's2');
  await screen.findByText('Answer in s2');
  expect(first.isConnected).toBe(true);
  expect(first.closest('[inert]')).toBe(first.closest('[aria-hidden="true"]'));
  expect(first.closest('[inert]')).toBeTruthy();
  expect(chat('Answer in s2').closest('[inert]')).toBeNull();

  showSession('p1', 's1');
  expect(chat('Answer in s1')).toBe(first);
  expect(first.closest('[inert]')).toBeNull();
  // Each was opened once, and the one that was never on view was not.
  expect(sent('session_open').map(({ args }) => args.id)).toEqual(['s1', 's2']);
  expect(sent('session_close_view')).toEqual([]);

  // Another project: the session that the user returns to stays, the other one is freed.
  showSession('p2', null);
  await waitFor(() => expect(sent('session_close_view').map(({ args }) => args.id)).toEqual(['s2']));
  expect(first.closest('[inert]')).toBeTruthy();
  showSession('p1', 's1');
  expect(chat('Answer in s1')).toBe(first);
  expect(first.closest('[inert]')).toBeNull();
  expect(sent('session_open')).toHaveLength(2);
});

it('loads the session that the user returns to in each open project before the first visit, out of reach', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    projects.push({ id: 'p3', name: 'Third', path: '/third' } as Project);
    sessions.push(
      testSession({ id: 'o1', project_id: 'p2', title: 'Not on view', completed_at: 5, completion_seq: 5 }),
      testSession({ id: 'o2', project_id: 'p2', title: 'Of p2', completed_at: 5, completion_seq: 5 }),
      testSession({ id: 'o3', project_id: 'p3', title: 'Of p3' }),
      testSession({ id: 'o4', project_id: 'closed', title: 'Of a closed project' }),
    );
    useUiStore.setState({ sessionByProject: { p1: 's1', p2: 'o2', p3: 'o3', closed: 'o4' } });
    renderPane();
    await screen.findByText('Answer in s1');
    const opened = () => sent('session_open').map(({ args }) => args.id);
    expect(opened()).toEqual(['s1']);
    await act(() => vi.advanceTimersByTimeAsync(1500));
    expect(opened()).toEqual(['s1', 'o2']);
    await act(() => vi.advanceTimersByTimeAsync(5000));
    expect(opened()).toEqual(['s1', 'o2', 'o3']);

    const other = chat('Answer in o2');
    expect(other.closest('[inert]')).toBeTruthy();
    expect(title().textContent).toBe('First');
    expect(Object.keys(useUiStore.getState().viewedCompletions)).toEqual([]);
    act(() => useUiStore.getState().selectProject('p2'));
    expect(chat('Answer in o2')).toBe(other);
    expect(other.closest('[inert]')).toBeNull();
    expect(opened()).toHaveLength(3);
  } finally {
    vi.useRealTimers();
  }
});

it('has seen a result once its session is on view in a window with the focus', async () => {
  const focus = vi.spyOn(document, 'hasFocus').mockReturnValue(false);
  sessions = [testSession({ id: 's1', title: 'First', completed_at: 5, completion_seq: 5 }), testSession({ id: 's2', title: 'Second', completed_at: 4, completion_seq: 4 })];
  renderPane();
  await screen.findByText('Answer in s1');
  const seen = () => Object.keys(useUiStore.getState().viewedCompletions);
  expect(seen()).toEqual([]);
  focus.mockReturnValue(true);
  fireEvent.focus(window);
  expect(seen()).toEqual(['s1']);
  showSession('p1', 's2');
  expect(seen()).toEqual(['s1', 's2']);
});

it('says how to begin when no project is open', async () => {
  projects = [];
  sessions = [];
  useUiStore.setState({ projectId: null, sessionByProject: {} });
  renderPane();
  expect(await screen.findByRole('heading', { name: 'Open a project' })).toBeTruthy();
  expect(screen.queryByRole('heading', { level: 1 })).toBeNull();
  expect(screen.queryByText('New session chat')).toBeNull();
});

it.each([['open', false], ['stopped', true]])('continues in the project folder when the folder is gone and the agent is %s', async (_, ended) => {
  sessions = [testSession({ id: 's1', title: 'First', status: ended ? 'done' : 'idle', work_dir: WORKTREE, worktree: true, branch: 'fix-login', folder_missing: true })];
  stopped = ended ? ['s1'] : [];
  renderPane();
  expect(await screen.findByText('The folder of this thread no longer exists')).toBeTruthy();
  expect(await screen.findByText('The thread continues in the project folder.')).toBeTruthy();
  expect(screen.getByText('Answer in s1')).toBeTruthy();
  expect(titleLine().queryByText('Project folder')).toBeNull();
  expect(sent('session_resume')).toEqual([]);

  fireEvent.change(messageBox(), { target: { value: 'Go on' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  await waitFor(() => expect(sent('session_prompt_queue')).toHaveLength(1));
  expect(sent('session_resume', 'session_prompt_queue').map(({ command }) => command)).toEqual(['session_resume', 'session_prompt_queue']);
  expect(sent('session_prompt_queue')[0].args).toMatchObject({ id: 's1', action: { kind: 'enqueue', text: 'Go on' } });
  expect(titleLine().getByText('Project folder')).toBeTruthy();
  expect(screen.queryByText('The folder of this thread no longer exists')).toBeNull();
});

it('says that a deleted worktree is made again', async () => {
  restores = 'fix-signup';
  sessions = [testSession({ id: 's1', title: 'First', status: 'done', work_dir: WORKTREE, worktree: true, branch: 'fix-login', folder_missing: true })];
  stopped = ['s1'];
  renderPane();
  expect(await screen.findByText('The worktree of this thread was deleted')).toBeTruthy();
  expect(screen.getByText('It is made again from fix-signup when you continue.')).toBeTruthy();
  expect(screen.queryByText('The thread continues in the project folder.')).toBeNull();
  expect(messageBox().disabled).toBe(false);
});

it('can only be read when the project folder is gone too', async () => {
  projects = [{ ...projects[0], missing: true }];
  sessions = [testSession({ id: 's1', title: 'First', status: 'done', work_dir: WORKTREE, worktree: true, branch: 'fix-login', folder_missing: true })];
  stopped = ['s1'];
  renderPane();
  expect(await screen.findByText('The thread cannot continue without the project folder.')).toBeTruthy();
  expect(screen.getByText('Answer in s1')).toBeTruthy();
  expect(messageBox().disabled).toBe(true);
  expect(messageBox().placeholder).toBe('The project folder no longer exists.');
  expect(screen.queryByRole('button', { name: 'Resume' })).toBeNull();
});

it.each([
  ['sleeping', { asleep: true }],
  ['settled', { listed: false }],
])('wakes a %s session for a message, without saying that its agent stopped', async (_, values) => {
  sessions = [testSession({ id: 's1', title: 'First', status: 'done', ended_at: 5, ...values })];
  stopped = ['s1'];
  renderPane();
  expect(await screen.findByText('Answer in s1')).toBeTruthy();
  expect(screen.queryByText('The agent is stopped')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Resume' })).toBeNull();
  expect(sent('session_resume')).toEqual([]);

  fireEvent.change(messageBox(), { target: { value: 'Go on' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  await waitFor(() => expect(sent('session_prompt_queue')).toHaveLength(1));
  expect(sent('session_resume', 'session_prompt_queue').map(({ command }) => command)).toEqual(['session_resume', 'session_prompt_queue']);
});

it('keeps the message when a sleeping session cannot wake', async () => {
  sessions = [testSession({ id: 's1', title: 'First', status: 'done', ended_at: 5, asleep: true })];
  stopped = ['s1'];
  resumeError = 'Could not start the agent.';
  renderPane();
  await screen.findByText('Answer in s1');
  fireEvent.change(messageBox(), { target: { value: 'Go on' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  expect(await screen.findByText('Could not start the agent.')).toBeTruthy();
  expect(sent('session_prompt_queue')).toEqual([]);
  expect(messageBox().value).toBe('Go on');
});

it('still offers Resume for an agent that stopped', async () => {
  sessions = [testSession({ id: 's1', title: 'First', status: 'done', ended_at: 5 })];
  stopped = ['s1'];
  resumeError = 'Could not start the agent.';
  renderPane();
  expect(await screen.findByText('The agent is stopped')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Resume' }));
  expect(await screen.findByText('Could not start the agent.')).toBeTruthy();
});

it('says in one line that a sleeping session wakes, below its conversation', async () => {
  sessions = [testSession({ id: 's1', title: 'First', status: 'done', ended_at: 5, asleep: true, engine_session_id: 'c1' })];
  stopped = ['s1'];
  let finish!: () => void;
  const step = (id: string, name: 'terminal' | 'agent' | 'engine', state: 'running' | 'done' | 'failed', detail = '') =>
    act(() => useUiStore.getState().setWakeStep(id, name, { state, detail }));
  starting = async (id) => {
    step(id, 'terminal', 'done');
    step(id, 'agent', 'done');
    step(id, 'engine', 'running');
    await new Promise<void>((resolve) => { finish = resolve; });
  };
  renderPane();
  await screen.findByText('Answer in s1');
  fireEvent.change(messageBox(), { target: { value: 'Go on' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  expect(await screen.findByText('Resuming the Claude session…')).toBeTruthy();
  expect(screen.queryByRole('status', { name: 'Starting the agent' })).toBeNull();
  // The message is below the conversation, which stays, and the next one can be written.
  expect(screen.getByText('Answer in s1')).toBeTruthy();
  expect(screen.getByText('Go on')).toBeTruthy();
  expect(messageBox().value).toBe('');
  fireEvent.change(messageBox(), { target: { value: 'And then' } });
  expect(sent('session_prompt_queue')).toEqual([]);

  await act(async () => finish());
  await waitFor(() => expect(sent('session_prompt_queue')).toHaveLength(1));
  expect(screen.getByText('Answer in s1')).toBeTruthy();
  expect(messageBox().value).toBe('And then');
});

it('says which step of a wake failed, and keeps the message', async () => {
  sessions = [testSession({ id: 's1', title: 'First', status: 'done', ended_at: 5, asleep: true, engine: 'codex', engine_session_id: 't1' })];
  stopped = ['s1'];
  const step = (id: string, name: 'terminal' | 'agent' | 'engine', state: 'running' | 'done' | 'failed', detail = '') =>
    act(() => useUiStore.getState().setWakeStep(id, name, { state, detail }));
  starting = async (id) => {
    step(id, 'terminal', 'done');
    step(id, 'agent', 'done');
    step(id, 'engine', 'failed', 'The thread is gone.');
  };
  renderPane();
  await screen.findByText('Answer in s1');
  resumeError = 'The thread is gone.';
  fireEvent.change(messageBox(), { target: { value: 'Once more' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  const failed = await screen.findByRole('status', { name: 'Starting the agent' });
  await waitFor(() => expect(within(failed).getAllByRole('listitem').map((item) => item.textContent))
    .toEqual(['Starting the hc terminal', 'Starting the agent', 'Resuming the Codex session: The thread is gone.']));
  expect(within(failed).getByLabelText('Failed')).toBeTruthy();
  expect(messageBox().value).toBe('Once more');
  expect(sent('session_prompt_queue')).toEqual([]);
});
