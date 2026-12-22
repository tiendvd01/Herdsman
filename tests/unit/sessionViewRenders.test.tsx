// An agent event changes the transcript, not the composer: SessionView must not render again for each one.
import { act, cleanup, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { afterEach, expect, it, vi } from 'vitest';
import { SessionView } from '@/components/conversation/SessionView';
import { TooltipProvider } from '@/components/ui/tooltip';
import type { Session, Workspace } from '@/lib/types';
import { useSessionStore } from '@/stores/useSessionStore';

const composer = vi.hoisted(() => ({ renders: 0 }));
vi.mock('@/components/composer/Composer', async (original) => ({
  ...await original<typeof import('@/components/composer/Composer')>(),
  Composer: () => {
    composer.renders += 1;
    return null;
  },
}));

afterEach(() => {
  cleanup();
  clearMocks();
  useSessionStore.getState().release('session-1');
});

it('keeps the composer still while a running command prints output', async () => {
  const session: Session = {
    id: 'session-1', workspace_id: 'workspace-a', engine: 'claude', status: 'working', permission_mode: 'ask',
    hc_terminal: null, title: null, model: null, engine_session_id: null, last_seen_seq: 0,
    pinned_tab: true, created_at: 0, updated_at: 0, ended_at: null,
  };
  const ws: Workspace = {
    id: session.workspace_id, project_id: 'project-a', dir_kind: 'worktree', work_dir: '/workspace',
    name: null, branch: null, base_branch: null, archived_at: null, worktree_removed: false, created_at: 0,
  };
  mockIPC((command) => command === 'orchestration_workers' ? [] : null);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TooltipProvider>
        <SessionView session={session} ws={ws} />
      </TooltipProvider>
    </QueryClientProvider>,
  );
  const store = useSessionStore.getState();
  act(() => store.applyEvents(session.id, [
    { type: 'user_message', seq: 1, ts: 1, text: 'Run the tests', source: 'app' },
    { type: 'tool_use', seq: 2, ts: 2, tool_use_id: 'shell-tool', tool: 'Bash', input: { command: 'pnpm test' }, live_shell: true },
  ]));
  await screen.findByRole('region', { name: 'Conversation' });
  await act(async () => {});

  const before = composer.renders;
  for (let seq = 3; seq < 8; seq += 1) {
    act(() => store.applyEvents(session.id, [{ type: 'shell_update', seq, ts: seq, tool_use_id: 'shell-tool', output_delta: `line ${seq}\n` }]));
  }
  expect(useSessionStore.getState().sessions[session.id].lastSeq).toBe(7);
  expect(composer.renders).toBe(before);
});
