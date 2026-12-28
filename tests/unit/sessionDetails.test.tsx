// Where the card "Thread details" lies, how it opens and closes, and what it takes the place of. Its parts have tests of their own.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { CommandDialog } from '@/components/command/CommandDialog';
import { ProjectBar } from '@/components/project/ProjectBar';
import { SessionPane } from '@/components/session/SessionPane';
import { SessionView } from '@/components/conversation/SessionView';
import { TooltipProvider } from '@/components/ui/tooltip';
import { leaveDetails } from '@/components/session/details/DetailsBlock';
import type { OrchestrationWorker, Project, Session } from '@/lib/types';
import { usePanelStore } from '@/stores/usePanelStore';
import { useSessionStore } from '@/stores/useSessionStore';
import { useUiStore } from '@/stores/useUiStore';
import { resetPanels } from './testPanel';
import { testSession } from './testSession';

vi.mock('@/components/session/NewSessionChat', () => ({ NewSessionChat: () => <div>New session chat</div> }));
vi.mock('@/components/session/details/DetailsGit', () => ({ DetailsGit: ({ folder }: { folder: { path: string } }) => <p>Git of {folder.path}</p> }));
vi.mock('@/components/session/details/DetailsPlan', () => ({ DetailsPlan: ({ sessionId }: { sessionId: string }) => <p>Plan of {sessionId}</p> }));
vi.mock('@/components/session/details/DetailsAgents', () => ({ DetailsAgents: ({ session }: { session: Session }) => <p>Agents of {session.id}</p> }));
vi.mock('@/components/session/details/DetailsUsage', () => ({ DetailsUsage: ({ provider }: { provider: { name: string } }) => <p>Usage of {provider.name}</p> }));

const WORKTREE = '/worktrees/login';
const WORKER = {
  id: 'w1', worker_session_id: 'ws1', title: 'Fix the import', spec: '', engine: 'claude', provider_id: 'claude', branch: 'herdsman/w1', state: 'blocked', model: null,
  pending: [{ id: 'r1', tool: 'Bash', input: { command: 'pnpm test' }, cwd: WORKTREE, ts: 1 }],
  note: null, result: null, created_at: 1, started_at: 1, finished_at: null,
} satisfies OrchestrationWorker;

const awaited = { ...WORKER, state: 'awaiting_report', pending: [] } satisfies OrchestrationWorker;

let workers: OrchestrationWorker[];
let sessions: Session[];
let sideChats: Session[];

/** At 1728 px there is room beside the session, at 1024 px there is none. */
function resize(width: number) {
  vi.stubGlobal('innerWidth', width);
  act(() => { window.dispatchEvent(new Event('resize')); });
}

function renderApp() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <TooltipProvider><ProjectBar /><main tabIndex={-1}><SessionPane /></main><CommandDialog /></TooltipProvider>
    </QueryClientProvider>,
  );
}

const card = () => screen.queryByRole('complementary', { name: 'Thread details' });
const popover = () => screen.queryByRole('dialog', { name: 'Thread details' });
const button = (name: string) => screen.findByRole('button', { name });
const messageBox = () => screen.findByRole('textbox', { name: 'Message the agent' });
const press = () => fireEvent.keyDown(document.activeElement ?? document.body, { key: 'I', code: 'KeyI', ctrlKey: true, shiftKey: true });

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(120);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(800);
  HTMLElement.prototype.scrollIntoView ??= () => {};
  workers = [WORKER];
  sessions = [
    testSession({ id: 's1', project_id: 'p1', title: 'First', work_dir: WORKTREE, worktree: true, branch: 'login' }),
    testSession({ id: 's2', project_id: 'p1', title: 'Second' }),
  ];
  sideChats = [testSession({ id: 'c1', project_id: 'p1', title: 'Why?', side_of: 's1', status: 'blocked' })];
  mockIPC((command, payload) => {
    const args = payload as Record<string, unknown>;
    if (command === 'project_list') return [{ id: 'p1', name: 'Project', path: '/project' }] as Project[];
    if (command === 'project_icon') return new ArrayBuffer(0);
    if (command === 'session_list') return sessions;
    if (command === 'side_chat_list') return sideChats;
    if (command === 'project_action_list') return [{ id: 'dev', name: 'Dev server', command: 'pnpm dev', on_worktree_create: false }];
    if (command === 'folder_terminal_list') {
      return args.sessionId === 's1' ? [{ address: 't1', state: 'live', labels: { 'herdsman.action': 'setup', 'herdsman.action_name': 'Install', 'herdsman.setup': '1', 'herdsman.exit': '7' } }] : [];
    }
    if (command === 'orchestration_workers') return args.sessionId === 's1' || args.parentSessionId === 's1' || args.id === 's1' ? workers : [];
    if (command === 'orchestration_open_worker') return testSession({ id: 'ws1', project_id: 'p1', coordinator_id: 's1' });
    if (command === 'session_open') {
      const id = args.id as string;
      queueMicrotask(() => act(() => {
        useSessionStore.getState().applyEvents(id, [
          { type: 'assistant_message', seq: 1, ts: 1, message_id: 'm1', blocks: [{ kind: 'text', text: `Answer in ${id}` }] },
        ]);
      }));
    }
    return command.endsWith('_list') ? [] : null;
  });
  resetPanels();
  useUiStore.setState({
    projectId: 'p1', sessionByProject: { p1: 's1' }, screen: 'projects', statuses: {}, viewedCompletions: {}, newSessions: {}, newSessionChats: {},
    rightOpen: false, panelMaximized: false, sidebarOpen: true, railOpen: true, detailsOpen: true, detailsOver: false, cmdOpen: false,
  });
  resize(1728);
});

afterEach(() => {
  cleanup();
  clearMocks();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  useSessionStore.setState({ sessions: {}, sendingPrompts: {} });
});

it('lies beside the session on view with what belongs to it, and has only the project folder for a new one', async () => {
  renderApp();
  await screen.findByText('Agents of s1');
  expect(card()!.textContent).toContain(`Git of ${WORKTREE}Plan of s1Agents of s1`);
  act(() => useUiStore.getState().showSession('p1', 's2'));
  expect(card()!.textContent).toContain('Plan of s2');
  act(() => useUiStore.getState().showSession('p1', null));
  await screen.findByText('New session chat');
  expect(card()!.textContent).toContain('Git of /project');
  expect(card()!.textContent).toContain('Usage of Claude');
  expect(card()!.textContent).not.toMatch(/Plan|Agents/);
});

it('is hidden and shown with its button, for every session, and the choice is kept', async () => {
  renderApp();
  await screen.findByText('Agents of s1');
  fireEvent.click(await screen.findByRole('button', { name: 'Hide thread details', expanded: true }));
  expect(card()).toBeNull();
  act(() => useUiStore.getState().showSession('p1', 's2'));
  expect(card()).toBeNull();
  expect(JSON.parse(localStorage.getItem('herdsman-ui')!).state).toMatchObject({ detailsOpen: false });
  expect(JSON.parse(localStorage.getItem('herdsman-ui')!).state).not.toHaveProperty('detailsOver');
  fireEvent.click(screen.getByRole('button', { name: 'Show thread details', expanded: false }));
  expect(card()).toBeTruthy();
});

it('has its button only while the session is on view', async () => {
  renderApp();
  await button('Hide thread details');
  act(() => useUiStore.setState({ rightOpen: true, panelMaximized: true }));
  expect(screen.queryByRole('button', { name: /thread details$/ })).toBeNull();
  act(() => useUiStore.setState({ panelMaximized: false, screen: 'notes' }));
  expect(screen.queryByRole('button', { name: /thread details$/ })).toBeNull();
});

it('goes with its shortcut, which gives the focus inside of it to the message box, and with the command palette', async () => {
  renderApp();
  await screen.findByText('Agents of s1');
  const run = await within(card()!).findByRole('button', { name: 'Run Dev server' });
  run.focus();
  press();
  expect(card()).toBeNull();
  const box = await messageBox();
  await waitFor(() => expect(document.activeElement).toBe(box));
  press();
  expect(card()).toBeTruthy();
  expect(document.activeElement).toBe(box);

  act(() => useUiStore.getState().setCmdOpen(true));
  fireEvent.click(await screen.findByRole('option', { name: /Hide thread details/ }));
  expect(card()).toBeNull();
});

it('opens over the session while there is no room, and closes with Esc, a press outside and another session', async () => {
  resize(1024);
  renderApp();
  const box = await messageBox();
  expect(card()).toBeNull();
  box.focus();
  fireEvent.click(await button('Show thread details'));
  expect(within(popover()!).getByText('Agents of s1')).toBeTruthy();
  expect(popover()!.contains(document.activeElement)).toBe(true);
  // The button closes it too, and does not open it again with the same press.
  const toggle = screen.getByRole('button', { name: 'Hide thread details', hidden: true });
  fireEvent.pointerDown(toggle);
  fireEvent.click(toggle);
  expect(popover()).toBeNull();
  await waitFor(() => expect(document.activeElement).toBe(box));

  press();
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
  expect(popover()).toBeNull();
  await waitFor(() => expect(document.activeElement).toBe(box));

  press();
  await act(() => new Promise((resolve) => setTimeout(resolve)));
  fireEvent.pointerDown(document.querySelector('main')!);
  fireEvent.click(document.querySelector('main')!);
  await waitFor(() => expect(popover()).toBeNull());

  press();
  expect(popover()).toBeTruthy();
  act(() => useUiStore.getState().showSession('p1', 's2'));
  expect(popover()).toBeNull();

  press();
  act(leaveDetails);
  expect(popover()).toBeNull();
  // What the user wants beside the session is another choice.
  expect(useUiStore.getState().detailsOpen).toBe(true);
  resize(1728);
  expect(card()).toBeTruthy();
});

it('takes the place of the strips and of the action button beside the session, but not of a request', async () => {
  renderApp();
  await screen.findByText('Agents of s1');
  const title = within((await screen.findByRole('heading', { level: 1 })).closest('header')!);
  const elsewhere = () => [
    screen.queryByRole('region', { name: 'Worktree setup' }),
    screen.queryByRole('button', { name: /A side chat waits for you/ }), title.queryByRole('button', { name: 'Run Dev server' }),
  ].map(Boolean);
  expect(await screen.findByRole('alertdialog', { name: /Fix the import/ })).toBeTruthy();
  expect(elsewhere()).toEqual([false, false, false]);

  press();
  await waitFor(() => expect(elsewhere()).toEqual([true, true, true]));
  // The workers are in the details only, also while those are hidden.
  expect(screen.queryByRole('list', { name: 'Active workers' })).toBeNull();
  expect(screen.getByRole('alertdialog', { name: /Fix the import/ })).toBeTruthy();

  // Over the session nothing moves.
  resize(1024);
  press();
  expect(popover()).toBeTruthy();
  expect(document.querySelector('section[aria-label="Worktree setup"]')).toBeTruthy();
});

it('says above the message box that a worker is stuck, while the details are hidden, and opens it beside the session', async () => {
  workers = [awaited];
  renderApp();
  await screen.findByText('Agents of s1');
  expect(screen.queryByRole('button', { name: /A worker/ })).toBeNull();
  press();
  fireEvent.click(await button('A worker stopped without a report'));
  await waitFor(() => expect(usePanelStore.getState().panels.s1).toMatchObject({ active: 'ws1', tabs: [{ kind: 'worker', id: 'ws1' }] }));
  // It is on view now.
  await waitFor(() => expect(screen.queryByRole('button', { name: /A worker/ })).toBeNull());
});

it.each([
  ['A worker is disconnected', [{ ...awaited, state: 'disconnected' }]],
  ['2 workers need you', [awaited, { ...awaited, id: 'w2', worker_session_id: 'ws2', state: 'disconnected' }]],
  [undefined, [{ ...awaited, state: 'running' }, { ...awaited, id: 'w2', state: 'succeeded', finished_at: 2 }]],
] as [string | undefined, OrchestrationWorker[]][])('names what is stuck: %s', async (name, list) => {
  workers = list;
  useUiStore.setState({ detailsOpen: false });
  renderApp();
  await button('A side chat waits for you');
  if (name) await button(name);
  else expect(screen.queryByRole('button', { name: /^A worker|workers need/ })).toBeNull();
});

it('names the background commands of a side chat in its own conversation', async () => {
  render(
    <QueryClientProvider client={new QueryClient()}><TooltipProvider><SessionView session={{ ...sideChats[0], status: 'working' }} /></TooltipProvider></QueryClientProvider>,
  );
  await screen.findByText('Answer in c1');
  act(() => useSessionStore.getState().applyEvents('c1', [
    { type: 'activity_status', seq: 2, ts: 2, activity_id: 'claude-task:dev:1', label: 'pnpm dev', status: 'running', background: true },
  ]));
  expect(await screen.findByRole('button', { name: 'Background command pnpm dev' })).toBeTruthy();
});
