// Wrapper có kiểu cho các Tauri command.
import { Channel, invoke } from '@tauri-apps/api/core';
import { sessionScroll } from './sessionScroll';
import type {
  AccountUsageSnapshot,
  AgentEvent,
  UsageProvider,
  ModelList,
  ModelOption,
  SlashCommandInfo,
  AgentNode,
  AppInfo,
  ThemeFile,
  BranchInfo,
  GitHistory,
  OrchestrationWorker,
  ChangedFile,
  Engine,
  Folder,
  PermissionMode,
  Project,
  SearchHit,
  StoredHistoryEntry,
  ClaudeHit,
  CodexHistoryEntry,
  Session,
  Workspace,
  Worktree,
} from './types';

export type PromptQueueAction =
  | { kind: 'enqueue'; message_id: string; text: string; images: { media_type: string; data_b64: string; name?: string }[]; files?: { name: string; data_b64: string }[] }
  | { kind: 'cancel' | 'retry'; message_id: string }
  | { kind: 'edit'; message_id: string; text: string; expected_text: string }
  | { kind: 'move'; message_id: string; before_id: string | null }
  | { kind: 'steer'; message_id: string; expected_turn_id: string; text: string; images: { media_type: string; data_b64: string; name?: string }[]; files?: { name: string; data_b64: string }[] }
  | { kind: 'resume' };

export type GitIndexArea = 'staged' | 'unstaged' | 'conflicts';

export type GitIndexStatus = Record<GitIndexArea, (ChangedFile & { original: string | null })[]>;

export type ProjectCodegraphAction = 'init' | 'refresh' | 'exclude';

export interface ProjectCodegraphStatus {
  toolAvailable: boolean;
  indexed: boolean;
  ignored: boolean;
  tracked: boolean;
  running: boolean;
  runtimeError: string | null;
  runError: string | null;
  stats: { fileCount: number | null; nodeCount: number | null; lastIndexed: string | null } | null;
}

export interface WorktreePostscriptRun {
  status: 'running' | 'succeeded' | 'failed' | 'interrupted';
  stdout: string;
  stderr: string;
  error: string | null;
}

export interface ProjectSkillId {
  source_id: string;
  directory: string;
}

export interface ProjectSkillCatalog {
  sources: { id: string; path: string; available: boolean }[];
  skills: (ProjectSkillId & {
    name: string;
    description: string;
    path: string;
    enabled: boolean;
    native: boolean;
    global: boolean;
    reason: string | null;
  })[];
  enabled: ProjectSkillId[];
}

export type ProjectSkillChange =
  | { kind: 'add'; path: string }
  | ({ kind: 'set'; enabled: boolean } & ProjectSkillId)
  | { kind: 'remove'; source_id: string; confirmed: string[] };

/** MCP servers managed by Herdsman. Secret values never come back from the app. */
export type McpTransport = 'stdio' | 'http' | 'sse';

export interface McpServerView {
  id: string;
  name: string;
  transport: McpTransport;
  command: string | null;
  args: string[];
  url: string | null;
  env: { key: string; set: boolean }[];
  headers: { key: string; set: boolean }[];
  enabled: boolean;
  conflict: string | null;
}

export interface NativeMcpServer {
  name: string;
  transport: string;
  scope: 'project' | 'local' | 'user';
  source: string;
  /** false when this project turned the server off for new Claude sessions. */
  enabled: boolean;
}

export interface McpCatalog {
  servers: McpServerView[];
  native: NativeMcpServer[];
}

export interface McpServerInput {
  id?: string;
  name: string;
  transport: McpTransport;
  command?: string;
  args: string[];
  url?: string;
  /** Omit or leave `value` empty to keep the stored value of an existing key. */
  env: { key: string; value?: string }[];
  headers: { key: string; value?: string }[];
}

export interface Note {
  id: string;
  /** Local day, YYYY-MM-DD; one note per day, and its title. */
  noteDate: string;
  body: string;
  createdAt: number;
  updatedAt: number;
}

export interface IssueMentionContext {
  viewer: string;
  title: string;
  body: string;
  comments: IssueComment[];
  /** Most recent comment that @-mentions the viewer; null when the mention is in the issue description. */
  mentionedComment: IssueComment | null;
}

export interface IssueComment {
  databaseId?: number | null;
  url?: string;
  author: { login: string } | null;
  body: string;
}

export interface IssueMention {
  threadId: string;
  repository: string;
  number: number;
  title: string;
  /** Why GitHub notified the viewer: a direct @-mention or an assignment. */
  reason: 'mention' | 'assign';
  unread: boolean;
  updatedAt: string;
}

export interface ApiError {
  code: string;
  message: string;
}

export function errMsg(e: unknown): string {
  if (e && typeof e === 'object' && 'message' in e) return String((e as ApiError).message);
  return String(e);
}

export function errCode(e: unknown): string | undefined {
  if (e && typeof e === 'object' && 'code' in e) return String((e as ApiError).code);
  return undefined;
}

export type DirChoice =
  | { kind: 'project' }
  | { kind: 'worktree'; base_branch?: string; branch?: string }
  | { kind: 'worktree_from_ref'; branch: string; base_ref: { kind: 'remote'; name: string } | { kind: 'commit'; sha: string } }
  | { kind: 'existing_worktree'; branch: string };

export interface GitRemoteStatus {
  branch: string | null;
  head: string | null;
  upstream: string | null;
  remote: string | null;
  ahead: number | null;
  behind: number | null;
  github_repository: string | null;
  writable: boolean;
}

export interface ProjectFileEntry {
  name: string;
  path: string;
  directory: boolean;
  ignored?: boolean;
}

export interface ProjectFileDocument {
  text: string;
  writable: boolean;
}

export interface TerminalRef {
  address: string;
  state: string;
  labels?: Record<string, string>;
}
export type WorkspaceTerminalRef = TerminalRef;

export interface BinaryIntegration {
  name: string;
  path: string | null;
  status: 'connected' | 'disconnected' | 'detected' | 'missing';
  version: string | null;
}

export interface ProcessUsage {
  pid: number;
  name: string;
  command: string | null;
  cpu_percent: number | null;
  memory_bytes: number;
}

interface ProcessSnapshot {
  processes: ManagedProcess[];
  logical_cpus: number;
  total_memory_bytes: number;
}

export interface ManagedProcess {
  address: string;
  leftover: boolean;
  name: string;
  project: string | null;
  workspace: Workspace | null;
  session: Session | null;
  cwd: string;
  pid: number | null;
  command: string | null;
  launch_command: string | null;
  created_ms: number | null;
  usage: ProcessUsage[];
}

export interface OpenHcTerminal {
  address: string;
  kind: 'session' | 'terminal' | 'floating-terminal' | 'codegraph' | 'child';
  name: string | null;
  cwd: string;
  parent: string | null;
  created_ms: number | null;
}

export const api = {
  hcTerminalList: () => invoke<OpenHcTerminal[]>('hc_terminal_list'),
  managedProcessList: () => invoke<ProcessSnapshot>('managed_process_list'),
  managedProcessStop: (address: string, createdMs: number | null) =>
    invoke<void>('managed_process_stop', { address, createdMs }),
  openWebUrl: (url: string) => invoke<void>('open_web_url', { url }),
  /** Opens the home folder without a folder. */
  openInRex: (folder: Pick<Folder, 'projectId' | 'sessionId'> | null) =>
    invoke<void>('open_in_rex', { projectId: folder?.projectId, sessionId: folder?.sessionId }),
  workspaceOpenNeovimInRex: (workspaceId: string) =>
    invoke<void>('workspace_open_neovim_in_rex', { workspaceId }),
  openTerminalWindow: (workspaceId: string | null, projectId: string | null) =>
    invoke<void>('open_terminal_window', { workspaceId, projectId }),
  floatingTerminalCreate: (workspaceId: string | null, projectId: string | null) =>
    invoke<WorkspaceTerminalRef>('floating_terminal_create', { workspaceId, projectId }),
  floatingTerminalStop: (address: string) => invoke<void>('floating_terminal_stop', { address }),
  floatingTerminalList: () => invoke<WorkspaceTerminalRef[]>('floating_terminal_list'),
  floatingTerminalAttach: (id: string, address: string, rows: number, cols: number, onOutput: (bytes: ArrayBuffer) => void) =>
    invoke<void>('floating_terminal_attach', { id, address, rows, cols, output: new Channel(onOutput) }),

  workspaceTerminalList: (workspaceId: string) =>
    invoke<WorkspaceTerminalRef[]>('workspace_terminal_list', { workspaceId }),
  workspaceTerminalCreate: (workspaceId: string) =>
    invoke<WorkspaceTerminalRef>('workspace_terminal_create', { workspaceId }),
  workspaceTerminalCreateTab: (workspaceId: string) =>
    invoke<WorkspaceTerminalRef>('workspace_terminal_create_tab', { workspaceId }),
  workspaceTerminalOpenNeovim: (workspaceId: string, path: string) =>
    invoke<WorkspaceTerminalRef>('workspace_terminal_open_neovim', { workspaceId, path }),
  workspaceTerminalStop: (workspaceId: string, address: string) =>
    invoke<void>('workspace_terminal_stop', { workspaceId, address }),
  workspaceTerminalAttach: (id: string, workspaceId: string, address: string, rows: number, cols: number, onOutput: (bytes: ArrayBuffer) => void) =>
    invoke<void>('workspace_terminal_attach', { id, workspaceId, address, rows, cols, output: new Channel(onOutput) }),
  workspaceTerminalDetach: (id: string) => invoke<void>('workspace_terminal_detach', { id }),
  workspaceTerminalInput: (id: string, data: Uint8Array) =>
    invoke<void>('workspace_terminal_input', { id, data: Array.from(data) }),
  workspaceTerminalResize: (id: string, rows: number, cols: number) =>
    invoke<void>('workspace_terminal_resize', { id, rows, cols }),

  folderTerminalList: ({ projectId, sessionId }: Folder) =>
    invoke<TerminalRef[]>('folder_terminal_list', { projectId, sessionId }),
  folderTerminalCreate: ({ projectId, sessionId }: Folder) =>
    invoke<TerminalRef>('folder_terminal_create', { projectId, sessionId }),
  folderTerminalOpenNeovim: ({ projectId, sessionId }: Folder, path: string) =>
    invoke<TerminalRef>('folder_terminal_open_neovim', { projectId, sessionId, path }),
  folderTerminalStop: ({ projectId, sessionId }: Folder, address: string) =>
    invoke<void>('folder_terminal_stop', { projectId, sessionId, address }),
  folderTerminalAttach: (id: string, { projectId, sessionId }: Folder, address: string, rows: number, cols: number, onOutput: (bytes: ArrayBuffer) => void) =>
    invoke<void>('folder_terminal_attach', { id, projectId, sessionId, address, rows, cols, output: new Channel(onOutput) }),
  folderTerminalDetach: (id: string) => invoke<void>('folder_terminal_detach', { id }),
  folderTerminalInput: (id: string, data: Uint8Array) =>
    invoke<void>('folder_terminal_input', { id, data: Array.from(data) }),
  folderTerminalResize: (id: string, rows: number, cols: number) =>
    invoke<void>('folder_terminal_resize', { id, rows, cols }),

  projectFiles: (projectId: string, path: string, workspaceId?: string) =>
    invoke<ProjectFileEntry[]>('project_files_list', { projectId, workspaceId, path }),
  projectFilesSearch: (projectId: string, query: string, workspaceId?: string, fuzzy?: boolean) =>
    invoke<ProjectFileEntry[]>('project_files_search', { projectId, workspaceId, query, ...(fuzzy && { fuzzy }) }),
  projectFileRead: (projectId: string, path: string, workspaceId?: string) =>
    invoke<ProjectFileDocument>('project_file_read', { projectId, workspaceId, path }),
  sessionFileExists: (sessionId: string, path: string, allowExternal?: boolean) =>
    invoke<boolean>('session_file_exists', { sessionId, path, allowExternal }),
  sessionFileRead: (sessionId: string, path: string, allowExternal?: boolean) =>
    invoke<{ projectId: string; path: string; document: ProjectFileDocument }>('session_file_read', { sessionId, path, allowExternal }),
  sessionFileReveal: (sessionId: string, path: string) =>
    invoke<void>('session_file_reveal', { sessionId, path }),
  absoluteFileRead: (path: string) =>
    invoke<ProjectFileDocument>('absolute_file_read', { path }),
  absoluteFilesSearch: (path: string, fuzzy?: boolean) =>
    invoke<ProjectFileEntry[]>('absolute_files_search', { path, ...(fuzzy && { fuzzy }) }),
  projectFileSave: (projectId: string, path: string, baseline: string, text: string, workspaceId?: string) =>
    invoke<void>('project_file_save', { projectId, workspaceId, path, baseline, text }),
  projectMarkdownDownload: (projectId: string, path: string, text: string, workspaceId?: string) =>
    invoke<void>('project_markdown_download', { projectId, workspaceId, path, text }),

  appInfo: () => invoke<AppInfo>('app_info'),
  binaryIntegrations: () => invoke<BinaryIntegration[]>('binary_integrations'),
  issueMentions: (githubAccount: string | null) => invoke<IssueMention[]>('issue_mentions', { githubAccount }),
  issueMentionContext: (githubAccount: string | null, repository: string, number: number) =>
    invoke<IssueMentionContext>('issue_mention_context', { githubAccount, repository, number }),
  issueMentionMarkRead: (githubAccount: string | null, threadId: string) =>
    invoke<void>('issue_mention_mark_read', { githubAccount, threadId }),
  issueMentionOpen: (repository: string, number: number, commentId?: number | null) =>
    invoke<void>('issue_mention_open', { repository, number, commentId: commentId ?? null }),
  notesList: () => invoke<Note[]>('notes_list'),
  noteRemove: (id: string) => invoke<void>('note_remove', { id }),
  /** Claude writes what `instruction` asks for as bullets and adds them to the end of that day's note. */
  noteAppend: (noteDate: string, instruction: string, model: string) =>
    invoke<Note>('note_append', { noteDate, instruction, model }),
  githubAccounts: () => invoke<string[]>('github_accounts'),
  fontFamilies: () => invoke<string[]>('font_families'),
  terminalFontData: (family: string) => invoke<ArrayBuffer>('terminal_font_data', { family }),
  themeFiles: () => invoke<ThemeFile[]>('theme_files'),
  notificationsRequestPermission: () => invoke<void>('notifications_request_permission'),
  notify: (title: string, body: string, sound: boolean, sessionId?: string) =>
    invoke<boolean>('notify', { title, body, sound, sessionId: sessionId ?? null }),
  settingsGet: (key: string) => invoke<string | null>('settings_get', { key }),
  settingsSet: (key: string, value: string) => invoke<void>('settings_set', { key, value }),

  projectSkillCatalog: (projectId: string) =>
    invoke<ProjectSkillCatalog>('project_skill_catalog', { projectId }),
  projectSkillChange: (projectId: string, change: ProjectSkillChange) =>
    invoke<void>('project_skill_change', { projectId, change }),
  mcpCatalog: (projectId: string) => invoke<McpCatalog>('mcp_catalog', { projectId }),
  mcpServerSave: (server: McpServerInput) => invoke<string>('mcp_server_save', { server }),
  mcpServerRemove: (id: string, dryRun: boolean) =>
    invoke<{ affected_projects: string[] }>('mcp_server_remove', { id, dryRun }),
  mcpProjectToggle: (projectId: string, serverId: string, enabled: boolean) =>
    invoke<void>('mcp_project_toggle', { projectId, serverId, enabled }),
  mcpNativeToggle: (projectId: string, name: string, enabled: boolean) =>
    invoke<void>('mcp_native_toggle', { projectId, name, enabled }),
  projectList: (includeClosed = false) => invoke<Project[]>('project_list', includeClosed ? { includeClosed } : undefined),
  githubProjects: () => invoke<(Project & { repository: string })[]>('github_projects'),
  removedProjects: () => invoke<Project[]>('project_list', { removed: true }),
  projectAdd: (path: string) => invoke<Project>('project_add', { path }),
  projectRestore: (id: string) => invoke<Project>('project_restore', { id }),
  projectRename: (id: string, name: string) => invoke<Project>('project_rename', { id, name }),
  projectDelete: (id: string, permanent = false) => invoke<void>('project_delete', { id, confirm: true, permanent }),

  worktreeList: (projectId: string) => invoke<Worktree[]>('worktree_list', { projectId }),
  modelCatalog: (projectId: string, engine: Engine) =>
    invoke<ModelList & { default_reasoning_efforts?: ModelOption['reasoning_efforts'] }>('model_catalog', { projectId, engine }),
  openInZed: ({ projectId, sessionId }: Folder) => invoke<void>('open_in_zed', { projectId, sessionId }),
  openNeovimInRex: ({ projectId, sessionId }: Folder) => invoke<void>('open_neovim_in_rex', { projectId, sessionId }),
  workspaceList: (projectId?: string, includeArchived = false, includeClosed = false) =>
    invoke<Workspace[]>('workspace_list', { projectId, includeArchived, ...(includeClosed && { includeClosed }) }),
  /** Ids of the workspaces in the same Git checkout as this folder, whose files a branch switch there changes. */
  workspaceCheckoutPeers: (workDir: string) => invoke<string[]>('workspace_checkout_peers', { workDir }),
  projectCodegraphStatus: (projectId: string) =>
    invoke<ProjectCodegraphStatus>('project_codegraph_status', { projectId }),
  projectCodegraphRun: (projectId: string, action: ProjectCodegraphAction) =>
    invoke<void>('project_codegraph_run', { projectId, action }),
  workspaceCodegraphStatus: (workspaceId: string) =>
    invoke<ProjectCodegraphStatus>('workspace_codegraph_status', { workspaceId }),
  workspaceCodegraphRun: (workspaceId: string, action: ProjectCodegraphAction) =>
    invoke<void>('workspace_codegraph_run', { workspaceId, action }),
  sessionCodegraphStatus: (sessionId: string) =>
    invoke<ProjectCodegraphStatus>('session_codegraph_status', { sessionId }),
  sessionCodegraphRun: (sessionId: string, action: ProjectCodegraphAction) =>
    invoke<void>('session_codegraph_run', { sessionId, action }),
  projectPostscriptGet: (projectId: string) => invoke<string | null>('project_postscript_get', { projectId }),
  projectPostscriptSet: (projectId: string, command: string) => invoke<void>('project_postscript_set', { projectId, command }),
  workspacePostscriptGet: (workspaceId: string) => invoke<WorktreePostscriptRun | null>('workspace_postscript_get', { workspaceId }),
  workspaceModelCatalog: (projectId: string, engine: Engine) =>
    invoke<ModelList & { default_reasoning_efforts?: ModelOption['reasoning_efforts'] }>('workspace_model_catalog', { projectId, engine }),
  workspaceCreate: (args: {
    projectId: string;
    name?: string;
    dir: DirChoice;
    engine: Engine;
    permissionMode?: PermissionMode;
    nameFromPrompt?: boolean;
  }) => invoke<{ workspace: Workspace; session: Session }>('workspace_create', args),
  workspaceRename: (id: string, name: string) => invoke<Workspace>('workspace_rename', { id, name }),
  workspaceOpenInZed: (id: string) => invoke<void>('workspace_open_in_zed', { id }),
  workspaceDirtyCheck: (id: string) => invoke<{ dirty: boolean; files: string[] }>('workspace_dirty_check', { id }),
  workspaceArchive: (id: string, removeWorktreeDir: boolean, confirmDirty = false) =>
    invoke<Workspace>('workspace_archive', { id, removeWorktreeDir, confirmDirty }),
  workspaceMove: (id: string, fromProjectId: string, projectId: string) =>
    invoke<Workspace>('workspace_move', { id, fromProjectId, projectId }),
  workspaceUnarchive: (id: string) => invoke<Workspace>('workspace_unarchive', { id }),
  workspaceDelete: (id: string, removeWorktreeDir: boolean, confirmDirty = false) =>
    invoke<void>('workspace_delete', { id, removeWorktreeDir, confirmDirty }),
  gitBranches: (projectId: string, workspaceId?: string) => invoke<BranchInfo>('git_branches', { projectId, workspaceId }),
  gitRemoteBranches: (projectId: string) => invoke<string[]>('git_remote_branches', { projectId }),
  gitRemoteStatus: (workspaceId: string) => invoke<GitRemoteStatus | null>('git_remote_status', { workspaceId }),
  gitPushBranch: (workspaceId: string, expectedBranch: string, expectedHead: string) =>
    invoke<void>('git_push_branch', { workspaceId, expectedBranch, expectedHead }),
  projectSwitchBranch: (projectId: string, branch: string, workspaceId?: string) =>
    invoke<void>('project_switch_branch', { projectId, branch, workspaceId }),
  projectCheckout: (projectId: string, workspaceId?: string) =>
    invoke<{ kind: 'branch'; name: string } | { kind: 'detached' } | null>('project_checkout', { projectId, workspaceId }),

  orchestrationWorkspaceLinks: (projectId: string) =>
    invoke<{ workspace_id: string; parent_workspace_id: string }[]>('orchestration_workspace_links', { projectId }),
  orchestrationWorkers: (sessionId: string) =>
    invoke<OrchestrationWorker[]>('orchestration_workers', { sessionId }),
  orchestrationOpenWorker: (sessionId: string, dispatchId: string) =>
    invoke<{ workspace: Workspace; session: Session }>('orchestration_open_worker', { sessionId, dispatchId }),
  orchestrationStopWorker: (sessionId: string, dispatchId: string) =>
    invoke<void>('orchestration_stop_worker', { sessionId, dispatchId }),
  orchestrationCoordinator: (sessionId: string) =>
    invoke<{ workspace: Workspace; session: Session } | null>('orchestration_coordinator', { sessionId }),
  /** The listed sessions of all projects. */
  sessionList: () => invoke<Session[]>('session_list'),
  sessionRename: (id: string, title: string) => invoke<void>('session_rename', { id, title }),
  /** Files with uncommitted changes that are lost when the worktree of this session is deleted. */
  worktreeDirtyFiles: (id: string) => invoke<string[]>('worktree_dirty_files', { id }),
  /** IDs of the sessions in the same Git checkout, whose files a branch switch there changes. */
  sessionCheckoutPeers: ({ projectId, sessionId }: Folder) =>
    invoke<string[]>('session_checkout_peers', { projectId, sessionId }),
  sessionHistory: (workspaceId: string) => invoke<Session[]>('session_history', { workspaceId }),
  sessionGet: (id: string) => invoke<Session>('session_get', { id }),
  sessionExportDiagnostics: (id: string) => invoke<boolean>('session_export_diagnostics', { id }),
  sessionCreate: (workspaceId: string, engine: Engine, permissionMode?: PermissionMode, title?: string) =>
    invoke<Session>('session_create', { workspaceId, engine, permissionMode, title }),
  sessionOpen: (id: string) => invoke<void>('session_open', { id }),
  sessionAckEvents: (id: string, deliveryId: string, appliedSeq: number) => invoke<void>('session_ack_events', { id, deliveryId, appliedSeq }),
  sessionCloseView: (id: string) => invoke<void>('session_close_view', { id }),
  sessionPrompt: (id: string, text: string, images?: { media_type: string; data_b64: string }[], submissionId?: string) =>
    invoke<boolean>('session_prompt', { id, text, images, submissionId }),
  sessionPromptQueue: (id: string, action: PromptQueueAction) =>
    invoke<void>('session_prompt_queue', { id, action }),
  sessionImage: (id: string, attachmentId: string) =>
    invoke<string>('session_image', { id, attachmentId }),
  sessionToolContent: (id: string, contentId: string, bytes: number, offset: number) =>
    invoke<ArrayBuffer>('session_tool_content', { id, contentId, bytes, offset }),
  sessionAttachmentAvailable: (id: string, attachmentId: string) =>
    invoke<boolean>('session_attachment_available', { id, attachmentId }),
  sessionInterrupt: (id: string) => invoke<void>('session_interrupt', { id }),
  sessionPermission: (id: string, requestId: string, decision: 'allow' | 'deny', updatedInput?: Record<string, unknown>) =>
    invoke<void>('session_permission', { id, requestId, decision, updatedInput }),
  sessionSetPermissionMode: (id: string, mode: PermissionMode, confirmBypass = false) =>
    invoke<void>('session_set_permission_mode', { id, mode, confirmBypass }),
  sessionListModels: (id: string) => invoke<ModelList>('session_list_models', { id }),
  sessionSideQuestion: (id: string, question: string) => invoke<string>('session_side_question', { id, question }),
  sessionEditPrompt: (id: string, beforeSeq: number, text: string, editId: string) => invoke<void>('session_edit_prompt', { id, beforeSeq, text, editId }),
  sessionFork: (id: string, requestId: string, throughSeq?: number) => invoke<Session>('session_fork', { id, requestId, throughSeq }),
  sessionListCommands: (id: string) => invoke<{ commands: SlashCommandInfo[] }>('session_list_commands', { id }),
  accountUsage: (provider: UsageProvider) => invoke<AccountUsageSnapshot | null>('account_usage', { provider }),
  sessionSetModel: (id: string, model: string) => invoke<void>('session_set_model', { id, model }),
  sessionSetReasoningEffort: (id: string, effort: string | null, model: string | null, previous: string | null, automatic?: boolean) =>
    invoke<void>('session_set_reasoning_effort', { id, effort, model, previous, automatic }),
  sessionResume: (id: string) => invoke<Session>('session_resume', { id }),
  /** Returns the reason when the worktree was to be deleted and stays. */
  sessionClose: async (id: string, options: { keep_children?: boolean; delete_worktree?: boolean; confirm_dirty?: boolean } = {}) => {
    const kept = await invoke<string | null>('session_close', { id, options });
    sessionScroll.delete(id);
    return kept;
  },
  sessionCloseTab: async (id: string) => {
    await invoke<void>('session_close_tab', { id });
    sessionScroll.delete(id);
  },
  sessionKill: (id: string) => invoke<void>('session_kill', { id }),
  sessionSetPinned: (id: string, pinned: boolean) => invoke<void>('session_set_pinned', { id, pinned }),
  search: (query: string, workspaceId?: string, projectId?: string) => invoke<SearchHit[]>('search', { query, workspaceId, projectId }),
  historyStored: (query: string, workspaceId?: string, projectId?: string) =>
    invoke<StoredHistoryEntry[]>('history_stored', { query, workspaceId, projectId }),
  historyClaude: (query: string, workspaceId?: string, projectId?: string) =>
    invoke<{ hits: ClaudeHit[]; partial: boolean }>('history_claude', { query, workspaceId, projectId }),
  historyClaudeRunning: () => invoke<string[]>('history_claude_running'),
  historyCodex: (workspaceId?: string, projectId?: string) =>
    invoke<CodexHistoryEntry[]>('history_codex', { workspaceId, projectId }),
  claudeSearch: (query: string, scope?: { workspaceId?: string; projectId?: string }) =>
    invoke<ClaudeHit[]>('claude_search', { query, ...scope, palette: !!scope }),
  codexThreads: (workspaceId: string) => invoke<{ id: string; name: string }[]>('codex_threads', { workspaceId }),
  codexOpen: (workspaceId: string, threadId: string) => invoke<Session>('codex_open', { workspaceId, threadId }),
  codexHistoryOpen: (threadId: string, cwd: string, title: string, workspaceId?: string) =>
    invoke<{ workspace: Workspace; session: Session }>('codex_history_open', { threadId, cwd, title, workspaceId }),
  claudeOpen: (claudeSessionId: string, workspaceId?: string) =>
    invoke<{ workspace: Workspace; session: Session }>('claude_open', { claudeSessionId, workspaceId }),
  sessionRehome: (id: string) => invoke<{ workspace: Workspace; session: Session }>('session_rehome', { id }),

  hcSubagentLaunch: (sessionId: string, toolId: string) =>
    invoke<{ address: string; name?: string; title?: string; state: string; status?: { state: string }; reason?: string; exit_code?: number } | null>(
      'hc_subagent_launch', { sessionId, toolId },
    ),
  hcOutputTarget: (sessionId: string, toolId: string) => invoke<string>('hc_output_target', { sessionId, toolId }),
  hcOutputRead: (sessionId: string, toolId: string, target: string) =>
    invoke<{ terminal: { address: string; name?: string; state: string; exit_code?: number }; text: string; complete: boolean }>('hc_output_read', { sessionId, toolId, target }),
  terminalRead: (terminal: string, lines = 2000) => invoke<string>('terminal_read', { terminal, lines }),
  sessionStopTask: (sessionId: string, target: string, terminal = false, background = false, expectedTurnId?: string) =>
    invoke<void>('session_stop_task', { sessionId, target, terminal, background, expectedTurnId }),
  sessionBackgroundTasks: (sessionId: string) =>
    invoke<{ id: string; label: string; item_id?: string }[]>('session_background_tasks', { sessionId }),
  subagentOutput: (sessionId: string, target: string) =>
    invoke<{ text: string; events?: AgentEvent[] }>('subagent_output', { sessionId, target }),
  subagentSend: (sessionId: string, target: string, message: string, terminal: boolean) =>
    invoke<void>('subagent_send', { sessionId, target, message, terminal }),
  agentTree: (sessionId: string) => invoke<AgentNode | null>('agent_tree', { sessionId }),
  gitHistory: (workspaceId: string) => invoke<GitHistory | null>('git_history', { workspaceId }),
  gitIndexStatus: (workspaceId: string) => invoke<GitIndexStatus | null>('git_index_status', { workspaceId }),
  gitIndexDiff: (workspaceId: string, path: string, area: GitIndexArea) =>
    invoke<string>('git_index_diff', { workspaceId, path, area }),
  commitChanges: (workspaceId: string, commit: string) =>
    invoke<(ChangedFile & { original: string | null })[]>('git_commit_changes', { workspaceId, commit }),
  commitFileDiff: (workspaceId: string, commit: string, path: string, original?: string) =>
    invoke<string>('git_commit_file_diff', { workspaceId, commit, path, original }),
  branchChanges: (workspaceId: string, base: string) =>
    invoke<(ChangedFile & { original: string | null })[]>('git_branch_changes', { workspaceId, base }),
  branchFileDiff: (workspaceId: string, base: string, path: string, original?: string) =>
    invoke<string>('git_branch_file_diff', { workspaceId, base, path, original }),
  projectFilesChanged: (projectId: string, workspaceId?: string) => invoke<ChangedFile[]>('project_files_changed', { projectId, workspaceId }),
  editorLspOpen: (session: string, projectId: string, workspaceId: string | undefined, path: string, text: string) =>
    invoke<void>('editor_lsp_open', { session, projectId, workspaceId, path, text }),
  editorLspHover: (session: string, text: string, line: number, character: number) =>
    invoke<string | null>('editor_lsp_hover', { session, text, line, character }),
  editorLspClose: (session: string) => invoke<void>('editor_lsp_close', { session }),
};
