import type { Session } from '@/lib/types';

/** An idle session in the list of project `p1` that runs in the project folder. */
export const testSession = (values: Partial<Session> = {}): Session => ({
  id: 's1', project_id: 'p1', work_dir: '/project', worktree: false, branch: null, workspace_id: 'w1',
  engine: 'claude', hc_terminal: 't1', title: null, status: 'idle', permission_mode: 'ask',
  model: null, reasoning_effort: null, engine_session_id: null, last_seen_seq: 0,
  listed: true, coordinator_id: null, folder_missing: false, completed_at: null, pinned_tab: true,
  created_at: 0, updated_at: 0, ended_at: null,
  ...values,
});
