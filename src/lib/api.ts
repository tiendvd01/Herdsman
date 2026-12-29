// Wrapper có kiểu cho các Tauri command.
import { Channel, invoke } from '@tauri-apps/api/core';
import { translated } from './i18n';
import { sessionScroll } from './sessionScroll';
import type {
  AccountUsageSnapshot,
  UsageRow,
  AgentEvent,
  ModelList,
  ModelOption,
  SlashCommandInfo,
  AgentNode,
  AppInfo,
  ThemeFile,
  BranchInfo,
  GitChange,
  GitHistory,
  OrchestrationWorker,
  ChangedFile,
  FolderRef,
  PermissionMode,
  Place,
  Project,
  ProjectAction,
  ProjectSettings,
  Provider,
  ProviderStatus,
  SearchHit,
  StoredHistoryEntry,
  ClaudeHit,
  CodexHistoryEntry,
  Session,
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

export type GitIndexStatus = Record<GitIndexArea, GitChange[]>;

/** A file that the agents remember something with. */
export interface Memory {
  path: string;
  name: string;
  description: string;
  /** From the notes that Claude keeps about a project, not from the instructions. */
  auto: boolean;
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
  /** What a server of the repository runs or calls. The user has to see it before Herdsman does that. */
  target?: string;
  /** false when this project turned the server off for new Claude sessions. */
  enabled: boolean;
}

export interface McpCatalog {
  servers: McpServerView[];
  native: NativeMcpServer[];
}

/** A server that Herdsman manages has an ID, and one of Claude a scope. The built-in one has neither. */
export interface McpServerRef {
  name: string;
  id?: string;
  scope?: NativeMcpServer['scope'];
  target?: string;
}

/** The part of JSON Schema that the app shows. */
export interface McpInput {
  type?: string | string[];
  description?: string;
  enum?: unknown[];
  const?: unknown;
  maxLength?: number;
  properties?: Record<string, McpInput>;
  required?: string[];
  items?: McpInput;
  anyOf?: McpInput[];
  oneOf?: McpInput[];
  allOf?: McpInput[];
}

export interface McpTool {
  name: string;
  description?: string;
  inputSchema: McpInput;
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

/** A question with its answer, both in Markdown, which comes back for review. */
export interface Note {
  id: string;
  question: string;
  answer: string;
  /** When it comes back, in ms. */
  dueAt: number;
  /** What the reviews say about the memory of the user. See `remember`. Null before the first one. */
  stability: number | null;
  difficulty: number | null;
  reviewedAt: number | null;
  createdAt: number;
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
  createdAt?: string;
  author: GitHubActor | null;
  body: string;
}

/** An issue or a pull request that GitHub notified the user about. */
export interface InboxItem<Reason extends string = string> {
  threadId: string;
  /** The account that GitHub notified. */
  account: string;
  repository: string;
  number: number;
  title: string;
  /** What somebody did last that calls the user. */
  reason: Reason;
  unread: boolean;
  updatedAt: string;
  /** Who did it, or null when GitHub does not tell. */
  actor: GitHubActor | null;
  actedAt: string;
  /** The comment, when that is what somebody did. Null also for a mention in the description. */
  commentId: number | null;
}

export type IssueMention = InboxItem<'mention' | 'assign'>;

export interface PullRequestUpdate extends InboxItem<'mention' | 'assign' | 'review_requested' | 'approved' | 'changes_requested' | 'comment'> {
  lastReadAt: string | null;
  /** Null when GitHub does not tell. */
  state: 'OPEN' | 'CLOSED' | 'MERGED' | null;
  isDraft: boolean;
}

/** Somebody on GitHub, as a list shows them. */
export interface GitHubActor { login: string; avatarUrl?: string | null }

/** An account that GitHub CLI is signed in to. */
export interface GitHubAccount {
  login: string;
  /** The repositories of the projects that it works on; null when GitHub did not answer. */
  repositories: string[] | null;
}

export type MergeMethod = 'SQUASH' | 'MERGE' | 'REBASE';

interface Nodes<T> { nodes: T[] }
export interface GitHubLabel { id: string; name: string; color: string }
export interface GitHubPerson extends GitHubActor { id: string }

interface ItemBase {
  id: string;
  viewerCanClose: boolean;
  viewerCanReopen: boolean;
  viewerCanLabel: boolean;
  labels: Nodes<GitHubLabel>;
}

export interface IssueItem extends ItemBase {
  state: 'OPEN' | 'CLOSED';
  viewerCanAssign: boolean;
  assignees: Nodes<GitHubPerson>;
}

export interface PullItem extends ItemBase {
  state: 'OPEN' | 'CLOSED' | 'MERGED';
  viewerCanUpdate: boolean;
  viewerDidAuthor: boolean;
  author: GitHubActor | null;
  isDraft: boolean;
  mergeable: 'MERGEABLE' | 'CONFLICTING' | 'UNKNOWN';
  headRefOid: string;
  changedFiles: number;
  /** Null when GitHub has none, for example because the repository requires no review. */
  reviewDecision: string | null;
  mergedAt: string | null;
  mergedBy: GitHubActor | null;
  reviewRequests: Nodes<{ requestedReviewer: { login?: string; name?: string; avatarUrl?: string | null } | null }>;
  latestReviews: Nodes<{ state: string; author: GitHubActor | null }>;
  /** The latest 50. */
  comments: Nodes<{ id: string; url: string; createdAt: string; body: string; author: GitHubActor | null }>;
}

/** What somebody did on a pull request or an issue, besides writing. */
export type GitHubEvent = { id: string; createdAt: string; actor: GitHubActor | null } & (
  | { __typename: 'ReopenedEvent' | 'MergedEvent' | 'ReadyForReviewEvent' | 'ConvertToDraftEvent' }
  | { __typename: 'ClosedEvent'; stateReason: string | null }
  | { __typename: 'LabeledEvent' | 'UnlabeledEvent'; label: { name: string } }
  | { __typename: 'AssignedEvent' | 'UnassignedEvent'; assignee: { login: string } | null }
  | { __typename: 'ReviewRequestedEvent'; requestedReviewer: { login?: string; name?: string } | null }
  | { __typename: 'RenamedTitleEvent'; currentTitle: string }
  | { __typename: 'CrossReferencedEvent'; source: { number: number; url: string; repository: { nameWithOwner: string } } }
);

/** What the account may do on a pull request or an issue, with its labels and people. */
export interface GitHubItem<Item extends IssueItem | PullItem> {
  viewerPermission: 'ADMIN' | 'MAINTAIN' | 'WRITE' | 'TRIAGE' | 'READ' | null;
  viewerDefaultMergeMethod: MergeMethod;
  squashMergeAllowed: boolean;
  mergeCommitAllowed: boolean;
  rebaseMergeAllowed: boolean;
  item: Item;
}

export type GitHubItemAction =
  | { type: 'comment'; body: string }
  | { type: 'merge'; method: MergeMethod; head: string }
  | { type: 'review'; approve: boolean; body: string }
  | { type: 'markReady' }
  | { type: 'close' | 'reopen'; pull: boolean }
  | { type: 'label' | 'assignee'; id: string; on: boolean }
  | { type: 'reviewer'; id: string }
  /** `head` is the commit that `line` belongs to. The left side has the deleted lines. */
  | { type: 'lineComment'; head: string; path: string; line: number; side: 'LEFT' | 'RIGHT'; body: string }
  | { type: 'reply'; thread: string; body: string };

export interface PullRequestFile {
  filename: string;
  previous_filename: string | null;
  status: string;
  additions: number;
  deletions: number;
  /** Null for a binary file, a large diff or a plain rename. */
  patch: string | null;
}

/** An issue of a repository. */
export interface GitHubIssue {
  number: number;
  title: string;
  createdAt: string;
  updatedAt: string;
  stateReason: 'COMPLETED' | 'NOT_PLANNED' | 'DUPLICATE' | 'REOPENED' | null;
  author: GitHubActor | null;
  assignees: Nodes<GitHubActor>;
  comments: { totalCount: number };
}

export interface RepositoryIssues {
  repository: string;
  account: string;
  issues: Part<GitHubIssue[]>;
}

/** An answer of GitHub, or why there is none. */
export type Part<T> = { data?: T; error?: ApiError };

export interface ApiError {
  code: string;
  message: string;
}

export function errMsg(e: unknown): string {
  return translated(e && typeof e === 'object' && 'message' in e ? String((e as ApiError).message) : String(e));
}

export function errCode(e: unknown): string | undefined {
  if (e && typeof e === 'object' && 'code' in e) return String((e as ApiError).code);
  return undefined;
}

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

/** The tab of the side panel that a new terminal joins, and whether its terminals are below each other from then on. */
export interface TerminalSplit {
  tab: string;
  stacked: boolean;
}

export interface BinaryIntegration {
  name: string;
  path: string | null;
  status: 'connected' | 'disconnected' | 'detected' | 'missing';
  version: string | null;
}

interface ProcessUsage {
  pid: number;
  cpu_percent: number | null;
  memory_bytes: number;
}

interface ProcessSnapshot {
  processes: ManagedProcess[];
  total_memory_bytes: number;
}

/** The whole machine; the disk is the one that holds the app's data. */
export interface SystemUsage {
  cpu_percent: number;
  logical_cpus: number;
  used_memory_bytes: number;
  total_memory_bytes: number;
  disk_available_bytes: number;
  disk_total_bytes: number;
}

export interface ManagedProcess {
  address: string;
  leftover: boolean;
  name: string;
  project: string | null;
  session: Session | null;
  cwd: string;
  pid: number | null;
  created_ms: number | null;
  usage: ProcessUsage[];
}

export interface OpenHcTerminal {
  address: string;
  kind: 'session' | 'terminal' | 'floating-terminal' | 'child';
  /** null when it belongs to no project. */
  project_id: string | null;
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
  systemUsage: () => invoke<SystemUsage>('system_usage'),
  openWebUrl: (url: string) => invoke<void>('open_web_url', { url }),
  /** Opens the home folder without a folder. */
  openInRex: (folder: FolderRef | null) =>
    invoke<void>('open_in_rex', { projectId: folder?.projectId, sessionId: folder?.sessionId }),
  openTerminalWindow: (folder: FolderRef | null) =>
    invoke<void>('open_terminal_window', { projectId: folder?.projectId, sessionId: folder?.sessionId }),
  floatingTerminalCreate: (folder: FolderRef | null) =>
    invoke<TerminalRef>('floating_terminal_create', { projectId: folder?.projectId, sessionId: folder?.sessionId }),
  floatingTerminalStop: (address: string) => invoke<void>('floating_terminal_stop', { address }),
  floatingTerminalList: () => invoke<TerminalRef[]>('floating_terminal_list'),
  floatingTerminalAttach: (id: string, address: string, rows: number, cols: number, onOutput: (bytes: ArrayBuffer) => void) =>
    invoke<void>('floating_terminal_attach', { id, address, rows, cols, output: new Channel(onOutput) }),

  folderTerminalList: ({ projectId, sessionId }: FolderRef) =>
    invoke<TerminalRef[]>('folder_terminal_list', { projectId, sessionId }),
  folderTerminalCreate: ({ projectId, sessionId }: FolderRef, split?: TerminalSplit) =>
    invoke<TerminalRef>('folder_terminal_create', { projectId, sessionId, split }),
  folderTerminalStop: ({ projectId, sessionId }: FolderRef, address: string) =>
    invoke<void>('folder_terminal_stop', { projectId, sessionId, address }),
  folderTerminalAttach: (id: string, { projectId, sessionId }: FolderRef, address: string, rows: number, cols: number, onOutput: (bytes: ArrayBuffer) => void) =>
    invoke<void>('folder_terminal_attach', { id, projectId, sessionId, address, rows, cols, output: new Channel(onOutput) }),
  folderTerminalDetach: (id: string) => invoke<void>('folder_terminal_detach', { id }),
  folderTerminalInput: (id: string, data: Uint8Array) =>
    invoke<void>('folder_terminal_input', { id, data: Array.from(data) }),
  folderTerminalResize: (id: string, rows: number, cols: number) =>
    invoke<void>('folder_terminal_resize', { id, rows, cols }),

  projectFiles: ({ projectId, sessionId }: FolderRef, path: string) =>
    invoke<ProjectFileEntry[]>('project_files_list', { projectId, sessionId, path }),
  /** `worktree` is where a session will start that does not exist yet. */
  projectFilesSearch: ({ projectId, sessionId, worktree }: FolderRef & { worktree?: string }, query: string, fuzzy?: boolean) =>
    invoke<ProjectFileEntry[]>('project_files_search', { projectId, sessionId, query, ...(worktree && { worktree }), ...(fuzzy && { fuzzy }) }),
  projectFileRead: ({ projectId, sessionId }: FolderRef, path: string) =>
    invoke<ProjectFileDocument>('project_file_read', { projectId, sessionId, path }),
  sessionFileExists: (sessionId: string, path: string, allowExternal?: boolean) =>
    invoke<boolean>('session_file_exists', { sessionId, path, allowExternal }),
  sessionFileRead: (sessionId: string, path: string, allowExternal?: boolean) =>
    invoke<{ projectId: string; path: string; document: ProjectFileDocument }>('session_file_read', { sessionId, path, allowExternal }),
  sessionFileImage: (sessionId: string, path: string) =>
    invoke<ArrayBuffer>('session_file_image', { sessionId, path }),
  sessionFileReveal: (sessionId: string, path: string) =>
    invoke<void>('session_file_reveal', { sessionId, path }),
  absoluteFileRead: (path: string) =>
    invoke<ProjectFileDocument>('absolute_file_read', { path }),
  absoluteFileReveal: (path: string) =>
    invoke<void>('absolute_file_reveal', { path }),
  absoluteFileSave: (path: string, baseline: string, text: string) =>
    invoke<void>('absolute_file_save', { path, baseline, text }),
  absoluteFilesSearch: (path: string, fuzzy?: boolean) =>
    invoke<ProjectFileEntry[]>('absolute_files_search', { path, ...(fuzzy && { fuzzy }) }),
  projectFileSave: ({ projectId, sessionId }: FolderRef, path: string, baseline: string, text: string) =>
    invoke<void>('project_file_save', { projectId, sessionId, path, baseline, text }),

  appInfo: () => invoke<AppInfo>('app_info'),
  binaryIntegrations: () => invoke<BinaryIntegration[]>('binary_integrations'),
  issueMentions: (githubAccount: string | null) => invoke<IssueMention[]>('issue_mentions', { githubAccount }),
  pullRequestInbox: (githubAccount: string | null) => invoke<PullRequestUpdate[]>('pull_request_inbox', { githubAccount }),
  issueMentionContext: (account: string, repository: string, number: number) =>
    invoke<IssueMentionContext>('issue_mention_context', { account, repository, number }),
  issueMentionMarkRead: (account: string, threadId: string) =>
    invoke<void>('issue_mention_mark_read', { account, threadId }),
  issueMentionOpen: (repository: string, number: number, commentId?: number | null) =>
    invoke<void>('issue_mention_open', { repository, number, commentId: commentId ?? null }),
  issueList: (githubAccount: string | null, closed: boolean) => invoke<RepositoryIssues[]>('issue_list', { githubAccount, closed }),
  githubItem: <Item extends IssueItem | PullItem>(account: string, repository: string, number: number) =>
    invoke<GitHubItem<Item>>('github_item', { account, repository, number }),
  githubEvents: (account: string, repository: string, number: number) =>
    invoke<GitHubEvent[]>('github_events', { account, repository, number }),
  githubItemOptions: (account: string, repository: string, search: string) =>
    invoke<{ labels: Nodes<GitHubLabel>; assignableUsers: Nodes<GitHubPerson> }>('github_item_options', { account, repository, search }),
  githubItemAction: (account: string, id: string, action: GitHubItemAction) =>
    invoke<void>('github_item_action', { account, id, action }),
  /** Fails when `head` is not the latest commit. */
  pullRequestFiles: (account: string, repository: string, number: number, head: string) =>
    invoke<PullRequestFile[]>('pull_request_files', { account, repository, number, head }),
  /** Newest first. */
  notesList: () => invoke<Note[]>('notes_list'),
  /** Claude writes up to three notes about `material`, a passage or a few words. None when it finds nothing to remember. */
  noteWrite: (material: string, model: string, dueAt: number) => invoke<Note[]>('note_write', { material, model, dueAt }),
  noteSave: (note: Note) => invoke<void>('note_save', { note }),
  noteRemove: (id: string) => invoke<void>('note_remove', { id }),
  githubAccounts: () => invoke<GitHubAccount[]>('github_accounts'),
  /** Gives the login of the added account, or null when the sign-in was cancelled. */
  githubSignIn: (onCode: (code: string) => void) => invoke<string | null>('github_sign_in', { onCode: new Channel(onCode) }),
  githubSignInCancel: () => invoke<void>('github_sign_in_cancel'),
  githubSignOut: (login: string) => invoke<void>('github_sign_out', { login }),
  githubAttachment: (account: string, url: string) => invoke<ArrayBuffer>('github_attachment', { account, url }),
  fontFamilies: () => invoke<string[]>('font_families'),
  terminalFontData: (family: string) => invoke<ArrayBuffer>('terminal_font_data', { family }),
  themeFiles: () => invoke<ThemeFile[]>('theme_files'),
  notificationsRequestPermission: () => invoke<void>('notifications_request_permission'),
  /** A click on it opens the session, or the issue or the pull request of a GitHub notification. */
  notify: (title: string, body: string, sound: boolean, sessionId?: string, thread?: { issueThread: string } | { pullThread: string }) =>
    invoke<boolean>('notify', { title, body, sound, sessionId: sessionId ?? null, ...thread }),
  settingsGet: (key: string) => invoke<string | null>('settings_get', { key }),
  settingsSet: (key: string, value: string) => invoke<void>('settings_set', { key, value }),

  projectSkillCatalog: (projectId: string) =>
    invoke<ProjectSkillCatalog>('project_skill_catalog', { projectId }),
  projectSkillChange: (projectId: string, change: ProjectSkillChange) =>
    invoke<void>('project_skill_change', { projectId, change }),
  /** The files in the folder of a skill, at most 100, by their paths in it. */
  skillFiles: (projectId: string, path: string) => invoke<ProjectFileEntry[]>('skill_files', { projectId, path }),
  skillFileRead: (projectId: string, path: string) =>
    invoke<ProjectFileDocument>('skill_file_read', { projectId, path }),
  skillFileSave: (projectId: string, path: string, baseline: string, text: string) =>
    invoke<void>('skill_file_save', { projectId, path, baseline, text }),
  /** Without a project it is the memory that all projects share. The same goes for the four below. */
  memoryList: (projectId?: string) => invoke<Memory[]>('memory_list', { projectId }),
  memoryRead: (projectId: string | undefined, path: string) => invoke<ProjectFileDocument>('memory_read', { projectId, path }),
  memorySave: (projectId: string | undefined, path: string, baseline: string, text: string) =>
    invoke<void>('memory_save', { projectId, path, baseline, text }),
  /** Moves the file to the Trash, and takes away the lines that are there only for it. */
  memoryDelete: (projectId: string | undefined, path: string) => invoke<void>('memory_delete', { projectId, path }),
  /** Returns the path of the new file, which Claude reads from now on. */
  memoryAdd: (projectId: string | undefined, title: string, text: string) => invoke<string>('memory_add', { projectId, title, text }),
  mcpCatalog: (projectId: string) => invoke<McpCatalog>('mcp_catalog', { projectId }),
  /** The tools that an agent gets. The server is started or called for this. */
  mcpTools: (projectId: string, server: McpServerRef) => invoke<McpTool[]>('mcp_tools', { projectId, server }),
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
  /** The picture that the user chose, else the favicon or logo in the folder of the project; empty when it has none. */
  projectIcon: (projectId: string) => invoke<ArrayBuffer>('project_icon', { projectId }),
  /** Shows the letter in this color; null shows the picture again. */
  projectColorSet: (projectId: string, color: number | null) => invoke<Project>('project_color_set', { projectId, color }),
  /** Shows a copy of the picture in this file; null makes the project look as at the start. */
  projectPictureSet: (projectId: string, file: string | null) => invoke<Project>('project_picture_set', { projectId, file }),

  /** Also those that the user removed. */
  providerList: () => invoke<Provider[]>('provider_list'),
  /** Without a home the provider uses the default folder of the CLI. The home of a removed provider brings that one back. */
  providerAdd: (values: { engine: 'claude' | 'codex' } & Pick<Provider, 'name' | 'color' | 'home'>) => invoke<Provider>('provider_add', values),
  /** A secret without a value keeps the one that is stored. A name that is left out of `env` goes with its secret. */
  providerChange: (id: string, change: Partial<Pick<Provider, 'name' | 'color' | 'enabled' | 'binary' | 'args' | 'env' | 'usage' | 'models' | 'compact_idle' | 'compact_ahead' | 'compact_at'>>) =>
    invoke<Provider>('provider_change', { id, change }),
  providerRemove: (id: string) => invoke<void>('provider_remove', { id }),
  providerStatus: (id: string) => invoke<ProviderStatus>('provider_status', { id }),
  /** The CLI asks for the sign-in in this terminal, which attaches and stops like a floating one. */
  providerSignIn: (id: string) => invoke<TerminalRef>('provider_sign_in', { id }),
  /** Gives what the CLI said. */
  providerUpdate: (id: string) => invoke<string>('provider_update', { id }),

  worktreeList: (projectId: string) => invoke<Worktree[]>('worktree_list', { projectId }),
  /** Without a project it lists the models that the provider offers anywhere. */
  modelCatalog: (projectId: string | null, provider: string) =>
    invoke<ModelList & { default_reasoning_efforts?: ModelOption['reasoning_efforts']; commands?: SlashCommandInfo[] }>('model_catalog', { projectId, provider }),
  openInZed: ({ projectId, sessionId }: FolderRef) => invoke<void>('open_in_zed', { projectId, sessionId }),
  projectSettingsGet: (projectId: string) =>
    invoke<ProjectSettings & { default_branch_instructions: string }>('project_settings_get', { projectId }),
  projectSettingsSet: (projectId: string, settings: ProjectSettings) =>
    invoke<ProjectSettings & { default_branch_instructions: string }>('project_settings_set', { projectId, settings }),
  projectActionList: (projectId: string) => invoke<ProjectAction[]>('project_action_list', { projectId }),
  /** Adds the action when it has no ID. */
  projectActionSave: (projectId: string, action: Omit<ProjectAction, 'id'> & { id?: string }) =>
    invoke<ProjectAction>('project_action_save', { projectId, action }),
  projectActionDelete: (projectId: string, id: string) => invoke<void>('project_action_delete', { projectId, id }),
  /** Returns the terminal in which the action runs, also when it was running already. */
  projectActionRun: ({ projectId, sessionId }: FolderRef, id: string) =>
    invoke<TerminalRef>('project_action_run', { projectId, sessionId, id }),
  folderCommandRun: ({ projectId, sessionId }: FolderRef, command: string) =>
    invoke<TerminalRef>('folder_command_run', { projectId, sessionId, command }),
  gitBranches: ({ projectId, sessionId }: FolderRef) => invoke<BranchInfo>('git_branches', { projectId, sessionId }),
  gitRemoteBranches: (projectId: string) => invoke<string[]>('git_remote_branches', { projectId }),
  gitRemoteStatus: ({ projectId, sessionId }: FolderRef) => invoke<GitRemoteStatus | null>('git_remote_status', { projectId, sessionId }),
  gitPushBranch: ({ projectId, sessionId }: FolderRef, expectedBranch: string, expectedHead: string) =>
    invoke<void>('git_push_branch', { projectId, sessionId, expectedBranch, expectedHead }),
  projectSwitchBranch: ({ projectId, sessionId }: FolderRef, branch: string) =>
    invoke<void>('project_switch_branch', { projectId, sessionId, branch }),

  orchestrationWorkers: (sessionId: string) =>
    invoke<OrchestrationWorker[]>('orchestration_workers', { sessionId }),
  orchestrationOpenWorker: (sessionId: string, dispatchId: string) =>
    invoke<Session>('orchestration_open_worker', { sessionId, dispatchId }),
  orchestrationStopWorker: (sessionId: string, dispatchId: string) =>
    invoke<void>('orchestration_stop_worker', { sessionId, dispatchId }),
  orchestrationCoordinator: (sessionId: string) =>
    invoke<Session | null>('orchestration_coordinator', { sessionId }),
  /** The listed sessions of all projects. */
  sessionList: () => invoke<Session[]>('session_list'),
  sideChatList: () => invoke<Session[]>('side_chat_list'),
  /** Opens a side chat, which knows the conversation up to now. */
  sideChatOpen: (id: string) => invoke<Session>('side_chat_open', { id }),
  sessionRename: (id: string, title: string) => invoke<void>('session_rename', { id, title }),
  /** Files with uncommitted changes that are lost when the worktree of this session is deleted. */
  worktreeDirtyFiles: (id: string) => invoke<string[]>('worktree_dirty_files', { id }),
  /** The last commit of the branch of a worker, and the subjects of its commits that nothing else has. `merged`: the last commit of its merged pull request. */
  workerBranchEnd: (id: string, merged?: string) => invoke<{ head: string; commits: string[] } | null>('worker_branch_end', { id, merged }),
  /** IDs of the sessions in the same Git checkout, whose files a branch switch there changes. */
  sessionCheckoutPeers: ({ projectId, sessionId }: FolderRef) =>
    invoke<string[]>('session_checkout_peers', { projectId, sessionId }),
  sessionGet: (id: string) => invoke<Session>('session_get', { id }),
  sessionExportDiagnostics: (id: string) => invoke<boolean>('session_export_diagnostics', { id }),
  /** `startId` names the start for its session:starting events and for cancelling it. */
  sessionCreate: (values: { projectId: string; place: Place; provider: string; permissionMode?: PermissionMode; title?: string; startId?: string }) =>
    invoke<Session>('session_create', values),
  /** Whether a session gets its deleted worktree back when it is continued. Else it moves to the project folder. */
  sessionRestoresWorktree: (id: string) => invoke<string | null>('session_restores_worktree', { id }),
  /** False when the agent is starting already. */
  sessionCreateCancel: (startId: string) => invoke<boolean>('session_create_cancel', { startId }),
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
  sessionEditPrompt: (id: string, beforeSeq: number, text: string, editId: string) => invoke<void>('session_edit_prompt', { id, beforeSeq, text, editId }),
  sessionFork: (id: string, requestId: string, throughSeq?: number) => invoke<Session>('session_fork', { id, requestId, throughSeq }),
  sessionListCommands: (id: string) => invoke<{ commands: SlashCommandInfo[] }>('session_list_commands', { id }),
  accountUsage: (provider: string) => invoke<AccountUsageSnapshot | null>('account_usage', { provider }),
  /** The tokens of agent turns since a time, by hour, session, provider and model. */
  usageReport: (since: number) => invoke<UsageRow[]>('usage_report', { since }),
  sessionSetModel: (id: string, model: string) => invoke<void>('session_set_model', { id, model }),
  sessionSetFastMode: (id: string, enabled: boolean) => invoke<void>('session_set_fast_mode', { id, enabled }),
  /** Gives the session to another provider, or leaves it as it is and says why. */
  sessionSwitchAgent: (id: string, provider: string, model: string) => invoke<Session>('session_switch_agent', { id, provider, model }),
  sessionSetReasoningEffort: (id: string, effort: string | null, model: string | null, previous: string | null, automatic?: boolean) =>
    invoke<void>('session_set_reasoning_effort', { id, effort, model, previous, automatic }),
  sessionResume: (id: string) => invoke<Session>('session_resume', { id }),
  /** Returns the reason when the worktree or the branch was to be deleted and stays. */
  sessionClose: async (id: string, options: { keep_children?: boolean; delete_worktree?: boolean; confirm_dirty?: boolean; delete_session?: boolean; delete_branch?: string } = {}) => {
    const kept = await invoke<string | null>('session_close', { id, options });
    sessionScroll.delete(id);
    return kept;
  },
  sessionKill: (id: string) => invoke<void>('session_kill', { id }),
  // These cover all projects without a project.
  search: (query: string, projectId?: string) => invoke<SearchHit[]>('search', { query, projectId }),
  historyStored: (query: string, projectId?: string) =>
    invoke<StoredHistoryEntry[]>('history_stored', { query, projectId }),
  historyCodex: (provider: string, projectId?: string) => invoke<CodexHistoryEntry[]>('history_codex', { provider, projectId }),
  claudeSearch: (query: string, projectId?: string) => invoke<ClaudeHit[]>('claude_search', { query, projectId }),
  codexHistoryOpen: (threadId: string, cwd: string, title: string, provider: string) =>
    invoke<Session>('codex_history_open', { threadId, cwd, title, provider }),
  claudeOpen: (claudeSessionId: string, provider: string) => invoke<Session>('claude_open', { claudeSessionId, provider }),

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
  gitHistory: ({ projectId, sessionId }: FolderRef) => invoke<GitHistory | null>('git_history', { projectId, sessionId }),
  gitIndexStatus: ({ projectId, sessionId }: FolderRef) => invoke<GitIndexStatus | null>('git_index_status', { projectId, sessionId }),
  gitIndexDiff: ({ projectId, sessionId }: FolderRef, path: string, area: GitIndexArea) =>
    invoke<string>('git_index_diff', { projectId, sessionId, path, area }),
  commitChanges: ({ projectId, sessionId }: FolderRef, commit: string) =>
    invoke<GitChange[]>('git_commit_changes', { projectId, sessionId, commit }),
  commitFileDiff: ({ projectId, sessionId }: FolderRef, commit: string, path: string, original?: string) =>
    invoke<string>('git_commit_file_diff', { projectId, sessionId, commit, path, original }),
  branchChanges: ({ projectId, sessionId }: FolderRef, base: string) =>
    invoke<GitChange[]>('git_branch_changes', { projectId, sessionId, base }),
  branchFileDiff: ({ projectId, sessionId }: FolderRef, base: string, path: string, original?: string) =>
    invoke<string>('git_branch_file_diff', { projectId, sessionId, base, path, original }),
  projectFilesChanged: ({ projectId, sessionId }: FolderRef) => invoke<ChangedFile[]>('project_files_changed', { projectId, sessionId }),
  editorLspOpen: (session: string, { projectId, sessionId }: FolderRef, path: string, text: string) =>
    invoke<void>('editor_lsp_open', { session, projectId, sessionId, path, text }),
  editorLspHover: (session: string, text: string, line: number, character: number) =>
    invoke<string | null>('editor_lsp_hover', { session, text, line, character }),
  editorLspClose: (session: string) => invoke<void>('editor_lsp_close', { session }),
  /** Whether keys go past the programs that compose letters. */
  secureInput: (on: boolean) => invoke<void>('secure_input', { on }),
  /** The blur of the desktop behind this window; null gives it back to macOS. */
  windowBlur: (radius: number | null) => invoke<void>('window_blur', { radius }),
};
