import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';
import { SessionTasks } from '@/components/conversation/SessionTasks';
import { api } from '@/lib/api';
import type { Session } from '@/lib/types';
import { useSessionStore, type Item } from '@/stores/useSessionStore';

vi.mock('@/lib/api', () => ({
  api: { sessionStopTask: vi.fn(), sessionBackgroundTasks: vi.fn(async () => []) },
  errMsg: (error: Error) => error.message,
}));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  useSessionStore.getState().release('session-1');
});

it('opens a task sheet, retries a failed stop and updates when the selected task stops', async () => {
  const session = { id: 'session-1', engine: 'claude' } as Session;
  const shell: Extract<Item, { kind: 'activity_status' }> = {
    kind: 'activity_status', key: 'one', activityId: 'claude-task:shell:1', label: 'Run checks',
    status: 'running', detail: 'Waiting for test results', background: true, ts: 0,
  };
  const store = useSessionStore.getState();
  shell.taskToolUseId = 'shell-tool';
  store.applyEvents('session-1', [
    { type: 'tool_use', seq: 1, ts: 0, tool_use_id: 'shell-tool', tool: 'Bash', input: { command: 'pnpm test' }, live_shell: true },
  ]);
  const second = { ...shell, key: 'two', activityId: 'claude-task:other:1', label: 'Collect results' };
  vi.stubGlobal('innerHeight', 900);
  const client = new QueryClient();
  const behind = vi.fn();
  const outside = vi.fn();
  const view = (items: Item[]) => (
    <QueryClientProvider client={client}>
      <div data-slot="chat" ref={(element) => {
        if (element) Object.defineProperty(element, 'clientHeight', { value: 600 });
      }}>
        <button onClick={behind}>Chat action</button>
        <SessionTasks session={session} items={items} />
      </div>
      <button onClick={outside}>Outside chat</button>
    </QueryClientProvider>
  );
  vi.mocked(api.sessionStopTask).mockRejectedValueOnce(new Error('Could not stop task')).mockResolvedValueOnce(undefined);
  const { rerender } = render(view([shell, second]));

  expect(screen.queryByRole('button', { name: /Run checks/ })).toBeNull();
  expect(screen.getByRole('button', { name: '2 background tasks' }).querySelector('svg.animate-spin')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '2 background tasks' }));
  fireEvent.click(screen.getByRole('button', { name: /Run checks/ }));
  const panel = screen.getByRole('dialog', { name: 'Run checks' });
  expect(panel.style.height).toBe('450px');
  expect(panel.closest('[data-slot="chat"]')).toBeTruthy();
  expect(panel.getAttribute('aria-modal')).not.toBe('true');
  const action = screen.getByRole('button', { name: 'Chat action' });
  fireEvent.pointerDown(action);
  fireEvent.click(action);
  expect(behind).toHaveBeenCalledOnce();

  const sheet = within(panel);
  fireEvent.click(sheet.getByRole('button', { name: 'Collapse task sheet' }));
  expect(sheet.queryByRole('button', { name: 'Stop' })).toBeNull();
  fireEvent.click(sheet.getByRole('button', { name: 'Expand task sheet' }));

  const handle = sheet.getByRole('separator', { name: 'Resize task sheet' });
  fireEvent.pointerDown(handle, { button: 0, clientY: 400, pointerId: 1 });
  fireEvent.pointerMove(handle, { clientY: 300, pointerId: 1 });
  fireEvent.pointerUp(handle, { pointerId: 1 });
  expect(panel.style.height).toBe('550px');
  fireEvent.pointerDown(handle, { button: 0, clientY: 300, pointerId: 1 });
  fireEvent.pointerMove(handle, { clientY: 600, pointerId: 1 });
  fireEvent.pointerUp(handle, { pointerId: 1 });
  expect(panel.style.height).toBe('250px');

  fireEvent.keyDown(handle, { key: 'Home' });
  expect(sheet.queryByRole('button', { name: 'Stop' })).toBeNull();
  fireEvent.keyDown(handle, { key: 'End' });
  expect(panel.style.height).toBe('584px');
  fireEvent.doubleClick(handle);
  expect(panel.style.height).toBe('450px');
  expect(sheet.getByLabelText('Shell command').textContent).toBe('pnpm test');
  expect(sheet.getByLabelText('Shell output').textContent).toContain('Waiting for output');
  act(() => store.applyEvents('session-1', [{ type: 'shell_update', seq: 2, ts: 0, tool_use_id: 'shell-tool', output: 'started\n' }]));
  expect(sheet.getByLabelText('Live shell output').textContent).toBe('started\n');
  act(() => store.applyEvents('session-1', [{ type: 'shell_update', seq: 3, ts: 0, tool_use_id: 'shell-tool', output_delta: 'test passed' }]));
  expect(sheet.getByLabelText('Live shell output').textContent).toBe('started\ntest passed');

  fireEvent.click(sheet.getByRole('button', { name: 'Stop' }));
  expect((await sheet.findByRole('alert')).textContent).toBe('Could not stop task');
  fireEvent.click(sheet.getByRole('button', { name: 'Stop' }));
  await waitFor(() => expect((sheet.getByRole('button', { name: 'Stop requested' }) as HTMLButtonElement).disabled).toBe(true));
  expect(vi.mocked(api.sessionStopTask).mock.calls).toEqual([
    ['session-1', 'claude-task:shell:1', undefined, undefined, undefined],
    ['session-1', 'claude-task:shell:1', undefined, undefined, undefined],
  ]);

  fireEvent.keyDown(handle, { key: 'End' });
  fireEvent.pointerDown(action);
  fireEvent.click(action);
  expect(screen.getByRole('dialog', { name: 'Run checks' })).toBeTruthy();

  const outsideButton = screen.getByRole('button', { name: 'Outside chat' });
  act(() => outsideButton.focus());
  expect(screen.getByRole('dialog', { name: 'Run checks' })).toBeTruthy();
  fireEvent.pointerDown(outsideButton, { pointerType: 'mouse', button: 0 });
  fireEvent.click(outsideButton);
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(outside).toHaveBeenCalledOnce();
  expect(document.activeElement).toBe(outsideButton);
  fireEvent.click(screen.getByRole('button', { name: /Run checks/ }));
  const reopened = screen.getByRole('dialog', { name: 'Run checks' });
  expect(reopened.style.height).toBe('450px');
  rerender(view([{ ...shell, status: 'stopped' }, second]));
  expect(within(reopened).getByText('Stopped')).toBeTruthy();
  fireEvent.click(within(reopened).getByRole('button', { name: 'Close' }));
  expect(screen.getByRole('button', { name: '1 background task' })).toBeTruthy();
  expect(screen.getByRole('button', { name: /Collect results/ })).toBeTruthy();
});

it('requires reopening a Codex task when its selected turn changes', async () => {
  const session = { id: 'session-1', engine: 'codex' } as Session;
  const client = new QueryClient();
  const view = (turnId: string) => (
    <QueryClientProvider client={client}>
      <SessionTasks session={session} items={[{
        kind: 'activity_status', key: 'agent', activityId: 'codex-agent:child', label: 'Review',
        status: 'running', subagent: true, codex: true, agentId: 'child', agentTurnId: turnId, ts: 0,
      }]} />
    </QueryClientProvider>
  );
  const stop = vi.mocked(api.sessionStopTask);
  stop.mockClear().mockResolvedValue(undefined);
  const { rerender } = render(view('old-turn'));
  fireEvent.click(screen.getByRole('button', { name: '1 subagent' }));
  fireEvent.click(screen.getByRole('button', { name: /Review/ }));
  rerender(view('new-turn'));
  const stale = screen.getByRole<HTMLButtonElement>('button', { name: 'Reopen task to stop' });
  expect(stale.disabled).toBe(true);
  expect(stop).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  fireEvent.click(screen.getByRole('button', { name: /Review/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
  await waitFor(() => expect(stop).toHaveBeenCalledWith('session-1', 'child', undefined, undefined, 'new-turn'));
});

it('renders the selected Claude subagent with the shared conversation viewport', () => {
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return this.hasAttribute('data-index') ? 120 : 800;
  });
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(800);
  const session = { id: 'session-1', engine: 'claude' } as Session;
  const store = useSessionStore.getState();
  const agent: Item = {
    kind: 'activity_status', key: 'agent', activityId: 'claude-task:child:1', label: 'Review',
    status: 'running', subagent: true, agentToolUseId: 'agent-tool', prompt: 'Check the tests', ts: 0,
  };
  store.applyEvents(session.id, [
    { type: 'assistant_message', seq: 1, ts: 0, parent_tool_use_id: 'agent-tool', message_id: 'reply',
      blocks: [{ kind: 'text', text: '**Tests passed**' }] },
    { type: 'delta', seq: null, ts: 0, parent_tool_use_id: 'agent-tool', message_id: 'live', text: 'Checking coverage' },
  ]);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <SessionTasks session={session} items={[agent]} />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: '1 subagent' }));
  fireEvent.click(screen.getByRole('button', { name: /Review/ }));
  const conversation = within(screen.getByRole('region', { name: 'Subagent conversation' }));
  expect(conversation.getByText('Check the tests')).toBeTruthy();
  expect(conversation.getByText('Tests passed').tagName).toBe('STRONG');
  expect(conversation.getByText('Checking coverage')).toBeTruthy();
});

it('groups subagents and background commands and keeps settled output in the open roster', async () => {
  const session = { id: 'session-1', engine: 'codex' } as Session;
  const client = new QueryClient();
  const command = { id: 'process', item_id: 'shell-tool', label: 'pnpm test' };
  vi.mocked(api.sessionBackgroundTasks).mockResolvedValueOnce([command]);
  const store = useSessionStore.getState();
  store.applyEvents(session.id, [
    { type: 'tool_use', seq: 1, ts: 0, tool_use_id: 'shell-tool', tool: 'Bash', input: { command: command.label }, live_shell: true },
  ]);
  const agent: Item = {
    kind: 'activity_status', key: 'agent', activityId: 'codex-agent:child', label: 'Review',
    status: 'idle', subagent: true, codex: true, agentId: 'child', ts: 0,
  };
  const view = (item: Item) => (
    <QueryClientProvider client={client}>
      <SessionTasks session={session} items={[item, ...useSessionStore.getState().sessions[session.id].items]} />
    </QueryClientProvider>
  );
  const { rerender } = render(view(agent));
  const chip = await screen.findByRole('button', { name: '1 subagent · 1 background task' });
  fireEvent.click(chip);
  expect(within(screen.getByRole('list', { name: 'Subagents' })).getByRole('button', { name: 'Review Idle' })).toBeTruthy();
  const background = within(screen.getByRole('list', { name: 'Background tasks' }));
  expect(background.getByRole('button', { name: 'pnpm test In progress' })).toBeTruthy();

  act(() => client.setQueryData(['background-tasks', session.id], []));
  expect(await background.findByRole('button', { name: 'pnpm test Status unknown' })).toBeTruthy();
  act(() => store.applyEvents(session.id, [
    { type: 'shell_update', seq: 2, ts: 0, tool_use_id: 'shell-tool', status: 'failed', output: 'Tests failed' },
  ]));
  rerender(view({ ...agent, status: 'completed' }));
  expect(screen.getByRole('button', { name: 'Recent tasks' })).toBeTruthy();
  fireEvent.click(background.getByRole('button', { name: 'pnpm test Failed' }));
  const sheet = within(screen.getByRole('dialog', { name: 'pnpm test' }));
  expect(sheet.getByText('Tests failed')).toBeTruthy();
  expect(sheet.queryByRole('button', { name: 'Stop' })).toBeNull();
  fireEvent.click(sheet.getByRole('button', { name: 'Close' }));
  fireEvent.keyDown(background.getByRole('button', { name: 'pnpm test Failed' }), { key: 'Escape' });
  expect(screen.queryByRole('region', { name: 'Session tasks' })).toBeNull();
});
