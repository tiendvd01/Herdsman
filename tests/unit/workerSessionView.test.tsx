// A coordinator session answers for its workers, and a worker session leads back to its coordinator.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { afterEach, expect, it, vi } from 'vitest';
import { SessionView } from '@/components/conversation/SessionView';
import { TooltipProvider } from '@/components/ui/tooltip';
import type { OrchestrationWorker, Session, Workspace } from '@/lib/types';
import { useSessionStore } from '@/stores/useSessionStore';
import { useUiStore } from '@/stores/useUiStore';

vi.mock('@/components/composer/Composer', async (original) => ({
  ...await original<typeof import('@/components/composer/Composer')>(),
  Composer: () => null,
}));

afterEach(() => {
  cleanup();
  clearMocks();
  useSessionStore.getState().release('parent');
});

const session: Session = {
  id: 'parent', workspace_id: 'workspace-a', engine: 'claude', status: 'idle', permission_mode: 'ask',
  hc_terminal: null, title: 'Fix the import', model: null, engine_session_id: null, last_seen_seq: 0,
  pinned_tab: true, created_at: 0, updated_at: 0, ended_at: null,
};
const ws: Workspace = {
  id: 'workspace-a', project_id: 'project-a', dir_kind: 'worktree', work_dir: '/workspace',
  name: null, branch: null, base_branch: null, archived_at: null, worktree_removed: false, created_at: 0,
};
const worker = (id: string, title: string, pending: OrchestrationWorker['pending']): OrchestrationWorker => ({
  id: `dispatch-${id}`, worker_session_id: id, workspace_id: null, title, spec: title, engine: 'claude', model: null,
  branch: id, state: 'blocked', pending, note: null, result: null, created_at: 1, started_at: 1, finished_at: null,
});

function renderSession(shown: Session, answer: (command: string, args: Record<string, unknown>) => unknown) {
  const calls: [string, unknown][] = [];
  mockIPC((command, args) => {
    calls.push([command, args]);
    return answer(command, args as Record<string, unknown>) ?? null;
  });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TooltipProvider><SessionView session={shown} ws={ws} /></TooltipProvider>
    </QueryClientProvider>,
  );
  return (command: string) => calls.filter(([name]) => name === command).map(([, args]) => args);
}

it('answers each worker that asks at the same time in its own session', async () => {
  // Both sessions number their requests from their own log, so the IDs can be equal.
  const workers = [
    worker('worker-a', 'Fix validation', [{ id: 'perm_4', tool: 'Bash', input: { command: 'pnpm test' }, cwd: '/a', ts: 1 }]),
    worker('worker-b', 'Add checks', [{
      id: 'perm_4', tool: 'UserQuestion', cwd: '/b', ts: 1,
      input: { questions: [{ id: 'q', question: 'Which runner?', options: [{ label: 'Vitest', description: '' }], multiSelect: false, isSecret: false }] },
    }]),
  ];
  const sent = renderSession(session, (command) => command === 'orchestration_workers' ? workers : command === 'orchestration_coordinator' ? null : undefined);

  const approval = within(await screen.findByRole('alertdialog', { name: 'Worker “Fix validation” wants to run a command' }));
  expect(approval.getByText('$ pnpm test')).toBeTruthy();
  fireEvent.click(approval.getByRole('button', { name: 'Allow' }));
  const question = within(screen.getByRole('form', { name: 'Worker “Add checks” is asking for your input' }));
  fireEvent.click(question.getByRole('radio', { name: 'Vitest' }));
  fireEvent.click(question.getByRole('button', { name: 'Send answers' }));

  await waitFor(() => expect(sent('session_permission')).toHaveLength(2));
  expect(sent('session_permission')).toEqual([
    expect.objectContaining({ id: 'worker-a', decision: 'allow' }),
    expect.objectContaining({ id: 'worker-b', decision: 'allow', updatedInput: { answers: { q: ['Vitest'] } } }),
  ]);
  expect(screen.queryByText(/^Worker of/)).toBeNull();
});

async function renderOwnAndWorkerRequests() {
  const workers = [worker('worker-a', 'Fix validation', [{ id: 'perm_4', tool: 'Bash', input: { command: 'pnpm test' }, cwd: '/a', ts: 1 }])];
  renderSession(session, (command) => command === 'orchestration_workers' ? workers : undefined);
  const workerCard = await screen.findByRole('alertdialog', { name: 'Worker “Fix validation” wants to run a command' });
  act(() => {
    useSessionStore.getState().applyEvents('parent', [{
      type: 'permission_request', seq: 1, ts: 1, id: 'perm_1', tool: 'Edit', cwd: '/workspace',
      input: { file_path: 'README.md', old_string: 'before', new_string: 'after' },
    }]);
  });
  return { workerCard, own: screen.getByRole('alertdialog', { name: 'Claude wants to edit a file' }) };
}

it('keeps the session’s own requests in their own area, apart from the workers and their strip', async () => {
  const { workerCard, own } = await renderOwnAndWorkerRequests();
  expect(own.parentElement?.dataset.slot).toBe('session-requests');
  expect(screen.getByRole('region', { name: 'Active workers' }).parentElement).toBe(workerCard.parentElement);
  expect(workerCard.closest('[data-slot="session-requests"]')).toBeNull();
});

it('renders no own request area for a closed session', async () => {
  const { workerCard } = await renderOwnAndWorkerRequests();
  act(() => { useSessionStore.getState().applyEvents('parent', [], { closed: true }); });
  expect(screen.queryByRole('alertdialog', { name: 'Claude wants to edit a file' })).toBeNull();
  expect(document.querySelector('[data-slot="session-requests"]')).toBeNull();
  expect(workerCard.isConnected).toBe(true);
});

it('leads from a worker back to its coordinator in another workspace', async () => {
  const parent = { session, workspace: { ...ws, id: 'workspace-a', project_id: 'project-a' } };
  renderSession({ ...session, id: 'worker-a', workspace_id: 'workspace-b' },
    (command) => command === 'orchestration_coordinator' ? parent : command === 'orchestration_workers' ? [] : undefined);
  expect(await screen.findByText('Worker of “Fix the import”')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Back to coordinator' }));
  await waitFor(() => expect(useUiStore.getState().sessionByWorkspace['workspace-a']).toBe('parent'));
  expect(useUiStore.getState().workspaceId).toBe('workspace-a');
});
