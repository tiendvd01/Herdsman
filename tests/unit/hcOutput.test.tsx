import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { MessageList } from '@/components/conversation/MessageList';
import { TooltipProvider } from '@/components/ui/tooltip';
import { api } from '@/lib/api';
import { usePanelStore } from '@/stores/usePanelStore';
import { useSessionStore } from '@/stores/useSessionStore';

vi.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: ({ count }: { count: number }) => ({
    getTotalSize: () => count * 120,
    containerRef: () => {},
    getVirtualItems: () => Array.from({ length: count }, (_, index) => ({ key: index, index, start: index * 120 })),
    scrollToIndex: () => {},
  }),
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  useSessionStore.getState().release('session');
});

function renderMessages(working = false) {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <TooltipProvider><MessageList sessionId="session" working={working} agentName="Claude" /></TooltipProvider>
    </QueryClientProvider>,
  );
}

it('shows what the terminal of an hc command says in its card, or what the conversation holds when the terminal is gone', async () => {
  const target = vi.spyOn(api, 'hcOutputTarget').mockImplementation(async (_sessionId, toolId) => {
    if (toolId === 'live') return 't7-1';
    throw new Error('Original terminal is gone');
  });
  const read = vi.spyOn(api, 'hcOutputRead').mockResolvedValue({
    terminal: { address: 't7', name: 'backend-test', state: 'finished', exit_code: 3 },
    text: '\x1b[31m<test failure>\x1b[0m',
    complete: false,
  });
  useSessionStore.getState().applyEvents('session', [
    { type: 'tool_use', seq: 1, ts: 1, tool_use_id: 'live', tool: 'Bash', input: { command: 'hc read t7' } },
    { type: 'tool_result', seq: 2, ts: 2, tool_use_id: 'live', is_error: false, content: 'captured hc output' },
    { type: 'tool_use', seq: 3, ts: 3, tool_use_id: 'saved', tool: 'Bash', input: { command: 'hc read t8' } },
    { type: 'tool_result', seq: 4, ts: 4, tool_use_id: 'saved', is_error: false, content: 'saved output' },
    { type: 'tool_use', seq: 5, ts: 5, tool_use_id: 'plain', tool: 'Bash', input: { command: 'echo plain' } },
    { type: 'tool_result', seq: 6, ts: 6, tool_use_id: 'plain', is_error: false, content: 'ordinary output' },
  ]);
  const { container } = renderMessages();
  expect(target).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: /hc read t7/ }));
  expect(await screen.findByText('<test failure>')).toBe(screen.getByLabelText('Terminal output'));
  expect(screen.getByText('Failed (exit 3)')).toBeTruthy();
  expect(screen.getByText('backend-test')).toBeTruthy();
  expect(screen.getByText('Only part of the terminal output is available.')).toBeTruthy();
  expect(screen.queryByText('captured hc output')).toBeNull();
  expect(read).toHaveBeenCalledWith('session', 'live', 't7-1');
  expect(container.querySelector('test')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /hc read t7/ }));
  await waitFor(() => expect(screen.queryByLabelText('Terminal output')).toBeNull());

  fireEvent.click(screen.getByRole('button', { name: /hc read t8/ }));
  expect(screen.getByLabelText('Terminal output').textContent).toBe('saved output');
  fireEvent.click(screen.getByRole('button', { name: /echo plain/ }));
  expect(screen.getByText('ordinary output')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'View in Agents' })).toBeNull();
});

it('shows a subagent that an hc command started below that command', async () => {
  const launch = vi.spyOn(api, 'hcSubagentLaunch').mockResolvedValue({
    address: 't2', name: 'Terminal reviewer', state: 'finished', exit_code: 0,
  });
  useSessionStore.getState().applyEvents('session', [
    { type: 'activity_status', seq: 1, ts: 1, activity_id: 'claude-task:child', agent_id: 'child',
      label: 'Native reviewer', status: 'running' },
    { type: 'tool_use', seq: 2, ts: 2, tool_use_id: 'launch', tool: 'Bash', input: { command: 'hc run --bg claude' } },
  ]);
  renderMessages(true);
  expect(screen.getByRole('button', { name: /Native reviewer In progress/ })).toBeTruthy();
  fireEvent.click(await screen.findByRole('button', { name: 'Terminal reviewer Completed' }));
  expect(usePanelStore.getState().panels).toMatchObject({ session: { active: 'terminal:t2', tabs: [{ kind: 'task', task: { target: 't2', terminal: true, status: 'completed' } }] } });
  expect(launch).toHaveBeenCalledWith('session', 'launch');
});
