// The subagents and the commands in the background: the line of the commands, and the tab of each in the side panel.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { BackgroundCommands, TaskView } from '@/components/conversation/SessionTasks';
import { SubagentTrace } from '@/components/panels/SubagentTrace';
import { api } from '@/lib/api';
import type { AgentEvent, Session } from '@/lib/types';
import { usePanelStore } from '@/stores/usePanelStore';
import { useSessionStore } from '@/stores/useSessionStore';
import { resetPanels } from './testPanel';
import { testSession } from './testSession';

vi.mock('@/lib/api', () => ({
  api: { sessionStopTask: vi.fn(), sessionBackgroundTasks: vi.fn(async () => []), agentTree: vi.fn(async () => ({ children: [] })), subagentOutput: vi.fn(async () => ({ text: '' })) },
  errMsg: (error: Error) => error.message,
}));

let client: QueryClient;
let seq: number;

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  seq = 0;
  resetPanels();
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.restoreAllMocks();
  useSessionStore.getState().release('s1');
});

const say = (...events: Record<string, unknown>[]) => act(() => useSessionStore.getState().applyEvents('s1',
  events.map((event) => ({ ts: 0, seq: ++seq, ...event }) as AgentEvent), { synced: true }));
const command = (id: string, text: string, label = text) => [
  { type: 'tool_use', tool_use_id: id, tool: 'Bash', input: { command: text }, live_shell: true },
  { type: 'activity_status', activity_id: `claude-task:${id}:1`, label, status: 'running', background: true, task_tool_use_id: id },
];

/** The line of the commands, the rows of the subagents, and the tab on view. */
function Thread({ session, idle = false }: { session: Session; idle?: boolean }) {
  const items = useSessionStore((s) => s.sessions.s1?.items);
  const panel = usePanelStore((s) => Object.values(s.panels)[0]);
  const tab = panel?.tabs.find(({ id }) => id === panel.active);
  return (
    <>
      <main>
        <BackgroundCommands session={session} view="s1" idle={idle} />
        {items?.map((item) => item.kind === 'activity_status' && item.subagent && <SubagentTrace key={item.key} sessionId="s1" agent={item} />)}
      </main>
      {tab?.kind === 'task' && <aside aria-label="Tab"><TaskView key={tab.task.turnId} session={session} task={tab.task} /></aside>}
    </>
  );
}
const show = (session = testSession(), idle = false) => render(<Thread session={session} idle={idle} />, {
  wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
});
const tab = () => within(screen.getByRole('complementary', { name: 'Tab' }));

it('names each command in the background until it ends, and opens its output in the side panel', async () => {
  say(...command('test', 'cd /project; pnpm test', 'Run the tests'), ...command('dev', 'pnpm dev'));
  show();
  expect(screen.getAllByRole('button').map((button) => button.getAttribute('aria-label'))).toEqual(['Background command pnpm test', 'Background command pnpm dev']);

  fireEvent.click(screen.getByRole('button', { name: 'Background command pnpm test' }));
  expect(tab().getByText('In progress')).toBeTruthy();
  expect(tab().getByLabelText('Shell output').textContent).toContain('Waiting for output');
  say({ type: 'shell_update', tool_use_id: 'test', output: 'started\n' });
  say({ type: 'shell_update', tool_use_id: 'test', output_delta: 'test passed' });
  expect(tab().getByLabelText('Live shell output').textContent).toBe('started\ntest passed');

  vi.mocked(api.sessionStopTask).mockRejectedValueOnce(new Error('Could not stop task')).mockResolvedValueOnce(undefined);
  fireEvent.click(tab().getByRole('button', { name: 'Stop' }));
  expect((await tab().findByRole('alert')).textContent).toBe('Could not stop task');
  fireEvent.click(tab().getByRole('button', { name: 'Stop' }));
  await waitFor(() => expect(tab().getByRole<HTMLButtonElement>('button', { name: 'Stop requested' }).disabled).toBe(true));
  expect(vi.mocked(api.sessionStopTask).mock.calls).toEqual(Array(2).fill(['s1', 'claude-task:test:1', undefined, undefined, undefined]));

  say({ type: 'activity_status', activity_id: 'claude-task:test:1', status: 'stopped' });
  expect(tab().getByText('Stopped')).toBeTruthy();
  expect(tab().queryByRole('button', { name: /Stop/ })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Background command pnpm test' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Background command pnpm dev' })).toBeTruthy();
});

it('has a line of its own for the commands that outlive the turn of Codex, and keeps how one ended', async () => {
  vi.mocked(api.sessionBackgroundTasks).mockResolvedValueOnce([{ id: 'process', item_id: 'shell', label: 'pnpm test' }]);
  say({ type: 'tool_use', tool_use_id: 'shell', tool: 'Bash', input: { command: 'pnpm test' }, live_shell: true });
  show(testSession({ engine: 'codex' }), true);
  fireEvent.click(await screen.findByRole('button', { name: 'Background command pnpm test' }));
  expect(screen.getByRole('main').textContent).toBe('In background pnpm test');
  expect(tab().getByText('In progress')).toBeTruthy();

  act(() => client.setQueryData(['background-tasks', 's1'], []));
  await waitFor(() => expect(screen.getByRole('main').textContent).toBe(''));
  expect(tab().getAllByText('Status unknown').length).toBeGreaterThan(0);
  say({ type: 'shell_update', tool_use_id: 'shell', status: 'failed', output: 'Tests failed' });
  expect(tab().getByText('Tests failed')).toBeTruthy();
  expect(tab().getAllByText('Failed').length).toBeGreaterThan(0);
  expect(tab().queryByRole('button', { name: 'Stop' })).toBeNull();
});

it('stops a Codex subagent only in the turn that the user opened', async () => {
  const turn = (agent_turn_id: string) => ({ type: 'activity_status', activity_id: 'codex-agent:child', agent_id: 'child', label: 'Review', status: 'running', agent_turn_id });
  say(turn('old-turn'));
  show(testSession({ engine: 'codex' }));
  fireEvent.click(screen.getByRole('button', { name: /Review/ }));
  say(turn('new-turn'));
  expect(tab().getByRole<HTMLButtonElement>('button', { name: 'Reopen task to stop' }).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: /Review/ }));
  fireEvent.click(tab().getByRole('button', { name: 'Stop' }));
  await waitFor(() => expect(api.sessionStopTask).toHaveBeenCalledExactlyOnceWith('s1', 'child', undefined, undefined, 'new-turn'));
});

it('shows the conversation of a subagent in the side panel, and its state once the agent is gone', () => {
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return this.hasAttribute('data-index') ? 120 : 800;
  });
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(800);
  const runs = (id: string, label: string) => [
    { type: 'tool_use', tool_use_id: id, tool: 'Agent', input: { prompt: `${label} the tests`, subagent_type: 'Explore', model: 'claude-haiku-5-5' } },
    { type: 'activity_status', activity_id: `claude-task:${id}:1`, agent_id: id, agent_tool_use_id: id, label, status: 'running' },
  ];
  say(...runs('one', 'Check'), ...runs('two', 'Find'),
    { type: 'assistant_message', parent_tool_use_id: 'one', message_id: 'reply', blocks: [{ kind: 'text', text: '**Tests passed**' }] },
    { type: 'delta', seq: null, parent_tool_use_id: 'one', message_id: 'live', text: 'Checking coverage' });
  show();
  fireEvent.click(screen.getByRole('button', { name: 'Check In progress' }));
  expect(tab().getByText(/^Explore · Haiku 5\.5/)).toBeTruthy();
  const conversation = within(tab().getByRole('region', { name: 'Subagent conversation' }));
  expect(conversation.getByText('Check the tests')).toBeTruthy();
  expect(conversation.getByText('Tests passed').tagName).toBe('STRONG');
  expect(conversation.getByText('Checking coverage')).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: 'Find In progress' }));
  expect(tab().getByText('Find the tests')).toBeTruthy();
  expect(usePanelStore.getState().panels).toMatchObject({ s1: { active: 'claude-task:two:1', tabs: [{ kind: 'task' }, { kind: 'task' }] } });

  say({ type: 'activity_status', activity_id: 'claude-task:one:1', status: 'completed' });
  act(() => useSessionStore.setState((s) => { s.sessions.s1.closed = true; }));
  expect(tab().getByText('Status unknown')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Check Completed' }));
  expect(tab().getByText('Completed')).toBeTruthy();
});
