import type { Provider, Session } from '@/lib/types';

/** An idle session in the list of project `p1` that runs in the project folder. */
export const testSession = (values: Partial<Session> = {}): Session => ({
  id: 's1', project_id: 'p1', work_dir: '/project', worktree: false, branch: null,
  engine: 'claude', provider_id: values.engine ?? 'claude', hc_terminal: 't1', title: null, status: 'idle', permission_mode: 'ask',
  model: null, reasoning_effort: null, engine_session_id: null, earlier_threads: [], last_seen_seq: 0,
  listed: true, coordinator_id: null, side_of: null, folder_missing: false, completed_at: null,
  created_at: 0, updated_at: 0, ended_at: null,
  ...values,
});

/** By default a second account of Claude, which is violet. */
export const testProvider = (values: Partial<Provider> = {}): Provider => ({
  id: 'personal', engine: 'claude', name: 'Personal', color: 1, enabled: true, removed: false,
  binary: null, home: '/home/.claude-personal', args: [], env: [], usage: true,
  models: { hidden: [], favorites: [], order: [], custom: [] }, compact_idle: true, compact_ahead: true, compact_at: null,
  ...values,
});

const CLAUDE = testProvider({ id: 'claude', name: 'Claude', color: null, home: null });
const CODEX = testProvider({ id: 'codex', engine: 'codex', name: 'Codex', color: null, home: null });

/** A list with the two from the start, and others between them as the backend sorts them. */
export const testProviders = (added: Provider[] = [testProvider()], claude: Partial<Provider> = {}, codex: Partial<Provider> = {}) =>
  [{ ...CLAUDE, ...claude }, ...added, { ...CODEX, ...codex }];
