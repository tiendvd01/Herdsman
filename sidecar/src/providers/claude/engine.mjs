// Engine Claude: Claude Agent SDK → AgentEvent chuẩn hoá.
import { randomUUID } from 'node:crypto';
import { accessSync, constants, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { forkSession, getSessionMessages, query } from '@anthropic-ai/claude-agent-sdk';
import { claudeFailure, createClaudeActivity, trackClaudeTasks } from './activity.mjs';
import { prepareCompactions } from './compaction.mjs';
import { userQuestions } from '../user-question.mjs';
import { trackClaudeShells } from './shell.mjs';
import { toolResult } from '../../tool-result.mjs';
import { plainText } from '../../launch.mjs';

// Chế độ quyền của Herdsman → permissionMode của SDK (research R2).
export const MODE_MAP = { ask: 'default', accept_edits: 'acceptEdits', auto: 'auto', bypass: 'bypassPermissions' };

// What Claude Code says when its check for dangerous deletions stops a command. It does so in Bypass too, and also for
// a command that deletes nothing and that it cannot read for sure, such as one with "${(@f)…}" of zsh.
const DELETION_CHECK = /\bdangerous (rm|rmdir|removals?)\b|\bshell -c script runs rm\b/i;

const deletionStopped = (reason) => 'Claude Code stopped this command before it ran, because its check for dangerous deletions did not pass. The user did not reject it. '
  + 'If the command deletes nothing, send it again in plain shell syntax with the same meaning. '
  + 'If it deletes something and the check could not read the target, send it again with the full path written out, so that the same check can read it. '
  + 'Never get around the check by splitting the deletion or by putting it in a script, another shell or another tool. '
  + `If it still does not pass, go on without the deletion and tell the user what you wanted to delete and why. The check said: ${reason}`;

export function resolveClaudeCodeExecutable() {
  if (process.env.HERDSMAN_CLAUDE_PATH) return process.env.HERDSMAN_CLAUDE_PATH;

  const executable = process.platform === 'win32' ? 'claude.exe' : 'claude';
  const directories = (process.env.PATH ?? '').split(delimiter).filter(Boolean);
  directories.push(join(homedir(), '.local', 'bin'));
  for (const directory of directories) {
    const candidate = resolve(directory, executable);
    try {
      if (!statSync(candidate).isFile()) continue;
      accessSync(candidate, constants.X_OK);
      return candidate;
    } catch {
      continue;
    }
  }
  // The SDK resolves its bundled binary when this option is undefined.
}

/** Hàng đợi async iterable cho input nhiều lượt. */
export class InputQueue {
  constructor() {
    this.items = [];
    this.waiters = [];
    this.closed = false;
  }
  push(item) {
    const w = this.waiters.shift();
    if (w) w({ value: item, done: false });
    else this.items.push(item);
  }
  close() {
    this.closed = true;
    for (const w of this.waiters.splice(0)) w({ value: undefined, done: true });
  }
  [Symbol.asyncIterator]() {
    return {
      next: () => {
        if (this.items.length) return Promise.resolve({ value: this.items.shift(), done: false });
        if (this.closed) return Promise.resolve({ value: undefined, done: true });
        return new Promise((r) => this.waiters.push(r));
      },
    };
  }
}

export function modelOptions(list) {
  return list.map((m) => ({
    value: m.value,
    display_name: m.displayName,
    description: m.description ?? '',
    reasoning_efforts: (m.supportedEffortLevels ?? []).map((value) => ({ value })),
    ...(m.supportsFastMode ? { fast_tier: 'fast' } : {}),
    ...(m.resolvedModel ? { resolved_model: m.resolvedModel } : {}),
  }));
}

function findPromptIndex(messages, target, history) {
  const uuid = target.transcript_uuid ?? target.submission_id;
  let index = uuid ? messages.findIndex((message) => message.type === 'user' && message.uuid === uuid) : -1;
  if (index === -1) {
    const prompts = messages.flatMap(({ type, message }, i) => {
      if (type !== 'user') return [];
      const content = message?.content;
      const text = typeof content === 'string' ? content
        : Array.isArray(content) && !content.some((part) => part.type === 'tool_result')
          ? content.filter((part) => part.type === 'text').map((part) => part.text).join('') : '';
      return text.trim() ? [{ index: i, text }] : [];
    });
    const targetPosition = history.findIndex((prompt) => prompt.seq === target.seq);
    const suffix = prompts.slice(-history.length);
    if (targetPosition >= 0 && suffix.length === history.length && history.every((prompt, i) =>
      (prompt.engineText ?? prompt.text).trim() === suffix[i].text.trim()
    )) index = suffix[targetPosition].index;
    else if (!target.submission_id && !target.images?.length && !target.files?.length) {
      const candidates = prompts.filter((prompt) => prompt.text === target.text);
      if (candidates.length === 1) index = candidates[0].index;
    }
  }
  return index;
}

function claudeUserMessage(text, images, sessionId) {
  const content = images.map((img) => ({
    type: 'image', source: { type: 'base64', media_type: img.media_type, data: img.data_b64 },
  }));
  content.push({ type: 'text', text });
  return { type: 'user', message: { role: 'user', content }, parent_tool_use_id: null, session_id: sessionId || '' };
}

function namesInput(frame, id) {
  return frame.user_message_uuid === id || frame.user_message_uuids?.includes(id) ||
    (frame.type === 'user' && frame.uuid === id);
}

function steerCancelled() {
  return Object.assign(new Error('The message was taken back.'), { code: 'steer_cancelled' });
}

function steerUnconfirmed() {
  return Object.assign(new Error('Could not confirm whether Claude received the message.'), { code: 'steer_unconfirmed' });
}

/**
 * @param {{cwd: string, binary?: string, args?: string[], mode: string, model?: string, inheritedModel?: boolean, fastMode?: boolean, resumeId?: string,
 *   projectSkillsPlugin?: string,
 *   compactAhead?: {saved?: object, save: (summary?: object) => void},
 *   recordedClaudeTodos?: object[],
 *   mcpServers?: Record<string, object>,
 *   mcpDenied?: string[],
 *   herdsmanMcp?: object,
 *   instructions?: string,
 *   emit: (type: string, fields?: object, opts?: {live?: boolean}) => void,
 *   requestPermission: (tool: string, input: object, extra: object) => Promise<{decision: string, updated_input?: object}>,
 *   onEngineSession: (id: string, model?: string) => void,
 *   onModelFallback: (unavailable: string, message: string) => void,
 *   onInitialModelSettled: () => void,
 *   onTurnState: (state: 'working'|'idle'|'error', kind?: 'turn_complete') => void}} ctx
 */
export function createClaudeEngine(ctx, runQuery = query) {
  const activity = createClaudeActivity(ctx.emit, ctx.recordedClaudeTodos);
  const mcpServers = { ...ctx.mcpServers, ...(ctx.herdsmanMcp && { herdsman: ctx.herdsmanMcp }) };
  let input = null;
  let q = null;
  let shells;
  let tasks;
  let running = false;
  let appliedEffort = null;
  // Claude ignores it on a model without fast mode, and leaves it off in SDK sessions that do not ask for it.
  let fastMode = ctx.fastMode ?? false;
  let hasContext = !!ctx.resumeId;
  /** What the model holds. */
  let contextWindow;
  /** Where Claude compacts by itself: undefined before Claude said it, null when it does not. */
  let compactsAt;
  let askedCompactsAt = false;
  let lastContextUsed;
  let contextRevision = 0;
  let resumeId = ctx.resumeId;
  let resumeAt;
  let rewindSourceId;
  let freshSessionId;
  let pumpDone;
  let mode = ctx.mode;
  let model = ctx.model;
  let interrupted = false;
  // true between a result and the next prompt; a main response then means Claude started a turn by itself (e.g. after a background task notification)
  let betweenTurns = false;
  // the CLI began this turn by itself (e.g. after a task notification), so no human prompt will end it.
  let selfStartedTurn = false;
  // stop ended the turn locally because the CLI sent no result; drop a late result for that turn.
  let stopEndedTurn = false;
  let stopTimer;
  let models = null; // cache supportedModels()
  let commands = null; // cache supportedCommands(), thay khi engine báo commands_changed
  let lastTurnModel = null;
  let fallbackChange;
  /** The ID of the message that started the running turn, or one of its own for a turn that Claude started by itself. */
  let turnId;
  let stepInputId;
  let pendingSteer;
  /** A steered message before Claude is given it. */
  let preparedSteer;
  /** The user took back a message that may have cut off a step already. */
  let tookBack = false;
  let unconfirmedSteer = false;
  let compacting = false;
  let cancelQueuedOnStop = false;
  let pendingSubmission;
  let lastResultId;
  let initial = ctx.inheritedModel && model
    ? { requested: model, prompt: null, queued: [], rejected: false, hasOutput: false, retrying: false, overridden: false }
    : null;

  /** The last step that Claude has done or been given, as the summary of a compaction names it. */
  let lastStep;
  const compaction = ctx.compactAhead && prepareCompactions({
    ...ctx.compactAhead,
    // `/btw` of Claude Code uses it. The types of the SDK do not list it, so a later one may not have it.
    ask: async (question) => q?.askSideQuestion?.(question),
  });

  function forgetWindow() {
    contextWindow = undefined;
    compactsAt = undefined;
    askedCompactsAt = false;
  }

  /** Every tool call tells how much the model holds, also in the first turn and when a smaller size to compact at is chosen. */
  async function noteWindow({ agent_id, context_window }) {
    const size = context_window?.context_window_size;
    if (!agent_id && size > 0 && size !== contextWindow) {
      contextWindow = size;
      if (lastContextUsed) publishContext(lastContextUsed);
    }
    return {};
  }

  function finishInitialTurn() {
    const first = initial;
    initial = null;
    ctx.onInitialModelSettled();
    for (const prompt of first.queued) input.push(prompt);
  }

  async function retryInitialTurn(stream) {
    const first = initial;
    if (!first?.rejected || first.hasOutput || first.retrying || first.overridden || interrupted) return false;
    try {
      fallbackChange = stream.setModel();
      await fallbackChange;
    } catch (err) {
      ctx.emit('error', { code: 'engine', message: String(err?.message || err), recoverable: true });
      return false;
    } finally {
      fallbackChange = undefined;
    }
    model = undefined;
    forgetWindow();
    lastTurnModel = null;
    ctx.onModelFallback(first.requested, `Claude model "${first.requested}" is unavailable. Retrying with Claude’s default model.`);
    if (interrupted) return false;
    first.retrying = true;
    input.push(first.prompt);
    return true;
  }

  function settleSteer(error) {
    const steer = pendingSteer;
    if (!steer) return;
    pendingSteer = undefined;
    clearTimeout(steer.timer);
    if (!error) {
      stepInputId = steer.id;
      steer.onFailure = undefined;
      try {
        steer.accept?.();
        unconfirmedSteer = false;
        steer.resolve();
        return;
      } catch {
        error = steerUnconfirmed();
      }
    }
    tookBack = error.code === 'steer_cancelled';
    unconfirmedSteer = !tookBack;
    steer.reject(error);
    steer.onFailure?.();
  }

  function publishEngineError(err) {
    if (input?.closed) return;
    ctx.emit('error', { code: 'engine', message: String(err?.message || err), recoverable: true });
    ctx.onTurnState('error');
  }

  function start(effort) {
    input = new InputQueue();
    // Claude can start a turn by itself before the first message, such as for a scheduled task of a resumed conversation.
    betweenTurns = true;
    appliedEffort = effort ?? null;
    forgetWindow();
    lastContextUsed = undefined;
    cancelQueuedOnStop = false;
    const options = {
      cwd: ctx.cwd,
      pathToClaudeCodeExecutable: ctx.binary ?? resolveClaudeCodeExecutable(),
      includePartialMessages: true,
      forwardSubagentText: true,
      promptSuggestions: true,
      permissionMode: MODE_MAP[mode] || 'default',
      allowDangerouslySkipPermissions: true,
      settingSources: ['user', 'project', 'local'],
      // Without this, Claude is not told that it can show a preview of an option.
      toolConfig: { askUserQuestion: { previewFormat: 'markdown' } },
      canUseTool: async (toolName, toolInput, opts) => {
        if (initial?.prompt) initial.hasOutput = true;
        const extra = { tool_use_id: opts?.toolUseID, blocked_path: opts?.blockedPath };
        if (toolName === 'AskUserQuestion') {
          const questions = userQuestions(Array.isArray(toolInput.questions)
            ? toolInput.questions.map((question) => ({ ...question, id: question?.question }))
            : null);
          if (!questions) return { behavior: 'deny', message: 'The question request was invalid.' };
          const result = await ctx.requestPermission('UserQuestion', { questions }, extra, opts?.signal);
          if (result.decision !== 'allow') return { behavior: 'deny', message: 'The user skipped the questions.' };
          const answers = Object.fromEntries(questions.map(({ id }) => [id, result.updated_input.answers[id].join(', ')]));
          return { behavior: 'allow', updatedInput: { ...toolInput, answers } };
        }
        const reason = plainText(opts?.decisionReason ?? '');
        // Nobody has to wait for the user in Bypass: the agent can write the command again. A rule of the user still asks.
        if (mode === 'bypass' && toolName === 'Bash' && !opts?.matchedAskRule && DELETION_CHECK.test(reason)) {
          return { behavior: 'deny', message: deletionStopped(reason) };
        }
        // This one says no more than the card does.
        if (reason && reason !== 'This command requires approval') extra.reason = reason;
        const res = await ctx.requestPermission(toolName, toolInput, extra, opts?.signal);
        if (res.decision === 'allow') return { behavior: 'allow', updatedInput: res.updated_input ?? toolInput };
        return { behavior: 'deny', message: 'The user denied this request.' };
      },
      hooks: { PreToolUse: [{ hooks: [noteWindow] }], ...compaction?.hooks },
    };
    // The SDK puts these in front of its own, and the last one of a flag with a value counts. So the app wins.
    if (ctx.args) options.executableArgs = ctx.args;
    if (ctx.projectSkillsPlugin) {
      options.plugins = [{ type: 'local', path: ctx.projectSkillsPlugin, skipMcpDiscovery: true }];
    }
    if (Object.keys(mcpServers).length) options.mcpServers = mcpServers;
    // flag settings, so Claude skips these servers without any config file being edited.
    if (ctx.mcpDenied?.length) options.settings = { deniedMcpServers: ctx.mcpDenied.map((serverName) => ({ serverName })) };
    if (fastMode) options.settings = { ...options.settings, fastMode };
    if (ctx.instructions) options.systemPrompt = ctx.instructions;
    // worker_start and worker_message are left out, so the permission mode decides whether the user is asked.
    if (ctx.herdsmanMcp) {
      options.allowedTools = [
        'mcp__herdsman__worker_list',
        'mcp__herdsman__worker_progress',
        'mcp__herdsman__worker_done',
        'mcp__herdsman__show_message',
        'mcp__herdsman__show_page',
      ];
    }
    if (effort) options.effort = effort;
    if (resumeId) options.resume = resumeId;
    if (resumeAt) options.resumeSessionAt = resumeAt;
    if (freshSessionId) options.sessionId = freshSessionId;
    if (model) options.model = model;
    q = runQuery({ prompt: input, options });
    running = true;
    shells = trackClaudeShells(q, ctx.emit, ctx.onShellActivity);
    tasks = trackClaudeTasks(ctx.emit);
    pumpDone = pump(q, shells, tasks).catch(publishEngineError).finally(() => {
      shells.close();
      tasks.close();
      activity.endTurn();
      if (initial?.prompt) {
        // A dead stream cannot receive prompts waiting for the first result.
        if (initial.queued.length) {
          ctx.emit('error', { code: 'engine', message: 'Claude stopped before processing the queued messages. Send them again to continue.', recoverable: true });
        }
        initial = null;
        ctx.onInitialModelSettled();
      }
      running = false;
      const submission = pendingSubmission;
      pendingSubmission = undefined;
      submission?.unknown?.(false);
      if (pendingSteer) pendingSteer.onFailure = undefined;
      settleSteer(steerUnconfirmed());
      turnId = undefined;
      stepInputId = undefined;
      q = null;
    });
  }

  function endStoppedTurn() {
    if (betweenTurns || !interrupted || !running || initial?.prompt) return;
    if (pendingSteer) pendingSteer.onFailure = undefined;
    settleSteer(steerUnconfirmed());
    activity.endTurn();
    turnId = undefined;
    stepInputId = undefined;
    selfStartedTurn = false;
    interrupted = false;
    betweenTurns = true;
    stopEndedTurn = true;
    ctx.emit('turn_end', { interrupted: true, is_error: false, usage: null, cost_usd: null, duration_ms: null, model: lastTurnModel ?? model ?? undefined });
    ctx.onTurnState('idle');
  }

  function usedTokens(usage) {
    if (!Number.isFinite(usage?.input_tokens)) return;
    // Claude Code reports zero for a reply of its own, such as the one after a compaction that was stopped.
    return (usage.input_tokens + (usage.cache_read_input_tokens ?? 0) +
      (usage.cache_creation_input_tokens ?? 0) + (usage.output_tokens ?? 0)) || undefined;
  }

  function publishContext(used) {
    hasContext = true;
    ctx.emit('usage_snapshot', {
      context_pct: contextWindow ? used / contextWindow * 100 : null,
      context_tokens: { used, max: contextWindow ?? null, ...(compactsAt !== undefined && { compacts_at: compactsAt }) },
      limits: null,
    });
  }

  async function readContextUsage(stream, { usage, max, publish }) {
    const usageModel = model;
    const effort = appliedEffort;
    const revision = contextRevision;
    let context;
    askedCompactsAt = true;
    try {
      context = await stream.getContextUsage({ detail: 'summary' });
    } catch {}
    if (stream !== q || model !== usageModel || effort !== appliedEffort) {
      askedCompactsAt = false;
      return;
    }
    if (context) compactsAt = (context.isAutoCompactEnabled && context.autoCompactThreshold) || null;
    if (publish && revision !== contextRevision) return;
    // With a size that was chosen, Claude reports that size in place of what the model holds.
    const chosen = ['env', 'settings'].includes(context?.autocompactSource);
    max ??= contextWindow ?? (chosen ? undefined : context?.rawMaxTokens ?? context?.maxTokens);
    contextWindow = max > 0 ? max : undefined;
    const used = usedTokens(usage) ?? context?.totalTokens;
    if (publish && Number.isFinite(used)) publishContext(used);
    return contextWindow;
  }

  async function pump(stream, shells, tasks) {
    const subagentMessageIds = new Map();
    let mainMessageId = null;
    let assistantError;
    let lastAssistantUsage;
    let replyId;
    /** The last step that Claude knew when it began its reply. */
    let knownStep;
    const calls = new Map();
    let outputTokens = 0;
    const messageOutputTokens = new Map();
    function startSelfStartedTurn() {
      if (!betweenTurns) return;
      stopEndedTurn = false;
      betweenTurns = false;
      selfStartedTurn = true;
      turnId = randomUUID();
      ctx.emit('turn_started', { agent_turn_id: turnId });
      ctx.onTurnState('working');
    }
    function updateContext(usage) {
      const used = usedTokens(usage);
      if (used == null || used === lastContextUsed) return;
      contextRevision++;
      lastContextUsed = used;
      publishContext(used);
      if (!askedCompactsAt) void readContextUsage(stream, { publish: false });
    }
    function updateOutputTokens(id, tokens) {
      if (!id || !Number.isFinite(tokens) || tokens < 0) return;
      const previous = messageOutputTokens.get(id);
      if (previous != null && tokens <= previous) return;
      messageOutputTokens.set(id, tokens);
      outputTokens += tokens - (previous ?? 0);
      ctx.emit('turn_usage', { output_tokens: outputTokens }, { live: true });
    }
    /** Has Claude go on with the turn when the step was cut off by a message that the user took back. */
    function goesOn(msg) {
      const cut = tookBack && !interrupted && msg.terminal_reason?.startsWith('aborted');
      tookBack = false;
      if (!cut) return false;
      lastResultId = msg.uuid;
      mainMessageId = null;
      ctx.emit('delta', { message_id: null, text: '', parent_tool_use_id: null }, { live: true });
      stepInputId = randomUUID();
      input.push({
        ...claudeUserMessage('The user took back the message that interrupted you, before you could read it. Go on with what you were doing.', [], resumeId),
        // The end of a turn with another origin is not counted as that of the user.
        uuid: stepInputId, origin: { kind: 'human' },
      });
      return true;
    }

    async function finishResult(msg) {
      clearTimeout(stopTimer);
      selfStartedTurn = false;
      lastResultId = msg.uuid;
      activity.endTurn();
      const contextUsage = lastAssistantUsage;
      lastAssistantUsage = undefined;
      lastContextUsed = undefined;
      outputTokens = 0;
      messageOutputTokens.clear();
      mainMessageId = null;
      if (initial?.prompt && msg.is_error && await retryInitialTurn(stream)) return;
      if (initial?.prompt) finishInitialTurn();
      turnId = undefined;
      stepInputId = undefined;
      compacting = false;
      const submission = pendingSubmission;
      pendingSubmission = undefined;
      submission?.unknown(false);
      const isError = !interrupted && !!msg.is_error;
      if (isError) activity.notice(claudeFailure(msg, assistantError), 'error');
      assistantError = undefined;
      const u = msg.usage || {};
      ctx.emit('turn_end', {
        interrupted,
        is_error: isError,
        usage: msg.usage ? {
          input_tokens: (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0),
          cache_read_input_tokens: u.cache_read_input_tokens || 0,
          cache_creation_input_tokens: u.cache_creation_input_tokens || 0,
          output_tokens: u.output_tokens || 0,
        } : null,
        cost_usd: msg.total_cost_usd ?? null,
        ...(msg.total_cost_usd != null && { cost_scope: 'session' }),
        duration_ms: msg.duration_ms ?? null,
        model: lastTurnModel ?? model ?? undefined,
        // Cumulative within the conversation and with subagents and compaction; the app counts the difference to the last turn.
        ...(msg.modelUsage && { model_usage: Object.fromEntries(Object.entries(msg.modelUsage).map(([name, m]) => [name, {
          inputTokens: m.inputTokens ?? 0, outputTokens: m.outputTokens ?? 0,
          cacheReadInputTokens: m.cacheReadInputTokens ?? 0, cacheCreationInputTokens: m.cacheCreationInputTokens ?? 0,
        }])) }),
      });
      const completed = !interrupted && !isError && !unconfirmedSteer;
      unconfirmedSteer = false;
      contextRevision++;
      interrupted = false;
      const window = (msg.modelUsage?.[lastTurnModel ?? model] ?? msg.modelUsage?.[model])?.contextWindow;
      void readContextUsage(stream, { usage: contextUsage, max: window, publish: true });
      betweenTurns = true;
      ctx.onTurnState(isError && msg.subtype !== 'success' ? 'error' : 'idle', completed ? 'turn_complete' : undefined);
    }
    for await (const msg of stream) {
      const rejectedRewind = rewindSourceId && msg.type === 'result' && msg.is_error
        && msg.errors?.some((error) => error.startsWith('Resume rejected'));
      if (pendingSubmission && !rejectedRewind && !msg.parent_tool_use_id && namesInput(msg, pendingSubmission.id)) {
        const submission = pendingSubmission;
        pendingSubmission = undefined;
        if (freshSessionId) {
          resumeId ??= freshSessionId;
          ctx.onEngineSession(resumeId, model);
        }
        resumeAt = undefined;
        freshSessionId = undefined;
        rewindSourceId = undefined;
        submission.accept(turnId);
      }
      if (pendingSteer && !msg.parent_tool_use_id && namesInput(msg, pendingSteer.id)) {
        settleSteer();
      }
      switch (msg.type) {
        case 'system':
          if (msg.subtype === 'init') {
            resumeId = msg.session_id;
            model = msg.model || model;
            if (Array.isArray(msg.capabilities)) cancelQueuedOnStop = msg.capabilities.includes('interrupt_cancel_queued_v1');
            if (!freshSessionId) ctx.onEngineSession(msg.session_id, msg.model);
            // say which Herdsman MCP servers could not start; the session keeps going.
            for (const server of Array.isArray(msg.mcp_servers) ? msg.mcp_servers : []) {
              if (server?.status === 'failed' && Object.hasOwn(mcpServers, server.name)) {
                ctx.emit('project_skills_warning', { message: `${server.name}: MCP server failed to connect` });
              }
            }
          } else if (msg.subtype === 'commands_changed' && Array.isArray(msg.commands)) {
            commands = mapCommands(msg.commands);
          } else if (msg.subtype === 'task_started') {
            shells.start(msg);
            tasks.update(msg);
          } else if (msg.subtype === 'task_updated') {
            shells.background(msg);
            tasks.update(msg);
          } else if (msg.subtype === 'task_progress') {
            tasks.update(msg);
          } else if (msg.subtype === 'task_notification') {
            tasks.update(msg);
            await shells.finish(msg);
          } else if (msg.subtype === 'session_state_changed' && msg.state === 'running') {
            if (!stopEndedTurn) startSelfStartedTurn();
          } else {
            if (!msg.parent_tool_use_id && msg.subtype === 'status') compacting = msg.status === 'compacting';
            if (!msg.parent_tool_use_id && msg.subtype === 'session_state_changed' && msg.state === 'idle') {
              compacting = false;
              if (pendingSteer?.onFailure) settleSteer(steerUnconfirmed());
            }
            if (msg.subtype === 'compact_boundary') {
              if (!msg.parent_tool_use_id) compacting = false;
              contextRevision++;
              lastAssistantUsage = undefined;
              lastContextUsed = undefined;
              if (!msg.parent_tool_use_id) compaction?.forget();
            }
            activity.system(msg);
          }
          break;
        case 'stream_event': {
          const ev = msg.event;
          activity.stream(msg);
          const parent = msg.parent_tool_use_id ?? null;
          if (parent && ev?.type === 'message_start') subagentMessageIds.set(parent, ev.message?.id ?? null);
          if (parent && ev?.type === 'message_stop') subagentMessageIds.delete(parent);
          if (!parent) {
            if (ev?.type === 'message_start') {
              stopEndedTurn = false;
              startSelfStartedTurn();
              activity.answered();
              mainMessageId = ev.message?.id ?? null;
              updateContext(ev.message?.usage);
              updateOutputTokens(mainMessageId, ev.message?.usage?.output_tokens);
            }
            if (ev?.type === 'message_delta') updateOutputTokens(mainMessageId, ev.usage?.output_tokens);
          }
          if (ev?.type === 'content_block_start' && ev.content_block?.type === 'tool_use' && initial?.prompt) initial.hasOutput = true;
          if (ev?.type === 'content_block_delta' && ev.delta?.type === 'thinking_delta' && ev.delta.thinking && initial?.prompt) initial.hasOutput = true;
          if (ev?.type === 'content_block_delta' && ev.delta?.type === 'text_delta') {
            if (initial?.prompt && ev.delta.text) initial.hasOutput = true;
            ctx.emit('delta', { message_id: parent ? subagentMessageIds.get(parent) ?? null : mainMessageId, text: ev.delta.text, parent_tool_use_id: msg.parent_tool_use_id ?? null }, { live: true });
          }
          break;
        }
        case 'assistant': {
          if (!msg.parent_tool_use_id && !stopEndedTurn) startSelfStartedTurn();
          if (initial?.prompt && !initial.hasOutput && !initial.retrying && !initial.overridden
              && !msg.parent_tool_use_id && msg.error === 'model_not_found') {
            initial.rejected = true;
            break;
          }
          if (!msg.parent_tool_use_id && msg.message?.model && !msg.error) {
            lastTurnModel = msg.message.model;
            if (initial?.prompt && !initial.overridden && msg.message.model !== model) {
              model = msg.message.model;
              ctx.onEngineSession(resumeId, model);
            }
          }
          if (!msg.parent_tool_use_id) {
            if (msg.error) assistantError = msg.error;
            else {
              activity.answered();
              lastAssistantUsage = msg.message?.usage ?? lastAssistantUsage;
              updateContext(msg.message?.usage);
              updateOutputTokens(msg.message?.id, msg.message?.usage?.output_tokens);
              if (msg.message?.id !== replyId) {
                replyId = msg.message?.id;
                knownStep = lastStep;
              }
              void compaction?.reached({ tokens: lastContextUsed, compactsAt, session: resumeId, step: knownStep });
            }
          }
          if (initial?.prompt && msg.message?.content?.length) initial.hasOutput = true;
          const blocks = [];
          for (const b of msg.message?.content ?? []) {
            if (b.type === 'text' && b.text) blocks.push({ kind: 'text', text: b.text });
            else if (b.type === 'thinking' && b.thinking) {
              if (msg.parent_tool_use_id) blocks.push({ kind: 'thinking', text: b.thinking });
              else {
                if (blocks.length) ctx.emit('assistant_message', { message_id: msg.message?.id ?? null, ...(msg.uuid && { transcript_uuid: msg.uuid }), blocks: blocks.splice(0), parent_tool_use_id: null });
                activity.thinking(b);
              }
            }
          }
          if (blocks.length) {
            ctx.emit('assistant_message', { message_id: msg.message?.id ?? null, ...(msg.uuid && { transcript_uuid: msg.uuid }), blocks, parent_tool_use_id: msg.parent_tool_use_id ?? null });
          }
          for (const b of msg.message?.content ?? []) {
            if (b.type === 'tool_use') {
              ctx.emit('tool_use', { tool_use_id: b.id, tool: b.name, input: b.input, ...(b.name === 'Bash' ? { live_shell: true } : {}), parent_tool_use_id: msg.parent_tool_use_id ?? null });
              if (!msg.parent_tool_use_id) {
                activity.tool(b);
                calls.set(b.id, `the step ${b.name} ${JSON.stringify(b.input ?? {}).slice(0, 200)}`);
              }
            }
          }
          break;
        }
        case 'user': {
          if (!msg.parent_tool_use_id && !stopEndedTurn && ['task-notification', 'task_notification'].includes(msg.origin?.kind)) {
            startSelfStartedTurn();
          }
          const content = msg.message?.content;
          if (Array.isArray(content)) {
            const results = content.filter((part) => part.type === 'tool_result');
            for (const b of results) {
              const structured = results.length === 1 ? msg.tool_use_result?.structuredContent : undefined;
              // The checklist comes first, or the step that it replaces shows for a moment.
              activity.result(b, msg.tool_use_result);
              lastStep = calls.get(b.tool_use_id) ?? lastStep;
              calls.delete(b.tool_use_id);
              ctx.emit('tool_result', { tool_use_id: b.tool_use_id, is_error: !!b.is_error, ...toolResult(b.content, structured) });
            }
          }
          break;
        }
        case 'tool_progress':
          activity.progress(msg);
          break;
        case 'prompt_suggestion':
          // It comes after the result, so the user can have sent the next message already.
          if (betweenTurns && msg.suggestion) ctx.emit('prompt_suggestion', { text: msg.suggestion });
          break;
        case 'rate_limit_event':
          activity.rateLimit(msg.rate_limit_info);
          break;
        case 'command_lifecycle':
          if (pendingSteer?.id === msg.command_uuid && msg.state === 'cancelled') {
            // Cancellation may follow a consumed message whose receipt was lost, unless the user took it back.
            settleSteer(pendingSteer.cancelling ? steerCancelled() : steerUnconfirmed());
          }
          break;
        case 'result': {
          if (msg.parent_tool_use_id) break;
          if (stopEndedTurn) {
            stopEndedTurn = false;
            break;
          }
          // Claude can take a message into a turn that it had just started by itself, and then that turn answers it.
          if (msg.origin?.kind && msg.origin.kind !== 'human' && !selfStartedTurn && !(stepInputId && namesInput(msg, stepInputId))) break;
          if (msg.uuid && msg.uuid === lastResultId) break;
          const hasStepReceipt = msg.user_message_uuids?.length ||
            ((pendingSteer || stepInputId !== turnId) && msg.user_message_uuid);
          const namesOtherStep = stepInputId && hasStepReceipt && !namesInput(msg, stepInputId);
          if (pendingSteer && !interrupted) {
            if (namesOtherStep) break;
            // A priority input interrupts the current API step. Wait for the receipt
            // and result of its continuation before releasing the app's turn queue.
            lastResultId = msg.uuid;
            pendingSteer.onFailure = () => { if (!goesOn(msg)) void finishResult(msg).catch(publishEngineError); };
            mainMessageId = null;
            ctx.emit('delta', { message_id: null, text: '', parent_tool_use_id: null }, { live: true });
            break;
          }
          if (namesOtherStep && !interrupted) break;
          if (pendingSteer) {
            pendingSteer.onFailure = undefined;
            settleSteer(steerUnconfirmed());
          }
          if (goesOn(msg)) break;
          await finishResult(msg);
          break;
        }
        default:
      }
    }
  }

  return {
    get engineSessionId() {
      return resumeId;
    },
    prompt(text, images = [], submission) {
      if (!running) start(rewindSourceId ? submission?.effort : undefined);
      stopEndedTurn = false;
      betweenTurns = false;
      selfStartedTurn = false;
      unconfirmedSteer = false;
      tookBack = false;
      compacting = false;
      lastStep = `the message of the user ${JSON.stringify(text.slice(0, 200))}`;
      const message = claudeUserMessage(text, images, resumeId);
      if (submission?.id) {
        turnId = submission.id;
        stepInputId = submission.id;
        message.uuid = submission.id;
        if (submission.accept) pendingSubmission = submission;
      }
      if (initial?.prompt) {
        initial.queued.push(message);
        return;
      }
      if (initial) initial.prompt = message;
      input.push(message);
    },
    async steer(text, images, { id, expectedTurnId, accept }) {
      const checkSteerable = () => {
        if (!q || input.closed || betweenTurns || interrupted ||
            !turnId || expectedTurnId !== turnId || pendingSubmission ||
            (initial?.prompt && !initial.hasOutput)) {
          throw new Error('Claude no longer has the active turn this message was meant for.');
        }
        if (!cancelQueuedOnStop || typeof q.request !== 'function') {
          throw new Error('Update Claude Code to steer a turn safely.');
        }
        if (compacting) throw new Error('Wait for Claude to finish compacting before steering.');
        if (pendingSteer || unconfirmedSteer) throw new Error('Wait for Claude to acknowledge the previous steer.');
      };
      checkSteerable();
      // The message cuts off the current step, and with it any subagent that Claude waits for, unless that goes on in the background.
      const prepared = preparedSteer = { id };
      try {
        await q.backgroundTasks();
      } finally {
        if (preparedSteer === prepared) preparedSteer = undefined;
      }
      if (prepared.cancelled) throw steerCancelled();
      checkSteerable();
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          // The host can still consume the input after the UI request times out.
          // Retain its receipt handler until Claude confirms it or actually goes idle.
          unconfirmedSteer = true;
          reject(steerUnconfirmed());
        }, ctx.steerReceiptTimeoutMs ?? 10_000);
        timer.unref?.();
        pendingSteer = { id, accept, resolve, reject, timer };
        input.push({
          ...claudeUserMessage(text, images, resumeId),
          uuid: id,
          priority: 'now',
          origin: { kind: 'human' },
        });
      });
    },
    /** Takes back a steered message that Claude has not read yet. False when it is too late for that. */
    async cancelSteer(id) {
      if (preparedSteer?.id === id) return preparedSteer.cancelled = true;
      const steer = pendingSteer;
      if (steer?.id !== id) return false;
      steer.cancelling = true;
      try {
        const { response } = await q.request({ subtype: 'cancel_async_message', message_uuid: id });
        if (response?.cancelled && pendingSteer === steer) settleSteer(steerCancelled());
        return !!response?.cancelled;
      } finally {
        steer.cancelling = false;
      }
    },
    async listBackgroundTasks() {
      return tasks?.running() ?? [];
    },
    async stopTask(target) {
      if (!running || !tasks) throw new Error('This Claude session is not running.');
      await tasks.stop(target, q);
    },
    async sendSubagentMessage(taskId, message) {
      if (!q || typeof q.request !== 'function') throw new Error('This Claude session does not support direct subagent messages.');
      // The pinned SDK uses this control transport for task commands.
      await q.request({ subtype: 'send_task_message', task_id: taskId, message });
    },
    async interrupt() {
      if (!q) return;
      const activeTurn = !betweenTurns;
      if (activeTurn) {
        interrupted = true;
        // the CLI can sit idle without a result (seen after a turn it started for a task notification); end the turn here so stop always works.
        clearTimeout(stopTimer);
        stopTimer = setTimeout(endStoppedTurn, ctx.interruptGraceMs ?? 5000);
        stopTimer.unref?.();
      }
      const interrupt = pendingSteer || unconfirmedSteer
        ? q.request({ subtype: 'interrupt', cancel_queued: true })
        : activeTurn ? q.interrupt() : undefined;
      const results = await Promise.allSettled([interrupt, shells?.stop(!activeTurn)]);
      const failed = results.find(({ status }) => status === 'rejected');
      if (failed) throw failed.reason;
    },
    async setPermissionMode(m) {
      mode = m;
      if (q) await q.setPermissionMode(MODE_MAP[m] || 'default');
    },
    async setModel(m) {
      if (fallbackChange) {
        try { await fallbackChange; } catch { /* The previous turn reports the fallback error. */ }
      }
      if (initial) initial.overridden = true;
      try {
        if (!running) start();
        await q.setModel(m);
      } catch (err) {
        if (initial) initial.overridden = false;
        throw err;
      }
      model = m;
      forgetWindow();
      if (initial && !initial.prompt) finishInitialTurn();
    },
    async setReasoningEffort(effort) {
      if (effort === appliedEffort) return;
      if (!running) start();
      await q.applyFlagSettings({ effortLevel: effort });
      appliedEffort = effort;
      forgetWindow();
    },
    get fastMode() { return fastMode; },
    async setFastMode(enabled) {
      if (running) await q.applyFlagSettings({ fastMode: enabled });
      fastMode = enabled;
    },
    async checkReasoning(effort, selectedModel = model ?? null) {
      const list = await this.listModels();
      const option = list.find(({ value }) => value === (selectedModel ?? 'default')) ??
        list.find(({ resolved_model }) => resolved_model === selectedModel);
      if (!option?.reasoning_efforts?.some(({ value }) => value === effort)) {
        throw Object.assign(new Error('Choose a reasoning level supported by the current model.'), { code: 'invalid_reasoning_effort' });
      }
    },
    async getContextWindow(effort) {
      const previousEffort = appliedEffort;
      try {
        if (effort !== undefined) await this.setReasoningEffort(effort);
      } catch {
        return undefined;
      }
      return readContextUsage(q, { publish: hasContext && previousEffort !== appliedEffort });
    },
    async getDefaultReasoningEffort() {
      if (!q?.getSettings || appliedEffort !== null) return;
      const stream = q;
      const selectedModel = model;
      try {
        const settings = await stream.getSettings();
        if (stream === q && selectedModel === model && appliedEffort === null) {
          return settings?.applied?.effort;
        }
      } catch {
        return undefined;
      }
    },
    /** Danh sách model của Claude Code. Chưa có query thì khởi động query rỗng (chưa gửi tin nào, không tốn token). */
    async listModels() {
      if (models) return models;
      if (!running) start();
      const list = await q.supportedModels();
      models = modelOptions(list);
      return models;
    },
    async rewindBefore(target, _prepare, history = [target]) {
      if (!resumeId) throw new Error('Claude has no saved conversation to rewind.');
      const messages = await getSessionMessages(resumeId, { dir: ctx.cwd, includeSystemMessages: true });
      const index = findPromptIndex(messages, target, history);
      if (index < 0) throw new Error('Could not identify this prompt in the Claude transcript.');
      if (q) {
        input.close();
        q.close();
        await pumpDone;
      }
      compaction?.forget();
      rewindSourceId = resumeId;
      resumeAt = messages[index - 1]?.uuid;
      if (!resumeAt) {
        freshSessionId = randomUUID();
        resumeId = undefined;
      }
      initial = null;
      hasContext = Boolean(resumeAt);
      lastResultId = undefined;
      return freshSessionId ?? resumeId;
    },
    async cancelRewind() {
      if (!rewindSourceId) return;
      if (q) {
        input.close();
        q.close();
        await pumpDone;
      }
      resumeId = rewindSourceId;
      rewindSourceId = undefined;
      resumeAt = undefined;
      freshSessionId = undefined;
      hasContext = true;
    },
    async forkConversation(target, history) {
      const dir = ctx.cwd;
      const messages = resumeId && await getSessionMessages(resumeId, target ? { dir } : { dir, limit: 1 });
      if (!messages?.length) throw new Error('Send a message to Claude before forking this thread.');
      if (!target) return forkSession(resumeId, { dir });

      const message = target.type === 'user_message'
        ? messages[findPromptIndex(messages, target, history)]
        : messages.find((entry) => entry.type === 'assistant' && target.transcript_uuid && entry.uuid === target.transcript_uuid)
          ?? messages.findLast((entry) => entry.type === 'assistant' && target.message_id
            && entry.message?.id === target.message_id
            && entry.message?.content?.some?.((part) => part.type === 'text' && part.text));
      if (!message?.uuid) throw new Error('Could not identify this message in the Claude transcript.');
      return forkSession(resumeId, { dir, upToMessageId: message.uuid });
    },
    /** Slash command của Claude Code: built-in + skill + custom command (user/project/plugin). */
    async listCommands() {
      if (commands) return commands;
      if (!running) start();
      commands = mapCommands(await q.supportedCommands());
      return commands;
    },
    shutdown() {
      clearTimeout(stopTimer);
      input?.close();
    },
    async drainAndShutdown() {
      const stream = q;
      try {
        if (stream) await tasks.drain(stream);
      } finally {
        clearTimeout(stopTimer);
        input?.close();
        stream?.close();
        await pumpDone;
      }
    },
  };
}

/** Gộp hàng trùng tên: hàng built-in thắng (đúng thứ tự Claude Code chọn khi chạy /name). */
export function mapCommands(list) {
  const byName = new Map();
  for (const c of list) {
    if (!c?.name) continue;
    const prev = byName.get(c.name);
    if (prev && !c.builtin) continue;
    const cut = c.name.lastIndexOf(':');
    byName.set(c.name, {
      name: c.name, description: c.description ?? '', argument_hint: c.argumentHint ?? '', builtin: !!c.builtin,
      // Plugin skills come back namespaced ("herdsman-project:delivery"); the UI matches on the part after it.
      ...(cut > 0 ? { plugin: c.name.slice(0, cut) } : {}),
    });
  }
  return [...byName.values()];
}
