// Hội thoại theo session, dựng từ AgentEvent (UI chỉ là cache; nguồn sự thật là event log).
import { create } from 'zustand';
import { immer } from 'zustand/middleware/immer';
import { subscribeWithSelector } from 'zustand/middleware';
import type { AccountUsageSnapshot, ActivityKind, ActivityStatus, ActivityStep, AgentEvent, ChatAttachment, ContextTokens, EndedQuestion, Engine, LimitWindow, UsageLimits, PromptQueue, PermissionMode, Session, SessionStatus, ShellUpdate, ToolResult, UserQuestion } from '@/lib/types';
import { modelLabel } from '@/lib/model';

/** An agent and the ID of its provider. */
import type { NewSession } from './useUiStore';
import { t, translated } from '@/lib/i18n';

type Agent = { engine: Engine; provider: string };

export type Item =
  | { kind: 'user'; key: string; submissionId?: string; seq?: number; text: string; images: ChatAttachment[]; source: string; ts: number } & Partial<Agent>
  | { kind: 'assistant'; key: string; seq?: number; blocks: { kind: 'text' | 'thinking'; text: string }[]; asks?: boolean; ts: number } & Partial<Agent>
  | { kind: 'question'; key: string; decision: 'allow' | 'deny' | 'cancelled'; questions: EndedQuestion[]; ts: number }
  | { kind: 'activity'; key: string; activity: ActivityKind; sections: string[]; steps?: ActivityStep[]; complete?: boolean; ts: number }
  | { kind: 'activity_status'; key: string; activityId?: string; label: string; status: ActivityStatus; statusTs?: number; detail?: string; background?: boolean; agentId?: string; agentTurnId?: string; agentToolUseId?: string; taskToolUseId?: string; subagent?: boolean; codex?: boolean; prompt?: string; model?: string; durationMs?: number; ts: number }
  | {
      kind: 'tool';
      key: string;
      tool_use_id: string;
      tool: string;
      input: Record<string, unknown>;
      result?: ToolResult;
      progress?: string;
      previewOutput?: boolean;
      /** The plan or the checklist says what this call says. */
      repeated?: boolean;
      shell?: ShellUpdate & { permission?: 'waiting' | 'denied' | 'cancelled' };
      steps: number;
      ts: number;
    }
  | { kind: 'permission_boundary'; key: string; ts: number }
  | { kind: 'turn_end'; key: string; interrupted: boolean; failed?: boolean; durationMs?: number; ts: number }
  | { kind: 'notice'; key: string; tone: NonNullable<Extract<AgentEvent, { type: 'session_notice' }>['tone']>; text: string; ts: number }
  /** The session went to another provider. The line is made where it shows, because the names can change. */
  | { kind: 'switch'; key: string; from: Agent; to: Agent; ts: number };

export interface PermissionReq {
  tool_use_id?: string;
  id: string;
  tool: string;
  input: Record<string, unknown>;
  cwd: string;
  ts: number;
  /** Why the agent has to ask, in its own words. */
  reason?: string;
}

/** `engine` and `provider`: the agent at this point of the conversation. */
export interface SessionView extends Partial<Agent> {
  items: Item[];
  usageLimit?: { text: string; blocked: boolean; resetsAt?: number };
  toolIndex: Record<string, number>;
  activityIndex?: Record<string, number>;
  streaming: { message_id: string | null; text: string } | null;
  subagents?: Record<string, SessionView>;
  childTools?: Record<string, string>;
  pending: PermissionReq[];
  /** What the agent asked without waiting, and the user has not answered, oldest first. */
  asked?: { id: string; seq: number; questions: UserQuestion[] }[];
  mode: PermissionMode | null;
  status: SessionStatus | null;
  /** The turn is over and only its background commands go on, with the status `working`. */
  waiting?: boolean;
  turnStartedAt: number | null;
  /** The end of the last turn, also of one that was stopped or failed. */
  turnEndedAt?: number;
  activeTurnId?: string;
  turnWorkedMs?: number;
  turnOutputTokens?: number;
  lastSeq: number;
  switchSeq?: number;
  /** The last message that another provider got. The present one cannot take back anything up to here. */
  lockedSeq?: number;
  ctxPct: number | null;
  contextTokens?: ContextTokens | null;
  model: string | null | undefined;
  promptQueue?: PromptQueue;
  /** What the user may want to write next, until a turn starts. */
  suggestion?: string;
  submissions: Record<string, { status: 'accepted' | 'rejected' | 'unknown'; message?: string }>;
  /** Herdsman put the agent to sleep, so its next start is not one that the user asked for. */
  asleep?: boolean;
  loaded: boolean;
  /** The log was read to its end. Before that, a request can look open that a later event closes. */
  synced?: boolean;
  closed: boolean;
  error: string | null;
  syncError?: string | null;
}

const empty = (): SessionView => ({
  items: [],
  toolIndex: {},
  streaming: null,
  pending: [],
  mode: null,
  status: null,
  turnStartedAt: null,
  lastSeq: 0,
  ctxPct: null,
  model: undefined,
  submissions: {},
  loaded: false,
  closed: false,
  error: null,
});

interface EventBatchMeta {
  closed?: boolean;
  error?: string;
  sequenced?: boolean;
  syncError?: string;
  synced?: boolean;
  clearStreaming?: boolean;
}

type SendingPrompt = {
  id: string; text: string; attachments: ChatAttachment[]; source?: string;
  /** For the first message of a thread: how far its start is. */
  steps?: NewSession['steps'];
  /** Claude compacts the conversation before it gets this one. `queued` once the agent holds it, `shown` once the compaction is in the conversation. */
  waits?: { queued?: boolean; shown?: boolean };
  /** For an edited message: the `seq` of the one that it replaces, together with what follows that one. */
  replaces?: number;
};

interface State {
  sendingPrompts: Record<string, SendingPrompt>;
  startSendingPrompt: (sid: string, prompt: SendingPrompt) => void;
  finishSendingPrompt: (sid: string, id: string) => void;
  showWaitingPrompt: (sid: string, id: string) => void;
  sessions: Record<string, SessionView>;
  /** Hạn mức 5h/tuần thuộc tài khoản: lấy snapshot từ poll riêng của từng provider. */
  limits: Partial<Record<string, Partial<Record<keyof UsageLimits, LimitWindow & { ts: number }>>>>;
  applyLimits: (provider: string, snapshot: AccountUsageSnapshot) => void;
  applyEvents: (sid: string, events: AgentEvent[], meta?: EventBatchMeta) => number;
  reset: (sid: string) => void;
  release: (sid: string) => void;
}

export function selectSendingPrompt(state: State, sid: string) {
  const view = state.sessions[sid];
  const queue = view?.closed ? undefined : view?.promptQueue;
  const head = queue?.entries[0];
  if (head && head.id === queue?.immediate_id && !queue.reason && head.state !== 'uncertain') return head;
  const sending = state.sendingPrompts[sid];
  return sending?.waits && !sending.waits.shown ? undefined : sending;
}

/** What the log says of the agent. After a switch that failed, its last words are those of a provider that the session does not have. */
export function agentView(state: State, { id, provider_id }: Session) {
  const view = state.sessions[id];
  return view && (view.provider ?? provider_id) === provider_id ? view : undefined;
}

function applyLimits(state: State, provider: string, { ts, limits }: AccountUsageSnapshot) {
  for (const key of ['five_hour', 'seven_day'] as const) {
    const window = limits[key];
    if (!window) continue;
    const current = state.limits[provider] ??= {};
    if (!current[key] || ts >= current[key].ts) current[key] = { ...window, ts };
  }
}

/** Events from before the providers do not name one: then it is the account that the agent has from the start. */
const agentOf = (engine: Engine, provider: string = engine): Agent => ({ engine, provider });

/** An imported conversation begins before the first start, so its messages get the first agent that is named. */
function setAgent(v: SessionView, now: Agent, before = now) {
  if (!v.provider) for (const item of v.items) if (item.kind === 'user' || item.kind === 'assistant') Object.assign(item, before);
  Object.assign(v, now);
}

/** Áp một event vào view (thuần, dễ test). */
export function applyEvent(v: SessionView, ev: AgentEvent) {
  if (ev.seq != null) {
    if (ev.seq <= v.lastSeq) return; // trùng do phát lại
  }
  const parent = 'parent_tool_use_id' in ev ? ev.parent_tool_use_id : undefined;
  const toolId = ev.type === 'tool_use' || ev.type === 'tool_update' || ev.type === 'tool_result' || ev.type === 'shell_update'
    ? ev.tool_use_id : undefined;
  const childId = parent || (toolId ? v.childTools?.[toolId] : undefined);
  if (childId) {
    const child = ((v.subagents ??= {})[childId] ??= empty());
    if (ev.type === 'tool_use') (v.childTools ??= {})[ev.tool_use_id] = childId;
    if (ev.type === 'tool_use' || ev.type === 'assistant_message') {
      const tool = v.items[v.toolIndex[childId]];
      if (tool?.kind === 'tool') tool.steps += 1;
    }
    applyEvent(child, parent ? { ...ev, parent_tool_use_id: null } as AgentEvent : ev);
    // Shell rows in the parent also supply output to the background task sheet.
    if (!(ev.type === 'tool_use' && ev.live_shell) && !(toolId && v.toolIndex[toolId] != null)) {
      if (ev.seq != null) v.lastSeq = ev.seq;
      return;
    }
  }
  const key = `${ev.seq ?? 'live'}-${ev.type}`;
  switch (ev.type) {
    case 'prompt_queue':
      v.promptQueue = { entries: ev.entries, reason: ev.reason, immediate_id: ev.immediate_id };
      for (const entry of ev.entries) {
        v.submissions[entry.id] ??= { status: 'accepted' };
      }
      break;
    case 'session_started':
      delete v.activeTurnId;
      v.mode = ev.permission_mode;
      if (ev.model) v.model = ev.model;
      setAgent(v, agentOf(ev.engine, ev.provider_id));
      if (ev.resumed) {
        delete v.turnOutputTokens;
        v.turnStartedAt = null;
        delete v.turnWorkedMs;
        for (const item of v.items) {
          if (item.kind === 'tool' && item.shell?.status === 'running') {
            item.shell.status = 'unknown';
            item.shell.unavailable = true;
          }
          if (item.kind === 'activity_status' && (item.status === 'running' || item.status === 'pending' || item.status === 'blocked')) {
            item.status = 'unknown';
          }
        }
      }
      if (ev.resumed && !v.asleep && v.items.length && (v.switchSeq == null || v.switchSeq !== v.lastSeq)) v.items.push({ kind: 'notice', key, tone: 'info', text: t('Agent resumed — the conversation continues.'), ts: ev.ts });
      break;
    case 'agent_switched': {
      const to = agentOf(ev.to, ev.to_provider_id);
      let from = agentOf(ev.from, ev.from_provider_id);
      setAgent(v, to, from);
      v.switchSeq = ev.seq ?? undefined;
      delete v.lockedSeq;
      delete v.asked;
      for (const item of v.items) if (item.kind === 'user' && item.provider !== to.provider) v.lockedSeq = item.seq;
      v.model = ev.model ?? null;
      v.ctxPct = null;
      v.contextTokens = null;
      delete v.usageLimit;
      // An agent that left without a message, as after a failed switch, needs no line. It can have said why it failed.
      let at = v.items.length - 1;
      while (v.items[at]?.kind === 'notice') at--;
      const last = v.items[at];
      if (last?.kind === 'switch') {
        from = last.from;
        v.items.splice(at, 1);
      }
      if (from.provider !== to.provider) v.items.push({ kind: 'switch', key, from, to, ts: ev.ts });
      break;
    }
    case 'engine_session':
      if (ev.model) v.model = ev.model;
      break;
    case 'model_fallback':
      v.model = null;
      v.items.push({ kind: 'notice', key, tone: 'info', text: ev.message, ts: ev.ts });
      break;
    case 'model_changed':
      v.model = ev.model;
      if (v.contextTokens) v.contextTokens = { used: v.contextTokens.used, max: null };
      v.ctxPct = null;
      v.items.push({ kind: 'notice', key, tone: 'info', text: t('Switched model to {model}', { model: modelLabel(ev.model) }), ts: ev.ts });
      break;
    case 'history_rewind': {
      delete v.activeTurnId;
      delete v.suggestion;
      v.asked = v.asked?.filter(({ seq }) => seq < ev.before_seq);
      const cut = v.items.findIndex((item) => item.kind === 'user' && item.seq === ev.before_seq);
      if (cut >= 0) {
        v.items.splice(cut);
        for (const [id, index] of Object.entries(v.toolIndex)) {
          if (index >= cut) {
            delete v.toolIndex[id];
            if (v.subagents) delete v.subagents[id];
          }
        }
        for (const [id, index] of Object.entries(v.activityIndex ?? {})) {
          if (index >= cut) delete v.activityIndex![id];
        }
      }
      v.streaming = null;
      v.ctxPct = null;
      v.contextTokens = null;
      break;
    }
    case 'user_message': {
      // Older Claude imports saved background task notifications as user events.
      const text = ev.text.trim();
      if (ev.transcript_uuid && text.startsWith('<task-notification>') && text.endsWith('</task-notification>')) break;
      if (ev.source !== 'steer') v.activeTurnId = ev.agent_turn_id ?? ev.codex_turn_id;
      if (ev.submission_id && v.promptQueue?.immediate_id === ev.submission_id) {
        v.promptQueue.entries = v.promptQueue.entries.filter(({ id }) => id !== ev.submission_id);
        delete v.promptQueue.immediate_id;
      }
      v.items.push({ kind: 'user', key, submissionId: ev.submission_id ?? undefined, seq: ev.seq ?? undefined, engine: v.engine, provider: v.provider, text: ev.text, images: ev.files?.length ? [...(ev.images ?? []), ...ev.files] : ev.images ?? [], source: ev.source, ts: ev.ts });
      if (ev.submission_id) v.submissions[ev.submission_id] = { status: 'accepted' };
      if (ev.source === 'app' || ev.source === 'steer') {
        // The app repeats the question in the answer. Other messages can have been written before the question.
        v.asked = v.asked?.filter(({ questions }) => !questions.some(({ question }) => ev.text.includes(question)));
      } else if (ev.source !== 'worker') delete v.asked;
      break;
    }
    case 'prompt_submission':
      v.submissions[ev.submission_id] = { status: ev.status, message: ev.message };
      break;
    case 'delta':
      if (!v.streaming || v.streaming.message_id !== ev.message_id) v.streaming = { message_id: ev.message_id, text: '' };
      v.streaming.text += ev.text;
      break;
    case 'assistant_message': {
      if (v.streaming && (v.streaming.message_id === ev.message_id || ev.message_id == null)) v.streaming = null;
      // Nhiều assistant_message cùng message_id (SDK tách theo block): gộp vào item trước nếu liền kề.
      const last = v.items[v.items.length - 1];
      if (last?.kind === 'assistant' && ev.message_id && last.key.endsWith(`#${ev.message_id}`)) {
        last.blocks.push(...ev.blocks);
        last.seq = ev.seq ?? last.seq;
      } else v.items.push({ kind: 'assistant', key: `${key}#${ev.message_id ?? ''}`, seq: ev.seq ?? undefined, engine: v.engine, provider: v.provider, blocks: ev.blocks, ...(ev.questions && { asks: true }), ts: ev.ts });
      if (ev.questions) {
        const seq = ev.seq ?? v.lastSeq;
        // Another thread of Codex in this session can use the ID of the message again.
        (v.asked ??= []).push({ id: `asked_${seq}`, seq, questions: ev.questions });
      }
      break;
    }
    case 'activity_text': {
      const id = `${ev.activity}:${ev.activity_id}`;
      const sections = ev.sections?.some(Boolean);
      if (!ev.delta && !sections && !ev.steps && v.activityIndex?.[id] == null) break;
      const index = (v.activityIndex ??= {});
      if (index[id] == null) {
        index[id] = v.items.length;
        v.items.push({ kind: 'activity', key, activity: ev.activity, sections: [], ts: ev.ts });
      }
      const item = v.items[index[id]];
      if (item.kind !== 'activity') break;
      if (sections || ev.activity === 'checklist') item.sections = [...(ev.sections ?? [])];
      if (ev.section != null && ev.delta) item.sections[ev.section] = (item.sections[ev.section] ?? '') + ev.delta;
      if (ev.steps) item.steps = ev.steps;
      if (ev.complete !== undefined) item.complete = ev.complete;
      const tool = ev.tool_use_id ? v.items[v.toolIndex[ev.tool_use_id]] : undefined;
      if (tool?.kind === 'tool') tool.repeated = true;
      break;
    }
    case 'activity_status': {
      const id = `status:${ev.activity_id}`;
      const index = (v.activityIndex ??= {});
      if (index[id] == null) {
        index[id] = v.items.length;
        v.items.push({ kind: 'activity_status', key, activityId: ev.activity_id, label: ev.label ?? t('Background task'), status: ev.status ?? 'running', ts: ev.ts });
      }
      const item = v.items[index[id]];
      if (item.kind !== 'activity_status') break;
      if (ev.agent_id) item.agentId = ev.agent_id;
      if (ev.agent_turn_id) item.agentTurnId = ev.agent_turn_id;
      if (ev.subagent || ev.agent_id) item.subagent = true;
      if (ev.activity_id.startsWith('codex-agent:')) item.codex = true;
      if (ev.agent_prompt) item.prompt = ev.agent_prompt;
      if (ev.agent_model) item.model = ev.agent_model;
      if (ev.duration_ms != null) item.durationMs = ev.duration_ms;
      else if (item.durationMs == null && ['completed', 'failed', 'stopped'].includes(ev.status ?? '') && ev.ts > item.ts) {
        item.durationMs = ev.ts - item.ts;
      }
      if (ev.task_tool_use_id) item.taskToolUseId = ev.task_tool_use_id;
      if (ev.agent_tool_use_id) item.agentToolUseId = ev.agent_tool_use_id;
      if (ev.label) item.label = ev.label;
      if (ev.status) {
        item.status = ev.status;
        item.statusTs = ev.ts;
      }
      if (ev.detail !== undefined) item.detail = ev.detail;
      if (ev.background !== undefined) item.background = ev.background;
      break;
    }
    case 'tool_use': {
      if (!childId) v.streaming = null;
      if (v.toolIndex[ev.tool_use_id] != null) break;
      v.toolIndex[ev.tool_use_id] = v.items.length;
      v.items.push({ kind: 'tool', key, tool_use_id: ev.tool_use_id, tool: ev.tool, input: ev.input, ...(ev.live_shell ? { shell: {} } : {}), ...(ev.preview_output ? { previewOutput: true } : {}), steps: 0, ts: ev.ts });
      break;
    }
    case 'tool_update': {
      const it = v.items[v.toolIndex[ev.tool_use_id]];
      if (it?.kind !== 'tool') break;
      if (ev.input) it.input = ev.input;
      if (ev.progress !== undefined) it.progress = ev.progress;
      break;
    }
    case 'shell_update': {
      const { tool_use_id, status, output, output_delta, truncated, unavailable, background, exit_code, duration_ms } = ev;
      const it = v.items[v.toolIndex[tool_use_id]];
      if (it?.kind !== 'tool' || !it.shell) break;
      if (status !== undefined) it.shell.status = status;
      if (output !== undefined) it.shell.output = output;
      if (output_delta) it.shell.output = (it.shell.output ?? '') + output_delta;
      if (truncated !== undefined) it.shell.truncated = truncated;
      if (unavailable !== undefined) it.shell.unavailable = unavailable;
      if (background !== undefined) it.shell.background = background;
      if (exit_code !== undefined) it.shell.exit_code = exit_code;
      if (duration_ms !== undefined) it.shell.duration_ms = duration_ms;
      break;
    }
    case 'tool_result': {
      const i = v.toolIndex[ev.tool_use_id];
      const it = i != null ? v.items[i] : undefined;
      if (it?.kind === 'tool') {
        it.result = {
          is_error: ev.is_error, content: ev.content, ...(ev.status && { status: ev.status }),
          ...(ev.parts && { parts: ev.parts }), ...(ev.content_ref && { content_ref: ev.content_ref }),
        };
        if (ev.input) it.input = ev.input;
      }
      break;
    }
    case 'permission_request': {
      v.items.push({ kind: 'permission_boundary', key: `${key}#${ev.id}`, ts: ev.ts });
      v.pending.push({ id: ev.id, tool: ev.tool, input: ev.input, cwd: ev.cwd, ts: ev.ts, tool_use_id: ev.tool_use_id, reason: ev.reason });
      const it = ev.tool_use_id ? v.items[v.toolIndex[ev.tool_use_id]] : undefined;
      if (it?.kind === 'tool' && it.shell) it.shell.permission = 'waiting';
      break;
    }
    case 'permission_resolved': {
      const toolId = v.pending.find((p) => p.id === ev.id)?.tool_use_id;
      const it = toolId ? v.items[v.toolIndex[toolId]] : undefined;
      if (it?.kind === 'tool' && it.shell) {
        it.shell.permission = ev.decision === 'deny' ? 'denied' : ev.decision === 'cancelled' ? 'cancelled' : undefined;
      }
      v.pending = v.pending.filter((p) => p.id !== ev.id);
      if (ev.questions) {
        // It says what the raw call of the tool says, so it takes the place of that step.
        const index = v.items.findIndex((item) => item.kind === 'tool' && item.tool === 'AskUserQuestion' && item.tool_use_id === ev.tool_use_id);
        v.items[index < 0 ? v.items.length : index] = { kind: 'question', key: `${key}#${ev.id}`, decision: ev.decision, questions: ev.questions, ts: ev.ts };
      }
      break;
    }
    case 'permission_snapshot': {
      const active = new Set(ev.ids);
      v.pending = v.pending.filter((request) => {
        if (active.has(request.id)) return true;
        const it = request.tool_use_id ? v.items[v.toolIndex[request.tool_use_id]] : undefined;
        if (it?.kind === 'tool' && it.shell) it.shell.permission = 'cancelled';
        return false;
      });
      break;
    }
    case 'permission_mode_changed':
      v.mode = ev.mode;
      break;
    case 'status':
      v.status = ev.state;
      // The next turn starts here, not with the wait before it.
      if (v.waiting && !ev.waiting) v.turnStartedAt = null;
      v.waiting = ev.waiting;
      v.asleep = ev.state === 'done' && ev.kind === 'asleep';
      if (ev.state === 'working') {
        delete v.suggestion;
        v.turnStartedAt ??= ev.ts;
      } else if (ev.state === 'blocked') {
        if (v.turnStartedAt != null) {
          v.turnWorkedMs = (v.turnWorkedMs ?? 0) + Math.max(0, ev.ts - v.turnStartedAt);
          v.turnStartedAt = null;
        }
      } else {
        v.turnStartedAt = null;
        delete v.turnWorkedMs;
        delete v.activeTurnId;
        delete v.turnOutputTokens;
      }
      break;
    case 'turn_started':
      v.activeTurnId = ev.agent_turn_id;
      break;
    case 'turn_usage':
      if (v.turnStartedAt != null) v.turnOutputTokens = ev.output_tokens;
      break;
    case 'usage_snapshot': {
      let tokens = ev.context_tokens;
      // An agent that has just started does not know the sizes yet. One of an older version took the chosen size for what the model holds.
      if (tokens && v.contextTokens?.compacts_at !== undefined) {
        tokens = { ...v.contextTokens, ...tokens, max: tokens.max ?? v.contextTokens.max };
      }
      if (tokens?.max && tokens.max > 0) {
        v.ctxPct = tokens.used / tokens.max * 100;
      } else if (ev.context_pct !== undefined) {
        v.ctxPct = ev.context_pct;
      }
      if (tokens !== undefined) v.contextTokens = tokens;
      break;
    }
    case 'turn_end': {
      delete v.activeTurnId;
      // Stop ends these questions too, like the ones that the agent waits for.
      if (ev.interrupted) delete v.asked;
      delete v.turnOutputTokens;
      v.streaming = null;
      const ts = ev.completed_at ?? ev.ts;
      v.turnEndedAt = ts;
      let durationMs = ev.duration_ms ?? undefined;
      if (v.turnWorkedMs != null) {
        durationMs = v.turnWorkedMs + (v.turnStartedAt == null ? 0 : Math.max(0, ev.ts - v.turnStartedAt));
      }
      v.turnStartedAt = null;
      delete v.turnWorkedMs;
      if (durationMs == null) {
        for (let i = v.items.length - 1; i >= 0; i--) {
          const previous = v.items[i];
          if (previous.kind === 'turn_end') break;
          if (previous.kind === 'user') {
            if (previous.ts <= ts) durationMs = ts - previous.ts;
            break;
          }
        }
      }
      v.items.push({
        kind: 'turn_end',
        key,
        interrupted: ev.interrupted,
        failed: ev.is_error,
        durationMs,
        ts,
      });
      break;
    }
    case 'session_notice': {
      // Older event logs have the Claude warning text without usage_limit metadata.
      const legacyLimit = /^Claude .*?limit(?: including extra usage)? (?:almost reached\.|reached\. Requests are blocked\.)/.test(ev.message);
      if (ev.usage_limit === null) {
        delete v.usageLimit;
      } else if (ev.usage_limit || legacyLimit) {
        const legacyReset = ev.message.match(/ Resets (.+)\.$/)?.[1];
        const resetsAt = ev.usage_limit?.resets_at ?? (legacyReset ? Date.parse(legacyReset) : NaN);
        v.usageLimit = {
          text: ev.message,
          blocked: ev.tone === 'error',
          resetsAt: Number.isFinite(resetsAt) ? resetsAt : undefined,
        };
      } else if (ev.message === 'Claude reported a rate limit.' && ev.tone === 'error') {
        if (!v.usageLimit?.blocked || (v.usageLimit.resetsAt ?? Infinity) <= ev.ts) {
          v.usageLimit = { text: ev.message, blocked: true };
        }
      } else {
        v.items.push({ kind: 'notice', key, tone: ev.tone ?? 'info', text: translated(ev.message), ts: ev.ts });
      }
      break;
    }
    case 'prompt_suggestion':
      v.suggestion = ev.text;
      break;
    case 'project_skills_warning':
      v.items.push({ kind: 'notice', key, tone: 'info', text: t('Project skills skipped: {message}', { message: ev.message }), ts: ev.ts });
      break;
    case 'error':
      v.items.push({ kind: 'notice', key, tone: 'error', text: translated(ev.message), ts: ev.ts });
      break;
  }
  if (ev.seq != null) v.lastSeq = ev.seq;
}

export function transcriptFromEvents(events: AgentEvent[]) {
  const transcript = empty();
  for (const event of events) applyEvent(transcript, event);
  return transcript;
}

/** Logs that are still read. Shown in parts, a conversation would run through all its old states before the present one. */
const replays = new Map<string, SessionView>();

export const useSessionStore = create<State>()(
  subscribeWithSelector(
    immer((set) => ({
      sessions: {},
      sendingPrompts: {},
      startSendingPrompt: (sid, prompt) => set((s) => { s.sendingPrompts[sid] = prompt; }),
      finishSendingPrompt: (sid, id) => set((s) => {
        if (s.sendingPrompts[sid]?.id === id) delete s.sendingPrompts[sid];
      }),
      showWaitingPrompt: (sid, id) => set((s) => {
        const sending = s.sendingPrompts[sid];
        if (sending?.id === id && sending.waits) sending.waits.shown = true;
      }),
      limits: {},
      applyLimits: (provider, snapshot) => set((s) => applyLimits(s, provider, snapshot)),
      applyEvents: (sid, events, meta) => {
        let appliedSeq = 0;
        set((s) => {
          const shown = (s.sessions[sid] ??= empty());
          let replay = replays.get(sid);
          if (meta?.synced || meta?.closed || meta?.error || meta?.syncError) {
            if (replay) s.sessions[sid] = replay;
            replays.delete(sid);
            replay = undefined;
          } else if (!replay && meta?.sequenced && !shown.loaded && !s.sendingPrompts[sid]) {
            replays.set(sid, replay = empty());
          }
          const v = replay ?? s.sessions[sid];
          if (meta?.clearStreaming) {
            v.streaming = null;
            for (const child of Object.values(v.subagents ?? {})) child.streaming = null;
          }
          for (const ev of events) {
            if (meta?.sequenced && ev.seq != null && ev.seq > v.lastSeq + 1) break;
            if (ev.seq != null && ev.seq <= v.lastSeq) continue;
            applyEvent(v, ev);
            const sending = s.sendingPrompts[sid];
            if (sending?.waits && ev.type === 'activity_status' && ev.label === 'Compacting context') sending.waits.shown = true;
            else if (sending?.waits && ev.type === 'prompt_queue') {
              const holds = ev.entries.some(({ id }) => id === sending.id);
              // A queue that has stopped says why and offers what to do. Until then the conversation shows the message.
              if (holds ? ev.reason : sending.waits.queued) delete s.sendingPrompts[sid];
              else sending.waits.queued = holds;
            } else if (sending && (
              (ev.type === 'prompt_queue' && ev.entries.some(({ id }) => id === sending.id)) ||
              ((ev.type === 'user_message' || ev.type === 'prompt_submission') && ev.submission_id === sending.id)
            )) delete s.sendingPrompts[sid];
          }
          appliedSeq = v.lastSeq;
          if (replay) return;
          if (meta?.syncError) v.syncError = meta.syncError;
          if (meta?.synced || meta?.closed) v.synced = true;
          if (meta?.synced) {
            v.syncError = null;
            v.closed = false;
            v.error = null;
          }
          v.loaded = true;
          if (meta?.closed) {
            v.closed = true;
            delete s.sendingPrompts[sid];
          }
          if (meta?.error) v.error = meta.error;
          else if (events.length) v.error = null;
        });
        return appliedSeq;
      },
      reset: (sid) => {
        replays.delete(sid);
        set((s) => {
          s.sessions[sid] = empty();
        });
      },
      release: (sid) => {
        replays.delete(sid);
        set((s) => {
          delete s.sessions[sid];
        });
      },
    })),
  ),
);
