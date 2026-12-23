// DEV ONLY: open http://localhost:1420/?mock in a browser to preview the UI without Tauri.
// Fakes the backend with @tauri-apps/api/mocks and sample data; never loaded in a build.
import { mockIPC, mockWindows } from '@tauri-apps/api/mocks';
import { emit } from '@tauri-apps/api/event';
import type { GitIndexStatus } from './api';
import type { AccountUsageSnapshot, OrchestrationWorker, Place, Project, Session, SessionStatus, Workspace, Worktree } from './types';
import { useSessionStore } from '@/stores/useSessionStore';

const now = Date.now();
const claudeUsage = (): AccountUsageSnapshot => ({ ts: Date.now(), limits: {
  five_hour: { pct: 83, resets_at: new Date(now + 2 * 3600e3 + 600e3).toISOString() },
  seven_day: { pct: 12, resets_at: new Date(now + 3 * 86400e3).toISOString() },
} });
// names of servers Claude loads by itself that the mock project turned off.
const mockMcpDisabled = new Set(['docs-index']);
const P = { id: 'p1', name: 'herdsman', path: '/Users/dev/herdsman', sort: 1, created_at: now, missing: false };
const P2 = { id: 'p2', name: 'api-server', path: '/Users/dev/api-server', sort: 2, created_at: now, missing: false };
const EXTERNAL_DRAFT = '/Users/dev/Documents/Obsidian Vault/issue 292/solution-v4-draft.md';
const SAMPLE_FILES = [
  { name: 'src', path: 'src', directory: true },
  { name: 'README.md', path: 'README.md', directory: false },
  { name: 'workspace.ts', path: 'src/workspace.ts', directory: false },
];
const WS: Workspace[] = [
  { id: 'w1', project_id: 'p1', name: 'Fix login OAuth', dir_kind: 'worktree', work_dir: '/Users/dev/.herdsman-worktrees/herdsman/fix-login', branch: 'herdsman/fix-login', base_branch: 'main', archived_at: null, worktree_removed: false, created_at: now },
  { id: 'w2', project_id: 'p1', name: 'Refactor store', dir_kind: 'project', work_dir: P.path, branch: null, base_branch: null, archived_at: null, worktree_removed: false, created_at: now - 5e6 },
  { id: 'w3', project_id: 'p2', name: 'Add rate limiting', dir_kind: 'project', work_dir: P2.path, branch: null, base_branch: null, archived_at: null, worktree_removed: false, created_at: now - 9e6 },
];
const worktree = (name: string): Worktree => ({ path: `/Users/dev/.herdsman-worktrees/herdsman/${name}`, branch: `herdsman/${name}` });
const FIX_LOGIN = worktree('fix-login');
// No session works in the last one.
const WORKTREES: Record<string, Worktree[]> = { p1: [FIX_LOGIN, worktree('dark-mode')] };
const S = (id: string, project: Pick<Project, 'id' | 'path'>, title: string | null, status: SessionStatus, values: Partial<Session> = {}, tree?: Worktree): Session => ({
  id, project_id: project.id, work_dir: tree?.path ?? project.path, worktree: !!tree, branch: tree?.branch ?? null,
  workspace_id: tree ? 'w1' : project.id === 'p1' ? 'w2' : 'w3',
  engine: 'claude', hc_terminal: `t${id}`, title, status, permission_mode: 'ask', model: 'claude-opus-5-5', reasoning_effort: null,
  engine_session_id: null, last_seen_seq: 0, listed: true, coordinator_id: null, folder_missing: false, completed_at: null, pinned_tab: true,
  created_at: now - 36e5, updated_at: now - 6e4, ended_at: null, ...values,
});
const SESSIONS = [
  // No model set, like a fresh session on the engine default.
  S('s1', P, 'Draw the login flow', 'blocked', { model: null, completed_at: now - 12 * 6e4 }, FIX_LOGIN),
  S('s2', P, 'Write e2e tests', 'working', { permission_mode: 'accept_edits', created_at: now - 40 * 6e4 }, FIX_LOGIN),
  S('s3', P, 'Split the store', 'idle', { permission_mode: 'bypass', completed_at: now - 17e4 }),
  S('codex-reasoning', P, 'Review store changes', 'idle', { engine: 'codex', model: 'codex-preview', completed_at: now - 3 * 36e5 }),
  S('s4', P2, 'Rate limit', 'error', { completed_at: now - 26 * 36e5 }),
  // Its result was not looked at yet.
  S('s5', P2, 'Add request IDs', 'idle', { completion_seq: 2, completed_at: now - 5 * 6e4 }),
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
  WS.push({ id: `w-${id}`, project_id: 'p1', name: title, dir_kind: 'worktree', work_dir, branch, base_branch: 'main', archived_at: null, worktree_removed: false, created_at: now - 2e5 });
  SESSIONS.push(S(id, P, title, blocked ? 'blocked' : 'working', { workspace_id: `w-${id}`, engine, model, coordinator_id: 's3', created_at: now - 26e4 }, tree));
  return {
    id: `dispatch-${id}`, worker_session_id: id, workspace_id: `w-${id}`, title, spec: `${title}. Run the related tests and report back.`,
    engine, model, branch: branch!, state: blocked ? 'blocked' : 'running', note, result: null, created_at: now - 26e4, started_at: now - 25e4 + index * 7e4, finished_at: null,
    pending: blocked ? [{ id: 'perm_9', tool: 'Bash', input: { command: 'pnpm exec vitest run tests/unit/import.test.ts', description: 'Run the new tests' }, cwd: work_dir, ts: now - 1e4 }] : [],
  };
});
const updateWorker = (id: string, change: Partial<OrchestrationWorker>) => {
  const index = WORKERS.findIndex((worker) => worker.id === id || worker.worker_session_id === id);
  if (index < 0) return;
  WORKERS[index] = { ...WORKERS[index], pending: [], ...change };
  void emit('orchestration:changed', {});
};
const stored = (id: string | null) => {
  const session = SESSIONS.find((entry) => entry.id === id);
  return session ? { session, workspace: WS.find((entry) => entry.id === session.workspace_id) } : null;
};

const t = (seq: number, e: Record<string, unknown>) => ({ seq, ts: now, ...e });
const LOGIN_PROMPT = 'Draw the OAuth login flow, with a comparison table and a chart of failed logins per day, then update the README.';
const EVENTS = [
  t(1, { type: 'session_started', engine: 'claude', model: 'claude-opus-5-5', cwd: WS[0].work_dir, permission_mode: 'ask', resumed: false }),
  t(2, { type: 'user_message', text: LOGIN_PROMPT, source: 'app' }),
  t(3, { type: 'assistant_message', message_id: 'm1', blocks: [{ kind: 'text', text: 'See [the README](README.md), src/workspace.ts, or [a missing file](docs/moved.md).\n\nExternal draft: `' + EXTERNAL_DRAFT + '`.\n\nHere is the current **OAuth login flow**:\n\n```mermaid\nsequenceDiagram\n  participant U as User\n  participant A as App\n  participant G as Google\n  U->>A: Click "Sign in"\n  A->>G: Redirect /authorize\n  G-->>A: code\n  A->>G: Exchange code for token\n  G-->>A: access_token\n  A-->>U: Home page\n```\n\n| Step | Current | After fix |\n|---|---|---|\n| Token storage | localStorage | httpOnly cookie |\n| Refresh | None | Automatic |\n| PKCE | No | Yes |\n\nExpiry time: $t_{exp} = t_0 + 3600$\n\n```chart\n{"data":{"values":[{"day":"Mon","fails":12},{"day":"Tue","fails":7},{"day":"Wed","fails":15},{"day":"Thu","fails":4},{"day":"Fri","fails":2}]},"mark":{"type":"bar","cornerRadiusEnd":3},"encoding":{"x":{"field":"day","type":"nominal","title":"Day","sort":null},"y":{"field":"fails","type":"quantitative","title":"Failed logins"}},"height":160}\n```' }] }),
  t(4, { type: 'tool_use', tool_use_id: 'u1', tool: 'Bash', input: { command: 'pnpm test auth', description: 'Run auth tests' } }),
  t(5, { type: 'tool_result', tool_use_id: 'u1', is_error: false, content: '✓ auth/login.test.ts (6 tests)\n✓ auth/token.test.ts (4 tests)\n\nTest Files  2 passed' }),
  t(6, { type: 'tool_use', tool_use_id: 'u2', tool: 'Edit', input: { file_path: 'README.md', old_string: '## Sign-in\nTokens are stored in localStorage.', new_string: '## Sign-in\nTokens are stored in an httpOnly cookie.\nAutomatic refresh and PKCE.' } }),
  t(7, { type: 'permission_request', id: 'perm_7', tool_use_id: 'u2', tool: 'Edit', input: { file_path: 'README.md', old_string: '## Sign-in\nTokens are stored in localStorage.', new_string: '## Sign-in\nTokens are stored in an httpOnly cookie.\nAutomatic refresh and PKCE.' }, cwd: WS[0].work_dir }),
  t(8, { type: 'status', state: 'blocked', kind: 'permission' }),
  t(9, { type: 'usage_snapshot', context_pct: 42.3, limits: null }),
];

const MODELS = [
  { value: 'claude-opus-5-5', display_name: 'Opus 5.5', description: 'Most capable for complex work' },
  { value: 'claude-sonnet-5-5', display_name: 'Sonnet 5.5', description: 'Best for everyday tasks' },
  { value: 'claude-haiku-5-5', display_name: 'Haiku 5.5', description: 'Fastest for quick answers' },
  { value: 'claude-fable-5-2', display_name: 'Fable 5.2', description: 'Most capable for your hardest and longest-running tasks' },
  { value: 'claude-fable-5-1', display_name: 'Fable 5.1', description: 'Most capable for your hardest and longest-running tasks' },
  { value: 'claude-sonnet-5', display_name: 'Sonnet 5', description: 'Efficient for routine tasks' },
  { value: 'claude-opus-5', display_name: 'Opus 5', description: 'Best for everyday, complex tasks' },
  { value: 'claude-opus-4-8', display_name: 'Opus 4.8', description: 'Best for everyday, complex tasks' },
  { value: 'claude-opus-4-7', display_name: 'Opus 4.7', description: 'Best for everyday, complex tasks' },
  { value: 'claude-sonnet-4-6', display_name: 'Sonnet 4.6', description: 'Efficient for routine tasks' },
];
const sessionModel: Record<string, string> = {};
// Events appended after the fixed sample (e.g. model_changed), replayed on reopen like a real event log.
const extraEvents: Record<string, Record<string, unknown>[]> = {
  // An earlier worker of s3 has ended and woke it, between the starts of the two in WORKERS.
  s3: [
    t(1, { ts: now - 27e4, type: 'user_message', text: 'Split the store into one file per slice, and fix the import validation on the way.', source: 'app' }),
    t(2, { ts: now - 24e4, type: 'assistant_message', message_id: 'c1', blocks: [{ kind: 'text', text: 'Both parts are independent, so a worker is on each of them. I will continue when one ends.' }] }),
    t(3, { ts: now - 2e5, type: 'user_message', text: '[Herdsman] Worker "Split the store slices" has ended. Read its outcome with worker_list, then continue toward the user\'s goal.', source: 'worker' }),
    t(4, { ts: now - 17e4, type: 'assistant_message', message_id: 'c2', blocks: [{ kind: 'text', text: 'The slices are split on `herdsman/store-slices`, and the store tests pass. A new worker now adds regression tests, while "Fix import validation" is still running.' }] }),
  ],
  s5: [
    t(1, { ts: now - 6 * 6e4, type: 'user_message', text: 'Give every request an ID and add it to the logs.', source: 'app' }),
    t(2, { ts: now - 5 * 6e4, type: 'assistant_message', message_id: 'r1', blocks: [{ kind: 'text', text: 'Every request now has an ID, and the log lines name it.' }] }),
  ],
};
let mockSeq = 1000;
let mockNotes = [
  { id: 'note1', noteDate: '2026-12-07', body: '## Rust ownership\n\nEach value has **one owner**. When the owner goes out of scope, the value is dropped.', createdAt: 1, updatedAt: 1 },
];

export function installDevMock() {
  let projects: (Project & { removed?: boolean })[] = [{ ...P }, { ...P2 }];
  const fileContents = new Map<string, string>();
  const postscripts = new Map<string, string>();
  const projectBranches = new Map<string, string>();
  const sampleFile = (path: string) => path === 'README.md' ? '# Herdsman\n\nA workspace for coding agents.\n' : 'export const workspace = "Herdsman";\n';
  mockWindows('main');
  mockIPC(
    (cmd, args) => {
      const a = (args ?? {}) as Record<string, string>;
      switch (cmd) {
        case 'account_usage':
          return a.provider === 'claude' ? claudeUsage() : null;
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
            { name: 'Codex', path: '/usr/local/bin/codex', status: 'detected', version: null },
            { name: 'Claude Code', path: '/usr/local/bin/claude', status: 'detected', version: null },
            { name: 'Neovim', path: '/usr/local/bin/nvim', status: 'detected', version: null },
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
            path: a.path, sort: projects.length, created_at: Date.now(), missing: false,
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
          }
          return null;
        }
        case 'notes_list':
          return [...mockNotes].sort((x, y) => y.noteDate.localeCompare(x.noteDate) || y.updatedAt - x.updatedAt);
        case 'note_remove':
          mockNotes = mockNotes.filter((n) => n.id !== a.id);
          return null;
        case 'note_append': {
          const now = Date.now();
          const existing = mockNotes.find((n) => n.noteDate === a.noteDate);
          const added = `- ${String(a.instruction)}\n  - sample bullet from \`${String(a.model)}\``;
          const body = existing?.body.trim() ? `${existing.body.trimEnd()}\n${added}` : added;
          const note = { id: existing?.id ?? `note${mockSeq++}`, noteDate: String(a.noteDate), body, createdAt: existing?.createdAt ?? now, updatedAt: now };
          mockNotes = [note, ...mockNotes.filter((n) => n.id !== note.id)];
          return note;
        }
        case 'github_accounts':
          return ['personal-account', 'work-account'];
        case 'project_skill_catalog':
          return { sources: [{ id: 'shared', path: '~/herdsman/skills', available: true }], skills: [], enabled: [] };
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
              { name: 'codegraph', transport: 'stdio', scope: 'project', source: '/Users/dev/herdsman/.mcp.json' },
              { name: 'codegraph', transport: 'stdio', scope: 'user', source: '~/.claude.json' },
              { name: 'docs-index', transport: 'http', scope: 'local', source: '~/.claude.json' },
            ].map((server) => ({ ...server, enabled: !mockMcpDisabled.has(server.name) })),
          };
        case 'mcp_native_toggle':
          if (a.enabled) mockMcpDisabled.delete(String(a.name));
          else mockMcpDisabled.add(String(a.name));
          return null;
        case 'mcp_server_remove':
          return { affected_projects: ['herdsman'] };
        case 'mcp_server_save':
        case 'mcp_project_toggle':
          throw new Error('Managing MCP servers requires the desktop app.');
        case 'project_rename': {
          const pr = projects.find((x) => x.id === a.id);
          if (pr) pr.name = a.name;
          return pr ? { ...pr } : null;
        }
        case 'workspace_terminal_list':
          return [];
        case 'workspace_terminal_create':
        case 'workspace_terminal_create_tab':
        case 'workspace_terminal_open_neovim':
          throw new Error('Terminal requires the desktop app.');
        case 'project_postscript_get':
          return postscripts.get(a.projectId) || null;
        case 'project_postscript_set':
          postscripts.set(a.projectId, a.command.trim() ? a.command : '');
          return;
        case 'workspace_postscript_get':
          return null;
        case 'workspace_list':
          return WS.filter((w) => projects.some((project) => project.id === w.project_id && (a.includeClosed || !project.removed)) && (!a.projectId || w.project_id === a.projectId) && (a.includeArchived || !w.archived_at)).map((w) => ({ ...w }));
        case 'workspace_checkout_peers':
          // The mock has no Git, so only workspaces in the same folder share its checkout.
          return WS.filter((w) => w.work_dir === a.workDir).map(({ id }) => id);
        case 'workspace_move': {
          const w = WS.find((x) => x.id === a.id && !x.deleted_at);
          const target = projects.find((p) => p.id === a.projectId && !p.removed && !p.missing);
          if (!w || !target || (w.project_id !== a.fromProjectId && w.project_id !== target.id)) {
            throw new Error('Could not move workspace.');
          }
          w.worktree_repo ??= w.dir_kind === 'worktree' ? projects.find((p) => p.id === w.project_id)?.path : undefined;
          w.project_id = target.id;
          return { ...w };
        }
        case 'workspace_rename': {
          const w = WS.find((x) => x.id === a.id);
          if (w) w.name = a.name;
          setTimeout(() => emit('workspace:changed', {}), 0);
          return w;
        }
        case 'workspace_delete':
        case 'workspace_archive': {
          const w = WS.find((x) => x.id === a.id);
          if (w) {
            w.archived_at = Date.now();
            if (cmd === 'workspace_delete') w.deleted_at = w.archived_at;
          }
          setTimeout(() => emit('workspace:changed', {}), 0);
          return cmd === 'workspace_delete' ? null : w;
        }
        case 'workspace_dirty_check': {
          const w = WS.find((x) => x.id === a.id);
          return w?.dir_kind === 'worktree' ? { dirty: true, files: ['README.md'] } : { dirty: false, files: [] };
        }
        case 'session_list':
          return SESSIONS.filter((session) => session.listed);
        case 'worktree_list':
          return WORKTREES[a.projectId] ?? [];
        case 'session_create': {
          const project = projects.find(({ id }) => id === a.projectId)!;
          const place = (args as { place: Place }).place;
          const trees = WORKTREES[project.id] ??= [];
          let tree = place.kind === 'worktree' ? trees.find(({ path }) => path === place.path) : undefined;
          if (!tree && 'branch' in place) {
            tree = { ...worktree(place.branch.split('/').pop()!), branch: place.branch };
            trees.push(tree);
          }
          const session = S(crypto.randomUUID(), project, a.title ?? null, 'idle', {
            engine: a.engine as Session['engine'], model: null, permission_mode: (a.permissionMode ?? 'ask') as Session['permission_mode'], created_at: Date.now(),
          }, tree);
          SESSIONS.push(session);
          sessionsChanged(project.id);
          return new Promise((resolve) => setTimeout(() => resolve({ ...session }), 800));
        }
        case 'session_rename': {
          const session = SESSIONS.find(({ id }) => id === a.id)!;
          session.title = a.title;
          sessionsChanged(session.project_id);
          return null;
        }
        case 'session_close': {
          const session = SESSIONS.find(({ id }) => id === a.id)!;
          session.listed = false;
          if ((args as { options: { delete_worktree?: boolean } }).options.delete_worktree) {
            WORKTREES[session.project_id] = WORKTREES[session.project_id].filter(({ path }) => path !== session.work_dir);
            session.folder_missing = true;
          }
          sessionsChanged(session.project_id);
          return null;
        }
        case 'worktree_dirty_files':
          return ['README.md'];
        case 'session_checkout_peers': {
          // The mock has no Git, so only sessions in the same folder share its checkout.
          const folder = SESSIONS.find(({ id }) => id === a.sessionId)?.work_dir ?? projects.find(({ id }) => id === a.projectId)?.path;
          return SESSIONS.filter((session) => session.listed && session.work_dir === folder).map(({ id }) => id);
        }
        case 'model_catalog':
          return { models: MODELS, current: null, default_model: 'claude-opus-5-5' };
        case 'folder_terminal_list':
          return [];
        case 'folder_terminal_create':
        case 'folder_terminal_open_neovim':
          throw new Error('Terminal requires the desktop app.');
        case 'session_prompt_queue': {
          const { action } = args as { action: { kind: string; message_id: string; text: string } };
          const session = SESSIONS.find(({ id }) => id === a.id)!;
          if (action.kind !== 'enqueue') return null;
          session.title ??= action.text.trim().slice(0, 80) || 'Attachment';
          session.listed = true;
          const say = (state: SessionStatus, event: Record<string, unknown>) => {
            const ev = { seq: ++mockSeq, ts: Date.now(), ...event };
            (extraEvents[session.id] ??= []).push(ev);
            session.status = state;
            if (state === 'idle') Object.assign(session, { completed_at: ev.ts, completion_seq: ev.seq });
            void emit('session:events', { session_id: session.id, events: [ev, { seq: ++mockSeq, ts: ev.ts, type: 'status', state, kind: null }] });
            void emit('status:changed', { session_id: session.id, project_id: session.project_id, state, completion_seq: session.completion_seq });
          };
          setTimeout(() => say('working', { type: 'user_message', text: action.text, source: 'app', submission_id: action.message_id }), 50);
          setTimeout(() => say('idle', { type: 'assistant_message', message_id: `reply-${mockSeq}`, blocks: [{ kind: 'text', text: 'This is a sample answer.' }] }), 2500);
          return null;
        }
        case 'session_history':
          return SESSIONS.filter((s) => s.workspace_id === a.workspaceId);
        case 'session_set_pinned': {
          const session = SESSIONS.find((entry) => entry.id === a.id);
          if (session) session.pinned_tab = (args as { pinned: boolean }).pinned;
          return null;
        }
        case 'session_get':
          return SESSIONS.find((s) => s.id === a.id);
        case 'session_open':
          setTimeout(() => emit('session:events', { session_id: a.id, events: [...(a.id === 's1' ? EVENTS : ['s2', 'wk1', 'wk2'].includes(a.id) ? EVENTS.slice(0, 2) : []), ...(extraEvents[a.id] ?? [])] }), 50);
          return null;
        case 'session_list_models':
          if (a.id === 'codex-reasoning') return {
            current: 'codex-preview', models: [{ value: 'codex-preview', display_name: 'Codex', description: '',
              reasoning_efforts: [{ value: 'low' }, { value: 'medium' }, { value: 'high' }],
            }],
          };
          return { models: MODELS, current: sessionModel[a.id] ?? null, default_model: 'claude-opus-5-5' };
        case 'session_set_reasoning_effort': {
          const i = SESSIONS.findIndex((entry) => entry.id === a.id && entry.engine === 'codex');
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
          return { commands: [
            { name: 'compact', description: 'Compact context', argument_hint: '', builtin: true },
            { name: 'init', description: 'Create CLAUDE.md for the project', argument_hint: '', builtin: true },
            { name: 'review', description: 'Review current changes', argument_hint: '', builtin: true },
            { name: 'herdsman-project:delivery', description: 'Open a delivery session for the pending work', argument_hint: '[link]', builtin: false, plugin: 'herdsman-project' },
          ] };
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
        case 'orchestration_workspace_links':
          return a.projectId === 'p1' ? WORKERS.map(({ workspace_id }) => ({ workspace_id, parent_workspace_id: 'w2' })) : [];
        case 'orchestration_workers':
          return a.sessionId === 's3' ? [...WORKERS] : [];
        case 'orchestration_open_worker':
          return stored(WORKERS.find(({ id }) => id === a.dispatchId)!.worker_session_id);
        case 'orchestration_stop_worker':
          updateWorker(a.dispatchId, { state: 'stopped', result: 'Stopped by the user.', finished_at: Date.now() });
          return null;
        case 'session_permission':
          updateWorker(a.id, { state: 'running' });
          return null;
        case 'orchestration_coordinator':
          return WORKERS.some((worker) => worker.worker_session_id === a.sessionId) ? stored('s3') : null;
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
          return { text: fileContents.get(JSON.stringify(a.workspaceId ? [a.projectId, a.path, a.workspaceId] : [a.projectId, a.path])) ?? sampleFile(a.path), writable: true };
        case 'session_file_exists':
        case 'session_file_read': {
          const session = SESSIONS.find(({ id }) => id === a.sessionId);
          const workspace = WS.find(({ id }) => id === session?.workspace_id);
          if (!workspace) throw new Error('Workspace unavailable.');
          const target = new URL(a.path, `file://${workspace.work_dir}/`).pathname;
          if (!target.startsWith(`${workspace.work_dir}/`)) {
            if (a.allowExternal && decodeURIComponent(target) === EXTERNAL_DRAFT) {
              if (cmd === 'session_file_exists') return true;
              return { projectId: workspace.project_id, path: EXTERNAL_DRAFT, document: { text: '# External draft\n', writable: false } };
            }
            if (cmd === 'session_file_exists') return false;
            throw new Error('The file is outside this workspace.');
          }
          const relative = decodeURIComponent(target.slice(workspace.work_dir.length + 1));
          const exists = SAMPLE_FILES.some(({ path, directory }) => path === relative && !directory);
          if (cmd === 'session_file_exists') return exists;
          if (!exists) {
            throw new Error('The file could not be found.');
          }
          const writable = workspace.dir_kind === 'project';
          const projectId = workspace.project_id;
          return {
            projectId,
            path: writable ? relative : `${workspace.work_dir}/${relative}`,
            document: { text: fileContents.get(JSON.stringify([projectId, relative])) ?? sampleFile(relative), writable },
          };
        }
        case 'absolute_file_read':
          return { text: sampleFile(a.path), writable: false };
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
        case 'project_file_save': {
          const key = JSON.stringify(a.workspaceId ? [a.projectId, a.path, a.workspaceId] : [a.projectId, a.path]);
          if ((fileContents.get(key) ?? sampleFile(a.path)) !== a.baseline) {
            throw new Error('This file changed on disk.');
          }
          fileContents.set(key, a.text);
          return null;
        }
        case 'project_files_changed':
          return a.projectId === P.id && !a.workspaceId
            ? [{ status: 'M', path: 'README.md' }, { status: '??', path: 'src/workspace.ts' }]
            : [];
        case 'git_history':
          return { commits: [
            { id: '1', short_id: '23abcde', subject: 'Merge workspace changes', parents: ['2', '3'], branches: [{ name: 'origin/develop', remote: true }] },
            { id: '2', short_id: '45abcde', subject: 'Refine file tree', parents: ['4'], branches: [{ name: 'develop', remote: false }] },
            { id: '3', short_id: '67abcde', subject: 'Update README', parents: ['4'] },
            { id: '4', short_id: '89abcde', subject: 'Initial commit', parents: [] },
          ], truncated: false };
        case 'git_index_status':
          return {
            staged: [],
            unstaged: [
              { path: 'README.md', status: 'M', original: null },
              { path: 'src/auth/pkce.ts', status: '??', original: null },
            ],
            conflicts: [],
          } satisfies GitIndexStatus;
        case 'git_index_diff':
          if (a.area !== 'unstaged') return '';
          if (a.path === 'README.md') return '@@ -1 +1 @@\n-# Agent workspace\n+# Herdsman';
          if (a.path === 'src/auth/pkce.ts') return '@@ -0,0 +1 @@\n+export const challengeMethod = "S256";';
          return '';
        case 'git_commit_changes':
          return a.commit === '4' ? [] : [
            { path: 'README.md', status: 'M', original: null },
            { path: 'src/workspace.ts', status: 'A', original: null },
          ];
        case 'git_branch_changes':
          return [{ path: 'src/auth/pkce.ts', status: 'A', original: null }, { path: 'README.md', status: 'M', original: null }];
        case 'git_branch_file_diff':
          return `@@ -1 +1 @@\n-# Agent workspace\n+# Herdsman vs ${a.base}`;
        case 'git_commit_file_diff':
          return `@@ -1 +1 @@\n-# Agent workspace\n+# Herdsman at commit ${a.commit}`;
        case 'git_branches': {
          const current = projectBranches.get(a.projectId) ?? 'main';
          return { is_repo: true, branches: ['main', 'develop'], checked_out: [current], default_branch: 'main', current };
        }
        case 'project_checkout':
          return { kind: 'branch', name: projectBranches.get(a.projectId) ?? 'main' };
        case 'project_switch_branch':
          if (!['main', 'develop'].includes(a.branch)) throw new Error('Branch is no longer available');
          projectBranches.set(a.projectId, a.branch);
          return;
        case 'plugin:webview|set_webview_zoom':
          throw new Error('Native webview zoom is unavailable in the browser preview');
        case 'history_stored': {
          const query = a.query.trim().toLowerCase();
          return SESSIONS.flatMap((session) => {
            const workspace = WS.find((item) => item.id === session.workspace_id)!;
            if (a.workspaceId && a.workspaceId !== workspace.id) return [];
            const project = [P, P2].find((item) => item.id === workspace.project_id)!;
            const snippet = query && session.id === 's1' && LOGIN_PROMPT.toLowerCase().includes(query) ? LOGIN_PROMPT : null;
            if (!session.title?.toLowerCase().includes(query) && !snippet) return [];
            return [{ session, workspace, project_name: project.name, snippet }];
          });
        }
        case 'history_claude': {
          const title = 'Review CLI changes';
          const message = 'Check the release notes before shipping.';
          const workspace = WS[2];
          const query = a.query.trim().toLowerCase();
          const snippet = query && message.toLowerCase().includes(query) ? message : '';
          const show = (!a.workspaceId || a.workspaceId === workspace.id) && (title.toLowerCase().includes(query) || !!snippet);
          return { partial: false, hits: show ? [{
            claude_session_id: 'cli-review', session_id: SESSIONS.find((item) => item.id === 'cli-review')?.id ?? null, cwd: workspace.work_dir, title, snippet,
            updated_at: now - 2e5, workspace_id: workspace.id, workspace_name: workspace.name,
            project_id: P2.id, project_name: P2.name,
          }] : [] };
        }
        case 'history_codex':
          return (!a.workspaceId || a.workspaceId === WS[0].id) ? [{
            id: 'codex-cli-review', cwd: WS[0].work_dir, name: 'Review retry behavior',
            preview: 'Check how retries handle expired sessions.', updated_at: now - 1e5,
          }] : [];
        case 'search': {
          const query = a.query.toLowerCase().trim();
          return SESSIONS.flatMap((session) => {
            const workspace = WS.find((w) => w.id === session.workspace_id)!;
            const project = [P, P2].find((p) => p.id === workspace.project_id)!;
            const excerpt = session.id === 's1' ? LOGIN_PROMPT : '';
            const snippet = excerpt.toLowerCase().includes(query) ? excerpt : '';
            if ((!query && !workspace.deleted_at) || (a.workspaceId && a.workspaceId !== workspace.id) || (a.projectId && a.projectId !== project.id)
              || (!session.title?.toLowerCase().includes(query) && !snippet)) return [];
            return [{
              session_id: session.id, seq: snippet ? 2 : 0, snippet, workspace_id: workspace.id,
              workspace_name: workspace.name, workspace_archived: !!workspace.archived_at, project_id: project.id,
              project_name: project.name, session_title: session.title, engine_session_id: null,
            }];
          });
        }
        case 'claude_search': {
          const text = 'Draw the OAuth login flow';
          const workspace = WS[0];
          if (!text.toLowerCase().includes(a.query.trim().toLowerCase())
            || (a.workspaceId && a.workspaceId !== workspace.id) || (a.projectId && a.projectId !== P.id)) return [];
          return [{
            claude_session_id: 'c1', session_id: 's1', cwd: workspace.work_dir, title: 'Fix login OAuth',
            snippet: text, updated_at: now, workspace_id: workspace.id, workspace_name: workspace.name,
            project_id: P.id, project_name: P.name,
          }];
        }
        case 'claude_open': {
          if (a.claudeSessionId !== 'cli-review') return { session: SESSIONS[0], workspace: WS[0] };
          const workspace = WS[2];
          const session = SESSIONS.find((item) => item.id === 'cli-review')
            ?? S('cli-review', P2, 'Review CLI changes', 'done', { engine_session_id: 'cli-review', listed: false });
          if (!SESSIONS.includes(session)) {
            SESSIONS.push(session);
            extraEvents[session.id] = [t(3, { type: 'assistant_message', message_id: 'cli', blocks: [{ kind: 'text', text: 'Check the release notes before shipping.' }] })];
          }
          return { session, workspace };
        }
        case 'session_rehome': {
          const session = SESSIONS.find((s) => s.id === a.id)!;
          const previous = WS.find((w) => w.id === session.workspace_id)!;
          if (previous.deleted_at == null) return { session, workspace: previous };
          const workspace = { ...previous, id: `ws-${session.id}`, name: session.title, archived_at: null, deleted_at: null };
          Object.assign(session, { workspace_id: workspace.id, status: 'done' });
          WS.push(workspace);
          return { session, workspace };
        }
        default:
          return null;
      }
    },
    { shouldMockEvents: true },
  );
  // The status bar asks for account usage only in the desktop app, so hand it Claude's usage here.
  useSessionStore.getState().applyLimits('claude', claudeUsage());
  // initial statuses for the sidebar (amber dot)
  setTimeout(() => {
    for (const s of SESSIONS) emit('status:changed', { session_id: s.id, project_id: s.project_id, state: s.status, completion_seq: s.completion_seq });
  }, 100);
}
