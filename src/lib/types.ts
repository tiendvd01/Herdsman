// Kiểu dữ liệu khớp backend Rust (src-tauri/src/store.rs, commands.rs) và AgentEvent.
import type { PermissionReq } from '@/stores/useSessionStore';

export type SessionStatus = 'idle' | 'working' | 'blocked' | 'done' | 'error';
export type PermissionMode = 'ask' | 'accept_edits' | 'auto' | 'bypass' | 'custom';
export type Engine = 'claude' | 'codex' | 'echo';

/** An account of an agent. The two from the start have the names of their engines as IDs. */
export interface Provider {
  id: string;
  engine: Engine;
  name: string;
  /** 1 to 6: one of the colours of the projects. */
  color: number | null;
  enabled: boolean;
  /** Stays in the list, so that its sessions can name it. */
  removed: boolean;
  binary: string | null;
  home: string | null;
  args: string[];
  /** The value of a secret is null. */
  env: { name: string; value: string | null; secret: boolean }[];
  /** Whether the app may read its usage. */
  usage: boolean;
  models: ModelPreferences;
  /** Whether the first message after a long break compacts a large conversation of Claude. */
  compact_idle: boolean;
  /** Whether Claude writes the summary of a compaction ahead while it works. */
  compact_ahead: boolean;
  /** The size in tokens near which Claude compacts by itself. Null leaves it to Claude. */
  compact_at: number | null;
}

/** What the user set for the models of a provider, by their values. */
export interface ModelPreferences {
  hidden: string[];
  favorites: string[];
  order: string[];
  /** Models that the CLI does not list. */
  custom: string[];
}

export interface ProviderStatus {
  binary: string | null;
  /** The app downloaded the program. */
  managed: boolean;
  home: string | null;
  version: string | null;
  /** The newest version that this installation can get. Null when it could not be found out. */
  newest: string | null;
  /** Null when it could not be found out. */
  signed_in: boolean | null;
  account: string | null;
  plan: string | null;
  method: 'subscription' | 'api_key' | 'other' | null;
  problem: string | null;
}

export interface OrchestrationWorker {
  id: string;
  worker_session_id: string | null;
  title: string;
  spec: string;
  engine: 'claude' | 'codex';
  /** Null until its session exists. */
  provider_id: string | null;
  branch: string;
  state: 'starting' | 'delivering' | 'running' | 'blocked' | 'awaiting_report' | 'disconnected' | 'succeeded' | 'failed' | 'stopped';
  model: string | null;
  /** What a blocked worker waits on. */
  pending: PermissionReq[];
  note: string | null;
  result: string | null;
  created_at: number;
  started_at: number | null;
  finished_at: number | null;
}

export interface Project {
  id: string;
  name: string;
  path: string;
  sort: number;
  created_at: number;
  missing: boolean;
  closed?: boolean;
  /** One of the project colors, 1 to 6, for its letter instead of a picture. */
  color?: number | null;
}

/** Folder in which files, Git and terminals work: that of a session, else that of the project. */
export interface Folder {
  projectId: string;
  sessionId?: string;
  path: string;
}
/** What the backend needs to know of a folder. */
export type FolderRef = Pick<Folder, 'projectId' | 'sessionId'>;

/** Linked worktree of a project, as Git lists it now. */
export interface Worktree {
  path: string;
  /** null for a detached checkout. */
  branch: string | null;
}

/** A command that the user saved for a project. */
export interface ProjectAction {
  id: string;
  name: string;
  command: string;
  /** Runs in each worktree that the app creates. */
  on_worktree_create: boolean;
}

/** Where a new branch starts. A remote branch is named with its remote and fetched first. */
export type BaseRef = { kind: 'local' | 'remote'; name: string } | { kind: 'commit'; sha: string };

/** What the user sets for one project. */
export interface ProjectSettings {
  /** New sessions start in a new worktree instead of the project folder. */
  new_worktree: boolean;
  /** What Haiku follows when it names a branch; null for the default instructions. */
  branch_instructions: string | null;
  /** Preselects deleting the worktree when its last session is settled. */
  delete_on_close: boolean;
  /** Deletes a worktree when the pull request of its branch is merged. */
  delete_merged: boolean;
  /** Deletes a worktree that no session used for so many days. */
  delete_after_days: number | null;
}

/** Where a new session runs. */
export type Place =
  | { kind: 'project' }
  | { kind: 'new_branch'; branch: string; base_branch?: string }
  | { kind: 'new_branch_from_ref'; branch: string; base_ref: BaseRef }
  /** A new branch that is named after the first message; `words` are for its name when Haiku has none. */
  | { kind: 'named_branch'; message: string; words: string; base_ref?: BaseRef }
  | { kind: 'branch'; branch: string }
  | { kind: 'worktree'; path: string };

export interface Session {
  id: string;
  project_id: string;
  work_dir: string;
  /** false when the session runs in the project folder. */
  worktree: boolean;
  /** Branch at the start; the current one comes from Git. */
  branch: string | null;
  engine: Engine;
  provider_id: string;
  hc_terminal: string | null;
  title: string | null;
  status: SessionStatus;
  permission_mode: PermissionMode;
  model: string | null;
  reasoning_effort?: string | null;
  engine_session_id: string | null;
  /** The conversations of the providers that the session left. */
  earlier_threads: { engine: Engine; provider_id: string; engine_session_id: string | null }[];
  last_seen_seq: number;
  completion_seq?: number;
  /** In the session list; false once the user settled it. */
  listed: boolean;
  /** The agent went to sleep after a quiet time; using it wakes it. */
  asleep?: boolean;
  /** Session that started this one as a worker. */
  coordinator_id: string | null;
  /** The session beside which this one is a side chat. */
  side_of: string | null;
  folder_missing: boolean;
  /** End of the last finished turn. */
  completed_at: number | null;
  /** Start of the turn while the agent works, moved on by the time it waited for the user. */
  working_since?: number | null;
  /** The status is `working`, but the turn is over and only background commands go on. */
  waiting?: boolean;
  created_at: number;
  updated_at: number;
  ended_at: number | null;
}

export interface SearchHit {
  session_id: string;
  seq: number;
  snippet: string;
  project_id: string;
  project_name: string;
  session_title: string | null;
  side_chat: boolean;
}

export interface StoredHistoryEntry {
  session: Session;
  project_name: string;
  snippet: string | null;
}

export interface CodexHistoryEntry {
  id: string;
  cwd: string;
  name: string;
  preview: string;
  updated_at: number;
  /** null when the folder of the conversation belongs to no project. */
  project_name: string | null;
  /** The session that holds the conversation. */
  session_id: string | null;
}

/** Hit in a transcript of Claude Code, not a Herdsman/hc session. */
export interface ClaudeHit {
  claude_session_id: string;
  provider_id: string;
  session_id?: string | null;
  cwd: string | null;
  title: string | null;
  snippet: string;
  updated_at: number;
  /** null when the folder of the conversation belongs to no project. */
  project_id: string | null;
  project_name: string | null;
}

export interface AppInfo {
  hc_connected: boolean;
  hc_version: string | null;
  hc_path: string | null;
  node_path: string | null;
  data_dir: string;
}

/** Raw custom theme file from `<data_dir>/themes/`; validated in the frontend. */
export interface ThemeFile {
  file: string;
  text?: string | null;
  error?: string | null;
}

export interface AgentNode {
  terminal: string;
  title: string;
  state: string;
  status: string | null;
  kind: string | null;
  progress: number | null;
  exit_code?: number | null;
  reason?: string | null;
  children: AgentNode[];
}

export interface GitCommit {
  id: string;
  short_id: string;
  subject: string;
  /** When it was made, in milliseconds. */
  time: number;
}

export interface GitHistory {
  commits: GitCommit[];
  truncated: boolean;
}

export interface ChangedFile {
  status: string;
  path: string;
}

export interface GitChange extends ChangedFile {
  original: string | null;
  /** Lines. null for a binary file. */
  added: number | null;
  deleted: number | null;
  /** Another one when the diff of the file is another one. */
  version: string;
}

export interface BranchInfo {
  is_repo: boolean;
  branches: string[];
  checked_out: string[];
  default_branch: string | null;
  /** Where a new branch starts unless the user says otherwise, for example "origin/main". */
  default_base: string | null;
  current: string | null;
}

// ── Model switching ──
export interface ModelOption {
  value: string;
  display_name: string;
  description: string;
  resolved_model?: string;
  context_window?: number;
  reasoning_efforts?: { value: string; description?: string }[];
  /** What the engine calls its fast mode. Models without one do not have it. */
  fast_tier?: string;
}
export interface ModelList {
  models: ModelOption[];
  current: string | null;
  /** The model the engine uses when the session has none set (resolved from its "default" alias). */
  default_model?: string | null;
  default_reasoning_effort?: string | null;
  context_window?: number | null;
  /** Whether the user wants fast mode, also while the model has none. Null: the agent is from an app version without it. */
  fast_mode?: boolean | null;
}

// ── Slash commands (engine-reported: built-in + skills + custom commands) ──
export interface SlashCommandInfo {
  name: string;
  description: string;
  argument_hint: string;
  builtin: boolean;
  /** Plugin namespace when the engine reports `plugin:name`. */
  plugin?: string;
}

// ── AgentEvent ──
interface Base {
  seq: number | null;
  ts: number;
}
export interface LimitWindow {
  pct: number | null;
  resets_at: string | null;
}
export interface UsageLimits {
  five_hour?: LimitWindow | null;
  seven_day?: LimitWindow | null;
}
export interface AccountUsageSnapshot {
  ts: number;
  limits: UsageLimits;
}
/** The tokens of one session, provider and model in one UTC hour, as `usage_report` returns them. */
export interface UsageRow {
  /** The start of the hour, in milliseconds. */
  hour: number;
  session_id: string;
  project_id: string;
  /** Null when the project was deleted for good. */
  project_name: string | null;
  project_removed: boolean;
  provider_id: string;
  engine: string;
  model: string;
  /** Without cache reads and cache writes. */
  input_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
  output_tokens: number;
}

export interface ChatAttachment {
  kind?: 'file';
  name?: string;
  media_type: string;
  attachment_id?: string;
}

export interface ShellUpdate {
  status?: 'running' | 'success' | 'failed' | 'declined' | 'interrupted' | 'unknown';
  output?: string;
  exit_code?: number;
  duration_ms?: number;
  truncated?: boolean;
  unavailable?: boolean;
  background?: boolean;
}

export type ActivityKind = 'thinking' | 'plan' | 'checklist';
export type ActivityStatus = 'idle' | 'pending' | 'blocked' | 'running' | 'completed' | 'failed' | 'stopped' | 'unknown';
export interface ActivityStep {
  step: string;
  status: 'pending' | 'inProgress' | 'completed';
}

export interface PromptQueue {
  reason: string | null;
  immediate_id?: string;
  entries: {
    id: string;
    text: string;
    attachments: ChatAttachment[];
    state: 'waiting' | 'dispatching' | 'uncertain';
    /** Older agents that still run do not send it. */
    source?: string;
  }[];
}

/** `max` is what the model holds. `compacts_at` is where Claude compacts by itself: null when it does not, and left out while the agent does not know it. */
export type ContextTokens = { used: number; max: number | null; compacts_at?: number | null };

export type ToolResultPart =
  | { kind: 'text'; text: string }
  | { kind: 'image'; media_type: string; data_b64: string }
  | { kind: 'json'; value: unknown }
  | { kind: 'unsupported'; format: string };

export interface ToolContentRef {
  id: string;
  bytes: number;
}

export interface ToolResult {
  is_error: boolean;
  content: string;
  parts?: ToolResultPart[];
  content_ref?: ToolContentRef;
  status?: string;
}

export interface UserQuestion {
  id: string;
  question: string;
  /** Older agents that still run do not send it. */
  header?: string;
  options: { label: string; description: string; preview?: string }[];
  multiSelect: boolean;
  isSecret: boolean;
}

/** What is left of a question that has ended. One that was answered has no `answers` when they are secret. */
export type EndedQuestion = { question: string; answers?: string[] };

export type AgentEvent = Base &
  (
    | { type: 'history_checkpoint' }
    | { type: 'session_started'; engine: Engine; provider_id?: string; model: string | null; cwd: string; permission_mode: PermissionMode; resumed: boolean }
    | { type: 'agent_switched'; from: Engine; to: Engine; from_provider_id?: string; to_provider_id?: string; model?: string | null; seen_seq: number }
    | { type: 'engine_session'; engine_session_id?: string; model?: string | null }
    | { type: 'history_rewind'; before_seq: number; edit_id: string }
    | { type: 'user_message'; text: string; images?: ChatAttachment[]; files?: ChatAttachment[]; source: 'app' | 'hc_send' | 'steer' | 'worker'; submission_id?: string; transcript_uuid?: string; codex_turn_id?: string; agent_turn_id?: string }
    | { type: 'prompt_submission'; submission_id: string; status: 'rejected' | 'unknown'; message: string }
    | { type: 'delta'; message_id: string | null; text: string; parent_tool_use_id?: string | null }
    | { type: 'assistant_message'; message_id: string | null; blocks: { kind: 'text' | 'thinking'; text: string }[]; parent_tool_use_id?: string | null; questions?: UserQuestion[] }
    | { type: 'activity_text'; activity_id: string; activity: ActivityKind; sections?: string[]; section?: number; delta?: string; steps?: ActivityStep[]; complete?: boolean; tool_use_id?: string }
    | { type: 'activity_status'; activity_id: string; label?: string; status?: ActivityStatus; detail?: string; background?: boolean; agent_id?: string; agent_turn_id?: string; agent_tool_use_id?: string; task_tool_use_id?: string; subagent?: boolean; agent_prompt?: string; agent_model?: string; duration_ms?: number }
    | { type: 'session_notice'; message: string; tone?: 'info' | 'warning' | 'error'; usage_limit?: { resets_at?: number } | null }
    | { type: 'tool_use'; tool_use_id: string; tool: string; input: Record<string, unknown>; parent_tool_use_id?: string | null; live_shell?: boolean; preview_output?: boolean }
    | { type: 'tool_update'; tool_use_id: string; input?: Record<string, unknown>; progress?: string }
    | ({ type: 'shell_update'; tool_use_id: string; output_delta?: string } & ShellUpdate)
    | ({ type: 'tool_result'; tool_use_id: string; input?: Record<string, unknown> } & ToolResult)
    | { type: 'permission_request'; id: string; tool: string; input: Record<string, unknown>; cwd: string; tool_use_id?: string; reason?: string }
    | { type: 'permission_resolved'; id: string; decision: 'allow' | 'deny' | 'cancelled'; by: string; tool_use_id?: string; questions?: EndedQuestion[] }
    | { type: 'permission_snapshot'; ids: string[] }
    | { type: 'permission_mode_changed'; mode: PermissionMode }
    | { type: 'model_fallback'; unavailable_model: string; message: string }
    | { type: 'model_changed'; model: string; previous: string | null }
    | ({ type: 'prompt_queue' } & PromptQueue)
    | { type: 'status'; state: SessionStatus; kind: string | null; waiting?: boolean }
    | { type: 'usage_snapshot'; provider?: 'claude' | 'codex'; context_pct?: number | null; context_tokens?: ContextTokens | null; limits: UsageLimits | null }
    /** Claude started a turn by itself, so no message names it. */
    | { type: 'turn_started'; agent_turn_id: string }
    | { type: 'turn_usage'; output_tokens: number }
    | { type: 'turn_end'; interrupted: boolean; is_error?: boolean; usage?: { input_tokens: number; output_tokens: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number } | null; cost_usd?: number | null; duration_ms?: number | null; completed_at?: number; cost_scope?: 'session'; model?: string }
    | { type: 'prompt_suggestion'; text: string }
    | { type: 'project_skills_warning'; message: string }
    | { type: 'error'; code: string; message: string; recoverable: boolean }
  );
