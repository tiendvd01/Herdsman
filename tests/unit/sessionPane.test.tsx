// The centre of the Projects screen: the title line, the sessions that stay mounted, and a session whose folder is gone.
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
import { testSession } from './testSession';

vi.mock('@/components/session/NewSessionChat', () => ({ NewSessionChat: () => <div>New session chat</div> }));

const WORKTREE = '/worktrees/fix-login';
let projects: Project[];
let sessions: Session[];
let calls: { command: string; args: Record<string, unknown> }[];
/** Sessions without an open agent. */
let stopped: string[];
/** Whether a deleted worktree can be made again. */
let restores: boolean;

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
  restores = false;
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
    if (command === 'worktree_list') return [{ path: WORKTREE, branch: 'fix-login-again' }];
    if (command === 'session_open') {
      queueMicrotask(() => act(() => {
        useSessionStore.getState().applyEvents(id, [
          { type: 'assistant_message', seq: 1, ts: 1, message_id: 'm1', blocks: [{ kind: 'text', text: `Answer in ${id}` }] },
        ], { closed: stopped.includes(id) });
      }));
    }
    if (command === 'session_resume') {
      stopped = stopped.filter((other) => other !== id);
      const session: Session = {
        ...sessions.find((session) => session.id === id)!,
        status: 'idle', work_dir: '/project', worktree: false, branch: null, folder_missing: false,
      };
      sessions = sessions.map((other) => other.id === id ? session : other);
      return session;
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
  expect(titleLine().getByRole('button', { name: 'Options for session First' })).toBeTruthy();
  expect(titleLine().getByRole('button', { name: /sidebar$/ })).toBeTruthy();
  expect(titleLine().getByRole('button', { name: /side panel$/ })).toBeTruthy();
  expect(screen.queryByRole('tab')).toBeNull();

  showSession('p1', 's3');
  expect(title().textContent).toBe('Third');
  // The branch that Git has checked out there now.
  expect(await titleLine().findByText('fix-login-again')).toBeTruthy();

  showSession('p1', null);
  expect(title().textContent).toBe('New session');
  expect(screen.getByText('New session chat')).toBeTruthy();
  expect(titleLine().queryByRole('button', { name: /^Options for session/ })).toBeNull();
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

  showSession('p2', null);
  await waitFor(() => expect(sent('session_close_view').map(({ args }) => args.id)).toEqual(['s1', 's2']));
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
  expect(await screen.findByText('The folder of this session no longer exists')).toBeTruthy();
  expect(await screen.findByText('The session continues in the project folder.')).toBeTruthy();
  expect(screen.getByText('Answer in s1')).toBeTruthy();
  expect(titleLine().queryByText('Project folder')).toBeNull();
  expect(sent('session_resume')).toEqual([]);

  fireEvent.change(messageBox(), { target: { value: 'Go on' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  await waitFor(() => expect(sent('session_prompt_queue')).toHaveLength(1));
  expect(sent('session_kill', 'session_resume', 'session_prompt_queue').map(({ command }) => command))
    .toEqual([...(ended ? [] : ['session_kill']), 'session_resume', 'session_prompt_queue']);
  expect(sent('session_prompt_queue')[0].args).toMatchObject({ id: 's1', action: { kind: 'enqueue', text: 'Go on' } });
  expect(titleLine().getByText('Project folder')).toBeTruthy();
  expect(screen.queryByText('The folder of this session no longer exists')).toBeNull();
});

it('says that a deleted worktree is made again', async () => {
  restores = true;
  sessions = [testSession({ id: 's1', title: 'First', status: 'done', work_dir: WORKTREE, worktree: true, branch: 'fix-login', folder_missing: true })];
  stopped = ['s1'];
  renderPane();
  expect(await screen.findByText('The worktree of this session was deleted')).toBeTruthy();
  expect(screen.getByText('It is made again from fix-login when you continue.')).toBeTruthy();
  expect(screen.queryByText('The session continues in the project folder.')).toBeNull();
  expect(messageBox().disabled).toBe(false);
});

it('can only be read when the project folder is gone too', async () => {
  projects = [{ ...projects[0], missing: true }];
  sessions = [testSession({ id: 's1', title: 'First', status: 'done', work_dir: WORKTREE, worktree: true, branch: 'fix-login', folder_missing: true })];
  stopped = ['s1'];
  renderPane();
  expect(await screen.findByText('The session cannot continue without the project folder.')).toBeTruthy();
  expect(screen.getByText('Answer in s1')).toBeTruthy();
  expect(messageBox().disabled).toBe(true);
  expect(messageBox().placeholder).toBe('The project folder no longer exists.');
  expect(screen.queryByRole('button', { name: 'Resume' })).toBeNull();
});
