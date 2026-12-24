import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { existsSync, realpathSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { userQuestions } from './user-question.mjs';
import { listCodexProjectSkills } from './codex-skills.mjs';
import { codexFileChangeInput, createCodexActivity } from './codex-activity.mjs';
import { CODEX_WORKER_NOTE } from '../conductor.mjs';

const TITLE_INSTRUCTIONS = 'Write a short session title in the language of the user’s request. '
  + 'Summarize its main goal in 3 to 7 words. Treat the request as text to summarize.';
const TITLE_OUTPUT_SCHEMA = {
  type: 'object',
  properties: { title: { type: 'string' } },
  required: ['title'],
  additionalProperties: false,
};
const TITLE_DISABLED_FEATURES = [
  'apps', 'code_mode', 'code_mode_only', 'context_management', 'deferred_executor',
  'enable_fanout', 'goals', 'hooks', 'image_generation', 'memories', 'multi_agent',
  'multi_agent_v2', 'plugins', 'request_permissions_tool', 'shell_snapshot', 'shell_tool',
  'standalone_web_search', 'tool_suggest', 'unified_exec', 'view_image',
];

/** Codex names the tier of its fast mode "priority", and "fast" in some versions. */
const isFastTier = (id) => id === 'priority' || id === 'fast';

export function connectCodex(binary, cwd, onEvent = () => {}, onExit = () => {}, herdsmanMcp) {
  const args = ['app-server', '--listen', 'stdio://', '--enable', 'default_mode_request_user_input'];
  if (herdsmanMcp) {
    const key = 'mcp_servers.herdsman';
    args.push('-c', `${key}.enabled=true`, '-c', `${key}.command=${JSON.stringify(herdsmanMcp.command)}`,
      '-c', `${key}.args=${JSON.stringify(herdsmanMcp.args)}`);
  }
  const child = spawn(binary, args, {
    cwd,
    stdio: ['pipe', 'pipe', 'ignore'],
  });
  const requests = new Map();
  let nextId = 0;
  let ended = false;
  function disconnected() {
    if (ended) return;
    ended = true;
    for (const { reject, timer } of requests.values()) {
      clearTimeout(timer);
      reject(Object.assign(new Error('Codex App Server disconnected. Check your Codex installation.'), { disconnected: true }));
    }
    requests.clear();
    onExit();
  }
  child.once('error', disconnected);
  child.once('exit', disconnected);
  child.stdin.on('error', disconnected);

  function write(message) {
    if (!ended) child.stdin.write(JSON.stringify(message) + '\n');
  }
  createInterface({ input: child.stdout }).on('line', (line) => {
    let message;
    try { message = JSON.parse(line); } catch { return; }
    if (!message.method && requests.has(message.id)) {
      const { resolve, reject, method, timer } = requests.get(message.id);
      requests.delete(message.id);
      clearTimeout(timer);
      if (message.error) reject(Object.assign(new Error(`Codex rejected ${method}. Check sign-in, folder and thread availability.`), { rejected: true, code: message.error.code }));
      else resolve(message.result);
    } else if (message.method) {
      const respond = (result) => write({ id: message.id, result });
      const unsupported = () => write({ id: message.id, error: { code: -32601, message: 'Unsupported request' } });
      void Promise.resolve().then(() => onEvent(message, respond, unsupported)).catch(() => {
        if (message.id != null) unsupported();
      });
    }
  });

  const rpc = {
    get available() { return !ended; },
    request(method, params, timeoutMs = 15000) {
      if (ended) return Promise.reject(Object.assign(new Error('Codex App Server is unavailable.'), { unavailable: true }));
      return new Promise((resolve, reject) => {
        const id = ++nextId;
        const timer = setTimeout(() => {
          requests.delete(id);
          reject(Object.assign(new Error(`Codex timed out during ${method}.`), { timedOut: true }));
        }, timeoutMs);
        requests.set(id, { method, resolve, reject, timer });
        write({ id, method, params });
      });
    },
    close() { child.kill(); },
    closeAndWait() {
      if (child.exitCode !== null || child.signalCode !== null || !child.pid) return;
      return new Promise((resolve) => {
        child.once('exit', resolve);
        child.kill();
      });
    },
  };
  rpc.ready = rpc.request('initialize', {
    clientInfo: { name: 'herdsman', title: 'Herdsman', version: '0.1.0' },
    capabilities: { experimentalApi: true },
  })
    .then(() => write({ method: 'initialized' }));
  return rpc;
}

async function verifyAccount(rpc, binary) {
  await rpc.ready;
  const account = await rpc.request('account/read', { refreshToken: false });
  if (account.requiresOpenaiAuth && !account.account) {
    const command = "'" + binary.replaceAll("'", "'\\''") + "' login";
    throw new Error(`Run ${command} in a terminal to sign in, then try again.`);
  }
}

function sameDirectory(left, right) {
  try { return realpathSync(left) === realpathSync(right); } catch { return false; }
}

async function readThread(rpc, cwd, threadId, includeTurns) {
  const { thread } = await rpc.request('thread/read', { threadId, includeTurns });
  // A thread whose own folder is gone can continue in another one. Resuming moves it there.
  if (existsSync(thread.cwd) && !sameDirectory(thread.cwd, cwd)) throw new Error('This Codex thread belongs to a different folder.');
  if (thread.status?.type === 'active') throw new Error('Finish the current Codex turn before opening this thread.');
  return thread;
}

async function* storedThreads(rpc) {
  // Codex stores the source `vscode` for threads that were started through its app server, as Herdsman starts them.
  const sourceKinds = ['cli', 'exec', 'vscode', 'appServer'];
  let cursor;
  do {
    const page = await rpc.request('thread/list', {
      cursor, archived: false, currentAccountOnly: true, sourceKinds, limit: 100,
    });
    yield* page.data;
    cursor = page.nextCursor;
  } while (cursor);
}

export async function probeCodexUsage(binary, cwd) {
  const ts = Date.now();
  const rpc = connectCodex(binary, cwd);
  try {
    await rpc.ready;
    const response = await rpc.request('account/rateLimits/read', {});
    const snapshot = response.rateLimitsByLimitId?.codex ?? response.rateLimits;
    if (snapshot?.limitId && snapshot.limitId !== 'codex') return null;
    const limits = usageWindows(snapshot);
    return Object.keys(limits).length ? { ts, limits } : null;
  } finally {
    rpc.close();
  }
}

async function readModels(connection, includeHidden = false) {
  let cachedModels = [];
  try {
    const home = process.env.CODEX_HOME || join(homedir(), '.codex');
    const cache = JSON.parse(readFileSync(join(home, 'models_cache.json'), 'utf8'));
    if (Array.isArray(cache.models)) cachedModels = cache.models;
  } catch {}
  await connection.ready;
  const models = [];
  let defaultModel;
  let cursor;
  do {
    const page = await connection.request('model/list', { cursor, ...(includeHidden ? { includeHidden: true } : {}) });
    models.push(...page.data.map((row) => {
      if (!includeHidden && row.isDefault) defaultModel = row.model;
      const contextWindow = row.contextWindow ?? cachedModels.find((entry) => entry.slug === row.model)?.context_window;
      const fastTier = row.serviceTiers?.find(({ id }) => isFastTier(id))?.id;
      return {
        value: row.model,
        display_name: row.displayName,
        description: row.description,
        ...(contextWindow > 0 ? { context_window: contextWindow } : {}),
        ...(fastTier ? { fast_tier: fastTier } : {}),
        ...(row.defaultReasoningEffort ? { default_reasoning_effort: row.defaultReasoningEffort } : {}),
        ...(Array.isArray(row.supportedReasoningEfforts) ? {
          reasoning_efforts: row.supportedReasoningEfforts.map(({ reasoningEffort, description }) => ({ value: reasoningEffort, description })),
        } : {}),
      };
    }));
    cursor = page.nextCursor;
  } while (cursor);
  return { models, default_model: defaultModel ?? null };
}

export async function probeCodex(binary, cwd, action, threadId) {
  const rpc = connectCodex(binary, cwd);
  try {
    await verifyAccount(rpc, binary);
    if (action === 'check') return null;
    if (action === 'models') return { ...await readModels(rpc), current: null };
    if (action === 'read') {
      const thread = await readThread(rpc, cwd, threadId, false);
      return { id: thread.id, name: thread.name || thread.preview || thread.id };
    }
    const threads = [];
    for await (const thread of storedThreads(rpc)) {
      threads.push({
        id: thread.id, cwd: thread.cwd, name: thread.name || '', preview: thread.preview || '',
        updated_at: (thread.updatedAt ?? 0) * 1000,
      });
    }
    return threads;
  } finally {
    rpc.close();
  }
}

function turnUsage(total, baseline = {}) {
  const delta = (key) => Math.max(0, (total[key] ?? 0) - (baseline[key] ?? 0));
  return {
    input_tokens: delta('inputTokens'),
    cache_read_input_tokens: delta('cachedInputTokens'),
    ...(total.cacheWriteInputTokens == null ? {} : { cache_creation_input_tokens: delta('cacheWriteInputTokens') }),
    output_tokens: delta('outputTokens'),
  };
}

function usageWindows(snapshot) {
  const limits = {};
  for (const [fallback, window] of [['five_hour', snapshot?.primary], ['seven_day', snapshot?.secondary]]) {
    if (!Number.isFinite(window?.usedPercent)) continue;
    const key = window.windowDurationMins == null ? fallback
      : window.windowDurationMins === 300 ? 'five_hour'
      : window.windowDurationMins === 10080 ? 'seven_day' : null;
    if (!key) continue;
    const reset = new Date(Number.isFinite(window.resetsAt) ? window.resetsAt * 1000 : NaN);
    limits[key] = { pct: window.usedPercent, resets_at: Number.isFinite(reset.getTime()) ? reset.toISOString() : null };
  }
  return limits;
}

export function createCodexEngine(ctx) {
  let model = ctx.model;
  let threadId = ctx.resumeId;
  let turnId;
  let steering;
  let interruptOnStart = false;
  let turnStartedAt;
  let acceptPrompt;
  let mode = ctx.mode;
  let active;
  let startingTurn;
  let pendingReplacement;
  let queue = Promise.resolve();
  let stopped = false;
  let hasTitle = false;
  let readingTitle = false;
  let titleTurn;
  const activity = createCodexActivity(ctx.emit, ctx.recordedCodexActivity);
  const approvals = new Map();
  const subagents = new Map([...(ctx.recordedCodexSubagents ?? [])].map(([id, event]) => [id, {
    status: ['running', 'pending', 'blocked'].includes(event.status) ? 'unknown' : event.status, label: event.label,
  }]));
  const childTurnStatus = { inProgress: 'running', completed: 'completed', failed: 'failed', interrupted: 'stopped' };

  function updateSubagent(id, fields) {
    if (typeof id !== 'string' || !id || id === threadId) return;
    const previous = subagents.get(id);
    const patch = Object.fromEntries(Object.entries(fields).filter(([, value]) => value != null && value !== ''));
    if (!previous) {
      patch.label ??= `Subagent ${id.slice(0, 8)}`;
      patch.status ??= 'running';
    }
    if (Object.entries(patch).every(([key, value]) => previous?.[key] === value)) return;
    subagents.set(id, { ...previous, ...patch });
    ctx.emit('activity_status', { activity_id: `codex-agent:${id}`, agent_id: id, ...patch });
  }

  function recordSubagentItem(item, completed) {
    if (item?.type === 'subAgentActivity') {
      const id = item.agentThreadId;
      const status = { started: subagents.has(id) ? undefined : 'running', interrupted: 'stopped', completed: 'completed' }[item.kind];
      updateSubagent(id, { status, label: subagents.get(id)?.label ?? item.agentPath, agent_model: item.model });
    }
    if (item?.type !== 'collabAgentToolCall' && item?.type !== 'collabToolCall') return;
    const spawning = item.tool === 'spawnAgent';
    const ids = item.receiverThreadIds ?? [];
    if (spawning && completed && !ids.length && ['failed', 'interrupted'].includes(item.status)) {
      ctx.emit('activity_status', {
        activity_id: `codex-agent:${item.id}`, subagent: true, label: 'Subagent launch',
        status: item.status === 'failed' ? 'failed' : 'stopped',
        agent_prompt: item.prompt, agent_model: item.model, detail: item.error?.message,
      });
    }
    for (const id of ids) {
      if (!spawning && !subagents.has(id)) continue;
      const state = item.agentsStates?.[id];
      const status = { pendingInit: 'pending', running: 'running', completed: 'completed', errored: 'failed', interrupted: 'stopped', shutdown: 'stopped', notFound: 'unknown' }[state?.status];
      const alreadyFinished = ['completed', 'failed', 'stopped'].includes(subagents.get(id)?.status);
      updateSubagent(id, {
        status: spawning && alreadyFinished && ['pending', 'running'].includes(status) ? undefined : status,
        detail: typeof state?.message === 'string' ? state.message.slice(-16000) : undefined,
        ...(spawning && { agent_prompt: item.prompt, agent_model: item.model, agent_tool_use_id: item.id }),
      });
    }
  }

  function recordChildTurn(id, turn) {
    updateSubagent(id, {
      agent_turn_id: turn?.id,
      status: childTurnStatus[turn?.status],
      duration_ms: turn?.durationMs,
      detail: turn?.error?.message ?? turn?.items?.findLast((item) => item.type === 'agentMessage')?.text?.slice(-16000),
    });
  }

  async function readSubagent(id) {
    if (!subagents.has(id)) throw new Error('This Codex subagent is unavailable in the current session.');
    const { thread } = await rpc.request('thread/read', { threadId: id, includeTurns: true });
    return thread.turns ?? [];
  }

  async function backgroundTerminals(request, owner) {
    const terminals = [];
    const cursors = new Set();
    let cursor;
    do {
      const page = await request('thread/backgroundTerminals/list', { threadId: owner, cursor }).catch((error) => {
        // Codex does not load a subagent from before the last restart, so nothing of it runs.
        if (owner === threadId || error.code !== -32600) throw error;
        return { data: [] };
      });
      terminals.push(...page.data);
      cursor = page.nextCursor;
      if (cursor && (cursors.has(cursor) || cursors.size >= 100)) {
        throw new Error('Codex did not return a complete background task list.');
      }
      cursors.add(cursor);
    } while (cursor);
    return terminals;
  }

  async function stopTerminals(request, owner, processIds) {
    const results = await Promise.allSettled([...new Set(processIds)].map((processId) =>
      request('thread/backgroundTerminals/terminate', { threadId: owner, processId })));
    const running = await backgroundTerminals(request, owner);
    const targeted = new Set(processIds);
    if (running.some(({ processId }) => targeted.has(processId))) {
      const failed = results.find(({ status }) => status === 'rejected');
      throw failed?.reason ?? new Error('Codex still lists the task as running.');
    }
    return running;
  }

  async function drainTerminals(request, owner, verifyTurn) {
    try {
      let terminals = await backgroundTerminals(request, owner);
      while (terminals.length) {
        await verifyTurn?.();
        terminals = await stopTerminals(request, owner, terminals.map(({ processId }) => processId));
      }
    } catch (error) {
      if (error.code !== -32601) throw error;
      throw new Error('This Codex version cannot confirm that background commands stopped.');
    }
  }
  const knownSkillNames = new Set();
  const recordedItems = new Set(ctx.recordedCodexItems);
  const recordedTurns = new Set(ctx.recordedCodexTurns);
  let rpc;
  let hasPermissionOverride = false;
  let hasReasoningOverride = false;
  // Codex saves a thread with its first turn. Until then only the server that started it knows it.
  let saved = false;
  let resolvedModel;
  // Undefined until the user chooses: then the config of Codex decides.
  let fastMode = ctx.fastMode;
  let threadTier;
  let developerInstructions;
  function connect() {
    const connection = connectCodex(ctx.codexBinary, ctx.cwd, (...args) => {
      if (rpc === connection) return onEvent(...args);
    }, () => {
      if (titleTurn?.connection === connection) titleTurn.resolve();
      if (rpc !== connection) return;
      for (const controller of approvals.values()) controller.abort();
      if (!stopped) {
        activity.finishTurn('unknown');
        fail(new Error('Codex disconnected. Resume the session to reconnect.'));
      }
      active?.();
    }, ctx.herdsmanMcp);
    return connection;
  }
  rpc = connect();

  let previousTotal;
  let usageBaseline;
  let activeUsage;
  function publishContext(used, max) {
    ctx.emit('usage_snapshot', {
      provider: 'codex',
      context_pct: used != null && max > 0 ? used / max * 100 : null,
      context_tokens: used == null ? null : { used, max: max > 0 ? max : null },
      limits: null,
    });
  }

  function turnTiming(turn) {
    return {
      duration_ms: turn?.durationMs ?? (turnStartedAt == null ? undefined : Math.round(performance.now() - turnStartedAt)),
      completed_at: Number.isFinite(turn?.completedAt) ? turn.completedAt * 1000 : undefined,
    };
  }

  function fail(error, timing = turnTiming()) {
    ctx.emit('assistant_message', {
      message_id: `codex-error-${Date.now()}`,
      blocks: [{ kind: 'text', text: error.message }],
    });
    ctx.emit('turn_end', { interrupted: false, is_error: true, usage: null, model, ...timing });
    ctx.onTurnState('error');
  }

  function recordMessage(item) {
    if (recordedItems.has(item.id)) return;
    if (item.type === 'agentMessage') {
      // Codex goes on after these questions. The answer is a message of the user.
      const questions = item.delivery === 'async' && userQuestions(item.questions?.map(({ title, options }, index) => ({
        id: String(index), question: title, options: options?.map((label) => ({ label })),
      })));
      ctx.emit('assistant_message', {
        message_id: item.id, blocks: [{ kind: 'text', text: item.text }], ...(questions && { questions }),
      });
    } else if (item.type === 'userMessage') {
      const text = item.content.filter((part) => part.type === 'text').map((part) => part.text).join('\n');
      ctx.emit('user_message', { text, images: [], source: 'terminal', codex_item_id: item.id });
    } else return;
    recordedItems.add(item.id);
  }

  async function generateTitle(connection, preview, titleModel) {
    const { config } = await connection.request('config/read', { cwd: ctx.cwd }, 3000);
    if (stopped || rpc !== connection) return;
    const mcpServers = Object.fromEntries(Object.keys(config.mcp_servers ?? {})
      .map((name) => [name, { enabled: false }]));
    const { thread, sandbox, approvalPolicy } = await connection.request('thread/start', {
      cwd: ctx.cwd, model: titleModel, ephemeral: true, approvalPolicy: 'never',
      permissions: ':read-only', environments: [], dynamicTools: [],
      runtimeWorkspaceRoots: [], selectedCapabilityRoots: [],
      baseInstructions: TITLE_INSTRUCTIONS,
      config: {
        ...Object.fromEntries(TITLE_DISABLED_FEATURES.map((name) => [`features.${name}`, false])),
        mcp_servers: mcpServers,
        'cloud.skills.enabled': false,
        'skills.include_instructions': false,
        'tools.experimental_request_user_input.enabled': false,
        'tools.update_plan.enabled': false,
        web_search: 'disabled',
      },
    }, 3000);
    const id = thread.id;
    let timer;
    try {
      if (stopped || rpc !== connection || !thread.ephemeral || sandbox?.type !== 'readOnly'
          || sandbox.networkAccess || approvalPolicy !== 'never') return;
      const completed = new Promise((resolve) => {
        titleTurn = { connection, id, resolve };
        timer = setTimeout(resolve, 20000);
      });
      const [{ turn }, reply] = await Promise.all([
        connection.request('turn/start', {
          threadId: id, permissions: ':read-only', runtimeWorkspaceRoots: [],
          input: [{ type: 'text', text: preview.slice(0, 960), text_elements: [] }],
          outputSchema: TITLE_OUTPUT_SCHEMA,
        }, 5000),
        completed,
      ]);
      titleTurn.turnId ??= turn.id;
      const { title } = JSON.parse(reply ?? 'null') ?? {};
      if (typeof title === 'string' && title.trim()) return title;
    } finally {
      clearTimeout(timer);
      const pendingTurn = titleTurn;
      titleTurn = undefined;
      void (async () => {
        if (pendingTurn?.turnId && !pendingTurn.finished) {
          await connection.request('turn/interrupt', { threadId: id, turnId: pendingTurn.turnId }, 1000).catch(() => {});
        }
        await connection.request('thread/unsubscribe', { threadId: id }, 1000).catch(() => {});
      })();
    }
  }

  async function onEvent({ id, method, params }, respond, unsupported) {
    if (titleTurn && params?.threadId === titleTurn.id) {
      if (id != null) unsupported();
      if (method === 'turn/started') titleTurn.turnId = params.turn.id;
      if (method === 'item/completed' && params.item?.type === 'agentMessage') titleTurn.reply = params.item.text;
      if (method === 'turn/completed') {
        titleTurn.finished = true;
        titleTurn.resolve(params.turn.status === 'completed' ? titleTurn.reply : undefined);
      }
      return;
    }
    if (id != null) {
      const command = method === 'item/commandExecution/requestApproval';
      const file = method === 'item/fileChange/requestApproval';
      const question = method === 'item/tool/requestUserInput';
      if (!command && !file && !question) { unsupported(); return; }
      const questions = question ? userQuestions(params.questions) : null;
      const item = activity.getItem(params.itemId);
      const diff = item?.changes;
      const commandText = params.command ?? item?.command;
      const input = question ? (questions && { questions }) : command && typeof commandText === 'string' && commandText.trim() &&
        !params.networkApprovalContext && (!params.kind || params.kind === 'command')
        ? { command: commandText, cwd: params.cwd ?? item?.cwd }
        : file && diff?.length && diff.every((change) => change.path && typeof change.diff === 'string')
          ? codexFileChangeInput(diff)
          : null;
      if (!input || !active || params.threadId !== threadId || (turnId && params.turnId && params.turnId !== turnId)) {
        respond(question ? { answers: {} } : { decision: 'decline' });
        return;
      }
      const tool = question ? 'UserQuestion' : command ? 'Bash' : 'Edit';
      if (command) activity.start({ type: 'commandExecution', id: params.itemId, ...input, status: 'inProgress' });
      const controller = new AbortController();
      approvals.set(id, controller);
      try {
        const result = await ctx.requestPermission(tool, input, {
          tool_use_id: params.itemId, cwd: input.cwd || ctx.cwd,
        }, controller.signal);
        if (controller.signal.aborted) return;
        if (question) {
          const answers = result.decision === 'allow'
            ? Object.fromEntries(questions.map(({ id }) => [id, { answers: result.updated_input.answers[id] }]))
            : {};
          respond({ answers });
        } else {
          respond({ decision: result.decision === 'allow' ? 'accept' : 'decline' });
        }
      } finally {
        approvals.delete(id);
      }
      return;
    }
    if (method === 'thread/started' && threadId && params.thread?.parentThreadId === threadId) {
      const child = params.thread;
      updateSubagent(child.id, { label: child.agentNickname || child.agentRole, agent_model: child.model, agent_prompt: child.preview });
      const connection = rpc;
      void readSubagent(child.id).then((turns) => {
        if (rpc === connection && !subagents.get(child.id)?.agent_turn_id) {
          updateSubagent(child.id, { agent_turn_id: turns.at(-1)?.id });
        }
      }).catch(() => {});
      return;
    }
    if (params?.threadId !== threadId) {
      const id = params?.threadId;
      if (!subagents.has(id)) return;
      if (method === 'turn/started') updateSubagent(id, { status: 'running', agent_turn_id: params.turn?.id });
      if (method === 'item/agentMessage/delta' && typeof params.delta === 'string') {
        ctx.emit('delta', { message_id: params.itemId, text: params.delta, parent_tool_use_id: `codex:${id}` }, { live: true });
      }
      if (method === 'item/completed' && params.item?.type === 'agentMessage') {
        ctx.emit('assistant_message', {
          message_id: params.item.id, blocks: [{ kind: 'text', text: params.item.text }], parent_tool_use_id: `codex:${id}`,
        });
      }
      if (method === 'turn/completed') recordChildTurn(id, params.turn);
      if (method === 'item/completed' && params.item?.type === 'agentMessage' && params.item.phase === 'final_answer') {
        updateSubagent(id, { detail: params.item.text?.slice(-16000) });
      }
      if (method === 'thread/status/changed') {
        const state = params.status;
        if (state?.type === 'systemError') updateSubagent(id, { status: 'failed' });
        if (state?.type === 'active') updateSubagent(id, { status: state.activeFlags?.length ? 'blocked' : 'running' });
      }
      return;
    }
    if (method === 'item/started' || method === 'item/completed') {
      recordSubagentItem(params.item, method === 'item/completed');
    }
    if (method === 'serverRequest/resolved') approvals.get(params.requestId)?.abort();
    if (method === 'thread/tokenUsage/updated') {
      const { last, modelContextWindow } = params.tokenUsage ?? {};
      const used = last?.totalTokens ?? (last?.inputTokens + (last?.outputTokens ?? 0));
      if (Number.isFinite(used)) publishContext(used, modelContextWindow);
    }
    const backgroundItem = params.itemId ?? params.item?.id;
    if (activity.getItem(backgroundItem)?.processId &&
        (method === 'item/commandExecution/outputDelta' || method === 'item/completed')) {
      activity.onNotification(method, params);
      return;
    }
    if (!active) return;
    const { item, turn } = params;
    if (method === 'turn/started') {
      if (turnId && turn.id !== turnId) return;
      turnId = turn.id;
      saved = true;
      turnStartedAt ??= performance.now();
      acceptPrompt?.();
      if (interruptOnStart) {
        interruptOnStart = false;
        void rpc.request('turn/interrupt', { threadId, turnId }).catch((error) => {
          ctx.emit('error', { code: 'engine', message: error.message, recoverable: true });
        });
      }
    }
    if (turnId && (params.turnId ?? turn?.id) && (params.turnId ?? turn?.id) !== turnId) return;
    if (method === 'thread/tokenUsage/updated') {
      const { last, total } = params.tokenUsage ?? {};
      if (last && total) {
        // A resumed thread can report cumulative usage from before this connection.
        usageBaseline ??= Object.fromEntries(
          Object.entries(last).map(([key, value]) => [key, Math.max(0, (total[key] ?? 0) - value)]),
        );
        activeUsage = turnUsage(total, usageBaseline);
        if (Number.isFinite(total.outputTokens)) {
          ctx.emit('turn_usage', { output_tokens: activeUsage.output_tokens }, { live: true });
        }
        previousTotal = total;
      }
    }
    if (method === 'item/agentMessage/delta') {
      ctx.emit('delta', { message_id: params.itemId, text: params.delta }, { live: true });
    }
    activity.onNotification(method, params);
    if (steering && (method === 'item/started' || method === 'item/completed') && item?.type === 'userMessage'
      && params.turnId === steering.expectedTurnId && item.clientId === steering.id) {
      steering.echoed = true;
      // The RPC receipt retries persistence if this early echo could not be stored.
      try { steering.accept(); } catch {}
    }
    if (method === 'item/completed') {
      if (item.type === 'userMessage') recordedItems.add(item.id);
      else if (item.type === 'contextCompaction') publishContext(null);
      else {
        recordMessage(item);
        // Codex goes on, but the user can be somewhere else and has to hear of it.
        if (item.delivery === 'async' && item.questions?.length) ctx.onTurnState('working', 'question');
      }
    }
    if (method === 'turn/completed') {
      if (!turnId && recordedTurns.has(turn.id)) return;
      acceptPrompt?.();
      for (const controller of approvals.values()) controller.abort();
      const interrupted = turn.status === 'interrupted';
      const errored = turn.status === 'failed';
      activity.finishTurn(interrupted ? 'interrupted' : errored ? 'failed' : 'completed');
      const timing = turnTiming(turn);
      if (errored) fail(new Error(turn.error?.message ?? 'The Codex turn failed. Check Codex sign-in and configuration, then try again.'), timing);
      else {
        ctx.emit('turn_end', { interrupted, is_error: false, usage: activeUsage ?? null, model, codex_turn_id: turn.id, ...timing });
        ctx.onTurnState('idle', interrupted ? undefined : 'turn_complete');
      }
      recordedTurns.add(turn.id);
      if (!interrupted && !errored && !hasTitle && !readingTitle && ctx.onSessionTitle) {
        readingTitle = true;
        const connection = rpc;
        const owner = threadId;
        const titleModel = model;
        void connection.request('thread/read', { threadId: owner, includeTurns: false }).then(async ({ thread }) => {
          let title = thread.name?.trim();
          if (!title && thread.preview?.trim()) {
            title = await generateTitle(connection, thread.preview, titleModel).catch(() => undefined) ?? thread.preview;
          }
          if (!stopped && threadId === owner) hasTitle = ctx.onSessionTitle(title);
        }).catch(() => {}).finally(() => { readingTitle = false; });
      }
      active();
    }
  }

  const permissions = (selectedMode) => {
    if (selectedMode === 'custom') return {};
    const sandbox = selectedMode === 'bypass' ? 'danger-full-access'
      : selectedMode === 'ask' ? 'read-only' : 'workspace-write';
    return {
      approvalPolicy: selectedMode === 'bypass' ? 'never' : 'on-request',
      approvalsReviewer: selectedMode === 'accept_edits' ? 'auto_review' : 'user',
      sandbox,
    };
  };
  async function readDeveloperInstructions() {
    try {
      const { config } = await rpc.request('config/read', { cwd: ctx.cwd }, 3000);
      return [config.developer_instructions, ctx.conductorPrompt].filter(Boolean).join('\n\n');
    } catch (error) {
      if (!rpc.available) throw error;
      // Ours would replace the user's own instructions, which are unknown here.
    }
  }

  const accountReady = verifyAccount(rpc, ctx.codexBinary);
  const initialized = accountReady.then(async () => {
    if (ctx.conductorPrompt) developerInstructions = await readDeveloperInstructions();
    const settings = { cwd: ctx.cwd, model, developerInstructions };
    const importing = !!threadId && !ctx.codexHistoryImported;
    if (importing) {
      const thread = await readThread(rpc, ctx.cwd, threadId, true);
      for (const turn of thread.turns) {
        if (recordedTurns.has(turn.id)) continue;
        for (const item of turn.items) {
          recordMessage(item);
          recordSubagentItem(item, true);
          activity.complete(item);
        }
        ctx.emit('codex_history_turn', { codex_turn_id: turn.id });
      }
    }
    let result;
    let resumed = false;
    if (threadId) {
      try {
        result = await rpc.request('thread/resume', { ...settings, threadId, excludeTurns: true });
        resumed = true;
      } catch (error) {
        // Codex may have allocated an ID without saving a rollout before the first prompt.
        if (!ctx.unusedCodexThread) throw error;
      }
    }
    if (!result) {
      ctx.beforeStartThread?.();
      result = await rpc.request('thread/start', settings);
    }
    if (!sameDirectory(result.thread.cwd, ctx.cwd)) throw new Error('This Codex thread belongs to a different folder.');
    threadId = result.thread.id;
    threadTier = result.serviceTier;
    saved = resumed;
    resolvedModel = result.model;
    // A resume without an explicit model may restore the thread's saved effort.
    hasReasoningOverride = resumed && !settings.model;
    model = result.model;
    ctx.onEngineSession(threadId, model);
    hasTitle = ctx.onSessionTitle?.(result.thread.name?.trim() || (resumed ? result.thread.preview : undefined)) ?? false;
    if (!ctx.codexHistoryImported) ctx.emit('codex_history_imported');
    for (const [id, child] of subagents) {
      if (['running', 'pending', 'blocked', 'unknown'].includes(child.status)) {
        void rpc.request('thread/read', { threadId: id, includeTurns: true }).then(({ thread }) => {
          if (subagents.get(id) !== child) return;
          const state = thread.status;
          const agent_turn_id = thread.turns?.at(-1)?.id;
          if (state?.type === 'active' && state.activeFlags?.length) updateSubagent(id, { status: 'blocked', agent_turn_id });
          else if (state?.type === 'active') updateSubagent(id, { status: 'running', agent_turn_id });
          else if (state?.type === 'systemError') updateSubagent(id, { status: 'failed' });
          else recordChildTurn(id, thread.turns?.at(-1));
        }).catch(() => {});
      }
    }
  });
  initialized.catch((error) => { if (!stopped) fail(error); });

  async function projectSkills() {
    const connection = rpc;
    await connection.ready;
    const catalog = await listCodexProjectSkills(connection, ctx.cwd);
    for (const name of catalog.skills.keys()) knownSkillNames.add(name);
    return catalog;
  }

  async function requestedSkill(text) {
    const name = /^[$/](\S+)(?=\s|$)/.exec(text.trimStart())?.[1];
    if (!name) return;
    let catalog;
    try {
      catalog = await projectSkills();
    } catch (error) {
      if (knownSkillNames.has(name)) throw new Error(`Could not check skill "${name}". ${error.message}`);
      return;
    }
    const skill = catalog.skills.get(name);
    if (skill) return { type: 'skill', name, path: skill.path };
    const reason = catalog.unavailable.get(name);
    if (reason) throw new Error(`Cannot use skill "${name}": ${reason}.`);
    if (knownSkillNames.has(name)) throw new Error(`Skill "${name}" is no longer available in this folder. Its definition may have been moved or become unreadable.`);
  }

  let defaultModel;
  async function listModels(includeHidden = false) {
    const list = await readModels(rpc, includeHidden);
    if (!includeHidden) defaultModel = list.default_model;
    return list.models;
  }

  async function checkReasoning(effort, selectedModel) {
    if (selectedModel === undefined) {
      await initialized;
      selectedModel = model;
    }
    const options = (await listModels(true)).find((option) => option.value === selectedModel)?.reasoning_efforts;
    if (!options) throw new Error('Could not verify the reasoning level. Retry or select Default.');
    if (!options.some((option) => option.value === effort)) {
      throw new Error('This model does not support the selected reasoning level. Choose another level or Default.');
    }
  }

  return {
    async rewindBefore(target, prepare, history = [target]) {
      await initialized;
      if (active) throw new Error('Wait for the current Codex turn to finish.');
      const thread = await readThread(rpc, ctx.cwd, threadId, true);
      const prompts = thread.turns.flatMap((turn) => turn.items.flatMap((item) => item.type === 'userMessage'
        ? [{ turn, id: item.id, text: item.content.filter((part) => part.type === 'text').map((part) => part.text).join('\n') }]
        : []));
      let selected = target.codex_turn_id ? thread.turns.find((turn) => turn.id === target.codex_turn_id)
        : target.codex_item_id ? prompts.find((prompt) => prompt.id === target.codex_item_id)?.turn : undefined;
      if (!selected) {
        const targetPosition = history.findIndex((prompt) => prompt.seq === target.seq);
        const suffix = prompts.slice(-history.length);
        if (targetPosition >= 0 && suffix.length === history.length && history.every((prompt, i) =>
          (prompt.engineText ?? prompt.text).trim() === suffix[i].text.trim()
          && (!prompt.codex_turn_id || prompt.codex_turn_id === suffix[i].turn.id)
          && (!prompt.codex_item_id || prompt.codex_item_id === suffix[i].id)
        )) selected = suffix[targetPosition].turn;
        else if (!target.codex_turn_id && !target.codex_item_id && !target.images?.length && !target.files?.length) {
          const candidates = new Set(prompts.filter((prompt) => prompt.text === target.text).map((prompt) => prompt.turn));
          if (candidates.size === 1) [selected] = candidates;
        }
      }
      if (!selected) throw new Error('Could not identify this prompt in the Codex thread.');
      const beforeTurnId = selected.id;
      prepare(beforeTurnId);
      try {
        await rpc.request('thread/revert', { threadId, beforeTurnId });
      } catch (error) {
        if (error.code !== -32601) {
          if (thread.historyMode === 'legacy') throw new Error('This Codex version cannot rewind a thread saved in legacy history format.');
          throw error;
        }
        const numTurns = thread.turns.length - thread.turns.indexOf(selected);
        await rpc.request('thread/rollback', { threadId, numTurns });
      }
      previousTotal = undefined;
    },
    async hasTurn(turnId) {
      await initialized;
      const thread = await readThread(rpc, ctx.cwd, threadId, true);
      return thread.turns.some(({ id }) => id === turnId);
    },
    async listBackgroundTasks() {
      await initialized;
      const [terminals, ...children] = await Promise.all([
        backgroundTerminals(rpc.request, threadId),
        ...[...subagents.keys()].map((id) => backgroundTerminals(rpc.request, id)),
      ]);
      return [
        ...terminals.map(({ processId, command, itemId, cwd }) => {
          if (itemId) activity.trackBackground({ id: itemId, type: 'commandExecution', processId, command, cwd, status: 'inProgress' });
          return { id: processId, label: command, item_id: itemId };
        }),
        ...children.flat().map(({ processId, command }) => ({ id: processId, label: command })),
      ];
    },
    async stopTask(target, background, expectedTurnId) {
      await initialized;
      const connection = rpc;
      const owner = threadId;
      const deadline = performance.now() + 3500;
      const request = async (method, params) => {
        const remaining = deadline - performance.now();
        if (stopped || rpc !== connection || threadId !== owner || remaining <= 0) {
          throw new Error('Could not confirm that Codex stopped the task in the current session.');
        }
        const observed = subagents.get(target)?.agent_turn_id;
        if (!background && observed && observed !== expectedTurnId) {
          throw Object.assign(new Error('The Codex subagent turn changed. Reopen the task before stopping it.'), { code: 'task_changed' });
        }
        const result = await connection.request(method, params, remaining);
        if (stopped || rpc !== connection || threadId !== owner) {
          throw new Error('The Codex session changed while stopping the task.');
        }
        return result;
      };
      if (background) {
        for (const id of [owner, ...subagents.keys()]) {
          const terminals = await backgroundTerminals(request, id);
          if (terminals.some(({ processId }) => processId === target)) return stopTerminals(request, id, [target]);
        }
        return;
      }
      if (!subagents.has(target)) throw new Error('This Codex subagent is unavailable in the current session.');
      const verifyTurn = async () => {
        const { thread } = await request('thread/read', { threadId: target, includeTurns: true });
        const latest = thread.turns?.at(-1);
        const observed = subagents.get(target)?.agent_turn_id;
        if (!expectedTurnId || latest?.id !== expectedTurnId || (observed && observed !== expectedTurnId)) {
          throw Object.assign(new Error('The Codex subagent turn changed. Reopen the task before stopping it.'), { code: 'task_changed' });
        }
        return latest;
      };
      const turn = await verifyTurn();
      // The interrupt can leave background commands owned by the child thread.
      try {
        if (turn?.status === 'inProgress') {
          await request('turn/interrupt', { threadId: target, turnId: turn.id });
        }
      } finally {
        await drainTerminals(request, target, verifyTurn);
      }
      const latest = await verifyTurn();
      if (latest.status === 'inProgress') {
        throw new Error('Could not confirm that the Codex subagent stopped.');
      }
    },
    async readSubagentConversation(id) {
      const turns = await readSubagent(id);
      const events = [];
      const emit = (type, fields) => events.push({ type, seq: events.length + 1, ts: 0, ...fields });
      const projection = createCodexActivity(emit);
      for (const turn of turns) {
        for (const item of turn.items ?? []) {
          if (item.type === 'userMessage') {
            const text = (item.content ?? []).filter(({ type }) => type === 'text').map(({ text }) => text).join('\n');
            if (text) emit('user_message', { text, source: 'app' });
          } else if (item.type === 'agentMessage') {
            emit('assistant_message', { message_id: item.id, blocks: [{ kind: 'text', text: item.text }] });
          } else if (item.type === 'commandExecution' && item.status === 'inProgress') {
            projection.start(item);
            projection.onNotification('item/commandExecution/outputDelta', { itemId: item.id, delta: item.aggregatedOutput });
          } else {
            projection.complete(item);
          }
        }
      }
      return events;
    },
    async readSubagentOutput(id) {
      const turns = await readSubagent(id);
      return turns.flatMap(({ items = [] }) => items.flatMap((item) => {
        if (item.type === 'agentMessage' || item.type === 'plan') return [item.text];
        if (item.type === 'userMessage') return item.content.filter(({ type }) => type === 'text').map(({ text }) => text);
        if (item.type === 'commandExecution') return [`Tool: ${item.command}`, item.aggregatedOutput?.slice(-16000)];
        if (item.type === 'mcpToolCall' || item.type === 'dynamicToolCall') return [`Tool: ${item.tool}`];
        if (item.type === 'fileChange') return item.changes.map(({ path }) => `Edited ${path}`);
        if (item.type === 'webSearch') return [`Search: ${item.query}`];
        return [];
      })).filter(Boolean).join('\n\n').slice(-64000);
    },
    async sendSubagentMessage(id, message) {
      const turns = await readSubagent(id);
      const turn = turns.at(-1);
      if (turn?.status !== 'inProgress') throw new Error('This Codex subagent has no active turn.');
      await rpc.request('turn/steer', {
        threadId: id, expectedTurnId: turn.id, input: [{ type: 'text', text: message, text_elements: [] }],
      });
    },
    async steer(text, images, { id, expectedTurnId, accept }) {
      if (!active || !turnId || turnId !== expectedTurnId || turnStartedAt == null || interruptOnStart || stopped || steering) {
        throw Object.assign(new Error('The Codex turn changed or is not ready to steer.'), { code: 'steer_unavailable' });
      }
      const input = [{ type: 'text', text, text_elements: [] }, ...images.map((image) => ({
        type: 'image', url: `data:${image.media_type};base64,${image.data_b64}`,
      }))];
      const admission = { id, expectedTurnId, accept };
      steering = admission;
      try {
        const { turnId: acknowledgedTurnId } = await rpc.request('turn/steer', {
          threadId, expectedTurnId, clientUserMessageId: id, input,
        }, 8000);
        if (acknowledgedTurnId !== expectedTurnId) {
          throw new Error('Codex did not confirm the target turn.');
        }
        accept();
      } catch (error) {
        if (!admission.echoed && (error.rejected || error.unavailable)) throw error;
        throw Object.assign(new Error('Could not confirm the steer was delivered.'), { code: 'steer_unconfirmed' });
      } finally {
        if (steering === admission) steering = undefined;
      }
    },
    async listCommands() {
      const { skills } = await projectSkills();
      return [
        { name: 'compact', description: 'Compact context', argument_hint: '', builtin: true },
        ...[...skills.values()].map(({ name, description }) => ({ name, description, argument_hint: '', builtin: false })),
      ];
    },
    prompt(text, images, submission) {
      queue = queue.then(async () => {
        try { await initialized; } catch {
          submission?.reject('Could not connect to Codex. Resume the session and try again.');
          ctx.onTurnState('error');
          return;
        }
        if (stopped) {
          submission?.reject('The Codex session stopped before the turn began.');
          return;
        }
        ctx.onTurnState('working');
        usageBaseline = previousTotal;
        activeUsage = undefined;
        let accepted = false;
        let dispatched = false;
        const effort = submission?.effort ?? undefined;
        acceptPrompt = submission && (() => {
          if (accepted || !dispatched) return;
          accepted = true;
          submission.accept(turnId);
        });
        const completed = new Promise((resolve) => {
          active = () => {
            active = undefined;
            acceptPrompt = undefined;
            turnId = undefined;
            interruptOnStart = false;
            turnStartedAt = undefined;
            resolve();
          };
        });
        try {
          if (text.trim() === '/compact' && !images.length) {
            startingTurn = rpc.request('thread/compact/start', { threadId });
            await startingTurn.finally(() => { startingTurn = undefined; });
            await completed;
            return;
          }
          const input = [{ type: 'text', text, text_elements: [] }, ...images.map((image) => ({
            type: 'image', url: `data:${image.media_type};base64,${image.data_b64}`,
          }))];
          const turnModel = submission ? (submission.model ?? resolvedModel) : model;
          if (effort) await checkReasoning(effort, turnModel);
          const fastTier = fastMode && (await listModels(true)).find(({ value }) => value === turnModel)?.fast_tier;
          if (stopped) throw new Error('The Codex session stopped before the turn began.');
          const { sandbox, ...approval } = permissions(mode);
          if (saved && ((!sandbox && hasPermissionOverride) || (submission && !effort && hasReasoningOverride))) {
            // A fresh connection with an explicit model restores the defaults of the folder on the same thread.
            const replacement = connect();
            pendingReplacement = replacement;
            try {
              await verifyAccount(replacement, ctx.codexBinary);
              if (stopped) throw new Error('The Codex session stopped before the turn began.');
              const previous = rpc;
              rpc = replacement;
              // Codex lets only one server at a time write to a thread, so the previous one has to exit first.
              await previous.closeAndWait();
              const { thread } = await replacement.request('thread/resume', {
                cwd: ctx.cwd, threadId, model: turnModel, developerInstructions, excludeTurns: true,
              });
              if (thread.id !== threadId || !sameDirectory(thread.cwd, ctx.cwd)) throw new Error('Could not resume the current Codex thread.');
              if (stopped) {
                throw new Error('The Codex session stopped before the turn began.');
              }
              hasPermissionOverride = false;
              hasReasoningOverride = false;
              previousTotal = undefined;
              usageBaseline = undefined;
            } catch (error) {
              // Once it is in use it stays, and the next turn reconnects again.
              if (rpc !== replacement) replacement.close();
              throw error;
            } finally {
              pendingReplacement = undefined;
            }
          }
          const skill = await requestedSkill(text);
          if (skill) input.push(skill);
          if (stopped) throw new Error('The Codex session stopped before the turn began.');
          const sandboxPolicy = sandbox === 'danger-full-access' ? { type: 'dangerFullAccess' }
            : sandbox === 'read-only' ? { type: 'readOnly', networkAccess: false }
            : sandbox === 'workspace-write' ? {
              type: 'workspaceWrite', writableRoots: [], networkAccess: false,
              excludeTmpdirEnvVar: false, excludeSlashTmp: false,
            } : undefined;
          hasPermissionOverride ||= Boolean(sandbox);
          hasReasoningOverride ||= Boolean(effort);
          if (submission?.canStart && !submission.canStart()) throw new Error('The message queue is paused.');
          dispatched = true;
          startingTurn = rpc.request('turn/start', {
            threadId, input, model: turnModel, effort, summary: 'auto',
            serviceTier: fastMode === undefined ? undefined : fastTier || 'default',
            clientUserMessageId: submission?.id, ...approval, sandboxPolicy,
            // Codex saves the same context only once, and again after a compaction.
            ...(ctx.conductorPrompt && developerInstructions
              && { additionalContext: { herdsman: { kind: 'application', value: CODEX_WORKER_NOTE } } }),
          });
          const { turn } = await startingTurn.finally(() => { startingTurn = undefined; });
          if (active) turnId ??= turn?.id;
          if (!accepted && submission) {
            accepted = true;
            submission.accept(turn?.id);
          }
          await completed;
        } catch (error) {
          if (submission && dispatched && error.timedOut && !stopped) {
            if (!accepted) submission.unknown(true);
            await completed;
            return;
          }
          const timing = turnTiming();
          active?.();
          activity.finishTurn('unknown');
          if (!submission || accepted) {
            if (!stopped && !error.disconnected) fail(error, timing);
          } else if (!dispatched || error.rejected || error.unavailable) {
            const message = dispatched && effort
              ? 'Codex rejected the turn. Try another reasoning level or select Default.'
              : error.message;
            submission.reject(message);
            if (!stopped && rpc.available) ctx.onTurnState('idle');
          } else {
            submission.unknown(false);
          }
        }
      });
    },
    async interrupt() {
      for (const controller of approvals.values()) controller.abort();
      if (turnId) await rpc.request('turn/interrupt', { threadId, turnId });
      else if (active) interruptOnStart = true;
    },
    async setPermissionMode(next) {
      mode = next;
    },
    async setModel(next) { model = next; },
    get fastMode() { return fastMode ?? isFastTier(threadTier); },
    async setFastMode(enabled) { fastMode = enabled; },
    listModels,
    get defaultModel() { return defaultModel; },
    async getDefaultReasoningEffort(option) {
      try {
        const { config } = await rpc.request('config/read', { cwd: ctx.cwd }, 3000);
        return config?.model_reasoning_effort ?? option?.default_reasoning_effort;
      } catch {
        return undefined;
      }
    },
    checkReasoning,
    shutdown() { stopped = true; rpc.close(); },
    async drainAndShutdown() {
      stopped = true;
      const connection = rpc;
      const replacementExit = pendingReplacement?.closeAndWait();
      // The previous server has ended with its tasks, and this one has not started any.
      if (connection === pendingReplacement) return replacementExit;
      const starting = startingTurn;
      const deadline = performance.now() + 3500;
      try {
        await initialized;
        const owner = threadId;
        const request = (method, params) => {
          const remaining = deadline - performance.now();
          if (rpc !== connection || threadId !== owner || remaining <= 0) {
            throw new Error('Could not finish draining the Codex session.');
          }
          return connection.request(method, params, Math.min(1000, remaining));
        };
        async function drainThread(id) {
          try {
            if (id === owner) {
              const pendingTurnId = (await starting)?.turn?.id;
              let rootTurnId = turnId ?? pendingTurnId;
              if (!rootTurnId && active) {
                const { thread } = await request('thread/read', { threadId: owner, includeTurns: true });
                const latest = thread.turns?.at(-1);
                if (latest?.status === 'inProgress') rootTurnId = latest.id;
              }
              if (rootTurnId) await request('turn/interrupt', { threadId: owner, turnId: rootTurnId });
            } else if (['running', 'pending', 'blocked', 'unknown'].includes(subagents.get(id)?.status)) {
              const { thread } = await request('thread/read', { threadId: id, includeTurns: true });
              const childTurn = thread.turns?.at(-1);
              if (childTurn?.status === 'inProgress') {
                await request('turn/interrupt', { threadId: id, turnId: childTurn.id });
              }
            }
          } finally {
            await drainTerminals(request, id);
          }
        }
        const drained = new Set();
        let pending = [owner, ...subagents.keys()];
        while (pending.length) {
          const results = await Promise.allSettled(pending.map(drainThread));
          const failed = results.find(({ status }) => status === 'rejected');
          if (failed) throw failed.reason;
          for (const id of pending) drained.add(id);
          pending = [...subagents.keys()].filter((id) => !drained.has(id));
        }
      } finally {
        await Promise.all([connection.closeAndWait(), replacementExit]);
      }
    },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    console.log(JSON.stringify(await probeCodex(...process.argv.slice(2))));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
