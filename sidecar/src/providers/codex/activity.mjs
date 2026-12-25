import { toolResult } from '../../tool-result.mjs';

const COMMAND_OUTPUT_LIMIT = 128 * 1024;
const HOOK_REVEAL_DELAY_MS = 300;

const SHELL_STATUS = {
  inProgress: 'running',
  completed: 'success',
  failed: 'failed',
  declined: 'declined',
  interrupted: 'interrupted',
  unknown: 'unknown',
};

const TOOL_STATUS = {
  declined: 'Denied',
  interrupted: 'Interrupted',
  stopped: 'Interrupted',
  unknown: 'Status unknown',
};

export function codexFileChangeInput(changes) {
  const patches = changes.map(({ path, kind, diff }) => {
    const added = kind?.type === 'add';
    const deleted = kind?.type === 'delete';
    const before = added ? '/dev/null' : `a/${path}`;
    const after = deleted ? '/dev/null' : `b/${kind?.move_path ?? path}`;
    // Add and delete changes carry file content, while updates carry a unified diff.
    const body = added || deleted
      ? diff && diff.replace(/\n$/, '').split('\n').map((line) => (added ? '+' : '-') + line).join('\n')
      : diff.replace(/^--- [^\n]*\n\+\+\+ [^\n]*\n/, '');
    return `--- ${before}\n+++ ${after}\n${body}${body.endsWith('\n') ? '' : '\n'}`;
  });
  return { file_path: changes.map(({ path }) => path).join(', '), unified_diff: patches.join('') };
}

function describeTool(item) {
  switch (item.type) {
    case 'commandExecution':
      return ['Bash', { command: item.command, cwd: item.cwd }];
    case 'fileChange':
      return ['Edit', codexFileChangeInput(item.changes ?? [])];
    case 'turnDiff':
      return ['Turn diff', { unified_diff: item.diff }];
    case 'mcpToolCall':
      return ['MCP', { name: `${item.server}/${item.tool}`, arguments: item.arguments }];
    case 'dynamicToolCall':
      return ['Tool', { name: [item.namespace, item.tool].filter(Boolean).join('/'), arguments: item.arguments }];
    case 'collabToolCall':
    case 'collabAgentToolCall':
      return ['Agent', {
        description: item.tool, prompt: item.prompt, model: item.model, reasoning: item.reasoningEffort,
        threads: item.receiverThreadIds,
      }];
    case 'subAgentActivity':
      return ['Agent', { description: item.agentPath, activity: item.kind, thread: item.agentThreadId, model: item.model }];
    case 'webSearch':
      return ['WebSearch', { query: item.query || item.action?.queries?.join(', ') || item.action?.url, action: item.action }];
    case 'imageView':
      return ['View image', { path: item.path }];
    case 'imageGeneration':
      return ['Generate image', { path: item.savedPath, prompt: item.revisedPrompt }];
    case 'enteredReviewMode':
    case 'exitedReviewMode':
      return ['Review', { description: item.type === 'enteredReviewMode' ? 'Started review' : 'Finished review', review: item.review }];
    case 'contextCompaction':
      return ['Context', { description: 'Compact conversation' }];
    case 'functionCallOutput':
      return ['Tool', { name: [item.namespace, item.name].filter(Boolean).join('/') }];
    case 'hook':
      return ['Hook', { name: item.statusMessage || item.eventName, path: item.sourcePath }];
    case 'sleep':
      return ['Wait', { duration_ms: item.durationMs }];
    default:
      return null;
  }
}

function toolOutput(item) {
  const failure = item.error?.message ?? item.failure;
  if (failure != null) return toolResult(failure);
  const result = item.result;
  if (result && typeof result === 'object' && ('content' in result || 'structuredContent' in result)) {
    return toolResult(result.content, result.structuredContent);
  }
  if (item.contentItems != null) return toolResult(item.contentItems);
  const hookOutput = item.entries?.filter(({ kind }) => kind !== 'context').map(({ text }) => text).join('\n');
  const value = result ?? item.agentsStates ?? item.agentStatus ?? item.results ?? item.output ?? hookOutput;
  if (Array.isArray(value) && value.length === 0) return { content: '' };
  return Array.isArray(value) ? toolResult(null, value) : toolResult(value);
}

export function createCodexActivity(emit, recordedActivity) {
  const active = new Map();
  const finished = new Set(recordedActivity);
  const pendingHooks = new Map();

  function updateText(id, activity, fields) {
    if (!finished.has(id)) emit('activity_text', { activity_id: id, activity, ...fields });
  }

  function start(item) {
    if (!item?.id || finished.has(item.id) || active.has(item.id)) return;
    const descriptor = describeTool(item);
    if (!descriptor) return;
    const [tool, input] = descriptor;
    const command = item.type === 'commandExecution';
    active.set(item.id, { item, written: 0, truncated: false });
    emit('tool_use', { tool_use_id: item.id, tool, input, ...(command && { live_shell: true, preview_output: true }) });
    if (command && item.status === 'inProgress') {
      emit('shell_update', { tool_use_id: item.id, status: 'running' });
    }
  }

  function complete(item, fallbackStatus) {
    if (!item?.id || finished.has(item.id)) return;
    const id = item.id;
    if (item.type === 'commandExecution' && item.status === 'inProgress' && item.processId && !fallbackStatus) {
      trackBackground(item);
      const entry = active.get(id);
      const output = item.aggregatedOutput;
      if (entry && typeof output === 'string' && output.length > entry.written) {
        outputDelta(id, output.slice(entry.written));
      }
      return;
    }
    if (item.type === 'hook') {
      clearTimeout(pendingHooks.get(id));
      pendingHooks.delete(id);
      const status = fallbackStatus ?? item.status ?? 'completed';
      if (!active.has(id) && status === 'completed' && item.success !== false &&
          !item.error && !item.failure && !toolOutput(item).content) {
        finished.add(id);
        return;
      }
    }
    if (item.type === 'reasoning' || item.type === 'plan') {
      const thinking = item.type === 'reasoning';
      const sections = thinking ? item.summary ?? [] : [item.text ?? ''];
      updateText(id, thinking ? 'thinking' : 'plan', { sections, complete: true });
    } else {
      const previous = active.get(id);
      start(item);
      const entry = active.get(id);
      if (!entry) return;
      const descriptor = previous && describeTool(item);
      const status = fallbackStatus ?? item.status ?? 'completed';
      const command = item.type === 'commandExecution';
      let result;
      if (command) {
        const output = typeof item.aggregatedOutput === 'string' ? item.aggregatedOutput : '';
        result = { content: output.slice(0, COMMAND_OUTPUT_LIMIT) };
        emit('shell_update', {
          tool_use_id: id,
          status: SHELL_STATUS[status] ?? 'unknown',
          truncated: output ? output.length > COMMAND_OUTPUT_LIMIT : entry.truncated,
          ...(Number.isInteger(item.exitCode) && { exit_code: item.exitCode }),
          ...(Number.isFinite(item.durationMs) && { duration_ms: item.durationMs }),
        });
      } else {
        result = toolOutput(item);
      }
      emit('tool_result', {
        tool_use_id: id,
        is_error: ['failed', 'blocked'].includes(status) || item.success === false || Boolean(item.error || item.failure),
        ...result,
        ...(descriptor && { input: descriptor[1] }),
        ...(!command && TOOL_STATUS[status] && { status: TOOL_STATUS[status] }),
      });
      active.delete(id);
    }
    finished.add(id);
  }

  function finishTurn(status) {
    for (const timer of pendingHooks.values()) clearTimeout(timer);
    pendingHooks.clear();
    for (const { item } of active.values()) {
      if (item.type === 'commandExecution' && item.processId && item.status === 'inProgress') continue;
      complete(item, status === 'completed' && item.type !== 'turnDiff' ? 'unknown' : status);
    }
  }

  function outputDelta(id, delta) {
    const entry = active.get(id);
    if (entry?.item.type !== 'commandExecution' || typeof delta !== 'string' || !delta || entry.truncated) return;
    const chunk = delta.slice(0, COMMAND_OUTPUT_LIMIT - entry.written);
    entry.written += chunk.length;
    entry.truncated = chunk.length < delta.length;
    emit('shell_update', { tool_use_id: id, output_delta: chunk, ...(entry.truncated && { truncated: true }) });
  }

  function onNotification(method, params) {
    const { itemId } = params;
    switch (method) {
      case 'item/started':
        start(params.item);
        break;
      case 'item/completed':
        complete(params.item);
        break;
      case 'item/reasoning/summaryTextDelta':
        if (Number.isSafeInteger(params.summaryIndex) && params.summaryIndex >= 0 && typeof params.delta === 'string') {
          updateText(itemId, 'thinking', { section: params.summaryIndex, delta: params.delta });
        }
        break;
      case 'item/plan/delta':
        updateText(itemId, 'plan', { section: 0, delta: params.delta });
        break;
      case 'turn/plan/updated':
        updateText(`plan:${params.turnId}`, 'checklist', { sections: [params.explanation ?? ''], steps: params.plan });
        break;
      case 'turn/diff/updated': {
        const id = `diff:${params.turnId}`;
        const entry = active.get(id);
        if (entry && entry.item.diff !== params.diff) {
          entry.item.diff = params.diff;
          emit('tool_update', { tool_use_id: id, input: { unified_diff: params.diff } });
        } else if (params.diff) {
          start({ id, type: 'turnDiff', diff: params.diff });
        }
        break;
      }
      case 'item/commandExecution/outputDelta':
        outputDelta(itemId, params.delta);
        break;
      case 'item/fileChange/patchUpdated': {
        const entry = active.get(itemId);
        if (entry?.item.type !== 'fileChange') break;
        entry.item = { ...entry.item, changes: params.changes };
        emit('tool_update', { tool_use_id: itemId, input: codexFileChangeInput(params.changes) });
        break;
      }
      case 'item/mcpToolCall/progress':
        if (active.has(itemId)) emit('tool_update', { tool_use_id: itemId, progress: params.message });
        break;
      case 'hook/started': {
        const run = params.run;
        const id = run?.id;
        if (!id || active.has(id) || finished.has(id) || pendingHooks.has(id)) break;
        pendingHooks.set(id, setTimeout(() => {
          pendingHooks.delete(id);
          start({ ...run, type: 'hook' });
        }, HOOK_REVEAL_DELAY_MS));
        break;
      }
      case 'hook/completed':
        complete({ ...params.run, type: 'hook' });
        break;
    }
  }

  function trackBackground(item) {
    start(item);
    const entry = active.get(item.id);
    if (entry?.item.type === 'commandExecution') entry.item = { ...entry.item, ...item };
  }

  return { start, complete, finishTurn, onNotification, trackBackground, getItem: (id) => active.get(id)?.item };
}
