import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { stripVTControlCharacters } from 'node:util';

const todoTools = new Set(['TodoWrite', 'TaskCreate', 'TaskUpdate', 'TaskList', 'TaskGet', 'ExitPlanMode']);
const todoStatus = { pending: 'pending', in_progress: 'inProgress', completed: 'completed' };
const taskStatus = { pending: 'pending', running: 'running', completed: 'completed', failed: 'failed', stopped: 'stopped', killed: 'stopped' };
const text = (value) => typeof value === 'string' && value.trim() ? value : undefined;
const seconds = (ms) => Math.round(ms / 100) / 10;
const claudeLimitLabels = new Map([
  ['five_hour', 'Claude 5-hour limit'],
  ['seven_day', 'Claude weekly limit'],
  ['seven_day_opus', 'Claude weekly Opus limit'],
  ['seven_day_sonnet', 'Claude weekly Sonnet limit'],
  ['seven_day_overage_included', 'Claude weekly limit including extra usage'],
  ['overage', 'Claude extra usage limit'],
]);
const percent = (fraction) => Number.isFinite(fraction) && fraction >= 0 ? Math.floor(fraction * 100 + 1e-9) : undefined;
const active = (status) => status === 'running' || status === 'pending';
const terminal = (status) => status === 'completed' || status === 'failed' || status === 'stopped';

function taskDetail(msg) {
  const { usage, summary, last_tool_name: lastTool } = msg;
  return [
    text(summary),
    text(lastTool) && `Latest tool: ${lastTool}`,
    Number.isFinite(usage?.duration_ms) && `${seconds(usage.duration_ms)} s`,
    Number.isFinite(usage?.tool_uses) && `${usage.tool_uses} tool calls`,
    Number.isFinite(usage?.total_tokens) && `${usage.total_tokens.toLocaleString('en-US')} tokens`,
  ].filter(Boolean).join(' · ');
}

export function createClaudeActivity(emit, recordedTodos = []) {
  const todos = new Map(recordedTodos.map(({ id, ...item }) => [id, item]));
  const pending = new Map();
  const subagentRetries = new Set();
  let thinking = null;
  let compactId;
  let checklistId;
  let retry;
  let lastLimit;

  function saveTodos(tool_use_id) {
    // One list for each turn, or a later turn changes the list far above it.
    checklistId ??= `claude-todos:${randomUUID()}`;
    const checklist_items = Array.from(todos, ([id, item]) => ({ id, ...item }));
    emit('activity_text', {
      activity_id: checklistId,
      activity: 'checklist',
      tool_use_id,
      checklist_items,
      steps: checklist_items.map(({ subject, activeForm, status }) => ({
        step: status === 'in_progress' ? activeForm || subject : subject,
        status: todoStatus[status],
      })),
    });
  }

  function setTodo(id, next, previous = todos.get(id)) {
    const subject = text(next.subject ?? next.content) ?? previous?.subject;
    const status = Object.hasOwn(todoStatus, next.status) ? next.status : previous?.status ?? 'pending';
    if (subject) todos.set(id, { subject, status, activeForm: text(next.activeForm ?? next.active_form) ?? previous?.activeForm });
  }

  function notice(message, tone = 'info') {
    emit('session_notice', { message: stripVTControlCharacters(message), tone });
  }

  function endRetry(status) {
    if (!retry) return;
    emit('activity_status', { activity_id: retry.id, label: `Claude request interrupted · retried ${retry.count}×`, status });
    retry = undefined;
  }

  return {
    notice,
    answered: () => endRetry('completed'),
    stream(msg) {
      if (msg.parent_tool_use_id) return;
      const ev = msg.event;
      if (ev?.type === 'content_block_start' && ev.content_block?.type === 'thinking') {
        thinking = { id: randomUUID(), index: ev.index };
      } else if (ev?.type === 'message_start' || ev?.type === 'message_stop' ||
          (ev?.type === 'content_block_stop' && ev.index === thinking?.index)) {
        thinking = null;
      }
      if (!thinking || ev.index !== thinking.index) return;
      const delta = ev.type === 'content_block_start' ? ev.content_block?.thinking
        : ev.type === 'content_block_delta' && ev.delta?.type === 'thinking_delta' ? ev.delta.thinking : undefined;
      if (typeof delta === 'string' && delta) {
        emit('activity_text', { activity_id: thinking.id, activity: 'thinking', section: 0, delta });
      }
    },
    thinking(block) {
      emit('activity_text', { activity_id: thinking?.id ?? randomUUID(), activity: 'thinking', sections: [block.thinking], complete: true });
      thinking = null;
    },
    tool(block) {
      if (!todoTools.has(block.name)) return;
      pending.set(block.id, block);
      if (block.name === 'ExitPlanMode' && text(block.input?.plan)) {
        emit('activity_text', { activity_id: block.id, activity: 'plan', tool_use_id: block.id, sections: [block.input.plan], complete: true });
      }
    },
    result(block, output) {
      if (subagentRetries.delete(block.tool_use_id)) {
        emit('tool_update', { tool_use_id: block.tool_use_id, progress: '' });
      }
      const call = pending.get(block.tool_use_id);
      if (!call) return;
      pending.delete(block.tool_use_id);
      if (block.is_error || output?.error || output?.success === false) return;
      const input = call.input ?? {};
      switch (call.name) {
        case 'ExitPlanMode':
          if (text(output?.plan) && output.plan !== input.plan) {
            emit('activity_text', { activity_id: call.id, activity: 'plan', tool_use_id: call.id, sections: [output.plan], complete: true });
          }
          return;
        case 'TodoWrite':
          if (!Array.isArray(input.todos)) return;
          todos.clear();
          for (const [id, item] of input.todos.entries()) if (item) setTodo(`todo-${id}`, item);
          break;
        case 'TaskCreate': {
          const id = output?.task?.id;
          if (typeof id !== 'string') return;
          setTodo(id, { ...input, ...output.task, status: 'pending' });
          break;
        }
        case 'TaskUpdate': {
          const id = output?.taskId ?? input.taskId ?? input.task_id ?? input.id;
          if (!todos.has(id)) return;
          if (input.status === 'deleted') todos.delete(id);
          else setTodo(id, { ...input, status: output?.statusChange?.to ?? input.status });
          break;
        }
        case 'TaskList': {
          if (!Array.isArray(output?.tasks)) return;
          const previous = new Map(todos);
          todos.clear();
          for (const item of output.tasks) if (typeof item?.id === 'string') setTodo(item.id, item, previous.get(item.id));
          break;
        }
        case 'TaskGet':
          if (typeof output?.task?.id !== 'string') return;
          setTodo(output.task.id, output.task);
          break;
      }
      saveTodos(call.id);
    },
    progress(msg) {
      if (!msg.tool_use_id || !Number.isFinite(msg.elapsed_time_seconds)) return;
      const elapsed = `Elapsed: ${Math.round(msg.elapsed_time_seconds)} s`;
      const id = msg.parent_tool_use_id;
      const retry = msg.subagent_retry;
      if (id && retry) {
        const reason = assistantReason[retry.error_category] ?? 'Subagent request interrupted.';
        const attempt = Number.isFinite(retry.attempt) ? ` Attempt ${retry.attempt}.` : '';
        const delay = Number.isFinite(retry.retry_delay_ms) ? ` Retrying in ${seconds(retry.retry_delay_ms)} s.` : '';
        subagentRetries.add(id);
        emit('tool_update', { tool_use_id: id, progress: `${reason}${attempt}${delay}` });
      } else if (id && !msg.heartbeat && subagentRetries.delete(id)) {
        emit('tool_update', { tool_use_id: id, progress: '' });
      } else if (!id || !subagentRetries.has(id)) {
        emit('tool_update', { tool_use_id: msg.tool_use_id, progress: elapsed });
      }
    },
    rateLimit(info) {
      if (info?.status !== 'rejected' && info?.status !== 'allowed_warning') {
        if (info?.status === 'allowed' && lastLimit) {
          emit('session_notice', { message: '', usage_limit: null });
        }
        lastLimit = undefined;
        return;
      }
      const blocked = info.status === 'rejected';
      const threshold = percent(info.surpassedThreshold);
      const used = percent(info.utilization);
      const key = JSON.stringify([info.status, info.rateLimitType, info.resetsAt, threshold ?? used]);
      if (key === lastLimit) return;
      lastLimit = key;
      const label = claudeLimitLabels.get(info.rateLimitType) ?? 'Claude usage limit';
      const reset = new Date(Number.isFinite(info.resetsAt) ? info.resetsAt * 1000 : NaN);
      const next = Number.isFinite(reset.getTime())
        ? ` Resets ${reset.toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })}.`
        : '';
      const usage = used !== undefined ? ` ${used}% used.` : threshold !== undefined ? ` At least ${threshold}% used.` : '';
      emit('session_notice', {
        message: `${label} ${blocked ? 'reached. Requests are blocked.' : 'almost reached.'}${usage}${next}`,
        tone: blocked ? 'error' : 'warning',
        usage_limit: Number.isFinite(reset.getTime()) ? { resets_at: reset.getTime() } : {},
      });
    },
    system(msg) {
      if (msg.subtype === 'status' && msg.status === 'compacting' && !compactId) {
        compactId = randomUUID();
        emit('activity_status', { activity_id: compactId, label: 'Compacting context', status: 'running' });
      }
      if (msg.subtype === 'compact_boundary' || (msg.subtype === 'status' && msg.compact_result === 'failed')) {
        const failed = msg.compact_result === 'failed';
        emit('activity_status', {
          activity_id: compactId ?? randomUUID(),
          label: failed ? 'Context compaction failed' : 'Context compacted',
          status: failed ? 'failed' : 'completed',
        });
        compactId = undefined;
      }
      if (msg.subtype === 'api_retry') {
        const attempt = Number.isFinite(msg.attempt) ? ` Attempt ${msg.attempt}.` : '';
        const delay = Number.isFinite(msg.retry_delay_ms) ? ` Retrying in ${seconds(msg.retry_delay_ms)} s.` : '';
        retry ??= { id: randomUUID(), count: 0 };
        retry.count++;
        emit('activity_status', { activity_id: retry.id, label: `Claude request interrupted.${attempt}${delay}`, status: 'running' });
      }
      if (msg.subtype === 'local_command_output' || msg.subtype === 'informational' || msg.subtype === 'notification') {
        const message = text(msg.content ?? msg.text);
        if (!message) return;
        if (msg.subtype === 'informational' && msg.tool_use_id) {
          emit('tool_update', { tool_use_id: msg.tool_use_id, progress: stripVTControlCharacters(message) });
        } else {
          notice(message, msg.prevent_continuation ? 'error' : 'info');
        }
      }
    },
    endTurn() {
      pending.clear();
      for (const tool_use_id of subagentRetries) emit('tool_update', { tool_use_id, progress: '' });
      subagentRetries.clear();
      thinking = null;
      checklistId = undefined;
      endRetry('stopped');
      if (!compactId) return;
      emit('activity_status', { activity_id: compactId, status: 'unknown' });
      compactId = undefined;
    },
  };
}

export function trackClaudeTasks(emit, stopTimeoutMs = 2000) {
  const tasks = new Map();
  let closed = false;

  function update(msg) {
    if (!msg.task_id) return;
    let task = tasks.get(msg.task_id);
    if (msg.run_id && task?.run && msg.run_id < task.run) return;
    if (!task || (msg.run_id && task.run && msg.run_id !== task.run)) {
      if (task?.visible && !task.hidden && active(task.status)) {
        emit('activity_status', { activity_id: task.id, status: 'unknown' });
      }
      task = { run: msg.run_id, id: `claude-task:${msg.task_id}:${msg.run_id ?? ''}` };
      tasks.set(msg.task_id, task);
    }
    if (msg.ambient || msg.skip_transcript) task.hidden = true;
    if (msg.task_type === 'local_bash') task.shell = true;
    const patch = msg.patch ?? {};
    if (msg.task_type === 'local_agent') task.agent = true;
    if (msg.tool_use_id) task.toolUseId ??= msg.tool_use_id;
    const starting = msg.subtype === 'task_started';
    const finished = msg.subtype === 'task_notification';
    const status = taskStatus[finished ? msg.status : patch.status] ?? (starting && !task.status ? 'running' : undefined);
    // The progress of a subagent describes its latest step, not its task.
    const named = msg.subtype !== 'task_progress' || !task.label;
    const label = text(patch.description ?? (named ? msg.description : undefined)) ?? (starting && msg.task_type === 'local_agent' ? 'Subagent' : undefined);
    const detail = taskDetail(msg) || text(patch.error);
    const background = patch.is_backgrounded ?? msg.is_backgrounded;
    if (terminal(task.status) && !finished && !terminal(status)) return;
    task.background = background ?? task.background;
    task.label = label ?? task.label;
    task.status = status ?? task.status ?? 'running';
    if (task.hidden) return;
    if (task.shell && !task.visible && !task.background) return;
    if (!status && !label && !detail && background === undefined) return;
    emit('activity_status', {
      activity_id: task.id, label: task.visible ? label : task.label,
      status: task.visible ? status : task.status, background,
      ...(task.toolUseId && { task_tool_use_id: task.toolUseId }),
      ...(task.agent && { agent_id: msg.task_id, agent_tool_use_id: task.toolUseId }),
      ...(detail && { detail }),
    });
    task.visible = true;
  }

  async function stopTask(id, task, stream, deadline = performance.now() + stopTimeoutMs) {
    if (typeof stream?.stopTask !== 'function') throw new Error('This Claude SDK does not support stopping tasks.');
    task.stopping ??= (async () => {
      let refusal;
      // A control ACK only says the CLI accepted the request. Task frames
      // provide the completion evidence, including when the ACK is lost.
      void Promise.resolve().then(() => stream.stopTask(id)).catch((error) => { refusal = error; });
      while (!closed && tasks.get(id) === task && performance.now() < deadline) {
        if (terminal(task.status)) return;
        if (refusal) throw refusal;
        await delay(Math.min(50, Math.max(0, deadline - performance.now())));
      }
      if (terminal(task.status)) return;
      throw Object.assign(new Error('Claude did not confirm that the task stopped.'), { code: 'task_stop_unknown' });
    })().finally(() => { task.stopping = undefined; });
    await task.stopping;
  }

  return {
    update,
    // Without what Claude runs for itself, which can stay for as long as the agent is there.
    running() {
      return closed ? [] : [...tasks.values()].filter(({ status, hidden }) => !hidden && active(status)).map(({ id, label }) => ({ id, label: label ?? 'Task' }));
    },
    async stop(activityId, stream) {
      const entry = [...tasks].find(([, task]) => task.id === activityId && task.visible && !task.hidden && active(task.status));
      if (!entry) throw new Error('This Claude task is no longer running.');
      await stopTask(...entry, stream);
    },
    async drain(stream) {
      const deadline = performance.now() + stopTimeoutMs;
      while (true) {
        const running = [...tasks].filter(([, task]) => active(task.status));
        if (!running.length) return;
        if (performance.now() >= deadline) {
          throw Object.assign(new Error('Claude still has tasks after the shutdown deadline.'), { code: 'task_stop_unknown' });
        }
        const results = await Promise.allSettled(running.map(([id, task]) => stopTask(id, task, stream, deadline)));
        const failed = results.find(({ status }) => status === 'rejected');
        if (failed) throw failed.reason;
      }
    },
    close() {
      closed = true;
      for (const task of tasks.values()) {
        if (task.visible && !task.hidden && active(task.status)) {
          emit('activity_status', { activity_id: task.id, status: 'unknown' });
        }
      }
    },
  };
}

const resultReason = {
  error_max_turns: 'Claude reached the turn limit.',
  error_max_budget_usd: 'Claude reached the budget limit.',
  error_max_structured_output_retries: 'Claude could not produce the requested structured response.',
};
const assistantReason = {
  authentication_failed: 'Claude could not authenticate. Sign in under Settings → Providers.',
  billing_error: 'Claude reported a billing error.',
  rate_limit: 'Claude reported a rate limit.',
  overloaded: 'Claude is overloaded.',
  server_error: 'Claude reported a server error.',
  max_output_tokens: 'Claude reached the output token limit.',
  model_not_found: 'The requested Claude model is unavailable.',
  invalid_request: 'Claude rejected the request.',
};

export function claudeFailure(result, assistantError) {
  const startupReason = result.startup_failure_reason;
  if (typeof startupReason === 'string' && /^[a-z_]{1,80}$/.test(startupReason)) {
    return `Claude could not start: ${startupReason.replaceAll('_', ' ')}.`;
  }
  return resultReason[result.subtype] ?? assistantReason[assistantError] ?? 'Claude could not complete this turn.';
}
