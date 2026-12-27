// The part "Agents" of the thread details: what it lists, and what its entries open.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SessionTasks } from '@/components/conversation/SessionTasks';
import { WorkerStrip } from '@/components/conversation/WorkerStrip';
import { CloseSessionDialog } from '@/components/session/CloseSessionDialog';
import { DetailsAgents } from '@/components/session/details/DetailsAgents';
import { TooltipProvider } from '@/components/ui/tooltip';
import { api } from '@/lib/api';
import { pullRequestsQuery, qk } from '@/lib/queries';
import type { OrchestrationWorker, Session } from '@/lib/types';
import { usePanelStore } from '@/stores/usePanelStore';
import { useSessionStore, type Item } from '@/stores/useSessionStore';
import { useUiStore } from '@/stores/useUiStore';
import { resetPanels } from './testPanel';
import { testSession } from './testSession';

let workers: OrchestrationWorker[];
let sideChats: Session[];

vi.mock('@/lib/api', () => ({
  api: {
    orchestrationWorkers: vi.fn(async () => workers), sideChatList: vi.fn(async () => sideChats), agentTree: vi.fn(async () => ({ children: [] })),
    orchestrationOpenWorker: vi.fn(), orchestrationStopWorker: vi.fn(), sessionPromptQueue: vi.fn(), sessionStopTask: vi.fn(),
    sessionList: async () => [], sessionClose: vi.fn(async () => null), worktreeList: async () => [], projectSettingsGet: async () => ({}), folderTerminalList: async () => [],
    worktreeDirtyFiles: vi.fn(), workerBranchEnd: vi.fn(),
  },
  errMsg: (error: Error) => error.message,
}));

const session = testSession();
const worker: OrchestrationWorker = {
  id: 'dispatch-a', worker_session_id: 'worker-a',
  title: 'Fix validation', spec: 'Validate imported titles.', engine: 'claude', provider_id: 'claude', model: 'claude-haiku-5-5',
  branch: 'worker/fix-validation', state: 'running', pending: [], note: 'Checking empty values.',
  result: null, created_at: 10, started_at: 20, finished_at: null,
};
const ended: OrchestrationWorker = {
  ...worker, id: 'dispatch-b', worker_session_id: 'worker-b', title: 'Add checks', state: 'succeeded', note: null, finished_at: 40,
};
const subagent = (key: string, label: string, status: 'running' | 'completed' = 'running'): Item => ({
  kind: 'activity_status', key, activityId: `claude-task:${key}:1`, label, status, subagent: true, agentToolUseId: `tool-${key}`, ts: 0,
});

/** Shows these items as those of the loaded transcript. */
function setItems(items: Item[]) {
  useSessionStore.getState().applyEvents(session.id, [], { synced: true });
  useSessionStore.setState((s) => { Object.assign(s.sessions[session.id], { items, loaded: true, closed: false }); });
}

let client: QueryClient;
const Tasks = ({ pill }: { pill: boolean }) => {
  const items = useSessionStore((s) => s.sessions[session.id]?.items);
  return <SessionTasks session={session} items={items} pill={pill} />;
};
const view = ({ card = true, strip = false, tasks = true, pill = false } = {}) => (
  <QueryClientProvider client={client}><TooltipProvider>
    <div data-slot="chat">
      {tasks && <Tasks pill={pill} />}
      {strip && <WorkerStrip sessionId={session.id} workers={workers} />}
    </div>
    {card && <aside data-slot="session-details"><DetailsAgents session={session} /></aside>}
  </TooltipProvider></QueryClientProvider>
);
const card = async () => within(await screen.findByRole('region', { name: 'Agents' }));

beforeEach(() => {
  workers = [];
  sideChats = [];
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(qk.projects, [{ id: 'p1' }]);
  resetPanels();
  useUiStore.setState({ statuses: {}, viewedCompletions: {}, detailsOver: true, deleteRequest: null, closing: {} });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  useSessionStore.getState().release(session.id);
});

it('lists an active worker with its controls, and one that has ended', async () => {
  workers = [worker, ended];
  render(view());
  const agents = await card();
  expect(agents.getByText('1 active')).toBeTruthy();
  const row = within(agents.getByRole('list', { name: 'Active workers' }));
  expect(row.getByText('Fix validation')).toBeTruthy();
  expect(row.getByText('Running').parentElement!.textContent).toMatch(/^Claude · Haiku 5\.5 · Running · \d/);
  expect(row.getByText('Checking empty values.')).toBeTruthy();
  expect(row.getAllByRole('button').map((button) => button.getAttribute('aria-label') ?? button.textContent))
    .toEqual(['Fix validation', 'Message Fix validation', 'Open Fix validation', 'Stop Fix validation']);
  expect(row.queryByText('Add checks')).toBeNull();

  vi.mocked(api.orchestrationOpenWorker).mockResolvedValue(testSession({ id: 'worker-b' }));
  fireEvent.click(within(agents.getByRole('list', { name: 'Ended workers' })).getByRole('button', { name: /Add checks.*Completed/ }));
  await waitFor(() => expect(useUiStore.getState().detailsOver).toBe(false));
  expect(api.orchestrationOpenWorker).toHaveBeenCalledWith('s1', 'dispatch-b');
  expect(usePanelStore.getState().panels.s1).toMatchObject({ tabs: [{ kind: 'worker', id: 'worker-b' }], active: 'worker-b' });
  expect(useUiStore.getState().sessionByProject.p1).not.toBe('worker-b');
});

it('puts each kind under its name, and names only the kinds that are there', async () => {
  workers = [worker, ended];
  setItems([subagent('one', 'Review'), { kind: 'activity_status', key: 'dev', activityId: 'claude-task:dev:1', label: 'pnpm dev', status: 'running', background: true, ts: 0 }]);
  sideChats = [testSession({ id: 'side-1', side_of: 's1' })];
  const { unmount } = render(view());
  const kinds = async () => (await card()).getAllByRole('heading', { level: 3 }).map(({ textContent }) => textContent);
  await waitFor(async () => expect(await kinds()).toEqual(['Workers', 'Subagents', 'Background tasks', 'Side chats']));
  unmount();
  workers = [];
  sideChats = [];
  client.clear();
  render(view());
  expect(await kinds()).toEqual(['Subagents', 'Background tasks']);
});

async function choose(name: string, item: string) {
  fireEvent.contextMenu((await card()).getByText(name));
  fireEvent.click(await screen.findByRole('menuitem', { name: item }));
}

it('opens the field for a follow-up from the menu of an active worker, with the focus', async () => {
  workers = [worker];
  render(view());
  await choose('Fix validation', 'Send a follow-up');
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Message to Fix validation' })));
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  await choose('Fix validation', 'Stop worker');
  fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Stop worker' }));
  await waitFor(() => expect(api.orchestrationStopWorker).toHaveBeenCalledExactlyOnceWith('s1', 'dispatch-a'));
});

it('deletes a worker that has ended with its worktree and branch, after naming what is lost', async () => {
  workers = [ended];
  const thread = testSession({ id: 'worker-b', title: 'Add checks', worktree: true, work_dir: '/trees/checks', branch: 'worker/checks', coordinator_id: 's1' });
  vi.mocked(api.orchestrationOpenWorker).mockResolvedValue(thread);
  vi.mocked(api.worktreeDirtyFiles).mockResolvedValue(['new.ts']);
  vi.mocked(api.workerBranchEnd).mockResolvedValue({ head: 'abc', commits: ['Add one', 'Add two'] });
  usePanelStore.getState().openWorker('s1', 'worker-b');
  const all = <QueryClientProvider client={client}><CloseSessionDialog /></QueryClientProvider>;
  render(<>{view()}{all}</>);
  await choose('Add checks', 'Delete worker');
  const dialog = within(await screen.findByRole('alertdialog', { name: 'Delete “Add checks”?' }));
  expect(await dialog.findByText('new.ts')).toBeTruthy();
  expect(dialog.getByText('These 2 commits are only on its branch and will be lost:')).toBeTruthy();
  expect(dialog.queryByRole('checkbox')).toBeNull();
  expect(api.sessionClose).not.toHaveBeenCalled();

  workers = [{ ...ended, worker_session_id: null }];
  fireEvent.click(dialog.getByRole('button', { name: 'Delete worker' }));
  await waitFor(() => expect(screen.queryByRole('region', { name: 'Agents' })).toBeNull());
  expect(api.sessionClose).toHaveBeenCalledExactlyOnceWith('worker-b', { delete_session: true, delete_worktree: true, confirm_dirty: true, delete_branch: 'abc' });
  expect(usePanelStore.getState().panels.s1?.tabs).toEqual([]);
});

it('says that nothing is lost with a worker whose pull request was merged', async () => {
  workers = [ended];
  const thread = testSession({ id: 'worker-b', title: 'Add checks', worktree: true, work_dir: '/trees/checks', branch: 'worker/checks', coordinator_id: 's1' });
  vi.mocked(api.orchestrationOpenWorker).mockResolvedValue(thread);
  vi.mocked(api.worktreeDirtyFiles).mockResolvedValue([]);
  vi.mocked(api.workerBranchEnd).mockResolvedValue({ head: 'abc', commits: [] });
  client.setQueryData(pullRequestsQuery(useUiStore.getState().githubAccount).queryKey, { projects: { [thread.project_id]: {
    repository: 'me/app', pulls: [], worktreePulls: [{ number: 7, headRefName: 'worker/checks', headRefOid: 'abc', state: 'MERGED', isDraft: false }],
  } } });
  render(<>{view()}<QueryClientProvider client={client}><CloseSessionDialog /></QueryClientProvider></>);
  await choose('Add checks', 'Delete worker');
  await waitFor(() => expect(screen.getByRole('alertdialog').textContent).toContain('Nothing is lost: worker/checks was merged in #7.'));
  expect(api.workerBranchEnd).toHaveBeenCalledWith('worker-b', 'abc');
});

it('says that a subagent waits when one of its calls needs an approval', async () => {
  setItems([subagent('one', 'Review')]);
  render(view());
  const agents = await card();
  act(() => useSessionStore.setState((s) => {
    Object.assign(s.sessions[session.id], { childTools: { edit: 'tool-one' }, pending: [{ id: 'perm_1', tool: 'Edit', input: {}, cwd: '/', ts: 1, tool_use_id: 'edit' }] });
  }));
  expect(agents.getByRole('button', { name: 'Review Waiting for input' })).toBeTruthy();
});

it('says that a subagent is done until the next message', async () => {
  setItems([subagent('one', 'Review')]);
  render(view());
  const agents = await card();
  expect(agents.getByRole('button', { name: 'Review In progress' })).toBeTruthy();
  expect(agents.getByText('1 active')).toBeTruthy();
  const done = subagent('one', 'Review', 'completed');
  act(() => setItems([done]));
  expect(agents.getByRole('button', { name: /^Review (Completed|Done)$/ })).toBeTruthy();
  expect(agents.queryByText(/active/)).toBeNull();
  act(() => setItems([done, { kind: 'user', key: 'next', text: 'Go on', ts: 1 } as Item]));
  expect(screen.queryByRole('region', { name: 'Agents' })).toBeNull();
});

it('says which side chat waits for the user, and opens it in the side panel', async () => {
  sideChats = [
    testSession({ id: 'side-1', side_of: 's1', title: 'Why a loop?', status: 'blocked' }),
    testSession({ id: 'side-2', side_of: 's1' }),
    testSession({ id: 'side-3', side_of: 'other', title: 'Elsewhere' }),
  ];
  render(view());
  const agents = await card();
  expect(agents.getAllByRole('button').map((button) => button.textContent)).toEqual(['Why a loop? Waits for you', 'New side chat']);
  expect(agents.getByText('1 active')).toBeTruthy();
  fireEvent.click(agents.getByRole('button', { name: /Why a loop/ }));
  expect(usePanelStore.getState().panels.s1).toMatchObject({ active: 'side-1', tabs: [{ kind: 'side', id: 'side-1' }] });
  expect(useUiStore.getState().detailsOver).toBe(false);
});

it('opens the sheet of a task over the conversation, and gives the focus back to the entry', async () => {
  setItems([subagent('one', 'Review'), subagent('two', 'Search')]);
  const { rerender } = render(view());
  const agents = await card();
  expect(screen.queryByRole('button', { name: '2 subagents' })).toBeNull();
  fireEvent.click(agents.getByRole('button', { name: /Review/ }));
  expect(screen.getByRole('dialog', { name: 'Review' }).closest('[data-slot="chat"]')).toBeTruthy();
  expect(useUiStore.getState().detailsOver).toBe(false);
  // The sheet listens for presses outside of it from the next task on.
  await act(() => new Promise((resolve) => setTimeout(resolve)));

  const search = agents.getByRole('button', { name: /Search/ });
  fireEvent.pointerDown(search, { pointerType: 'mouse', button: 0 });
  expect(screen.getByRole('dialog', { name: 'Review' })).toBeTruthy();
  fireEvent.click(search);
  await act(() => new Promise((resolve) => setTimeout(resolve)));
  const sheet = screen.getByRole('dialog', { name: 'Search' });
  expect(screen.getAllByRole('dialog')).toEqual([sheet]);
  expect(sheet.contains(document.activeElement)).toBe(true);

  fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
  await waitFor(() => expect(document.activeElement).toBe(search));
  expect(screen.queryByRole('dialog')).toBeNull();

  // The conversation goes away with an open sheet, and comes back without it.
  fireEvent.click(search);
  expect(screen.getByRole('dialog', { name: 'Search' })).toBeTruthy();
  rerender(view({ tasks: false }));
  rerender(view());
  expect(screen.queryByRole('dialog')).toBeNull();

  // Without the entry, the pill has the focus.
  fireEvent.click(agents.getByRole('button', { name: /Search/ }));
  rerender(view({ card: false, pill: true }));
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: '2 subagents' })));
});

it('keeps a follow-up when the list moves, until it is sent or cancelled', async () => {
  workers = [worker];
  const { rerender } = render(view({ card: false, strip: true }));
  const field = () => screen.queryByRole<HTMLInputElement>('textbox', { name: 'Message to Fix validation' });
  fireEvent.click(screen.getByRole('button', { name: 'Message Fix validation' }));
  expect(document.activeElement).toBe(field());
  fireEvent.change(field()!, { target: { value: 'Check the header' } });

  rerender(view());
  await card();
  expect(field()!.value).toBe('Check the header');
  vi.mocked(api.sessionPromptQueue).mockResolvedValue(undefined as never);
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  await waitFor(() => expect(field()).toBeNull());
  expect(api.sessionPromptQueue).toHaveBeenCalledExactlyOnceWith('worker-a', expect.objectContaining({ text: 'Check the header' }));

  fireEvent.click(screen.getByRole('button', { name: 'Message Fix validation' }));
  fireEvent.change(field()!, { target: { value: 'Never mind' } });
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  rerender(view({ card: false, strip: true }));
  expect(field()).toBeNull();
});

it('shows nothing without agents, and asks for no tasks before the transcript is there', async () => {
  render(view({ tasks: false }));
  await waitFor(() => expect(client.isFetching()).toBe(0));
  expect(screen.queryByRole('region', { name: 'Agents' })).toBeNull();
  expect(api.agentTree).not.toHaveBeenCalled();
});
