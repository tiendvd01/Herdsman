// DEV ONLY: open http://localhost:1420/?mock in a browser to preview the UI without Tauri.
// Fakes the backend with @tauri-apps/api/mocks and sample data; never loaded in a build.
import { mockIPC, mockWindows } from '@tauri-apps/api/mocks';
import type { Channel } from '@tauri-apps/api/core';
import { emit } from '@tauri-apps/api/event';
import type { GitIndexStatus, GitRemoteStatus, Note, TerminalRef, TerminalSplit } from './api';
import type { AccountUsageSnapshot, OrchestrationWorker, Place, Project, ProjectAction, ProjectSettings, Provider, ProviderStatus, Session, SessionStatus, UsageRow, UserQuestion, Worktree } from './types';
import { useSessionStore } from '@/stores/useSessionStore';

const now = Date.now();
/** Token rows of the Dashboard for 90 days: three providers, a removed project and one deleted for good. */
const usageRows = (since: number): UsageRow[] => {
  const kinds = [
    { provider_id: 'claude', engine: 'claude', model: 'claude-opus-5-5', scale: 1 },
    { provider_id: 'claude', engine: 'claude', model: 'claude-haiku-5-5', scale: 0.3 },
    { provider_id: 'personal', engine: 'claude', model: 'claude-sonnet-5-5', scale: 0.6 },
    { provider_id: 'codex', engine: 'codex', model: 'codex-preview', scale: 0.5 },
  ];
  const places = [
    { project_id: 'p1', project_name: 'herdsman', project_removed: false },
    { project_id: 'p2', project_name: 'api-server', project_removed: false },
    { project_id: 'p3', project_name: 'docs-site', project_removed: true },
    { project_id: 'p-gone', project_name: null, project_removed: false },
  ];
  const rows: UsageRow[] = [];
  const top = Math.floor(Date.now() / 36e5) * 36e5;
  for (let hour = top, step = 0; hour >= since && step < 90 * 24; hour -= 36e5, step++) {
    if ((step * 7) % 5 > 1) continue;
    const kind = kinds[step % kinds.length];
    const place = places[(step >> 3) % places.length];
    const base = Math.round(((step * 2654435761) % 1000 + 200) * 40 * kind.scale);
    rows.push({ hour, session_id: `usage-${place.project_id}-${step % 9}`, ...place, provider_id: kind.provider_id, engine: kind.engine, model: kind.model,
      input_tokens: Math.round(base * 0.1), cache_read_tokens: Math.round(base * 0.8), cache_write_tokens: Math.round(base * 0.05), output_tokens: Math.round(base * 0.05) });
  }
  return rows;
};
const claudeUsage = (): AccountUsageSnapshot => ({ ts: Date.now(), limits: {
  five_hour: { pct: 83, resets_at: new Date(now + 2 * 3600e3 + 600e3).toISOString() },
  seven_day: { pct: 12, resets_at: new Date(now + 3 * 86400e3).toISOString() },
} });
// names of servers Claude loads by itself that the mock project turned off.
const mockMcpDisabled = new Set(['docs-index']);
const P = { id: 'p1', name: 'herdsman', path: '/Users/dev/herdsman', sort: 1, created_at: now, missing: false };
const P2 = { id: 'p2', name: 'api-server', path: '/Users/dev/api-server', sort: 2, created_at: now, missing: false };
const EXTERNAL_DRAFT = '/Users/dev/Documents/Obsidian Vault/issue 292/solution-v4-draft.md';
const MOCK_SKILLS = [
  { source_id: 'shared', directory: 'release-notes', path: '/Users/dev/Library/herdsman/skills/release-notes', native: false, global: false,
    files: { description: 'Writes the notes of a release from its pull requests.', others: [] } },
  { source_id: 'native:/Users/dev/herdsman/.claude/skills', directory: 'review', path: '/Users/dev/herdsman/.claude/skills/review', native: true, global: false,
    files: { description: 'Reviews a change for bugs, security and tests. Use it before a pull request opens, or when the user asks for a second look at a branch.', others: ['references/checklist.md'] } },
  { source_id: 'native:user', directory: 'commit', path: '/Users/dev/.claude/skills/commit', native: true, global: true,
    files: { description: 'Writes a commit message in the style of the repository.', others: [] } },
];
const MOCK_NOTES = '/Users/dev/.claude/projects/-Users-dev-herdsman/memory';
const mockMemory = new Map([
  ['/Users/dev/.claude/CLAUDE.md', '## Style\n\n- Write short answers.\n\n@memories/use-ripgrep.md\n'],
  ['/Users/dev/.claude/memories/use-ripgrep.md', '## Search with ripgrep\n\nAlways use `rg` instead of `grep`.\n'],
  ['/Users/dev/.codex/AGENTS.md', '# Rules for Codex\n\nAsk before a change of the database.\n'],
  ['/Users/dev/herdsman/AGENTS.md', '# Repository Guidelines\n\nHerdsman is a Tauri desktop app.\n'],
  [`${MOCK_NOTES}/MEMORY.md`, '- [Related tests only](related-tests-only.md) — never the full suite\n- [Squash merge](squash-merge.md) — merge as soon as the pull request is open\n'],
  [`${MOCK_NOTES}/related-tests-only.md`, '---\nname: related-tests-only\ndescription: Run only the tests that belong to the change, never the full suite, because full runs are slow and take a lot of the machine\n---\n\nName the files or filter by test name.\n'],
  [`${MOCK_NOTES}/squash-merge.md`, '---\nname: squash-merge\ndescription: Pull requests are squash-merged as soon as they are open\n---\n\nDo not wait for CI.\n'],
]);
/** The paths of the memory of a project, or of what all projects share. */
const mockMemoryOf = (project?: string) => [...mockMemory.keys()].filter((path) => project
  ? path.startsWith(`${project}/`) || path.startsWith(`/Users/dev/.claude/projects/${project.replaceAll('/', '-')}/`)
  : /^\/Users\/dev\/\.(claude\/(?!projects)|codex)/.test(path));
const SAMPLE_FILES = [
  { name: 'src', path: 'src', directory: true },
  { name: 'README.md', path: 'README.md', directory: false },
  { name: 'session.ts', path: 'src/session.ts', directory: false },
];
const worktree = (name: string): Worktree => ({ path: `/Users/dev/.herdsman-worktrees/herdsman/${name}`, branch: `herdsman/${name}` });
const FIX_LOGIN = worktree('fix-login');
// No session works in the last one.
const WORKTREES: Record<string, Worktree[]> = { p1: [FIX_LOGIN, worktree('dark-mode')] };
const S = (id: string, project: Pick<Project, 'id' | 'path'>, title: string | null, status: SessionStatus, values: Partial<Session> = {}, tree?: Worktree): Session => ({
  id, project_id: project.id, work_dir: tree?.path ?? project.path, worktree: !!tree, branch: tree?.branch ?? null,
  engine: 'claude', provider_id: values.engine ?? 'claude', hc_terminal: `t${id}`, title, status, permission_mode: 'ask', model: 'claude-opus-5-5', reasoning_effort: null,
  engine_session_id: null, earlier_threads: [], last_seen_seq: 0, listed: true, coordinator_id: null, side_of: null, folder_missing: false, completed_at: null,
  created_at: now - 36e5, updated_at: now - 6e4, ended_at: null, ...values,
});
const SESSIONS = [
  // No model set, like a fresh session on the engine default.
  S('s1', P, 'Draw the login flow', 'blocked', { model: null, completed_at: now - 12 * 6e4 }, FIX_LOGIN),
  S('s2', P, 'Write e2e tests', 'working', { permission_mode: 'accept_edits', created_at: now - 40 * 6e4, working_since: now - 154e3, waiting: true }, FIX_LOGIN),
  S('s3', P, 'Split the store', 'idle', { permission_mode: 'bypass', completed_at: now - 17e4 }),
  S('codex-reasoning', P, 'Review store changes', 'idle', { engine: 'codex', model: 'codex-preview', completed_at: now - 3 * 36e5 }),
  S('s6', P, 'Rework the settings page', 'blocked'),
  S('personal-1', P, 'Translate the landing page', 'idle', { provider_id: 'personal', completed_at: now - 4 * 36e5 }),
  S('personal-2', P, 'Fix the export', 'idle', {
    provider_id: 'personal', model: 'claude-sonnet-5-5', completed_at: now - 5 * 36e5,
    earlier_threads: [{ engine: 'claude', provider_id: 'claude', engine_session_id: 'claude-personal-2' }],
  }),
  // Beside s3: one that was answered, and one that waits.
  S('side-1', P, 'Since when does the store have two copies?', 'idle', { side_of: 's3', completed_at: now - 8 * 6e4 }),
  S('side-2', P, 'Try it with one store', 'blocked', { side_of: 's3' }),
  S('s4', P2, 'Rate limit', 'error', { completed_at: now - 26 * 36e5 }),
  // Its result was not looked at yet.
  S('s5', P2, 'Add request IDs', 'idle', { completion_seq: 2, completed_at: now - 5 * 6e4 }),
  // Idle for a while, so its agent went to sleep. A message wakes it with the steps of its start.
  S('sleepy', P, 'Tidy the README', 'done', { asleep: true, engine_session_id: 'c-sleepy', completed_at: now - 9 * 6e4, ended_at: now - 7 * 6e4 }),
  // Settled: below the list, in the Settled group.
  ...['Migrate the config', 'Drop the old API', 'Rename the store'].map((title, index) => S(`settled-${index + 1}`, P, title, 'done', {
    listed: false, engine_session_id: `c-settled-${index}`, completed_at: now - (index + 2) * 864e5, ended_at: now - (index + 2) * 864e5,
  })),
];
const sessionsChanged = (projectId: string) => setTimeout(() => emit('sessions:changed', { project_id: projectId }), 0);

// s3 coordinates two workers: one runs, one waits for approval.
const WORKERS: OrchestrationWorker[] = [
  ['wk1', 'Fix import validation', 'claude', 'claude-haiku-5-5', 'Checking rows with empty values'] as const,
  ['wk2', 'Add regression tests', 'codex', 'codex-preview', 'Wrote 3 tests, about to run them'] as const,
].map(([id, title, engine, model, note], index) => {
  const tree = worktree(id);
  const { path: work_dir, branch } = tree;
  const blocked = index === 1;
  WORKTREES.p1.push(tree);
  SESSIONS.push(S(id, P, title, blocked ? 'blocked' : 'working', { engine, model, coordinator_id: 's3', created_at: now - 26e4 }, tree));
  return {
    id: `dispatch-${id}`, worker_session_id: id, title, spec: `${title}. Run the related tests and report back.`,
    engine, provider_id: engine, model, branch: branch!, state: blocked ? 'blocked' : 'running', note, result: null, created_at: now - 26e4, started_at: now - 25e4 + index * 7e4, finished_at: null,
    pending: blocked ? [{ id: 'perm_9', tool: 'Bash', input: { command: 'pnpm exec vitest run tests/unit/import.test.ts', description: 'Run the new tests' }, cwd: work_dir, ts: now - 1e4 }] : [],
  };
});
// The one that ended before them.
const ENDED = worktree('store-slices');
WORKTREES.p1.push(ENDED);
SESSIONS.push(S('wk0', P, 'Split the store slices', 'idle', { model: 'claude-haiku-5-5', coordinator_id: 's3', completed_at: now - 2e5 }, ENDED));
WORKERS.push({
  id: 'dispatch-wk0', worker_session_id: 'wk0', title: 'Split the store slices', spec: 'Split the store into one file per slice.', engine: 'claude', provider_id: 'claude',
  model: 'claude-haiku-5-5', branch: ENDED.branch!, state: 'succeeded', note: 'Store tests pass', result: 'The store has one file per slice.', created_at: now - 268e3, started_at: now - 266e3, finished_at: now - 2e5, pending: [],
});
const updateWorker = (id: string, change: Partial<OrchestrationWorker>) => {
  const index = WORKERS.findIndex((worker) => worker.id === id || worker.worker_session_id === id);
  if (index < 0) return;
  WORKERS[index] = { ...WORKERS[index], pending: [], ...change };
  void emit('orchestration:changed', {});
};
const sessionOf = (id?: string | null) => SESSIONS.find((session) => session.id === id);

const newProvider = (id: string, engine: Provider['engine'], name: string, values: Partial<Provider> = {}): Provider => ({
  id, engine, name, color: null, enabled: true, removed: false, binary: null, home: null, args: [], env: [], usage: true,
  models: { hidden: [], favorites: [], order: [], custom: [] }, compact_idle: true, compact_ahead: true, compact_at: null, ...values,
});
let providers = [
  newProvider('claude', 'claude', 'Claude'),
  newProvider('personal', 'claude', 'Personal', {
    color: 1, home: '/Users/dev/.claude-personal',
    models: { hidden: ['claude-opus-4-7', 'claude-opus-4-8'], favorites: ['claude-haiku-5-5'], order: [], custom: ['glm-5'] },
  }),
  newProvider('codex', 'codex', 'Codex'),
];
const signedOut = (engine: Provider['engine'], home: string): ProviderStatus => ({
  binary: `/usr/local/bin/${engine}`, managed: false, home, version: engine === 'codex' ? '0.178.0' : '2.1.352', newest: engine === 'codex' ? '0.180.0' : '2.1.352',
  signed_in: false, account: null, plan: null, method: null, problem: null,
});
const signIn = (plan: string, account: string) => ({ signed_in: true, plan, account, method: 'subscription' as const });
const providerStates: Record<string, ProviderStatus> = {
  claude: { ...signedOut('claude', '/Users/dev/.claude'), ...signIn('Team', 'dev@example.com') },
  personal: signedOut('claude', '/Users/dev/.claude-personal'),
  codex: { ...signedOut('codex', '/Users/dev/.codex'), ...signIn('Plus', 'dev@example.com') },
};
const providerOf = (id: string) => {
  const provider = providers.find((provider) => provider.id === id);
  if (!provider) throw { code: 'provider_unknown', message: 'Herdsman does not know this provider.' };
  return provider;
};
/** What the backend checks before it starts an agent. */
const usableProvider = (id: string) => {
  const provider = providerOf(id);
  const refuse = (code: string, message: string) => { throw { code, message }; };
  if (provider.removed) refuse('provider_removed', `${provider.name} was removed. Go on with a model of another provider.`);
  if (!provider.enabled) refuse('provider_off', `${provider.name} is turned off. Turn it on in Settings → Providers.`);
  if (!providerStates[id].signed_in) refuse('provider_signed_out', `${provider.name} is not signed in. Sign in under Settings → Providers.`);
  return provider;
};
const providersChanged = () => void emit('providers:changed', {});
/** A conversation that was held in a terminal with the folder of Personal. */
const invoices = (query: string, projectId?: string) => {
  const { enabled, removed } = providerOf('personal');
  return enabled && !removed && (!projectId || projectId === P.id) && 'collect the invoices'.includes(query.trim().toLowerCase()) ? [{
    claude_session_id: 'cli-invoices', provider_id: 'personal', session_id: sessionOf('cli-invoices')?.id ?? null, cwd: P.path, title: 'Collect the invoices', snippet: '',
    updated_at: now - 3e5, project_id: P.id, project_name: P.name,
  }] : [];
};

const t = (seq: number, e: Record<string, unknown>) => ({ seq, ts: now, ...e });
const LOGIN_PROMPT = 'Draw the OAuth login flow, with a comparison table and a chart of failed logins per day, then update the README.';
const EVENTS = [
  t(1, { type: 'session_started', engine: 'claude', model: 'claude-opus-5-5', cwd: FIX_LOGIN.path, permission_mode: 'ask', resumed: false }),
  t(2, { type: 'user_message', text: LOGIN_PROMPT, source: 'app', agent_turn_id: 'turn-1' }),
  t(3, { type: 'assistant_message', message_id: 'm1', blocks: [{ kind: 'text', text: 'See [the README](README.md), src/session.ts, or [a missing file](docs/moved.md).\n\nExternal draft: `' + EXTERNAL_DRAFT + '`.\n\nHere is the current **OAuth login flow**:\n\n```mermaid\nsequenceDiagram\n  participant U as User\n  participant A as App\n  participant G as Google\n  U->>A: Click "Sign in"\n  A->>G: Redirect /authorize\n  G-->>A: code\n  A->>G: Exchange code for token\n  G-->>A: access_token\n  A-->>U: Home page\n```\n\n| Step | Current | After fix |\n|---|---|---|\n| Token storage | localStorage | httpOnly cookie |\n| Refresh | None | Automatic |\n| PKCE | No | Yes |\n\nExpiry time: $t_{exp} = t_0 + 3600$\n\n```chart\n{"data":{"values":[{"day":"Mon","fails":12},{"day":"Tue","fails":7},{"day":"Wed","fails":15},{"day":"Thu","fails":4},{"day":"Fri","fails":2}]},"mark":{"type":"bar","cornerRadiusEnd":3},"encoding":{"x":{"field":"day","type":"nominal","title":"Day","sort":null},"y":{"field":"fails","type":"quantitative","title":"Failed logins"}},"height":160}\n```' }] }),
  t(4, { type: 'tool_use', tool_use_id: 'u1', tool: 'Bash', input: { command: 'pnpm test auth', description: 'Run auth tests' } }),
  t(5, { type: 'tool_result', tool_use_id: 'u1', is_error: false, content: '✓ auth/login.test.ts (6 tests)\n✓ auth/token.test.ts (4 tests)\n\nTest Files  2 passed' }),
  t(6, { type: 'tool_use', tool_use_id: 'u2', tool: 'Edit', input: { file_path: 'README.md', old_string: '## Sign-in\nTokens are stored in localStorage.', new_string: '## Sign-in\nTokens are stored in an httpOnly cookie.\nAutomatic refresh and PKCE.' } }),
  t(7, { type: 'permission_request', id: 'perm_7', tool_use_id: 'u2', tool: 'Edit', input: { file_path: 'README.md', old_string: '## Sign-in\nTokens are stored in localStorage.', new_string: '## Sign-in\nTokens are stored in an httpOnly cookie.\nAutomatic refresh and PKCE.' }, cwd: FIX_LOGIN.path }),
  t(8, { type: 'status', state: 'blocked', kind: 'permission' }),
  t(9, { type: 'usage_snapshot', context_tokens: { used: 423_000, max: 1_000_000, compacts_at: 967_000 }, limits: null }),
];

const reasoning_efforts = ['low', 'medium', 'high', 'xhigh', 'max'].map((value) => ({ value }));
const MODELS = [
  { value: 'claude-opus-5-5', display_name: 'Opus 5.5', description: 'Most capable for complex work', reasoning_efforts, fast_tier: 'fast' },
  { value: 'claude-sonnet-5-5', display_name: 'Sonnet 5.5', description: 'Best for everyday tasks', reasoning_efforts },
  { value: 'claude-haiku-5-5', display_name: 'Haiku 5.5', description: 'Fastest for quick answers' },
  { value: 'claude-fable-5-2', display_name: 'Fable 5.2', description: 'Most capable for your hardest and longest-running tasks', reasoning_efforts, fast_tier: 'fast' },
  { value: 'claude-fable-5-1', display_name: 'Fable 5.1', description: 'Most capable for your hardest and longest-running tasks' },
  { value: 'claude-sonnet-5', display_name: 'Sonnet 5', description: 'Efficient for routine tasks' },
  { value: 'claude-opus-5', display_name: 'Opus 5', description: 'Best for everyday, complex tasks' },
  { value: 'claude-opus-4-8', display_name: 'Opus 4.8', description: 'Best for everyday, complex tasks' },
  { value: 'claude-opus-4-7', display_name: 'Opus 4.7', description: 'Best for everyday, complex tasks' },
  { value: 'claude-sonnet-4-6', display_name: 'Sonnet 4.6', description: 'Efficient for routine tasks' },
];
const CODEX_MODELS = [
  { value: 'codex-preview', display_name: 'Codex', description: '', reasoning_efforts: reasoning_efforts.slice(0, 3), fast_tier: 'priority' },
];
const COMMANDS = [
  { name: 'compact', description: 'Compact context', argument_hint: '', builtin: true },
  { name: 'init', description: 'Create CLAUDE.md for the project', argument_hint: '', builtin: true },
  { name: 'review', description: 'Review current changes', argument_hint: '', builtin: true },
  { name: 'herdsman-project:delivery', description: 'Open a delivery session for the pending work', argument_hint: '[link]', builtin: false, plugin: 'herdsman-project' },
];
const sessionModel: Record<string, string> = {};
const sessionFast: Record<string, boolean> = {};
// Events appended after the fixed sample (e.g. model_changed), replayed on reopen like a real event log.
const extraEvents: Record<string, Record<string, unknown>[]> = {
  s6: [
    t(1, { type: 'user_message', text: 'Rework the settings page. Ask me before you decide on the layout.', source: 'app' }),
    t(2, { type: 'tool_use', tool_use_id: 'read', tool: 'Read', input: { file_path: 'src/session.ts' } }),
    t(3, { type: 'tool_result', tool_use_id: 'read', is_error: false, content: 'export const session = "Herdsman";' }),
    t(4, { type: 'tool_use', tool_use_id: 'ask', tool: 'AskUserQuestion', input: {} }),
    t(5, { type: 'permission_request', id: 'perm_5', tool: 'UserQuestion', tool_use_id: 'ask', cwd: P.path, input: { questions: [
      { id: 'layout', header: 'Layout', multiSelect: false, isSecret: false,
        question: 'Which layout should the **settings page** get?\nThe list on the left has grown to eleven entries, so `SettingsView.tsx` needs one of these.', options: [
          { label: 'Two columns (Recommended)', description: 'The list stays on the left and scrolls by itself.', preview: '+--------+----------------+\n| Theme  |  Light  [x]    |\n| Fonts  |  Dark   [ ]    |\n+--------+----------------+' },
          { label: 'Tabs', description: 'Shorter pages, one more click.' },
          { label: 'One long page', description: 'Everything can be found with the search of the page.' },
        ] },
      { id: 'parts', header: 'Parts', question: 'Which parts should change now?', multiSelect: true, isSecret: false, options: [
        { label: 'Appearance', description: '' }, { label: 'Shortcuts', description: '' }, { label: 'Accounts', description: 'Needs new icons.' },
      ] },
      { id: 'notes', question: 'Is there anything else to keep in mind?', options: [], multiSelect: false, isSecret: false },
    ] satisfies UserQuestion[] } }),
    t(6, { type: 'status', state: 'blocked', kind: 'question' }),
  ],
  // Codex does not wait for this answer.
  'codex-reasoning': [
    t(1, { type: 'user_message', text: 'Review the store changes.', source: 'app' }),
    t(2, { type: 'assistant_message', message_id: 'asked', blocks: [{ kind: 'text', text: 'Should I also review the tests of the store?\n- Yes\n- No, only the store' }],
      questions: [{ id: '0', question: 'Should I also review the tests of the store?', multiSelect: false, isSecret: false,
        options: [{ label: 'Yes', description: '' }, { label: 'No, only the store', description: '' }] }] satisfies UserQuestion[] }),
    t(3, { type: 'tool_use', tool_use_id: 'c-1', tool: 'Bash', input: { command: 'git diff --stat' } }),
    t(4, { type: 'tool_result', tool_use_id: 'c-1', is_error: false, content: ' src/stores/useUiStore.ts | 12 ++++++------' }),
    t(5, { type: 'assistant_message', message_id: 'reviewed', blocks: [{ kind: 'text', text: 'The changes of the store are fine.' }] }),
    t(6, { type: 'turn_end', interrupted: false, duration_ms: 42000 }),
  ],
  // Its turn is over, while two subagents and two commands go on in the background.
  s2: [
    t(1, { ts: now - 40 * 6e4, type: 'session_started', engine: 'claude', model: 'claude-opus-5-5', cwd: FIX_LOGIN.path, permission_mode: 'accept_edits', resumed: false }),
    t(2, { ts: now - 9 * 6e4, type: 'user_message', text: 'Write e2e tests for the sign-in. Look at how the other flows are tested first.', source: 'app' }),
    t(3, { ts: now - 9 * 6e4, type: 'assistant_message', message_id: 'e1', blocks: [{ kind: 'text', text: 'Three subagents read the code first, one for each part.' }] }),
    ...[['agent-1', 'Map the existing e2e helpers', 'Explore'], ['agent-2', 'Find every sign-in route', 'Explore'], ['agent-3', 'Check the token refresh', 'general-purpose']].flatMap(([id, label, kind], index) => [
      t(4 + index * 2, { ts: now - 8.5 * 6e4, type: 'tool_use', tool_use_id: id, tool: 'Agent', input: { description: label, subagent_type: kind, prompt: `${label}. Read the code, do not change it, and report the files with line numbers.`, model: 'haiku' } }),
      t(5 + index * 2, { ts: now - 8.5 * 6e4, type: 'activity_status', activity_id: `claude-task:${id}:1`, label, status: 'running', background: true, agent_id: id, agent_tool_use_id: id, task_tool_use_id: id, subagent: true }),
    ]),
    t(10, { ts: now - 8.4 * 6e4, type: 'tool_use', tool_use_id: 'a2-1', tool: 'Grep', input: { pattern: 'signIn\\(', path: 'src' }, parent_tool_use_id: 'agent-2' }),
    t(11, { ts: now - 8.3 * 6e4, type: 'tool_result', tool_use_id: 'a2-1', is_error: false, content: 'src/routes/login.ts:14\nsrc/routes/callback.ts:9', parent_tool_use_id: 'agent-2' }),
    t(12, { ts: now - 8.2 * 6e4, type: 'assistant_message', message_id: 'a2-m1', parent_tool_use_id: 'agent-2', blocks: [{ kind: 'text', text: 'Two routes call `signIn` so far:\n\n- `src/routes/login.ts:14` starts the redirect.\n- `src/routes/callback.ts:9` exchanges the code.\n\nNext I check the guards that send a user back to the sign-in.' }] }),
    t(13, { ts: now - 8.1 * 6e4, type: 'tool_use', tool_use_id: 'a2-2', tool: 'Read', input: { file_path: 'src/routes/guard.ts' }, parent_tool_use_id: 'agent-2' }),
    t(14, { ts: now - 6 * 6e4, type: 'activity_status', activity_id: 'claude-task:agent-1:1', status: 'completed', duration_ms: 142_000, detail: 'The helpers are in `tests/e2e/helpers.ts`.' }),
    t(15, { ts: now - 5 * 6e4, type: 'assistant_message', message_id: 'e2', blocks: [{ kind: 'text', text: 'The helpers in `tests/e2e/helpers.ts` cover the browser and the sample user. I start the server and the build, so that the first test can run as soon as the other two report.' }] }),
    ...[['bg-1', 'pnpm dev --port 4173', 'Start the dev server', 'VITE v6.4.1  ready in 412 ms\n\n  ➜  Local:   http://localhost:4173/\n'], ['bg-2', 'pnpm build', 'Build the app', 'vite v6.4.1 building for production...\ntransforming (1204) src/routes/callback.ts\n']].flatMap(([id, command, description, output], index) => [
      t(16 + index * 4, { ts: now - 5 * 6e4, type: 'tool_use', tool_use_id: id, tool: 'Bash', input: { command, description, run_in_background: true }, live_shell: true }),
      t(17 + index * 4, { ts: now - 5 * 6e4, type: 'activity_status', activity_id: `claude-task:${id}:1`, label: description, status: 'running', background: true, task_tool_use_id: id }),
      t(18 + index * 4, { ts: now - 5 * 6e4, type: 'shell_update', tool_use_id: id, status: 'running', background: true, output }),
      t(19 + index * 4, { ts: now - 5 * 6e4, type: 'tool_result', tool_use_id: id, is_error: false, content: `Command running in background with ID: ${id}` }),
    ]),
    t(24, { ts: now - 154e3, type: 'assistant_message', message_id: 'e3', blocks: [{ kind: 'text', text: 'Both run. I go on when the subagents have reported and the build has ended.' }] }),
    t(25, { ts: now - 154e3, type: 'turn_end', interrupted: false, duration_ms: 386_000 }),
    t(26, { ts: now - 154e3, type: 'status', state: 'working', waiting: true, kind: null }),
  ],
  // An earlier worker of s3 has ended and woke it, between the starts of the two in WORKERS.
  s3: [
    t(1, { ts: now - 27e4, type: 'user_message', text: 'Split the store into one file per slice, and fix the import validation on the way.', source: 'app' }),
    t(2, { ts: now - 24e4, type: 'assistant_message', message_id: 'c1', blocks: [{ kind: 'text', text: 'Both parts are independent, so a worker is on each of them. I will continue when one ends.' }] }),
    t(3, { ts: now - 2e5, type: 'user_message', text: '[Herdsman] Worker "Split the store slices" has ended. Read its outcome with worker_list, then continue toward the user\'s goal.', source: 'worker' }),
    t(4, { ts: now - 17e4, type: 'assistant_message', message_id: 'c2', blocks: [{ kind: 'text', text: 'The slices are split on `herdsman/store-slices`, and the store tests pass. A new worker now adds regression tests, while "Fix import validation" is still running.' }] }),
  ],
  'personal-1': [
    t(1, { ts: now - 4 * 36e5, type: 'session_started', engine: 'claude', provider_id: 'personal', model: 'claude-opus-5-5', cwd: P.path, permission_mode: 'ask', resumed: false }),
    t(2, { ts: now - 4 * 36e5, type: 'user_message', text: 'Translate the landing page into French.', source: 'app' }),
    t(3, { ts: now - 4 * 36e5, type: 'assistant_message', message_id: 'p1', blocks: [{ kind: 'text', text: 'The French page is in `src/pages/fr.md`.' }] }),
    // Large, and longer ago than Claude keeps it, so the next message compacts it first.
    t(4, { ts: now - 4 * 36e5, type: 'usage_snapshot', context_tokens: { used: 287_000, max: 1_000_000, compacts_at: 367_000 }, limits: null }),
    t(5, { ts: now - 4 * 36e5, type: 'turn_end', interrupted: false, duration_ms: 95_000 }),
    t(6, { ts: now - 4 * 36e5, type: 'prompt_suggestion', text: 'Add a link to the French page in the header' }),
  ],
  'personal-2': [
    t(1, { ts: now - 6 * 36e5, type: 'session_started', engine: 'claude', provider_id: 'claude', model: 'claude-opus-5-5', cwd: P.path, permission_mode: 'ask', resumed: false }),
    t(2, { ts: now - 6 * 36e5, type: 'user_message', text: 'The export drops the last row. Plan a fix.', source: 'app' }),
    t(3, { ts: now - 6 * 36e5, type: 'assistant_message', message_id: 'x1', blocks: [{ kind: 'text', text: '1. Reproduce it with a test.\n2. Fix the loop in `src/session.ts`.' }] }),
    t(4, { ts: now - 5 * 36e5, type: 'agent_switched', from: 'claude', to: 'claude', from_provider_id: 'claude', to_provider_id: 'personal', model: 'claude-sonnet-5-5', seen_seq: 0 }),
    t(5, { ts: now - 5 * 36e5, type: 'session_started', engine: 'claude', provider_id: 'personal', model: 'claude-sonnet-5-5', cwd: P.path, permission_mode: 'ask', resumed: false }),
    t(6, { ts: now - 5 * 36e5, type: 'user_message', text: 'Do step 1.', source: 'app' }),
    t(7, { ts: now - 5 * 36e5, type: 'assistant_message', message_id: 'x2', blocks: [{ kind: 'text', text: 'The test fails, as expected. Step 2 is next.' }] }),
  ],
  'side-1': [
    t(1, { ts: now - 9 * 6e4, type: 'user_message', text: 'Since when does the store have two copies?', source: 'app' }),
    t(2, { ts: now - 9 * 6e4, type: 'tool_use', tool_use_id: 'side-git', tool: 'Bash', input: { command: 'git log --oneline -3 -- src/session.ts', description: 'Read the history of the store' } }),
    t(3, { ts: now - 9 * 6e4, type: 'tool_result', tool_use_id: 'side-git', is_error: false, content: '4f1c2ab Write the store in parts' }),
    t(4, { ts: now - 8 * 6e4, type: 'assistant_message', message_id: 'side-1', blocks: [{ kind: 'text', text: 'Since commit `4f1c2ab`, which writes the store in parts. Before that, `src/session.ts` had one copy.' }] }),
    t(5, { ts: now - 8 * 6e4, type: 'turn_end', interrupted: false, duration_ms: 6100 }),
  ],
  'side-2': [
    t(1, { ts: now - 3 * 6e4, type: 'user_message', text: 'Try it with one store', source: 'app' }),
    t(2, { ts: now - 2 * 6e4, type: 'permission_request', id: 'perm_side', tool: 'Bash', input: { command: 'pnpm exec vitest run tests/unit/store.test.ts', description: 'Run the tests of the store' }, cwd: P.path, reason: 'Permission rule Bash(pnpm exec vitest *) requires confirmation for this command.' }),
    t(3, { ts: now - 2 * 6e4, type: 'status', state: 'blocked', kind: 'permission' }),
  ],
  s5: [
    t(1, { ts: now - 6 * 6e4, type: 'user_message', text: 'Give every request an ID and add it to the logs.', source: 'app' }),
    t(2, { ts: now - 5 * 6e4, type: 'assistant_message', message_id: 'r1', blocks: [{ kind: 'text', text: 'Every request now has an ID, and the log lines name it.' }] }),
  ],
};
let mockSeq = 1000;
const DAY = 864e5;
const mockNote = (id: string, added: number, due: number, question: string, answer: string, reviews = false): Note => ({
  id, question, answer, createdAt: now - added * DAY, dueAt: now + due * DAY,
  ...(reviews ? { stability: 6, difficulty: 4, reviewedAt: now - 6 * DAY } : { stability: null, difficulty: null, reviewedAt: null }),
});
let mockNotes = [
  mockNote('note1', 0, 1, 'In Tauri, why does a slow command without `async` freeze the window?', 'It runs on the **main thread**, which also draws the window.\n\nAn `async` command runs on the thread pool of tokio. Work that blocks, such as reading thousands of files, still belongs in `spawn_blocking`.'),
  mockNote('note2', 1, -0.4, 'In SQLite, which column can `ON CONFLICT (col)` name?', 'One that is the `PRIMARY KEY` or has a `UNIQUE` index.\n\nSQLite checks this when it *prepares* the statement, so it also fails on an empty table:\n\n```sql\nCREATE UNIQUE INDEX notes_day ON notes (note_date);\nINSERT INTO notes (note_date, body) VALUES (?1, ?2)\nON CONFLICT (note_date) DO UPDATE SET body = excluded.body;\n```'),
  mockNote('note3', 6, -0.3, 'In Rust, what does `move` change about a closure?', 'The closure takes **ownership** of the variables that it uses, instead of borrowing them.\n\nIt needs that when it outlives the scope, as with `thread::spawn`.', true),
  mockNote('note4', 6, -0.2, 'In React Query, why does a refetch with equal data not render the component again?', 'It keeps the **old object** when the new data is equal (structural sharing).', true),
  mockNote('note5', 6, 5, 'In Git, what does `git rebase --onto main develop feature` move?', 'The commits of `feature` that are not in `develop`. They end up on `main`.', true),
  mockNote('note6', 20, 41, 'What does an `RwLock` allow that a mutex does not?', '**Several readers** at the same time.', true),
];

export function installDevMock() {
  // For a picture in a see-through window.
  if (location.search.includes('mock=clear')) document.documentElement.dataset.window = 'clear';
  let projects: (Project & { removed?: boolean })[] = [{ ...P }, { ...P2 }, { ...P, id: 'p3', name: 'docs-site', path: '/Users/dev/docs-site', sort: 3, removed: true }];
  const fileContents = new Map(MOCK_SKILLS.flatMap(({ path, directory, files }) => [
    [`${path}/SKILL.md`, `---\nname: ${directory}\ndescription: ${files.description}\n---\n\n# ${directory}\n\nRead the changed files first.\n`],
    ...files.others.map((name) => [`${path}/${name}`, `# ${name}\n`]),
  ] as [string, string][]));
  fileContents.set(EXTERNAL_DRAFT, '# External draft\n');
  const actions: Record<string, ProjectAction[]> = { p1: [
    { id: 'setup', name: 'Worktree setup', command: 'cp "$HERDSMAN_PROJECT_ROOT/.env" .env\npnpm install', on_worktree_create: true },
    { id: 'dev', name: 'Dev server', command: 'pnpm dev', on_worktree_create: false },
    { id: 'test', name: 'Tests', command: 'pnpm test', on_worktree_create: false },
  ] };
  const terminals: Record<string, TerminalRef[]> = {};
  const viewers = new Map<string, Channel<ArrayBuffer>>();
  const projectSettings: Record<string, ProjectSettings> = {};
  const settingsOf = (id: string) => ({
    ...(projectSettings[id] ?? { new_worktree: false, branch_instructions: null, delete_on_close: false, delete_merged: false, delete_after_days: null }),
    default_branch_instructions: 'Name the branch after the work that the message asks for.\n- Start with a type and a slash: feat, fix, refactor, docs, test or chore.\n- Then use two to five short English words in lowercase, joined with hyphens. Translate a message in another language.\n- When the message names an issue number, put it first after the slash.\nExamples: feat/add-search, fix/42-login-error, docs/setup-guide',
  });
  const cancelled = new Set<string>();
  const projectBranches = new Map<string, string>();
  const pushed = new Set<string>();
  const sampleFile = (path: string) => path === 'README.md' ? '# Herdsman\n\nSessions with coding agents.\n' : 'export const session = "Herdsman";\n';
  const say = (session: Session, state: SessionStatus, event: Record<string, unknown>) => {
    const ev = { seq: ++mockSeq, ts: Date.now(), ...event };
    (extraEvents[session.id] ??= []).push(ev);
    if (session.status !== state) session.working_since = state === 'working' ? ev.ts : null;
    session.status = state;
    if (state === 'idle') Object.assign(session, { completed_at: ev.ts, completion_seq: ev.seq });
    void emit('session:events', { session_id: session.id, events: [ev, { seq: ++mockSeq, ts: ev.ts, type: 'status', state, kind: null }] });
    void emit('status:changed', { session_id: session.id, project_id: session.project_id, state, completion_seq: session.completion_seq });
  };
  const reply = (session: Session) => setTimeout(() => say(session, 'idle', {
    type: 'assistant_message', message_id: `reply-${mockSeq}`, blocks: [{ kind: 'text', text: 'This is a sample answer.' }],
  }), 2500);
  const endRequest = (id: string, requestId: string, decision: string, answers?: Record<string, string[]>) => {
    const request = useSessionStore.getState().sessions[id]?.pending.find((pending) => pending.id === requestId);
    if (!request) return;
    say(sessionOf(id)!, 'working', { type: 'permission_resolved', id: requestId, decision, by: 'user', tool_use_id: request.tool_use_id,
      ...(request.tool === 'UserQuestion' && { questions: (request.input.questions as UserQuestion[])
        .map(({ id, question }) => ({ question, ...(answers && { answers: answers[id] }) })) }) });
  };
  // The folder that a command names: that of the session, else that of the project.
  const folderOf = ({ projectId, sessionId }: Record<string, string>) => sessionOf(sessionId)?.work_dir ?? projects.find(({ id }) => id === projectId)!.path;
  mockWindows('main');
  mockIPC(
    (cmd, args) => {
      const a = (args ?? {}) as Record<string, string>;
      switch (cmd) {
        case 'usage_report':
          return usageRows(Number(a.since));
        case 'account_usage':
          return a.provider === 'claude' ? claudeUsage() : null;
        case 'provider_list':
          return structuredClone(providers);
        case 'provider_add': {
          const { engine, name, color, home } = args as Pick<Provider, 'engine' | 'name' | 'color' | 'home'>;
          if (providers.some((other) => !other.removed && other.name.toLowerCase() === name.trim().toLowerCase())) {
            throw { code: 'invalid_provider', message: `Another provider has the name ${name.trim()}.` };
          }
          const owner = home && providers.find((other) => other.engine === engine && other.home === home);
          if (owner && !owner.removed) throw { code: 'invalid_provider', message: `This folder belongs to ${owner.name}.` };
          const added = owner ? Object.assign(owner, { name: name.trim(), color, removed: false, enabled: true })
            : newProvider(crypto.randomUUID(), engine, name.trim(), { color, home });
          if (!owner) providers = [...providers, added].sort((x, y) => x.engine.localeCompare(y.engine));
          providerStates[added.id] ??= home ? signedOut(engine, home) : { ...providerStates[engine] };
          providersChanged();
          return structuredClone(added);
        }
        case 'provider_change': {
          const { change } = args as { change: Partial<Provider> };
          const provider = Object.assign(providerOf(a.id), change);
          provider.env = provider.env.map((entry) => entry.secret ? { ...entry, value: null } : entry);
          providersChanged();
          return structuredClone(provider);
        }
        case 'provider_remove': {
          const provider = providerOf(a.id);
          const { id, engine, name, color, home } = provider;
          // Only the name, the color and the folder stay.
          Object.assign(provider, newProvider(id, engine, name, { color, home, removed: true, enabled: false }));
          providersChanged();
          return null;
        }
        case 'provider_status':
          return new Promise((resolve) => setTimeout(() => resolve({ ...providerStates[a.id] }), a.id === 'codex' ? 1500 : 400));
        case 'provider_sign_in':
          // As if the user finished in the browser some seconds later.
          setTimeout(() => Object.assign(providerStates[a.id], signIn('Max', `${providerOf(a.id).name.toLowerCase()}@example.com`)), 6000);
          return { address: `m${++mockSeq}`, state: 'live' };
        case 'provider_update':
          return new Promise((resolve) => setTimeout(() => {
            const state = providerStates[a.id];
            state.version = state.newest;
            resolve(`Updated to ${state.version}.`);
          }, 2000));
        case 'font_families':
          return ['Andale Mono', 'Arial', 'Avenir Next', 'Courier New', 'DejaVu Sans Mono', 'Georgia', 'Helvetica Neue', 'Inter', 'JetBrains Mono', 'Menlo', 'Monaco', 'SF Mono', 'SF Pro', 'Times New Roman', 'Verdana'];
        case 'theme_files':
          return [];
        case 'app_info':
          return { hc_connected: true, hc_version: 'hc 0.1.21', hc_path: '/usr/local/bin/hc', node_path: '/usr/local/bin/node', data_dir: '~' };
        case 'binary_integrations':
          return [
            { name: 'hc', path: '/usr/local/bin/hc', status: 'connected', version: 'hc 0.1.21' },
            { name: 'Node.js', path: '/usr/local/bin/node', status: 'detected', version: null },
            { name: 'Git', path: '/usr/bin/git', status: 'detected', version: null },
            { name: 'TypeScript language server', path: null, status: 'missing', version: null },
            { name: 'GitHub CLI', path: '/usr/local/bin/gh', status: 'detected', version: null },
            { name: 'CodeGraph', path: null, status: 'missing', version: null },
          ];
        case 'project_list':
          return projects.filter((project) => a.includeClosed || Boolean(a.removed) === Boolean(project.removed)).map((project) => ({ ...project, closed: Boolean(project.removed) }));
        case 'project_add': {
          const existing = projects.find((project) => project.path === a.path);
          if (existing && !existing.removed) throw new Error('This folder is already a project');
          if (existing) {
            existing.removed = false;
            return { ...existing };
          }
          const project = {
            id: crypto.randomUUID(), name: a.path.split('/').filter(Boolean).pop() ?? a.path,
            path: a.path, sort: projects.length + 1, created_at: Date.now(), missing: false,
          };
          projects.push(project);
          return { ...project };
        }
        case 'project_restore': {
          const project = projects.find((project) => project.id === a.id);
          if (!project) throw new Error('Project not found');
          project.removed = false;
          return { ...project };
        }
        case 'project_delete': {
          if (!a.confirm) throw new Error('Confirmation required');
          if (a.permanent) projects = projects.filter((project) => project.id !== a.id);
          else {
            const project = projects.find((project) => project.id === a.id);
            if (project) project.removed = true;
            for (const session of SESSIONS) if (session.project_id === a.id) session.status = 'done';
          }
          return null;
        }
        case 'project_icon':
          return a.projectId === 'p1' ? fetch('/src/assets/herdsman-mark.svg').then((file) => file.arrayBuffer()) : new ArrayBuffer(0);
        case 'notes_list':
          return [...mockNotes].sort((x, y) => y.createdAt - x.createdAt);
        case 'note_save':
          mockNotes = mockNotes.map((note) => note.id === (args as { note: Note }).note.id ? (args as { note: Note }).note : note);
          return null;
        case 'note_remove':
          mockNotes = mockNotes.filter((n) => n.id !== a.id);
          return null;
        case 'note_write': {
          const note = { ...mockNote(`note${mockSeq++}`, 0, 0, 'What is a sample question?', 'A sample answer.'), createdAt: Date.now(), dueAt: Number(a.dueAt) };
          mockNotes = [note, ...mockNotes];
          return new Promise((resolve) => setTimeout(() => resolve([note]), 1500));
        }
        case 'github_accounts':
          return [{ login: 'personal-account', repositories: ['dev/herdsman'] }, { login: 'work-account', repositories: ['acme/api-server'] }];
        case 'project_skill_catalog':
          return { sources: [{ id: 'shared', path: '/Users/dev/Library/herdsman/skills', available: true }], enabled: [], skills: MOCK_SKILLS.map((skill) => ({
            ...skill, enabled: false, reason: null, name: skill.directory,
            description: /^description: (.*)$/m.exec(fileContents.get(`${skill.path}/SKILL.md`)!)?.[1] ?? '',
          })) };
        case 'skill_files':
          return [...fileContents.keys()].filter((path) => path.startsWith(`${a.path}/`))
            .map((path) => ({ name: path.slice(path.lastIndexOf('/') + 1), path: path.slice(a.path.length + 1), directory: false }));
        case 'skill_file_read':
          return { text: fileContents.get(a.path), writable: true };
        case 'skill_file_save':
          fileContents.set(a.path, a.text);
          return null;
        case 'memory_list':
          return mockMemoryOf(projects.find(({ id }) => id === a.projectId)?.path).map((path) => {
            const name = path.slice(path.lastIndexOf('/') + 1);
            const text = mockMemory.get(path)!;
            return { path, name, auto: path.includes('/projects/'), description: name === 'MEMORY.md' ? 'The list that Claude reads at the start of a thread.'
              : /^description: (.*)$/m.exec(text)?.[1] ?? /[^#\s].*/.exec(text)?.[0] ?? '' };
          });
        case 'memory_read':
          return { text: mockMemory.get(a.path), writable: true };
        case 'memory_save':
          mockMemory.set(a.path, a.text);
          return null;
        case 'memory_delete':
          mockMemory.delete(a.path);
          return null;
        case 'memory_add': {
          const project = projects.find(({ id }) => id === a.projectId)?.path;
          const folder = project ? `/Users/dev/.claude/projects/${project.replaceAll('/', '-')}/memory` : '/Users/dev/.claude/memories';
          const path = `${folder}/${a.title.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean).join('-')}.md`;
          mockMemory.set(path, `## ${a.title}\n\n${a.text}\n`);
          return path;
        }
        case 'project_skill_change':
          throw new Error('Managing skill sources requires the desktop app.');
        case 'mcp_catalog':
          return {
            servers: [
              { id: 'mcp1', name: 'github-tools', transport: 'stdio', command: 'npx', args: ['-y', '@acme/github-mcp'], url: null, env: [{ key: 'GITHUB_TOKEN', set: true }], headers: [], enabled: true, conflict: null },
              { id: 'mcp2', name: 'docs-search', transport: 'http', command: null, args: [], url: 'https://docs.example.com/mcp', env: [], headers: [{ key: 'Authorization', set: true }], enabled: false, conflict: null },
              { id: 'mcp3', name: 'sora-pms', transport: 'stdio', command: 'node', args: ['server.js'], url: null, env: [], headers: [], enabled: false, conflict: 'Claude already loads a server with this name' },
            ],
            native: [
              { name: 'sora-pms', transport: 'stdio', scope: 'user', source: '~/.claude.json' },
              { name: 'codegraph', transport: 'stdio', scope: 'project', source: '/Users/dev/herdsman/.mcp.json', target: 'codegraph serve --mcp' },
              { name: 'codegraph', transport: 'stdio', scope: 'user', source: '~/.claude.json' },
              { name: 'docs-index', transport: 'http', scope: 'local', source: '~/.claude.json' },
            ].map((server) => ({ ...server, enabled: !mockMcpDisabled.has(server.name) })),
          };
        case 'mcp_tools':
          if ((a.server as unknown as { name: string }).name === 'docs-index') throw new Error('This server needs a sign-in that only the agent has.');
          return [
            { name: 'search', description: 'Search the pages by their words. The best match comes first.', inputSchema: {
              type: 'object', required: ['query'], properties: {
                query: { type: 'string', maxLength: 200, description: 'Two to four words.' },
                sort: { enum: ['rank', 'newest'] },
                filters: { type: 'array', items: { type: 'object', required: ['field'], properties: { field: { type: 'string' }, value: { type: ['string', 'null'] } } } },
              },
            } },
            { name: 'list_projects', description: 'List the projects.', inputSchema: { type: 'object' } },
          ];
        case 'mcp_native_toggle':
          if (a.enabled) mockMcpDisabled.delete(String(a.name));
          else mockMcpDisabled.add(String(a.name));
          return null;
        case 'mcp_server_remove':
          return { affected_projects: ['herdsman'] };
        case 'mcp_server_save':
        case 'mcp_project_toggle':
          throw new Error('Managing MCP servers requires the desktop app.');
        // There is no dialog for a file here, so a picture can only be reset.
        case 'project_picture_set':
        case 'project_color_set': {
          const project = projects.find((x) => x.id === a.projectId)!;
          project.color = Number(a.color) || null;
          return { ...project };
        }
        case 'project_rename': {
          const pr = projects.find((x) => x.id === a.id);
          if (pr) pr.name = a.name;
          return pr ? { ...pr } : null;
        }
        case 'project_settings_get':
          return settingsOf(a.projectId);
        case 'project_settings_set': {
          const { settings } = args as { settings: ProjectSettings };
          projectSettings[a.projectId] = { ...settings, branch_instructions: settings.branch_instructions?.trim() || null };
          return settingsOf(a.projectId);
        }
        case 'project_action_list':
          return [...actions[a.projectId] ?? []];
        case 'project_action_save': {
          const { action } = args as { action: Omit<ProjectAction, 'id'> & { id?: string } };
          const saved = { ...action, id: action.id ?? crypto.randomUUID() };
          const list = actions[a.projectId] ??= [];
          const index = list.findIndex(({ id }) => id === saved.id);
          list.splice(index < 0 ? list.length : index, 1, saved);
          return saved;
        }
        case 'project_action_delete':
          actions[a.projectId] = actions[a.projectId].filter(({ id }) => id !== a.id);
          return null;
        case 'folder_command_run': {
          const id = `m${++mockSeq}`;
          const terminal = { address: id, state: 'live', labels: { 'herdsman.action': id, 'herdsman.action_name': a.command.split('\n')[0] } };
          (terminals[folderOf(a)] ??= []).push(terminal);
          return terminal;
        }
        case 'project_action_run': {
          const folder = folderOf(a);
          const list = terminals[folder] ??= [];
          const running = list.find(({ labels }) => labels?.['herdsman.action'] === a.id && !labels['herdsman.exit']);
          if (running) return running;
          const { name } = actions[a.projectId].find(({ id }) => id === a.id)!;
          const terminal = { address: `m${++mockSeq}`, state: 'live', labels: { 'herdsman.action': a.id, 'herdsman.action_name': name } as Record<string, string> };
          list.push(terminal);
          // The tests fail, the other commands keep running.
          if (a.id === 'test') setTimeout(() => {
            terminals[folder] = terminals[folder].map((other) => other.address === terminal.address ? { ...other, labels: { ...other.labels, 'herdsman.exit': '1' } } : other);
            void emit('terminals:changed', { folder });
          }, 1500);
          return terminal;
        }
        case 'session_list':
        case 'side_chat_list':
          return SESSIONS.filter((session) => session.listed && !session.side_of === (cmd === 'session_list'));
        case 'side_chat_open':
          return new Promise((resolve) => setTimeout(() => {
            const { project_id, title: _, ...parent } = sessionOf(a.id)!;
            const chat = S(crypto.randomUUID(), { id: project_id, path: parent.work_dir }, null, 'done', {
              ...parent, id: crypto.randomUUID(), side_of: a.id, status: 'done', asleep: true, completed_at: null, created_at: Date.now(), updated_at: Date.now(),
            });
            SESSIONS.push(chat);
            sessionsChanged(project_id);
            resolve({ ...chat });
          }, 700));
        case 'worktree_list':
          return WORKTREES[a.projectId] ?? [];
        case 'session_create':
          return (async () => {
            const { engine } = usableProvider(a.provider);
            const project = projects.find(({ id }) => id === a.projectId)!;
            const { place } = args as { place: Place };
            const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
            const tell = (step: string, state: string, detail = '') => a.startId && emit('session:starting', { id: a.startId, step, state, detail });
            const trees = WORKTREES[project.id] ??= [];
            let tree = place.kind === 'worktree' ? trees.find(({ path }) => path === place.path) : undefined;
            if (place.kind !== 'project' && !tree) {
              const named = place.kind === 'named_branch';
              const branch = named ? `feat/${place.words.toLowerCase().split(' ').slice(0, 3).join('-') || 'thread'}` : 'branch' in place ? place.branch : '';
              if (named) void tell('name', 'running');
              if (place.kind !== 'branch') void tell('fetch', 'running', 'origin/main');
              await wait(1500);
              if (cancelled.delete(a.startId)) throw { code: 'cancelled', message: 'The start was cancelled.' };
              if (named) void tell('name', 'done', branch);
              if (place.kind !== 'branch') void tell('fetch', 'done', 'origin/main');
              void tell('worktree', 'running', branch);
              await wait(700);
              if (cancelled.delete(a.startId)) throw { code: 'cancelled', message: 'The start was cancelled.' };
              void tell('worktree', 'done', branch);
              tree = { ...worktree(branch.split('/').pop()!), branch };
              trees.push(tree);
              const folder = tree.path;
              terminals[folder] = (actions[project.id] ?? []).filter((action) => action.on_worktree_create).map(({ id, name }) => ({
                address: `m${++mockSeq}`, state: 'live', labels: { 'herdsman.action': id, 'herdsman.action_name': name, 'herdsman.setup': '1' },
              }));
            }
            void tell('agent', 'running');
            await wait(800);
            const session = S(crypto.randomUUID(), project, a.title ?? null, 'idle', {
              engine, provider_id: a.provider, model: null, permission_mode: (a.permissionMode ?? 'ask') as Session['permission_mode'], created_at: Date.now(),
            }, tree);
            SESSIONS.push(session);
            sessionsChanged(project.id);
            return { ...session };
          })();
        case 'session_restores_worktree':
          return SESSIONS.find(({ id }) => id === a.id)!.branch;
        case 'session_create_cancel':
          cancelled.add(a.startId);
          return true;
        case 'session_rename': {
          const session = SESSIONS.find(({ id }) => id === a.id)!;
          session.title = a.title;
          sessionsChanged(session.project_id);
          return null;
        }
        case 'session_close': {
          const session = SESSIONS.find(({ id }) => id === a.id)!;
          const { options } = args as { options?: { delete_worktree?: boolean; delete_session?: boolean } };
          for (const ended of [session, ...SESSIONS.filter(({ side_of }) => side_of === a.id)]) Object.assign(ended, { listed: false, status: 'done' });
          if (options?.delete_session) SESSIONS.splice(0, SESSIONS.length, ...SESSIONS.filter(({ id, side_of }) => id !== a.id && side_of !== a.id));
          if (options?.delete_worktree) {
            WORKTREES[session.project_id] = WORKTREES[session.project_id].filter(({ path }) => path !== session.work_dir);
            session.folder_missing = true;
          }
          if (options?.delete_session) updateWorker(a.id, { worker_session_id: null });
          sessionsChanged(session.project_id);
          return null;
        }
        case 'worktree_dirty_files':
          return ['README.md'];
        case 'worker_branch_end':
          return { head: '4f1c2ab', commits: ['Move the panels to a slice', 'Move the sessions to a slice'] };
        case 'session_checkout_peers': {
          // The mock has no Git, so only sessions in the same folder share its checkout.
          return SESSIONS.filter((session) => session.listed && session.work_dir === folderOf(a)).map(({ id }) => id);
        }
        case 'model_catalog':
          return providerOf(a.provider).engine === 'codex'
            ? { models: CODEX_MODELS, current: null, default_model: 'codex-preview', commands: [{ name: 'shadcn', description: 'Manage components', argument_hint: '', builtin: false }] }
            : { models: MODELS, current: null, default_model: 'claude-opus-5-5', commands: COMMANDS };
        case 'folder_terminal_list':
          return [...terminals[folderOf(a)] ?? []];
        case 'folder_terminal_stop': {
          const folder = folderOf(a);
          terminals[folder] = terminals[folder].filter(({ address }) => address !== a.address);
          return null;
        }
        case 'folder_terminal_create': {
          const { split } = args as { split?: TerminalSplit };
          const terminal = { address: `m${++mockSeq}`, state: 'live', labels: split && { 'herdsman.tab': split.tab, 'herdsman.stacked': split.stacked ? '1' : '0' } } as TerminalRef;
          (terminals[folderOf(a)] ??= []).push(terminal);
          return new Promise((resolve) => setTimeout(() => resolve(terminal), 100));
        }
        // The mock has no shell, so a terminal only shows what the user types.
        case 'folder_terminal_attach': {
          const { output } = args as { output: Channel<ArrayBuffer> };
          viewers.set(a.id, output);
          output.onmessage(new TextEncoder().encode(`${folderOf(a)} $ `).buffer);
          return null;
        }
        case 'folder_terminal_input':
          viewers.get(a.id)?.onmessage(Uint8Array.from((args as { data: number[] }).data).buffer);
          return null;
        case 'session_prompt_queue': {
          const { action } = args as { action: { kind: string; message_id: string; text: string } };
          const session = SESSIONS.find(({ id }) => id === a.id)!;
          // The agent takes a steered message at the end of its current step.
          if (action.kind === 'steer') return new Promise((resolve, reject) => setTimeout(() => {
            if (cancelled.delete(action.message_id)) return reject({ code: 'steer_cancelled', message: 'The message was taken back.' });
            say(session, 'working', { type: 'user_message', text: action.text, source: 'steer', submission_id: action.message_id });
            reply(session);
            resolve(null);
          }, 1500));
          if (action.kind === 'cancel') cancelled.add(action.message_id);
          if (action.kind !== 'enqueue') return null;
          session.title ??= action.text.trim().slice(0, 80) || 'Attachment';
          session.listed = true;
          setTimeout(() => say(session, 'working', { type: 'user_message', text: action.text, source: 'app', submission_id: action.message_id, agent_turn_id: action.message_id }), 50);
          reply(session);
          return null;
        }
        case 'session_get':
          return sessionOf(a.id);
        case 'session_resume':
          return (async () => {
            const session = sessionOf(a.id)!;
            // The steps of the start, as a sleeping or a settled session wakes.
            for (const step of ['terminal', 'agent', 'engine']) {
              void emit('session:starting', { id: session.id, step, state: 'running', detail: '' });
              await new Promise((resolve) => setTimeout(resolve, 600));
              void emit('session:starting', { id: session.id, step, state: 'done', detail: '' });
            }
            Object.assign(session, { listed: true, status: 'idle', asleep: false });
            if (session.folder_missing) {
              session.folder_missing = false;
              WORKTREES[session.project_id].push({ path: session.work_dir, branch: session.branch });
            }
            void emit('status:changed', { session_id: session.id, project_id: session.project_id, state: 'idle' });
            sessionsChanged(session.project_id);
            return { ...session };
          })();
        case 'session_open': {
          const closed = sessionOf(a.id)?.status === 'done';
          setTimeout(() => emit('session:events', { session_id: a.id, closed, synced: !closed, events: [...(a.id === 's1' ? EVENTS : ['wk1', 'wk2'].includes(a.id) ? EVENTS.slice(0, 2) : []), ...(extraEvents[a.id] ?? [])] }), 50);
          return null;
        }
        case 'session_list_models':
          if (sessionOf(a.id)?.engine === 'codex') return { current: 'codex-preview', models: CODEX_MODELS, fast_mode: sessionFast[a.id] ?? false };
          return {
            models: MODELS, current: sessionModel[a.id] ?? null, default_model: 'claude-opus-5-5',
            default_reasoning_effort: 'high', fast_mode: sessionFast[a.id] ?? false,
          };
        case 'session_switch_agent': {
          const { id, provider, model } = args as { id: string; provider: string; model: string };
          const { engine } = usableProvider(provider);
          const session = sessionOf(id)!;
          return new Promise((resolve, reject) => setTimeout(() => {
            // The first try in this session fails, like an agent that does not start.
            if (id === 's5' && !session.earlier_threads.length) {
              session.earlier_threads = [{ engine, provider_id: provider, engine_session_id: null }];
              return reject({ code: 'agent_switch_failed', message: 'The agent did not start, so the thread keeps the one it had. Codex did not answer.' });
            }
            const { engine: from, provider_id: left, status } = session;
            Object.assign(session, {
              engine, provider_id: provider, model, listed: true, status: 'idle', reasoning_effort: from === engine ? session.reasoning_effort : null,
              earlier_threads: [{ engine: from, provider_id: left, engine_session_id: `${left}-${id}` }],
            });
            sessionModel[id] = model;
            delete sessionFast[id];
            const event = { ts: Date.now(), engine, provider_id: provider, model, permission_mode: session.permission_mode, cwd: session.work_dir };
            const events = [
              { ...event, seq: ++mockSeq, type: 'agent_switched', from, to: engine, from_provider_id: left, to_provider_id: provider, seen_seq: 0 },
              { ...event, seq: ++mockSeq, type: 'session_started', resumed: true },
            ];
            (extraEvents[id] ??= []).push(...events);
            // The view of a session whose agent had ended does not get events any more.
            if (status !== 'done') void emit('session:events', { session_id: id, events });
            void emit('status:changed', { session_id: id, project_id: session.project_id, state: 'idle' });
            sessionsChanged(session.project_id);
            resolve({ ...session });
          }, 1200));
        }
        case 'session_set_fast_mode':
          sessionFast[a.id] = Boolean(a.enabled);
          return null;
        case 'session_set_reasoning_effort': {
          const i = SESSIONS.findIndex((entry) => entry.id === a.id);
          if (i >= 0) SESSIONS[i] = { ...SESSIONS[i], reasoning_effort: a.effort ?? null };
          return null;
        }
        case 'session_prompt': {
          if (a.id !== 'codex-reasoning' || !a.submissionId) return false;
          const ev = { seq: ++mockSeq, ts: Date.now(), type: 'user_message', text: a.text, source: 'app', submission_id: a.submissionId };
          (extraEvents[a.id] ??= []).push(ev);
          setTimeout(() => emit('session:events', { session_id: a.id, events: [ev] }), 50);
          return true;
        }
        case 'session_list_commands':
          return { commands: COMMANDS };
        case 'session_set_model': {
          const previous = sessionModel[a.id] ?? 'claude-opus-5-5';
          sessionModel[a.id] = a.model;
          const ev = { seq: ++mockSeq, ts: Date.now(), type: 'model_changed', model: a.model, previous };
          (extraEvents[a.id] ??= []).push(ev);
          const s = SESSIONS.find((x) => x.id === a.id);
          if (s) s.model = a.model;
          setTimeout(() => emit('session:events', { session_id: a.id, events: [ev] }), 50);
          return null;
        }
        case 'orchestration_workers':
          return a.sessionId === 's3' ? [...WORKERS] : [];
        case 'orchestration_open_worker':
          return sessionOf(WORKERS.find(({ id }) => id === a.dispatchId)!.worker_session_id);
        case 'orchestration_stop_worker':
          updateWorker(a.dispatchId, { state: 'stopped', result: 'Stopped by the user.', finished_at: Date.now() });
          return null;
        case 'session_permission': {
          const { requestId, decision, updatedInput } = args as { requestId: string; decision: string; updatedInput?: { answers: Record<string, string[]> } };
          updateWorker(a.id, { state: 'running' });
          if (!sessionOf(a.id)?.coordinator_id) {
            endRequest(a.id, requestId, decision, updatedInput?.answers);
            reply(sessionOf(a.id)!);
          }
          return null;
        }
        case 'session_interrupt':
          for (const { id } of useSessionStore.getState().sessions[a.id]?.pending ?? []) endRequest(a.id, id, 'cancelled');
          say(sessionOf(a.id)!, 'idle', { type: 'turn_end', interrupted: true });
          return null;
        case 'orchestration_coordinator':
          return WORKERS.some((worker) => worker.worker_session_id === a.sessionId) ? sessionOf('s3') : null;
        // Codex has ended its turn and left a server running.
        case 'session_background_tasks':
          return a.sessionId === 'codex-reasoning' ? [{ id: 'process-1', label: 'pnpm dev --port 4173' }] : [];
        case 'agent_tree':
          return { terminal: 't1', title: 'herdsman-agent', state: 'live', status: 'blocked', kind: 'permission', progress: null, children: [
            { terminal: 't7', title: 'reviewer', state: 'live', status: 'working', kind: null, progress: 60, children: [] },
            { terminal: 't9', title: 'tester', state: 'finished', status: null, kind: null, progress: null, children: [] },
          ] };
        case 'terminal_read':
          return '── herdsman-agent · claude · ~/herdsman\n› Draw the login flow…\n⏺ Bash pnpm test auth\n⏺ Edit README.md\n? Awaiting approval: Edit';
        case 'project_files_list':
          return SAMPLE_FILES.filter(({ path }) => path.slice(0, Math.max(0, path.lastIndexOf('/'))) === a.path);
        case 'project_files_search': {
          const query = a.query.trim().toLowerCase();
          return query ? SAMPLE_FILES.filter(({ directory, path }) => !directory && path.toLowerCase().includes(query)) : [];
        }
        case 'project_file_read':
          return { text: fileContents.get(`${folderOf(a)}/${a.path}`) ?? sampleFile(a.path), writable: true };
        case 'session_file_exists':
        case 'session_file_read': {
          const { project_id: projectId, work_dir: folder } = sessionOf(a.sessionId)!;
          const target = decodeURIComponent(new URL(a.path, `file://${folder}/`).pathname);
          if (!target.startsWith(`${folder}/`)) {
            const external = !!a.allowExternal && target === EXTERNAL_DRAFT;
            if (cmd === 'session_file_exists') return external;
            if (!external) throw new Error('The file is outside the folder of this thread.');
            return { projectId, path: EXTERNAL_DRAFT, document: { text: fileContents.get(EXTERNAL_DRAFT), writable: true } };
          }
          const relative = target.slice(folder.length + 1);
          const exists = SAMPLE_FILES.some(({ path, directory }) => path === relative && !directory);
          if (cmd === 'session_file_exists') return exists;
          if (!exists) {
            throw new Error('The file could not be found.');
          }
          return { projectId, path: relative, document: { text: fileContents.get(target) ?? sampleFile(relative), writable: true } };
        }
        case 'absolute_file_read':
          return { text: fileContents.get(a.path) ?? sampleFile(a.path), writable: true };
        case 'absolute_files_search': {
          const folder = '/tmp/example';
          const path = `${folder}/notes.txt`;
          if (a.path === folder || a.path === `${folder}/` ||
              (a.path.startsWith(`${folder}/`) && 'notes.txt'.includes(a.path.slice(folder.length + 1).toLowerCase()))) {
            return [{ name: 'notes.txt', path, directory: false }];
          }
          return [];
        }
        case 'codex_threads':
          return [];
        case 'absolute_file_save':
        case 'project_file_save': {
          const key = cmd === 'absolute_file_save' ? a.path : `${folderOf(a)}/${a.path}`;
          if ((fileContents.get(key) ?? sampleFile(a.path)) !== a.baseline) {
            throw new Error('This file changed on disk.');
          }
          fileContents.set(key, a.text);
          return null;
        }
        case 'project_files_changed':
          return folderOf(a) === P.path
            ? [{ status: 'M', path: 'README.md' }, { status: '??', path: 'src/session.ts' }]
            : [];
        case 'git_history':
          return { commits: [
            { id: '1', short_id: '23abcde', subject: 'Merge session changes', time: now - 6e6 },
            { id: '2', short_id: '45abcde', subject: 'Refine file tree', time: now - 3e7 },
            { id: '3', short_id: '67abcde', subject: 'Update README', time: now - 2e8 },
            { id: '4', short_id: '89abcde', subject: 'Initial commit', time: now - 9e8 },
          ], truncated: false };
        case 'git_index_status':
          return {
            staged: [],
            unstaged: [
              { path: 'README.md', status: 'M', original: null, added: 1, deleted: 1, version: '1' },
              { path: 'src/auth/pkce.ts', status: '??', original: null, added: 1, deleted: 0, version: '1' },
            ],
            conflicts: [],
          } satisfies GitIndexStatus;
        case 'git_index_diff':
          if (a.area !== 'unstaged') return '';
          if (a.path === 'README.md') return '@@ -1 +1 @@\n-# Agents\n+# Herdsman';
          if (a.path === 'src/auth/pkce.ts') return '@@ -0,0 +1 @@\n+export const challengeMethod = "S256";';
          return '';
        case 'git_commit_changes':
          return a.commit === '4' ? [] : [
            { path: 'README.md', status: 'M', original: null, added: 1, deleted: 1, version: '1' },
            { path: 'src/session.ts', status: 'A', original: null, added: 1, deleted: 1, version: '1' },
          ];
        case 'git_branch_changes':
          return [
            { path: 'src/auth/pkce.ts', status: 'A', original: null, added: 1, deleted: 1, version: '1' },
            { path: 'README.md', status: 'M', original: null, added: 1, deleted: 1, version: '1' },
          ];
        case 'git_branch_file_diff':
          return `@@ -1 +1 @@\n-# Agents\n+# Herdsman vs ${a.base}`;
        case 'git_commit_file_diff':
          return `@@ -1 +1 @@\n-# Agents\n+# Herdsman at commit ${a.commit}`;
        case 'git_remote_status': {
          const session = sessionOf(a.sessionId);
          const branch = session?.branch ?? projectBranches.get(a.projectId) ?? 'main';
          const writable = !!session?.worktree;
          return {
            branch, head: 'a'.repeat(40), upstream: `origin/${branch}`, remote: 'origin', ahead: writable && !pushed.has(folderOf(a)) ? 2 : 0, behind: 0,
            github_repository: null, writable,
          } satisfies GitRemoteStatus;
        }
        case 'git_push_branch':
          pushed.add(folderOf(a));
          return null;
        case 'git_remote_branches':
          return ['origin/main', 'origin/release'];
        case 'git_branches': {
          const current = sessionOf(a.sessionId)?.branch ?? projectBranches.get(a.projectId) ?? 'main';
          return { is_repo: true, branches: ['main', 'develop'], checked_out: [current], default_branch: 'main', default_base: 'origin/main', current };
        }
        case 'project_switch_branch':
          if (!['main', 'develop'].includes(a.branch)) throw new Error('Branch is no longer available');
          projectBranches.set(a.projectId, a.branch);
          return;
        case 'plugin:webview|set_webview_zoom':
          throw new Error('Native webview zoom is unavailable in the browser preview');
        case 'history_stored': {
          const query = a.query.trim().toLowerCase();
          return SESSIONS.flatMap((session) => {
            if (a.projectId && a.projectId !== session.project_id) return [];
            const project = [P, P2].find((item) => item.id === session.project_id)!;
            const snippet = query && session.id === 's1' && LOGIN_PROMPT.toLowerCase().includes(query) ? LOGIN_PROMPT : null;
            if (!session.title?.toLowerCase().includes(query) && !snippet) return [];
            return [{ session, project_name: project.name, snippet }];
          });
        }
        case 'history_codex':
          return a.provider === 'codex' && (!a.projectId || a.projectId === P.id) ? [{
            id: 'codex-cli-review', cwd: FIX_LOGIN.path, name: 'Review retry behavior',
            preview: 'Check how retries handle expired sessions.', updated_at: now - 1e5, project_name: P.name,
            session_id: sessionOf('codex-cli-review')?.id ?? null,
          }] : [];
        case 'search': {
          const query = a.query.toLowerCase().trim();
          return SESSIONS.flatMap((session) => {
            const project = [P, P2].find((p) => p.id === session.project_id)!;
            const excerpt = session.id === 's1' ? LOGIN_PROMPT : '';
            const snippet = excerpt.toLowerCase().includes(query) ? excerpt : '';
            if (!query || (a.projectId && a.projectId !== project.id)
              || (!session.title?.toLowerCase().includes(query) && !snippet)) return [];
            return [{
              session_id: session.id, seq: snippet ? 2 : 0, snippet, project_id: project.id,
              project_name: project.name, session_title: session.title, side_chat: !!session.side_of,
            }];
          });
        }
        case 'claude_search': {
          const text = 'Draw the OAuth login flow';
          const found = invoices(a.query, a.projectId);
          if (!text.toLowerCase().includes(a.query.trim().toLowerCase()) || (a.projectId && a.projectId !== P.id)) return found;
          return [{
            claude_session_id: 'c1', provider_id: 'claude', session_id: 's1', cwd: FIX_LOGIN.path, title: 'Fix login OAuth',
            snippet: text, updated_at: now, project_id: P.id, project_name: P.name,
          }, ...found];
        }
        case 'claude_open':
        case 'codex_history_open': {
          const id = a.claudeSessionId ?? a.threadId;
          const session = sessionOf(id) ?? S(id, id === 'cli-review' ? P2 : P, a.title ?? (id === 'cli-review' ? 'Review CLI changes' : 'Collect the invoices'),
            a.threadId ? 'idle' : 'done', { engine: providerOf(a.provider).engine, provider_id: a.provider, engine_session_id: id, listed: !!a.threadId });
          if (!SESSIONS.includes(session)) {
            SESSIONS.push(session);
            extraEvents[id] = [
              t(2, { type: 'user_message', text: session.title, source: 'app' }),
              t(3, { type: 'assistant_message', message_id: 'cli', blocks: [{ kind: 'text', text: 'This is what the conversation held before.' }] }),
            ];
          }
          return session;
        }
        default:
          return null;
      }
    },
    { shouldMockEvents: true },
  );
  // The status bar asks for account usage only in the desktop app, so hand it Claude's usage here.
  useSessionStore.getState().applyLimits('claude', claudeUsage());
  // initial statuses for the sidebar
  setTimeout(() => {
    for (const s of SESSIONS) emit('status:changed', { session_id: s.id, project_id: s.project_id, state: s.status, completion_seq: s.completion_seq });
  }, 100);
}
