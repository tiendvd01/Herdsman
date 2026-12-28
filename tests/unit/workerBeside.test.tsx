// A worker beside the session that started it, in its place, and what happens to it when that session is settled.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { RightPanel } from '@/components/panels/RightPanel';
import { SessionPane } from '@/components/session/SessionPane';
import { Toaster } from '@/components/ui/toast';
import { TooltipProvider } from '@/components/ui/tooltip';
import { requestClose } from '@/lib/actions';
import type { AgentEvent, OrchestrationWorker, Session, UserQuestion } from '@/lib/types';
import { usePanelStore, type FileTab } from '@/stores/usePanelStore';
import { useSessionStore } from '@/stores/useSessionStore';
import { useUiStore } from '@/stores/useUiStore';
import { fileOnView, mockTextSize, resetPanels } from './testPanel';
import { testSession } from './testSession';

vi.mock('@/components/terminal/TerminalView', () => ({ default: () => null }));

type Args = Record<string, unknown>;
let sessions: Session[];
let workers: OrchestrationWorker[];
let logs: Record<string, Omit<AgentEvent, 'seq'>[]>;
let closed: unknown[];
let client: QueryClient;
const { innerWidth } = window;

const say = (text: string) => ({ type: 'assistant_message', ts: 1, message_id: text, blocks: [{ kind: 'text', text }] }) as unknown as AgentEvent;
const find = (id: unknown) => sessions.find((session) => session.id === id)!;
const worker = (id: string, title: string, values: Partial<OrchestrationWorker> = {}): OrchestrationWorker => ({
  id: `dispatch-${id}`, worker_session_id: id, title, spec: title, engine: 'claude', provider_id: 'claude', model: null, branch: id,
  state: 'running', pending: [], note: null, result: null, created_at: 1, started_at: 1, finished_at: null, ...values,
});

async function backend(command: string, args: Args) {
  const session = find(args.id ?? args.sessionId);
  switch (command) {
    case 'project_list': return [{ id: 'p1', name: 'Project', path: '/project' }];
    case 'session_list': return structuredClone(sessions.filter(({ listed }) => listed));
    case 'session_get': return { ...session };
    case 'session_open':
      queueMicrotask(() => act(() => {
        useSessionStore.getState().applyEvents(session.id, (logs[session.id] ?? []).map((event, i) => ({ ...event, seq: i + 1 }) as AgentEvent), { synced: true });
      }));
      return null;
    case 'session_close':
      closed.push(session.id);
      Object.assign(session, { listed: false, status: 'done' });
      return null;
    case 'orchestration_workers': return args.sessionId === 'lead' ? structuredClone(workers) : [];
    case 'orchestration_open_worker': return { ...find(workers.find(({ id }) => id === args.dispatchId)!.worker_session_id) };
    case 'orchestration_coordinator': return session.coordinator_id ? { ...find(session.coordinator_id) } : null;
    case 'session_file_exists': return true;
    case 'session_file_read': return { projectId: 'p1', path: 'src/loop.ts', document: { text: `of ${session.id}`, writable: true } };
    case 'git_index_status': return { conflicts: [], staged: [], unstaged: [{ path: 'src/loop.ts' }] };
    case 'session_list_models': return { models: [] };
    default: return command.endsWith('_list') ? [] : null;
  }
}

const panel = () => within(screen.getByRole('complementary', { name: 'Side panel' }));
const main = () => within(screen.getByRole('main'));
const onView = () => useUiStore.getState().sessionByProject.p1;
const activeWorkers = async () => within(await main().findByRole('list', { name: 'Active workers' }));

async function openBeside(title = 'Fix the loop') {
  fireEvent.click((await activeWorkers()).getByRole('button', { name: title }));
  await screen.findByRole('complementary', { name: 'Side panel' });
  await panel().findByRole('tab', { name: new RegExp(title) });
}

beforeEach(async () => {
  mockTextSize();
  // Without a layout the conversation shows no messages.
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(120);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(800);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 600, 360));
  window.innerWidth = 1440;
  sessions = [
    testSession({ id: 'lead', title: 'Rework the parser' }),
    testSession({ id: 'w1', title: 'Fix the loop', coordinator_id: 'lead', worktree: true, work_dir: '/worktrees/w1', status: 'working' }),
  ];
  workers = [worker('w1', 'Fix the loop')];
  logs = { lead: [say('Two workers are on it.')], w1: [say('The loop is in `src/loop.ts`.')] };
  closed = [];
  mockIPC((command, args) => backend(command, args as Args));
  resetPanels();
  useUiStore.setState({
    projectId: 'p1', screen: 'projects', sessionByProject: { p1: 'lead' }, statuses: {}, viewedCompletions: {}, closing: {}, closeRequest: null,
    rightOpen: false, panelMaximized: false, detailsOpen: true,
  });
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}><TooltipProvider>
      <main><SessionPane /></main>
      <RightPanel />
      <Toaster />
    </TooltipProvider></QueryClientProvider>,
  );
  await main().findByText('Two workers are on it.');
});
afterEach(() => {
  cleanup();
  clearMocks();
  window.innerWidth = innerWidth;
  vi.restoreAllMocks();
});

it('opens a worker beside its session, then in its place, and leads back', async () => {
  await openBeside();
  expect(await panel().findByText(/The loop is in/)).toBeTruthy();
  expect(onView()).toBe('lead');
  expect(main().queryByRole('navigation', { name: 'Breadcrumb' })).toBeNull();

  fireEvent.click(panel().getByRole('button', { name: 'Open worker as thread' }));
  const crumb = within(await main().findByRole('navigation', { name: 'Breadcrumb' }));
  expect(onView()).toBe('w1');
  expect(useUiStore.getState().rightOpen).toBe(false);
  expect(main().getByRole('heading', { level: 1 }).textContent).toBe('Fix the loop');
  expect(await main().findByText(/The loop is in/)).toBeTruthy();

  fireEvent.click(crumb.getByRole('button', { name: 'Rework the parser' }));
  await waitFor(() => expect(onView()).toBe('lead'));
  // Its view in the centre is gone, so the one beside the session gets the conversation.
  act(() => useUiStore.getState().setRightOpen(true));
  await screen.findByRole('complementary', { name: 'Side panel' });
  expect(await panel().findByText(/The loop is in/)).toBeTruthy();
  expect(main().queryByText(/The loop is in/)).toBeNull();
});

it('keeps a file of the worker apart from the one of the session with the same path', async () => {
  usePanelStore.setState({ panels: { lead: { tabs: [{ kind: 'file', id: 'own', folder: { projectId: 'p1', sessionId: 'lead' }, path: 'src/loop.ts', name: 'loop.ts', document: { text: 'of lead', writable: true }, draft: 'of lead' }], active: 'own' } } });
  await openBeside();
  fireEvent.click(await panel().findByRole('link', { name: 'src/loop.ts' }));
  await waitFor(() => expect(fileOnView('lead')).toMatchObject({ worker: 'w1', folder: { sessionId: 'w1' }, draft: 'of w1' }));
  const files = usePanelStore.getState().panels.lead!.tabs.filter((tab): tab is FileTab => tab.kind === 'file');
  expect(files.map(({ draft }) => draft)).toEqual(['of lead', 'of w1']);
  expect(panel().getByRole('tab', { name: 'loop.ts worker' })).toBeTruthy();

  // Without the tab of the worker, a file of the session is still its own.
  act(() => usePanelStore.getState().close('lead', 'w1'));
  await act(() => usePanelStore.getState().openSessionFile('lead', 'src/loop.ts', () => true));
  expect(fileOnView('lead')).toMatchObject({ id: 'own' });
});

it('shows the changes of a file of the worker with the worker', async () => {
  await openBeside();
  fireEvent.contextMenu(await panel().findByRole('link', { name: 'src/loop.ts' }));
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Open changes' }));
  await waitFor(() => expect(onView()).toBe('w1'));
  expect(usePanelStore.getState().panels.w1).toMatchObject({ tabs: [{ kind: 'diff', target: { path: 'src/loop.ts', area: 'unstaged' } }], active: 'diff' });
});

it('leaves what a worker asks to the session beside it, unless the panel lies over that session', async () => {
  const questions: UserQuestion[] = [{ id: 'q', question: 'Which runner?', options: [{ label: 'Vitest', description: '' }], multiSelect: false, isSecret: false }];
  const bash = { id: 'perm_1', tool: 'Bash', input: { command: 'pnpm test' }, cwd: '/worktrees/w1', ts: 1 };
  const question = { id: 'perm_2', tool: 'UserQuestion', input: { questions }, cwd: '/worktrees/w1', ts: 1 };
  workers = [worker('w1', 'Fix the loop', { state: 'blocked', pending: [bash, question] as OrchestrationWorker['pending'] })];
  logs.w1 = [say('I need two answers.'), { type: 'permission_request', ...bash } as never, { type: 'permission_request', ...question } as never];
  await act(() => client.invalidateQueries());
  await openBeside();
  await panel().findByText('I need two answers.');
  expect(await main().findByRole('alertdialog', { name: 'Worker “Fix the loop” wants to run a command' })).toBeTruthy();
  expect(main().getByRole('region', { name: 'Worker “Fix the loop” asks' })).toBeTruthy();
  expect(panel().queryByRole('alertdialog')).toBeNull();
  expect(panel().queryByText('Which runner?')).toBeNull();

  act(() => useUiStore.getState().setPanelMaximized(true));
  expect(panel().getByRole('alertdialog', { name: 'Claude wants to run a command' })).toBeTruthy();
  expect(await panel().findByText('Which runner?')).toBeTruthy();
});

it('settles the workers that have ended with their session, and keeps the others', async () => {
  const ended = { state: 'succeeded', finished_at: 5 } as const;
  sessions[1].status = 'idle';
  sessions.push(
    testSession({ id: 'w2', title: 'Still at it', coordinator_id: 'lead', status: 'working' }),
    testSession({ id: 'w3', title: 'Has edits', coordinator_id: 'lead' }),
    testSession({ id: 'w4', title: 'Not reported', coordinator_id: 'lead' }),
    testSession({ id: 'other', title: 'Another thread' }),
  );
  workers = [worker('w1', 'Fix the loop', ended), worker('w2', 'Still at it', ended), worker('w3', 'Has edits', ended), worker('w4', 'Not reported')];
  usePanelStore.setState({ panels: { w3: { tabs: [{ kind: 'file', id: 'f', folder: null, path: '/a', name: 'a', document: { text: 'a', writable: true }, draft: 'b' }] } } });
  await act(() => client.invalidateQueries());
  act(() => requestClose(client, sessions[0]));
  await waitFor(() => expect(closed).toEqual(['lead', 'w1']));
  await waitFor(() => expect(useUiStore.getState().closing).toEqual({ lead: false, w1: false }));
  expect(closed).toEqual(['lead', 'w1']);
});

it('reads a subagent of a worker beside the session, which goes with the tab of the worker', async () => {
  logs.w1 = [
    { type: 'activity_status', ts: 1, activity_id: 'claude-task:sub:1', agent_id: 'sub', agent_tool_use_id: 'sub', label: 'Find the loop', status: 'running' },
    { type: 'assistant_message', ts: 1, parent_tool_use_id: 'sub', message_id: 'found', blocks: [{ kind: 'text', text: 'It is in src/loop.ts' }] },
  ] as unknown as typeof logs[string];
  await openBeside();
  fireEvent.click(await panel().findByRole('button', { name: 'Find the loop In progress' }));
  const tab = await panel().findByRole('tab', { name: /Find the loop/, selected: true });
  expect(tab.querySelector('[aria-label="In progress"]')).toBeTruthy();
  expect(panel().getByText('It is in src/loop.ts')).toBeTruthy();
  fireEvent.click(panel().getByRole('button', { name: /^Close Fix the loop/ }));
  await waitFor(() => expect(usePanelStore.getState().panels.lead?.tabs).toEqual([]));
});
