import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { MessageList } from '@/components/conversation/MessageList';
import { SessionTasks } from '@/components/conversation/SessionTasks';
import { api } from '@/lib/api';
import { useUiStore } from '@/stores/useUiStore';
import type { OrchestrationWorker, Session, Workspace } from '@/lib/types';

vi.mock('@/lib/api', () => ({
  api: { orchestrationOpenWorker: vi.fn() },
  errMsg: (error: Error) => error.message,
}));

const first: OrchestrationWorker = {
  id: 'dispatch-a', worker_session_id: 'worker-a', workspace_id: 'workspace-a',
  title: 'Fix validation', spec: 'Validate imported titles.', engine: 'claude',
  branch: 'worker/fix-validation', state: 'running', note: 'Checking empty values.',
  result: null, created_at: 10, started_at: 20, finished_at: null,
};
const second: OrchestrationWorker = {
  ...first, id: 'dispatch-b', worker_session_id: 'worker-b', workspace_id: 'workspace-b',
  title: 'Add regression checks', engine: 'codex', branch: 'worker/regression-checks',
  started_at: 30, note: null,
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('shows a completed worker in the parent chat while the other keeps running, and opens its workspace', async () => {
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(120);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(800);
  const client = new QueryClient();
  const session = { id: 'parent', engine: 'claude' } as Session;
  const view = (workers: OrchestrationWorker[]) => (
    <QueryClientProvider client={client}>
      <div data-slot="chat">
        <MessageList sessionId={session.id} agentName="Claude" working={false} workers={workers} />
        <SessionTasks session={session} workers={workers} />
      </div>
    </QueryClientProvider>
  );
  const { rerender, unmount } = render(view([first, second]));
  fireEvent.click(screen.getByRole('button', { name: '2 workers active' }));
  let roster = screen.getByRole('list', { name: 'Workers' });
  expect(within(roster).getByText('Checking empty values.', { exact: false })).toBeTruthy();
  expect(within(roster).getAllByText('Running')).toHaveLength(2);

  const completed = { ...first, state: 'succeeded' as const, finished_at: 40, result: 'Validation fixed. Three checks pass.' };
  rerender(view([completed, second]));
  expect(screen.getByRole('button', { name: '1 worker active · 1 completed' })).toBeTruthy();
  roster = screen.getByRole('list', { name: 'Workers' });
  expect(within(roster).getByText('Completed')).toBeTruthy();
  expect(within(roster).getByText('Running')).toBeTruthy();
  expect(screen.getAllByText('Validation fixed. Three checks pass.')).toHaveLength(1);

  vi.mocked(api.orchestrationOpenWorker).mockResolvedValue({
    session: { id: 'worker-b', workspace_id: 'workspace-b' } as Session,
    workspace: { id: 'workspace-b', project_id: 'project-b' } as Workspace,
  });
  fireEvent.click(within(roster).getByRole('button', { name: /Add regression checks/ }));
  await waitFor(() => expect(useUiStore.getState().sessionByWorkspace['workspace-b']).toBe('worker-b'));
  expect(api.orchestrationOpenWorker).toHaveBeenCalledWith('parent', 'dispatch-b');

  unmount();
  render(view([completed, { ...second, state: 'disconnected' }]));
  expect(screen.getAllByText('Validation fixed. Three checks pass.')).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: '1 needs attention · 1 completed' }));
  expect(screen.getByText('Disconnected')).toBeTruthy();
});
