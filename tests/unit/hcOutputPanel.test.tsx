import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { MessageList } from '@/components/conversation/MessageList';
import { RightPanel } from '@/components/panels/RightPanel';
import { TooltipProvider } from '@/components/ui/tooltip';
import { api } from '@/lib/api';
import { qk } from '@/lib/queries';
import type { Project } from '@/lib/types';
import { useSessionStore } from '@/stores/useSessionStore';
import { useUiStore } from '@/stores/useUiStore';
import { testSession } from './testSession';

vi.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: ({ count }: { count: number }) => ({
    getTotalSize: () => count * 120,
    getVirtualItems: () => Array.from({ length: count }, (_, index) => ({ key: index, index, start: index * 120 })),
    scrollToIndex: () => {},
  }),
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  useSessionStore.getState().release('session');
  useUiStore.setState({ agentOutput: null, rightOpen: true, rightTab: 'agents', projectId: null, sessionByProject: {} });
});

/** A client that knows the session on view. */
function clientWithSession() {
  const projects = [{ id: 'p1', name: 'Project', path: '/project' } as Project];
  const sessions = [testSession({ id: 'session' })];
  vi.spyOn(api, 'projectList').mockResolvedValue(projects);
  vi.spyOn(api, 'sessionList').mockResolvedValue(sessions);
  vi.spyOn(api, 'worktreeList').mockResolvedValue([]);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(qk.projects, projects);
  client.setQueryData(qk.sessionList, sessions);
  return client;
}

it('moves hc output from the conversation to Agents and retains captured output if the terminal is gone', async () => {
  vi.spyOn(api, 'agentTree').mockResolvedValue(null);
  vi.spyOn(api, 'hcOutputTarget').mockImplementation(async (_sessionId, toolId) => {
    if (toolId === 'live') return 't7-1';
    throw new Error('Original terminal is gone');
  });
  const read = vi.spyOn(api, 'hcOutputRead').mockResolvedValue({
    terminal: { address: 't7', name: 'backend-test', state: 'finished', exit_code: 3 },
    text: '\x1b[31m<test failure>\x1b[0m',
    complete: false,
  });
  useUiStore.setState({ rightOpen: false, rightTab: 'project-files', projectId: 'p1', sessionByProject: { p1: 'session' } });
  useSessionStore.getState().applyEvents('session', [
    { type: 'tool_use', seq: 1, ts: 1, tool_use_id: 'live', tool: 'Bash', input: { command: 'hc read t7' } },
    { type: 'tool_result', seq: 2, ts: 2, tool_use_id: 'live', is_error: false, content: 'captured hc output' },
    { type: 'tool_use', seq: 3, ts: 3, tool_use_id: 'saved', tool: 'Bash', input: { command: 'hc read t8' } },
    { type: 'tool_result', seq: 4, ts: 4, tool_use_id: 'saved', is_error: false, content: 'saved output' },
    { type: 'tool_use', seq: 5, ts: 5, tool_use_id: 'plain', tool: 'Bash', input: { command: 'echo plain' } },
    { type: 'tool_result', seq: 6, ts: 6, tool_use_id: 'plain', is_error: false, content: 'ordinary output' },
  ]);
  const client = clientWithSession();
  const { container } = render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <MessageList sessionId="session" working={false} agentName="Claude" />
        <RightPanel />
      </TooltipProvider>
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: /hc read t7/ }));
  fireEvent.click(screen.getByRole('button', { name: /echo plain/ }));
  expect(screen.queryByText('captured hc output')).toBeNull();
  expect(screen.getByText('ordinary output')).toBeTruthy();
  expect(screen.queryByRole('tabpanel', { name: 'Agents' })).toBeNull();
  const [live, saved] = screen.getAllByRole('button', { name: 'View in Agents' });
  fireEvent.click(live);
  const panel = within(screen.getByRole('tabpanel', { name: 'Agents' }));
  expect(await panel.findByText('<test failure>')).toBe(panel.getByLabelText('Terminal output'));
  expect(panel.getByRole('status').textContent).toContain('Failed (exit 3)');
  expect(panel.getByText('Only part of the terminal output is available.')).toBeTruthy();
  expect(read).toHaveBeenCalledWith('session', 'live', 't7-1');
  expect(container.querySelector('test')).toBeNull();
  fireEvent.click(saved);
  expect(panel.getByLabelText('Terminal output').textContent).toBe('saved output');
  expect(panel.queryByText('<test failure>')).toBeNull();
});

it('shows native and verified hc subagents without a false empty state', async () => {
  vi.spyOn(api, 'agentTree').mockResolvedValue({
    terminal: 't1', title: 'Parent', state: 'live', status: null, kind: null, progress: null, children: [],
  });
  const launch = vi.spyOn(api, 'hcSubagentLaunch').mockResolvedValue({
    address: 't2', name: 'Terminal reviewer', state: 'finished', exit_code: 0,
  });
  vi.spyOn(api, 'terminalRead').mockResolvedValue('Terminal review complete');
  useUiStore.setState({ rightOpen: true, rightTab: 'agents', projectId: 'p1', sessionByProject: { p1: 'session' } });
  useSessionStore.getState().applyEvents('session', [
    { type: 'activity_status', seq: 1, ts: 1, activity_id: 'claude-task:child', agent_id: 'child',
      label: 'Native reviewer', status: 'running' },
    { type: 'tool_use', seq: 2, ts: 2, tool_use_id: 'launch', tool: 'Bash', input: { command: 'hc run --bg claude' } },
  ]);
  const client = clientWithSession();
  render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <MessageList sessionId="session" working agentName="Claude" />
        <RightPanel />
      </TooltipProvider>
    </QueryClientProvider>,
  );
  const panel = within(screen.getByRole('tabpanel', { name: 'Agents' }));
  expect(await panel.findByText('t1')).toBeTruthy();
  expect(panel.getByRole('button', { name: /Native reviewer In progress/ })).toBeTruthy();
  expect(panel.queryByText(/No subagents yet/)).toBeNull();
  const terminal = await screen.findByRole('button', { name: 'Terminal reviewer Completed' });
  fireEvent.click(terminal);
  expect(await screen.findByText('Terminal review complete')).toBeTruthy();
  expect(launch).toHaveBeenCalledWith('session', 'launch');
});
