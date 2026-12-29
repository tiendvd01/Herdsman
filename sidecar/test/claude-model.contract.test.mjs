import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { join } from 'node:path';
import { createReplay } from '../src/providers/claude/index.mjs';
import { createClaudeEngine } from '../src/providers/claude/engine.mjs';
import { probeClaudeModels, probeClaudeUsage } from '../src/providers/claude/probes.mjs';
import { Client, fakeCli, launchFile, startSidecar, tmpDataDir } from './helpers.mjs';

const result = (is_error = false) => ({ type: 'result', subtype: is_error ? 'error_during_execution' : 'success', is_error });
const assistant = (model, content = []) => ({ type: 'assistant', message: { model, content } });
const unavailable = { ...assistant(undefined), error: 'model_not_found' };

function fixture(t, initialModel, respond, controls = {}, options = {}) {
  const events = [];
  const requests = [];
  const changes = [];
  const states = [];
  let notify;
  let configured;
  let settings;
  const engine = createClaudeEngine({
    cwd: '/tmp',
    mode: 'ask',
    model: initialModel,
    inheritedModel: !!initialModel,
    ...options,
    onEngineSession: (id, model) => events.push({ type: 'engine_session', model }),
    onInitialModelSettled: () => {},
    onModelFallback: (model, message) => events.push({ type: 'model_fallback', model, message }),
    onTurnState: (state, kind) => states.push({ state, kind }),
    emit: (type, data) => {
      events.push({ ...data, type });
      notify?.();
    },
  }, ({ prompt, options }) => {
    settings = options;
    configured = options.model;
    let model = configured;
    return {
      ...controls,
      async interrupt() {},
      async setModel(next) {
        changes.push(next);
        model = next;
      },
      async *[Symbol.asyncIterator]() {
        yield {
          type: 'system', subtype: 'init', session_id: 'engine-id', model: model ?? 'claude-default',
          capabilities: controls.capabilities,
        };
        for await (const request of prompt) {
          requests.push(request.message.content.at(-1).text);
          yield* respond(model, requests.length, request);
        }
      },
    };
  });
  t.after(() => engine.shutdown());
  return {
    engine,
    events,
    requests,
    changes,
    states,
    get configured() { return configured; },
    get settings() { return settings; },
    waitForTurns(count) {
      return new Promise((resolve) => {
        notify = () => {
          if (events.filter((event) => event.type === 'turn_end').length >= count) resolve();
        };
        notify();
      });
    },
  };
}

test('Claude uses the inherited model before submitting the first prompt', { timeout: 3000 }, async (t) => {
  const s = fixture(t, 'sonnet', () => [assistant('claude-sonnet'), result()]);
  s.engine.prompt('first');
  await s.waitForTurns(1);
  assert.equal(s.configured, 'sonnet');
  assert.deepEqual(s.changes, []);
  assert.deepEqual(s.states, [{ state: 'idle', kind: 'turn_complete' }]);
  assert.equal(s.events.find((event) => event.type === 'turn_end').model, 'claude-sonnet');
});

test('Claude gets the instructions of Herdsman, and may use every tool of it but those that make a worktree or give work to a worker', async (t) => {
  const herdsmanMcp = { command: 'node', args: [] };
  const tools = ['worker_list', 'worker_progress', 'worker_done', 'show_message', 'show_page'].map((name) => `mcp__herdsman__${name}`);
  for (const resumeId of [undefined, 'saved-session']) {
    const start = (ctx) => {
      const s = fixture(t, undefined, () => [result()], {}, { resumeId, ...ctx });
      s.engine.prompt('first');
      assert.equal(s.settings.resume, resumeId);
      return s.settings;
    };
    const session = start({ herdsmanMcp, instructions: 'Show pictures.' });
    assert.equal(session.systemPrompt, 'Show pictures.');
    assert.deepEqual(session.allowedTools, tools);
    const plain = start({});
    assert.ok(!('systemPrompt' in plain));
    assert.ok(!('allowedTools' in plain));
  }
});

test('Claude ends a turn the CLI started itself after a task notification', { timeout: 3000 }, async (t) => {
  const start = { type: 'stream_event', parent_tool_use_id: null, event: { type: 'message_start', message: { id: 'm2' } } };
  const s = fixture(t, undefined, () => [
    { ...result(), uuid: 'r1' },
    start,
    assistant('claude-default'),
    { ...result(), uuid: 'r2', origin: { kind: 'task_notification' } },
  ]);
  s.engine.prompt('first');
  await s.waitForTurns(2);
  assert.deepEqual(s.states, [
    { state: 'idle', kind: 'turn_complete' },
    { state: 'working', kind: undefined },
    { state: 'idle', kind: 'turn_complete' },
  ]);
});

test('Claude stop ends a self-started turn when the CLI never sends its result', { timeout: 3000 }, async (t) => {
  const start = { type: 'stream_event', parent_tool_use_id: null, event: { type: 'message_start', message: { id: 'm2' } } };
  let started;
  const selfStarted = new Promise((resolve) => { started = resolve; });
  const s = fixture(t, undefined, async function* (_model, turn) {
    if (turn > 1) {
      yield { ...result(), uuid: 'r3' };
      return;
    }
    yield { ...result(), uuid: 'r1' };
    // the CLI answers a background task notification by itself and goes quiet without a result
    yield start;
    yield assistant('claude-default');
    started();
  }, {}, { interruptGraceMs: 50 });
  s.engine.prompt('first');
  await selfStarted;
  await s.engine.interrupt();
  await s.waitForTurns(2);
  assert.equal(s.events.filter((event) => event.type === 'turn_end')[1].interrupted, true);
  assert.equal('model_usage' in s.events.filter((event) => event.type === 'turn_end')[1], false);
  assert.deepEqual(s.states, [
    { state: 'idle', kind: 'turn_complete' },
    { state: 'working', kind: undefined },
    { state: 'idle', kind: undefined },
  ]);
  s.engine.prompt('next');
  await s.waitForTurns(3);
  assert.deepEqual(s.states.at(-1), { state: 'idle', kind: 'turn_complete' });
});

test('Claude ignores a late result after stop already ended the turn', { timeout: 3000 }, async (t) => {
  let release;
  const late = new Promise((resolve) => { release = resolve; });
  const s = fixture(t, undefined, async function* (_model, turn) {
    if (turn === 1) {
      await late;
      yield { ...result(), uuid: 'late' };
      return;
    }
    yield { ...result(), uuid: 'r2' };
  }, {}, { interruptGraceMs: 20 });
  s.engine.prompt('first');
  await new Promise((resolve) => setTimeout(resolve, 10));
  await s.engine.interrupt();
  await s.waitForTurns(1);
  release();
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(s.events.filter((event) => event.type === 'turn_end').length, 1);
  s.engine.prompt('next');
  await s.waitForTurns(2);
  assert.deepEqual(s.states, [
    { state: 'idle', kind: undefined },
    { state: 'idle', kind: 'turn_complete' },
  ]);
});

test('Claude ignores a non-human result inside a prompted turn', { timeout: 3000 }, async (t) => {
  const s = fixture(t, undefined, () => [
    { ...result(), uuid: 'bg', origin: { kind: 'task_notification' } },
    { ...result(), uuid: 'human' },
  ]);
  s.engine.prompt('first');
  await s.waitForTurns(1);
  assert.equal(s.events.filter((event) => event.type === 'turn_end').length, 1);
  assert.deepEqual(s.states, [{ state: 'idle', kind: 'turn_complete' }]);
});

test('Claude routes a direct subagent message without submitting a main prompt', { timeout: 3000 }, async (t) => {
  const requests = [];
  const s = fixture(t, undefined, () => [result()], {
    async request(control) { requests.push(control); },
  });
  s.engine.prompt('first');
  await s.waitForTurns(1);
  await s.engine.sendSubagentMessage('agent-task', 'Check the test result');
  assert.deepEqual(requests, [{ subtype: 'send_task_message', task_id: 'agent-task', message: 'Check the test result' }]);
  assert.deepEqual(s.requests, ['first']);
});

test('Claude confirms only matching queued submissions and reports missing evidence', { timeout: 3000 }, async (t) => {
  const observations = [];
  const s = fixture(t, undefined, (_model, turn) => turn === 1 ? [
    { ...assistant('claude-default'), user_message_uuid: 'other' },
    { ...assistant('claude-default'), user_message_uuid: 'matched' },
    { ...result(), user_message_uuids: ['matched'] },
  ] : [result()]);
  const submit = (id) => s.engine.prompt(id, [], {
    id,
    accept: () => observations.push([id, 'accepted']),
    unknown: () => observations.push([id, 'unknown']),
  });
  submit('matched');
  await s.waitForTurns(1);
  submit('unmatched');
  await s.waitForTurns(2);
  assert.deepEqual(observations, [['matched', 'accepted'], ['unmatched', 'unknown']]);
});

test('Claude validates model effort levels and applies or clears the override before the prompt', { timeout: 3000 }, async (t) => {
  let effort = null;
  const changes = [];
  const observed = [];
  const s = fixture(t, undefined, () => {
    observed.push(effort);
    return [result()];
  }, {
    async supportedModels() {
      return [{ value: 'default', resolvedModel: 'claude-default', supportedEffortLevels: ['medium', 'high'] }];
    },
    async applyFlagSettings({ effortLevel }) {
      changes.push(effortLevel);
      effort = effortLevel;
    },
    async getSettings() {
      return { applied: { effort: effort ?? 'medium' } };
    },
  });
  await s.engine.checkReasoning('high', null);
  await assert.rejects(s.engine.checkReasoning('low', 'claude-default'), { code: 'invalid_reasoning_effort' });
  for (const [i, selected] of ['high', 'high', null].entries()) {
    await s.engine.setReasoningEffort(selected);
    assert.equal(await s.engine.getDefaultReasoningEffort(), selected === null ? 'medium' : undefined);
    s.engine.prompt(`prompt ${i}`);
    await s.waitForTurns(i + 1);
  }
  assert.deepEqual(changes, ['high', null]);
  assert.deepEqual(observed, ['high', 'high', null]);
});

test('a saved effort is checked against the model of the session, not against the default one', { timeout: 15000 }, async (t) => {
  const dataDir = await fs.realpath(tmpDataDir());
  t.after(() => fs.rm(dataDir, { recursive: true, force: true }));
  const binary = fakeCli(dataDir, 'claude');
  for (const [model, type] of [['haiku', 'error'], [undefined, 'ack']]) {
    const sidecar = await startSidecar({ dataDir, sid: model ?? 'default', engine: 'claude', binary, model });
    const client = await Client.connect(sidecar.sock);
    try {
      await client.hello();
      client.send({ cmd: 'check_reasoning', effort: 'high', req: 1 });
      const reply = await client.waitFor((event) => event.req === 1, 10000);
      assert.equal(reply.type, type, JSON.stringify(reply));
    } finally {
      client.close();
      await sidecar.stop();
    }
  }
});

test('a session takes the modes, levels and commands of its agent only', { timeout: 15000 }, async (t) => {
  const dataDir = await fs.realpath(tmpDataDir());
  t.after(() => fs.rm(dataDir, { recursive: true, force: true }));
  const id = '00000000-0000-4000-8000-000000000001';
  const later = '00000000-0000-4000-8000-000000000002';
  const invalid = [
    { cmd: 'set_permission_mode', mode: 'custom' },
    { cmd: 'claude_prompt_with_effort', text: 'hello', reasoning_effort: 'huge' },
    { cmd: 'queue_prompt', id, text: 'hello', reasoning_effort: 'huge' },
    { cmd: 'prompt_with_reasoning', text: 'hello', submission_id: id },
  ];
  for (const [engine, codes] of [
    ['claude', ['bad_mode', 'invalid_reasoning_effort', 'invalid_prompt', 'unsupported']],
    // Echo takes any level for a message in its queue, and has no levels otherwise.
    ['echo', ['bad_mode', 'unsupported', undefined, 'unsupported']],
  ]) {
    const binary = engine === 'claude' ? fakeCli(dataDir, engine) : undefined;
    const sidecar = await startSidecar({ dataDir, sid: engine, engine, binary, providerFile: launchFile(dataDir, { env: { CLAUDE_CONFIG_DIR: dataDir } }) });
    const client = await Client.connect(sidecar.sock);
    try {
      await client.hello();
      await client.subscribe();
      const seen = [];
      for (const [req, cmd] of invalid.entries()) {
        client.send({ ...cmd, req });
        seen.push((await client.waitFor((event) => event.req === req)).code);
      }
      assert.deepEqual(seen, codes);
      if (engine !== 'claude') continue;
      client.send({ cmd: 'claude_prompt_with_effort', text: 'first', reasoning_effort: 'high' });
      await client.waitFor((event) => event.type === 'turn_end', 10000);
      client.send({ cmd: 'queue_prompt', id: later, text: 'second', reasoning_effort: 'low' });
      const sent = await client.waitFor((event) => event.type === 'user_message' && event.text === 'second', 10000);
      assert.deepEqual([sent.submission_id, sent.agent_turn_id], [later, later]);
    } finally {
      client.close();
      await sidecar.stop();
    }
  }
});

test('Claude goes on with the checklist of its thread, and a new thread starts without one', () => {
  const checklist_items = [{ id: '1', subject: 'Check tests', status: 'pending' }];
  for (const [engine_session_id, expected] of [['thread', checklist_items], [undefined, undefined]]) {
    const replay = createReplay({ meta: { engine_session_id } });
    replay.add({ type: 'activity_text', activity_id: 'claude-todos', checklist_items });
    replay.add({ type: 'activity_text', activity_id: 'a-plan' });
    assert.deepEqual(replay.result(), { recordedClaudeTodos: expected });
  }
});

test('Claude accumulates cumulative output usage once per top-level message and resets at turn end', { timeout: 3000 }, async (t) => {
  const stream = (event, parent_tool_use_id = null) => ({ type: 'stream_event', event, parent_tool_use_id });
  const start = (id, output_tokens) => stream({ type: 'message_start', message: { id, usage: { output_tokens } } });
  const delta = (output_tokens, parent) => stream({ type: 'message_delta', usage: { output_tokens } }, parent);
  const final = (id, output_tokens) => ({
    type: 'assistant', message: { id, usage: { output_tokens }, content: [] },
  });
  const s = fixture(t, undefined, (_model, turn) => turn === 1
    ? [start('one', 2), delta(10), final('one', 10), delta(100, 'subagent'), final('two', 20), result()]
    : [start('three', 3), delta(7), result()]);
  s.engine.prompt('first');
  await s.waitForTurns(1);
  s.engine.prompt('second');
  await s.waitForTurns(2);
  assert.deepEqual(s.events.filter((e) => e.type === 'turn_usage').map((e) => e.output_tokens), [2, 10, 30, 3, 7]);
});

test('Claude suggests the next message after a turn, unless the user has sent one already', { timeout: 3000 }, async (t) => {
  const suggest = (suggestion) => ({ type: 'prompt_suggestion', suggestion });
  const s = fixture(t, undefined, (_model, turn) => turn === 1 ? [result(), suggest('run the tests')] : [suggest('too late'), result()]);
  s.engine.prompt('first');
  await s.waitForTurns(1);
  await new Promise(setImmediate);
  s.engine.prompt('second');
  await s.waitForTurns(2);
  assert.equal(s.settings.promptSuggestions, true);
  assert.deepEqual(s.events.filter((event) => event.type === 'prompt_suggestion'), [{ type: 'prompt_suggestion', text: 'run the tests' }]);
});

test('Claude reports context tokens against the window used for its percentage', { timeout: 3000 }, async (t) => {
  let resolveUsage;
  const usage = new Promise((resolve) => { resolveUsage = resolve; });
  const s = fixture(t, undefined, () => [result()], {
    async getContextUsage() {
      resolveUsage();
      return { percentage: 89, totalTokens: 800, rawMaxTokens: 1000, maxTokens: 2000 };
    },
  });
  s.engine.prompt('measure usage');
  await usage;
  await Promise.resolve();
  assert.deepEqual(s.events.find((event) => event.type === 'usage_snapshot'), {
    type: 'usage_snapshot', context_pct: 80, context_tokens: { used: 800, max: 1000, compacts_at: null }, limits: null,
  });
});

test('Claude keeps the size of the conversation after a compaction that was stopped', { timeout: 3000 }, async (t) => {
  const usage = { input_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, output_tokens: 0 };
  const s = fixture(t, undefined, () => [
    { type: 'system', subtype: 'status', status: 'compacting' },
    { type: 'system', subtype: 'status', status: null, compact_result: 'failed' },
    { type: 'assistant', message: { model: '<synthetic>', content: [{ type: 'text', text: 'Compaction canceled.' }], usage } },
    { ...result(), usage },
  ], {
    async getContextUsage() { return { totalTokens: 287_000, rawMaxTokens: 1_000_000 }; },
  });
  s.engine.prompt('/compact');
  await s.waitForTurns(1);
  await new Promise(setImmediate);
  const sizes = s.events.filter((event) => event.type === 'usage_snapshot').map((event) => event.context_tokens);
  assert.deepEqual(sizes, [{ used: 287_000, max: 1_000_000, compacts_at: null }]);
});

test('Claude passes the cumulative usage of each model on with the turn end, and leaves it out when there is none', async (t) => {
  const counts = (inputTokens, outputTokens) => ({ inputTokens, outputTokens, cacheReadInputTokens: 300, cacheCreationInputTokens: 20, contextWindow: 1000, costUSD: 1 });
  const s = fixture(t, undefined, (_model, turn) => turn === 1
    ? [{ ...result(), modelUsage: { 'claude-default': counts(100, 10), 'claude-haiku': { inputTokens: 5 } } }]
    : [result()]);
  s.engine.prompt('with a subagent');
  await s.waitForTurns(1);
  s.engine.prompt('without usage');
  await s.waitForTurns(2);
  const [first, second] = s.events.filter((event) => event.type === 'turn_end');
  assert.deepEqual(first.model_usage, {
    'claude-default': { inputTokens: 100, outputTokens: 10, cacheReadInputTokens: 300, cacheCreationInputTokens: 20 },
    'claude-haiku': { inputTokens: 5, outputTokens: 0, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 },
  });
  assert.equal('model_usage' in second, false);
});

test('Claude falls back to the last main-loop response when context usage is unavailable', async (t) => {
  const model = 'claude-default';
  const s = fixture(t, undefined, () => [
    { type: 'assistant', message: { model, content: [], usage: {
      input_tokens: 100, cache_read_input_tokens: 200, cache_creation_input_tokens: 50, output_tokens: 25,
    } } },
    { ...result(), modelUsage: { [model]: { contextWindow: 1000 } } },
  ], {
    async getContextUsage() { throw new Error('Unsupported'); },
  });
  s.engine.prompt('measure usage');
  await s.waitForTurns(1);
  await Promise.resolve();
  assert.deepEqual(s.events.filter((event) => event.type === 'usage_snapshot').map((event) => event.context_tokens),
    [{ used: 375, max: null }, { used: 375, max: 1000 }]);
});

test('Claude publishes fresh usage for each main-loop request before turn end', async (t) => {
  const usage = (input_tokens, cache_read_input_tokens = 0) => ({
    type: 'stream_event', event: { type: 'message_start', message: { usage: { input_tokens, cache_read_input_tokens } } },
  });
  const s = fixture(t, undefined, () => [
    usage(20, 100), { ...usage(900), parent_tool_use_id: 'subagent' }, usage(30, 200),
    { type: 'assistant', message: { content: [], usage: { input_tokens: 30, cache_read_input_tokens: 200, output_tokens: 5 } } },
    result(),
  ], {
    async supportedModels() { return []; },
    async getContextUsage() { return { totalTokens: 890, rawMaxTokens: 1000 }; },
  });
  await s.engine.listModels();
  assert.equal(await s.engine.getContextWindow(), 1000);
  s.engine.prompt('measure each request');
  await s.waitForTurns(1);
  await Promise.resolve();
  const turnEnd = s.events.findIndex((event) => event.type === 'turn_end');
  assert.deepEqual(s.events.slice(0, turnEnd).filter((event) => event.type === 'usage_snapshot')
    .map((event) => event.context_tokens), [120, 230, 235].map((used) => ({ used, max: 1000, compacts_at: null })));
  assert.deepEqual(s.events.filter((event) => event.type === 'usage_snapshot').at(-1)?.context_tokens,
    { used: 235, max: 1000, compacts_at: null });
});

test('Claude reads the context window after applying the selected model and effort', { timeout: 3000 }, async (t) => {
  let effort;
  const s = fixture(t, undefined, () => [result()], {
    async supportedModels() { return []; },
    async applyFlagSettings({ effortLevel }) { effort = effortLevel; },
    async getContextUsage() {
      const rawMaxTokens = s.changes.at(-1) === 'sonnet' ? 200_000 : effort === 'low' ? 400_000 : 1_000_000;
      return { totalTokens: 100_000, rawMaxTokens };
    },
  });
  await s.engine.listModels();
  await s.engine.setModel('opus');
  assert.equal(await s.engine.getContextWindow('low'), 400_000);
  assert.equal(s.events.some((event) => event.type === 'usage_snapshot'), false);

  s.engine.prompt('measure usage');
  await s.waitForTurns(1);
  await Promise.resolve();
  assert.equal(await s.engine.getContextWindow(null), 1_000_000);
  assert.deepEqual(s.events.filter((event) => event.type === 'usage_snapshot').at(-1)?.context_tokens,
    { used: 100_000, max: 1_000_000, compacts_at: null });
  await s.engine.setModel('sonnet');
  assert.equal(await s.engine.getContextWindow(null), 200_000);
});

test('Claude tells what the model holds and where it compacts, also when a size to compact at is chosen', { timeout: 3000 }, async (t) => {
  const reply = (id, input_tokens) => ({ type: 'assistant', message: { id, model: 'claude-default', content: [], usage: { input_tokens } } });
  const chosen = { totalTokens: 10, rawMaxTokens: 400_000, autocompactSource: 'env', isAutoCompactEnabled: true, autoCompactThreshold: 367_000 };
  let context = chosen;
  const s = fixture(t, undefined, async function* (_model, turn) {
    if (turn === 1) {
      yield reply('a', 100);
      await new Promise(setImmediate);
      yield reply('b', 200);
      const [{ hooks: [hook] }] = s.settings.hooks.PreToolUse;
      const uses = (size, agent_id) => hook({ agent_id, context_window: { context_window_size: size } });
      assert.deepEqual(await uses(200_000, 'subagent'), {});
      assert.deepEqual(await uses(1_000_000), {});
      yield reply('c', 300);
      yield result();
    } else {
      yield reply(`turn-${turn}`, 400 + turn);
      yield { ...result(), modelUsage: { 'claude-default': { contextWindow: 200_000 } } };
    }
  }, { async getContextUsage() { return context; } });
  const sizes = () => s.events.filter((event) => event.type === 'usage_snapshot').map((event) => event.context_tokens);
  const compacts_at = 367_000;
  s.engine.prompt('first');
  await s.waitForTurns(1);
  await new Promise(setImmediate);
  assert.deepEqual(sizes(), [
    { used: 100, max: null },
    { used: 200, max: null, compacts_at },
    { used: 200, max: 1_000_000, compacts_at },
    { used: 300, max: 1_000_000, compacts_at },
    { used: 300, max: 1_000_000, compacts_at },
  ]);
  assert.equal(await s.engine.getContextWindow(), 1_000_000);

  // The model says at the end of a turn what it holds, and a chosen size never stands in for it.
  await s.engine.setModel('small');
  assert.equal(await s.engine.getContextWindow(), undefined);
  s.engine.prompt('second');
  await s.waitForTurns(2);
  await new Promise(setImmediate);
  assert.deepEqual(sizes().slice(5), [{ used: 402, max: null, compacts_at }, { used: 402, max: 200_000, compacts_at }]);

  context = { ...chosen, rawMaxTokens: 1_000_000, autocompactSource: 'auto', isAutoCompactEnabled: false, autoCompactThreshold: undefined };
  await s.engine.setModel('big');
  assert.equal(await s.engine.getContextWindow(), 1_000_000);
  assert.equal(s.settings.hooks.PreCompact, undefined, 'nothing is prepared unless the session asks for it');
});

test('Claude starts with the fast mode of the session and switches it while it runs', async (t) => {
  const applied = [];
  const controls = {
    async supportedModels() { return [{ value: 'opus', displayName: 'Opus', supportsFastMode: true }, { value: 'haiku', displayName: 'Haiku' }]; },
    async applyFlagSettings(settings) { applied.push(settings); },
  };
  const s = fixture(t, undefined, () => [result()], controls, { mcpDenied: ['slow'] });
  assert.equal(s.engine.fastMode, false);
  // Nothing runs yet, so the setting waits for the start.
  await s.engine.setFastMode(true);
  assert.deepEqual(applied, []);
  assert.deepEqual((await s.engine.listModels()).map(({ fast_tier }) => fast_tier), ['fast', undefined]);
  assert.deepEqual(s.settings.settings, { deniedMcpServers: [{ serverName: 'slow' }], fastMode: true });
  await s.engine.setFastMode(false);
  assert.deepEqual(applied, [{ fastMode: false }]);
  assert.equal(s.engine.fastMode, false);

  const plain = fixture(t, undefined, () => [result()], controls);
  await plain.engine.listModels();
  assert.equal(plain.settings.settings, undefined);
});

test('Claude discovers model capabilities without submitting or persisting a conversation', async () => {
  let closedPrompt;
  const catalog = await probeClaudeModels({ cwd: '/tmp' }, '/plugin', ({ prompt, options }) => {
    assert.equal(options.cwd, '/tmp');
    assert.deepEqual(options.plugins, [{ type: 'local', path: '/plugin', skipMcpDiscovery: true }]);
    assert.equal(options.persistSession, false);
    return {
      async supportedModels() {
        return [
          { value: 'default', resolvedModel: 'test-model', supportedEffortLevels: ['medium'] },
          { value: 'sonnet', displayName: 'Sonnet', supportedEffortLevels: ['medium', 'high'] },
        ];
      },
      async supportedCommands() { return [{ name: 'compact', builtin: true }]; },
      close() { closedPrompt = prompt[Symbol.asyncIterator]().next(); },
    };
  });
  assert.equal(catalog.default_model, 'test-model');
  assert.deepEqual(catalog.default_reasoning_efforts, [{ value: 'medium' }]);
  assert.deepEqual(catalog.models, [{
    value: 'sonnet', display_name: 'Sonnet', description: '', reasoning_efforts: [{ value: 'medium' }, { value: 'high' }],
  }]);
  assert.deepEqual(catalog.commands, [{ name: 'compact', description: '', argument_hint: '', builtin: true }]);
  assert.deepEqual(await closedPrompt, { value: undefined, done: true });
});

test('Claude probes account limits without submitting or persisting a conversation', async () => {
  let closedPrompt;
  const snapshot = await probeClaudeUsage({ cwd: '/tmp' }, ({ prompt, options }) => {
    assert.equal(options.persistSession, false);
    assert.deepEqual(options.settingSources, []);
    return {
      async usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET(options) {
        assert.deepEqual(options, { skipBehaviors: true });
        return { rate_limits_available: true, rate_limits: { seven_day: { utilization: 7 } } };
      },
      close() {
        closedPrompt = prompt[Symbol.asyncIterator]().next();
      },
    };
  });
  assert.deepEqual(snapshot.limits, { seven_day: { pct: 7, resets_at: null } });
  assert.deepEqual(await closedPrompt, { value: undefined, done: true });
});

test('Claude prefers an explicit override, then a local executable, then the SDK default', async () => {
  const dir = tmpDataDir();
  const executable = join(dir, process.platform === 'win32' ? 'claude.exe' : 'claude');
  const envKeys = ['PATH', 'HOME', 'USERPROFILE', 'HERDSMAN_CLAUDE_PATH'];
  const originalEnv = envKeys.map((key) => process.env[key]);
  const check = async (expected) => {
    await probeClaudeUsage({ cwd: dir }, ({ options }) => {
      assert.equal(options.pathToClaudeCodeExecutable, expected);
      return {
        async usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET() {},
        close() {},
      };
    });
  };
  try {
    Object.assign(process.env, { PATH: dir, HOME: dir, USERPROFILE: dir });
    delete process.env.HERDSMAN_CLAUDE_PATH;
    await fs.mkdir(executable);
    await check(undefined);
    await fs.rmdir(executable);
    await fs.writeFile(executable, '', { mode: 0o755 });
    await check(executable);
    process.env.HERDSMAN_CLAUDE_PATH = join(dir, 'override');
    await check(process.env.HERDSMAN_CLAUDE_PATH);
  } finally {
    for (const [index, key] of envKeys.entries()) {
      if (originalEnv[index] === undefined) delete process.env[key];
      else process.env[key] = originalEnv[index];
    }
    await fs.rm(dir, { force: true, recursive: true });
  }
});

test('Claude retries a rejected inherited model once, before forwarding the next prompt', { timeout: 3000 }, async (t) => {
  const s = fixture(t, 'gone', (model) => model === 'gone'
    ? [unavailable, result(true)]
    : [assistant('claude-default', [{ type: 'text', text: 'reply' }]), result()]);
  s.engine.prompt('first');
  s.engine.prompt('second');
  await s.waitForTurns(2);
  assert.deepEqual(s.requests, ['first', 'first', 'second']);
  assert.deepEqual(s.changes, [undefined]);
  assert.deepEqual(s.events.filter((e) => e.type === 'model_fallback'), [{
    type: 'model_fallback', model: 'gone', message: 'Claude model "gone" is unavailable. Retrying with Claude’s default model.',
  }]);
  assert.deepEqual(s.events.filter((e) => e.type === 'turn_end').map((e) => e.model), ['claude-default', 'claude-default']);
});

test('Claude never retries after a tool call or a non-model failure', { timeout: 3000 }, async (t) => {
  const tool = assistant('claude-inherited', [{ type: 'tool_use', id: 'tool-id', name: 'Read', input: {} }]);
  for (const output of [[tool, unavailable], [{ ...unavailable, error: 'authentication_failed' }]]) {
    const s = fixture(t, 'inherited', () => [...output, result(true)]);
    s.engine.prompt('first');
    await s.waitForTurns(1);
    assert.deepEqual(s.requests, ['first']);
    assert.deepEqual(s.changes, []);
    assert.equal(s.events.find((event) => event.type === 'turn_end').is_error, true);
    assert.deepEqual(s.states, [{ state: 'error', kind: undefined }]);
  }
});

test('Claude says where to sign in when a turn fails without an account', { timeout: 3000 }, async (t) => {
  const s = fixture(t, undefined, () => [{ ...assistant('claude'), error: 'authentication_failed' }, result(true)]);
  s.engine.prompt('first');
  await s.waitForTurns(1);
  assert.deepEqual(s.events.find((event) => event.type === 'session_notice'), {
    type: 'session_notice', message: 'Claude could not authenticate. Sign in under Settings → Providers.', tone: 'error',
  });
});

test('Claude returns to idle when the SDK reports an error result after interrupt', { timeout: 3000 }, async (t) => {
  const s = fixture(t, undefined, async function* (_model, turn) {
    if (turn === 1) await s.engine.interrupt();
    yield result(turn === 1);
  });
  s.engine.prompt('stop this turn');
  await s.waitForTurns(1);
  s.engine.prompt('continue the conversation');
  await s.waitForTurns(2);

  const [interrupted, completed] = s.events.filter((event) => event.type === 'turn_end');
  assert.equal(interrupted.interrupted, true);
  assert.equal(interrupted.is_error, false);
  assert.equal(completed.interrupted, false);
  assert.deepEqual(s.states, [
    { state: 'idle', kind: undefined },
    { state: 'idle', kind: 'turn_complete' },
  ]);
});

test('Claude sidecar retains its inherited model through a restart before the first prompt', { timeout: 6000 }, async (t) => {
  const dataDir = tmpDataDir();
  t.after(() => fs.rm(dataDir, { recursive: true, force: true }));
  for (const inheritedModel of ['sonnet', undefined]) {
    const sidecar = await startSidecar({ dataDir, engine: 'claude', inheritedModel });
    const client = await Client.connect(sidecar.sock);
    try {
      await client.hello();
      await client.subscribe();
      const started = client.events.filter((event) => event.type === 'session_started').at(-1);
      assert.equal(started.model, 'sonnet');
    } finally {
      client.close();
      await sidecar.stop();
    }
  }
});

test('Claude projects streaming thinking, tool progress, and parallel task lifecycles', { timeout: 3000 }, async (t) => {
  const event = (type, fields = {}) => ({ type: 'stream_event', event: { type, ...fields } });
  const system = (subtype, fields) => ({ type: 'system', subtype, ...fields });
  const s = fixture(t, undefined, (_model, turn) => turn === 1 ? [
    event('message_start', { message: { id: 'response' } }),
    event('content_block_start', { index: 0, content_block: { type: 'thinking', thinking: '' } }),
    event('content_block_delta', { index: 0, delta: { type: 'thinking_delta', thinking: 'Partial' } }),
    { type: 'assistant', message: { id: 'response', content: [{ type: 'thinking', thinking: 'Final reasoning' }] } },
    event('content_block_stop', { index: 0 }),
    event('content_block_start', { index: 1, content_block: { type: 'redacted_thinking', data: 'hidden' } }),
    assistant('claude', [{ type: 'tool_use', id: 'read', name: 'Read', input: {} }]),
    { type: 'tool_progress', tool_use_id: 'read', elapsed_time_seconds: 31 },
    system('task_started', { task_id: 'a', run_id: '1', task_type: 'local_agent', description: 'Inspect files', is_backgrounded: true }),
    system('task_started', { task_id: 'b', task_type: 'local_agent', description: 'Summarize files' }),
    system('task_progress', { task_id: 'b', description: 'Running Show the diff', summary: 'Reviewing', usage: { tool_uses: 3 } }),
    system('task_started', { task_id: 'hidden', task_type: 'local_agent', description: 'Internal', ambient: true }),
    system('task_progress', { task_id: 'hidden', summary: 'Internal' }),
    result(),
  ] : [
    system('task_notification', { task_id: 'a', run_id: '1', status: 'completed', summary: 'Reviewed' }),
    system('task_notification', { task_id: 'b', status: 'failed', summary: 'Unavailable' }),
    result(),
  ]);
  s.engine.prompt('first');
  await s.waitForTurns(1);
  const thinking = s.events.filter((e) => e.activity === 'thinking');
  assert.deepEqual(thinking.map((e) => e.activity_id), [thinking[0].activity_id, thinking[0].activity_id]);
  assert.equal(thinking[0].delta, 'Partial');
  assert.deepEqual(thinking[1].sections, ['Final reasoning']);
  assert.equal(s.events.find((e) => e.type === 'tool_update')?.progress, 'Elapsed: 31 s');
  s.engine.prompt('second');
  await s.waitForTurns(2);
  const updates = s.events.filter((e) => e.type === 'activity_status');
  assert.deepEqual(updates.map((e) => e.status), ['running', 'running', undefined, 'completed', 'failed']);
  assert.deepEqual(updates.map((e) => e.label), ['Inspect files', 'Summarize files', undefined, undefined, undefined]);
  assert.equal(updates[1].activity_id, updates[2].activity_id);
  assert.equal(updates[0].activity_id, updates[3].activity_id);
  assert.match(updates[2].detail, /Reviewing.*3 tool calls/s);
  assert.equal(JSON.stringify(s.events).includes('Internal'), false);
  assert.equal(JSON.stringify(s.events).includes('hidden'), false);
});

test('Claude stops the selected background shell without interrupting the session', { timeout: 3000 }, async (t) => {
  const stopped = [];
  let notifyStopped;
  const stopping = new Promise((resolve) => { notifyStopped = resolve; });
  const s = fixture(t, undefined, async function* () {
    yield { type: 'system', subtype: 'task_started', task_id: 'shell', run_id: '1', task_type: 'local_bash', description: 'Run checks' };
    yield { type: 'system', subtype: 'task_updated', task_id: 'shell', run_id: '1', patch: { is_backgrounded: true } };
    yield result();
    await stopping;
    yield { type: 'system', subtype: 'task_notification', task_id: 'shell', run_id: '1', status: 'stopped' };
  }, { async stopTask(id) { stopped.push(id); notifyStopped(); } });
  s.engine.prompt('Run checks');
  await s.waitForTurns(1);
  const task = s.events.find((event) => event.type === 'activity_status');
  assert.equal(task.label, 'Run checks');
  assert.equal(task.background, true);
  await assert.rejects(s.engine.stopTask('claude-task:shell:0'), /no longer running/);
  await s.engine.stopTask(task.activity_id);
  assert.deepEqual(stopped, ['shell']);
  assert.ok(s.events.some((event) => event.activity_id === task.activity_id && event.status === 'stopped'));
});

test('Claude shows an accepted checklist and plan and leaves the list intact after a failed update', { timeout: 3000 }, async (t) => {
  const call = (id, name, input = {}) => assistant('claude', [{ type: 'tool_use', id, name, input }]);
  const response = (id, tool_use_result, is_error = false) => ({
    type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, is_error, content: '' }] },
    tool_use_result,
  });
  const s = fixture(t, undefined, () => [
    call('create', 'TaskCreate', { subject: 'Check tests', activeForm: 'Checking tests' }),
    response('create', { task: { id: '1', subject: 'Check tests' } }),
    call('start', 'TaskUpdate', { taskId: '1', status: 'in_progress' }),
    response('start', { success: true, taskId: '1' }),
    call('fail', 'TaskUpdate', { taskId: '1', status: 'completed' }),
    response('fail', { success: false }),
    call('finish', 'TaskUpdate', { taskId: '1', status: 'completed' }),
    response('finish', { success: true, taskId: '1' }),
    call('exit-plan', 'ExitPlanMode', { plan: 'Initial plan' }),
    response('exit-plan', { plan: 'Reviewed plan' }),
    call('delete', 'TaskUpdate', { taskId: '1', status: 'deleted' }),
    response('delete', { success: true, taskId: '1' }),
    call('legacy', 'TodoWrite', { todos: [{ content: 'Legacy item', status: 'pending' }] }),
    response('legacy', {}),
    result(),
  ]);
  s.engine.prompt('Make a checklist');
  await s.waitForTurns(1);
  assert.deepEqual(s.events.filter((e) => e.activity === 'checklist').map((e) => e.steps), [
    [{ step: 'Check tests', status: 'pending' }],
    [{ step: 'Checking tests', status: 'inProgress' }],
    [{ step: 'Check tests', status: 'completed' }],
    [],
    [{ step: 'Legacy item', status: 'pending' }],
  ]);
  assert.deepEqual(s.events.filter((e) => e.activity === 'plan').map((e) => [e.activity_id, e.sections[0]]), [
    ['exit-plan', 'Initial plan'], ['exit-plan', 'Reviewed plan'],
  ]);
  const lists = () => s.events.filter((e) => e.activity === 'checklist');
  assert.deepEqual(lists().map((e) => e.tool_use_id), ['create', 'start', 'finish', 'delete', 'legacy']);
  s.engine.prompt('Go on');
  await s.waitForTurns(2);
  const ids = lists().map((e) => e.activity_id);
  assert.equal(new Set(ids.slice(0, 5)).size, 1);
  assert.equal(new Set(ids).size, 2);
});

test('Claude shows the retries of a request in one row until an answer comes or the turn ends', { timeout: 3000 }, async (t) => {
  const retry = (attempt) => ({ type: 'system', subtype: 'api_retry', attempt, retry_delay_ms: 2300 });
  const s = fixture(t, undefined, () => [
    retry(1), retry(2), { type: 'stream_event', event: { type: 'message_start', message: { id: 'm' } } },
    retry(1), { ...assistant('claude'), error: 'overloaded' }, result(true),
  ]);
  s.engine.prompt('Go');
  await s.waitForTurns(1);
  const rows = s.events.filter((e) => e.type === 'activity_status');
  assert.deepEqual(rows.map((e) => [e.label, e.status]), [
    ['Claude request interrupted. Attempt 1. Retrying in 2.3 s.', 'running'],
    ['Claude request interrupted. Attempt 2. Retrying in 2.3 s.', 'running'],
    ['Claude request interrupted · retried 2×', 'completed'],
    ['Claude request interrupted. Attempt 1. Retrying in 2.3 s.', 'running'],
    ['Claude request interrupted · retried 1×', 'stopped'],
  ]);
  assert.deepEqual(rows.map((e) => e.activity_id === rows[0].activity_id), [true, true, true, false, false]);
});

test('Claude surfaces compaction, usage limit, and a failed turn with reported usage', { timeout: 3000 }, async (t) => {
  const limit = { type: 'rate_limit_event', rate_limit_info: { status: 'rejected', resetsAt: 2_000_000_000 } };
  const warning = (surpassedThreshold, utilization) => ({
    type: 'rate_limit_event',
    rate_limit_info: { status: 'allowed_warning', rateLimitType: 'seven_day_sonnet', surpassedThreshold, utilization },
  });
  const s = fixture(t, undefined, () => [
    { type: 'system', subtype: 'status', status: 'compacting' },
    { type: 'system', subtype: 'compact_boundary' },
    { type: 'rate_limit_event', rate_limit_info: { status: 'allowed' } },
    warning(0.75), warning(0.75, 0.76), warning(0.9, 0.92),
    limit, limit,
    { type: 'system', subtype: 'local_command_output', content: '\x1b[32mUsage details\x1b[0m' },
    { ...assistant('claude'), error: 'rate_limit' },
    { ...result(true), duration_ms: 3100, total_cost_usd: 0.02, usage: { input_tokens: 2, output_tokens: 3 } },
  ]);
  s.engine.prompt('Test statuses');
  await s.waitForTurns(1);
  const compact = s.events.filter((e) => e.type === 'activity_status');
  assert.deepEqual(compact.map((e) => [e.label, e.status]), [['Compacting context', 'running'], ['Context compacted', 'completed']]);
  assert.equal(compact[0].activity_id, compact[1].activity_id);
  const notices = s.events.filter((e) => e.type === 'session_notice');
  assert.equal(notices.length, 5);
  assert.deepEqual(notices.slice(0, 2).map(({ message, tone }) => [tone, message]), [
    ['warning', 'Claude weekly Sonnet limit almost reached. At least 75% used.'],
    ['warning', 'Claude weekly Sonnet limit almost reached. 92% used.'],
  ]);
  assert.equal(notices[2].tone, 'error');
  assert.deepEqual(notices[2].usage_limit, { resets_at: 2_000_000_000_000 });
  assert.match(notices[2].message, /usage limit reached\. Requests are blocked\. Resets/);
  assert.deepEqual(notices[3], { type: 'session_notice', message: 'Usage details', tone: 'info' });
  assert.deepEqual(notices[4], { type: 'session_notice', message: 'Claude reported a rate limit.', tone: 'error' });
  assert.deepEqual(s.events.find((e) => e.type === 'turn_end'), {
    type: 'turn_end', interrupted: false, is_error: true,
    usage: { input_tokens: 2, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, output_tokens: 3 },
    cost_usd: 0.02, cost_scope: 'session', duration_ms: 3100, model: 'claude-default',
  });
});

test('Claude AskUserQuestion returns answers keyed by the original question text', async (t) => {
  let canUseTool;
  let toolConfig;
  let reply = { decision: 'allow', updated_input: { answers: { 'Which files?': ['Docs', 'Tests'], 'Any notes?': ['Keep it small'] } } };
  const engine = createClaudeEngine({
    cwd: '/tmp',
    mode: 'ask',
    emit() {},
    async requestPermission(tool, input, extra) {
      assert.equal(tool, 'UserQuestion');
      assert.deepEqual(input.questions, [
        { id: 'Which files?', question: 'Which files?', header: 'Files', multiSelect: true, isSecret: false,
          options: [{ label: 'Docs', description: 'The guide', preview: '# Guide' }, { label: 'Tests', description: '' }] },
        { id: 'Any notes?', question: 'Any notes?', options: [], multiSelect: false, isSecret: false },
      ]);
      assert.equal(extra.tool_use_id, 'questions');
      return reply;
    },
  }, ({ options }) => {
    ({ canUseTool, toolConfig } = options);
    return { async *[Symbol.asyncIterator]() {} };
  });
  t.after(() => engine.shutdown());
  await engine.prompt('ask me');
  assert.equal(toolConfig.askUserQuestion.previewFormat, 'markdown');
  const input = { questions: [
    { question: 'Which files?', header: ' Files ', options: [{ label: 'Docs', description: 'The guide', preview: '# Guide' }, { label: 'Tests', preview: ' ' }], multiSelect: true },
    { question: 'Any notes?', header: '' },
  ] };
  assert.deepEqual(await canUseTool('AskUserQuestion', input, { toolUseID: 'questions' }), {
    behavior: 'allow',
    updatedInput: { ...input, answers: { 'Which files?': 'Docs, Tests', 'Any notes?': 'Keep it small' } },
  });
  reply = { decision: 'deny' };
  assert.equal((await canUseTool('AskUserQuestion', input, { toolUseID: 'questions' })).behavior, 'deny');
});

test('Bypass sends a command that the deletion check stopped back to Claude, and other requests go to the user with their reason', async (t) => {
  let canUseTool;
  const requests = [];
  const engine = createClaudeEngine({
    cwd: '/tmp',
    mode: 'bypass',
    emit() {},
    async requestPermission(tool, input, { reason }) {
      requests.push([tool, reason]);
      return { decision: 'allow' };
    },
  }, ({ options }) => {
    ({ canUseTool } = options);
    return { async *[Symbol.asyncIterator]() {}, async setPermissionMode() {} };
  });
  t.after(() => engine.shutdown());
  await engine.prompt('go');
  const ask = async (decisionReason, options, tool = 'Bash') => canUseTool(tool, { command: 'x' }, { toolUseID: 'x', decisionReason, ...options });

  // The words of Claude Code 2.1.358.
  const unread = "Claude Code can't be sure it read this command the way the shell will, so it can't rule out a dangerous removal.";
  for (const reason of [
    unread,
    'Dangerous rm operation on working directory or its ancestor: /tmp',
    'Dangerous rmdir operation on working directory or its ancestor: /tmp',
    'This shell -c script runs rm and could not be checked',
  ]) {
    const result = await ask(reason);
    assert.equal(result.behavior, 'deny', reason);
    assert.match(result.message, /The user did not reject it/);
    assert.ok(result.message.endsWith(reason));
  }
  assert.deepEqual(requests, []);

  const rule = { matchedAskRule: { source: 'userSettings', toolName: 'Bash', ruleContent: 'rm:*' } };
  assert.equal((await ask(unread, rule)).behavior, 'allow');
  await ask('\u001b[1mHook asks\u001b[0m');
  await ask('This command requires approval');
  await ask(undefined);
  await ask(unread, undefined, 'mcp__files__delete');
  await engine.setPermissionMode('ask');
  await ask(unread);
  assert.deepEqual(requests, [
    ['Bash', unread], ['Bash', 'Hook asks'], ['Bash', undefined], ['Bash', undefined], ['mcp__files__delete', unread], ['Bash', unread],
  ]);
});

test('Claude resends with the previous transcript entry as the resume anchor', async (t) => {
  const root = await fs.realpath(tmpDataDir());
  const previousConfig = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = root;
  t.after(async () => {
    if (previousConfig === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    else process.env.CLAUDE_CONFIG_DIR = previousConfig;
    await fs.rm(root, { force: true, recursive: true });
  });

  const sessionId = '00000000-0000-4000-8000-000000000001';
  const first = '00000000-0000-4000-8000-000000000002';
  const answer = '00000000-0000-4000-8000-000000000003';
  const target = '00000000-0000-4000-8000-000000000004';
  const edits = '00000000-0000-4000-8000-000000000005';
  const directory = join(root, 'projects', root.replace(/[^a-zA-Z0-9]/g, '-'));
  await fs.mkdir(directory, { recursive: true });
  const record = (uuid, parentUuid, type, text) => ({
    uuid, parentUuid, type, sessionId, timestamp: new Date().toISOString(),
    cwd: root, message: { id: 'msg_' + uuid, role: type, content: [{ type: 'text', text }] },
  });
  await fs.writeFile(join(directory, sessionId + '.jsonl'), [
    record(first, null, 'user', 'Keep this'),
    record(answer, first, 'assistant', 'Earlier answer'),
    record(target, answer, 'user', 'Replace this'),
    record('00000000-0000-4000-8000-000000000006', target, 'user', 'Replace this'),
  ].map(JSON.stringify).join('\n') + '\n');

  let options;
  const events = [];
  const summaries = [];
  const engine = createClaudeEngine({
    cwd: root,
    mode: 'ask',
    resumeId: sessionId,
    compactAhead: { saved: { session: sessionId, step: 'the step Read a.txt', text: 'With what is taken back.' }, save: (summary) => summaries.push(summary) },
    onEngineSession: (id) => events.push(id),
    onTurnState: () => {},
    emit: () => {},
  }, ({ options: settings, prompt }) => {
    options = settings;
    return {
      close() {},
      async *[Symbol.asyncIterator]() {
        if (settings.resume) yield { type: 'system', subtype: 'init', session_id: settings.resume };
        for await (const message of prompt) {
          assert.equal(message.uuid, edits);
          assert.equal(message.message.content.at(-1).text, 'Edited');
          yield { ...assistant('claude', [{ type: 'text', text: 'Edited answer' }]), user_message_uuid: edits };
          yield { ...result(), user_message_uuid: edits };
        }
      },
    };
  });
  t.after(() => engine.shutdown());
  await t.test('forks at an earlier reply or prompt and excludes later transcript entries', async (t) => {
    const { getSessionMessages } = await import('@anthropic-ai/claude-agent-sdk');
    const sessionDir = join(root, 'sessions', 's1');
    await fs.mkdir(sessionDir, { recursive: true });
    await fs.writeFile(join(sessionDir, 'meta.json'), JSON.stringify({ engine: 'claude', engine_session_id: sessionId }));
    await fs.writeFile(join(sessionDir, 'events.ndjson'), [
      { type: 'user_message', source: 'app', text: 'Keep this' },
      { type: 'assistant_message', message_id: 'msg_' + answer, blocks: [{ kind: 'text', text: 'Earlier answer' }] },
      { type: 'user_message', source: 'app', text: 'Replace this' },
      { type: 'user_message', source: 'app', text: 'Replace this' },
    ].map((event, index) => JSON.stringify({ ...event, seq: index + 1, ts: index + 1 })).join('\n') + '\n');

    const sidecar = await startSidecar({ engine: 'claude', cwd: root, dataDir: root });
    t.after(() => sidecar.stop());
    const client = await Client.connect(sidecar.sock);
    t.after(() => client.close());
    await client.hello();
    const cases = [
      [{ cmd: 'fork_session_at', through_seq: 2 }, ['Keep this', 'Earlier answer']],
      [{ cmd: 'fork_session_at', through_seq: 3 }, ['Keep this', 'Earlier answer', 'Replace this']],
      [{ cmd: 'fork_session' }, ['Keep this', 'Earlier answer', 'Replace this', 'Replace this']],
    ];
    for (const [index, [command, expected]] of cases.entries()) {
      const req = index + 1;
      client.send({ ...command, req });
      const fork = await client.waitFor((event) => event.req === req);
      assert.equal(fork.type, 'forked', JSON.stringify(fork));
      const transcript = await getSessionMessages(fork.engine_session_id, { dir: root });
      assert.deepEqual(transcript.map(({ message }) => message.content[0].text), expected);
      const raw = await fs.readFile(join(directory, fork.engine_session_id + '.jsonl'), 'utf8');
      assert.deepEqual(raw.trim().split('\n').map(JSON.parse)
        .filter(({ type }) => type === 'user' || type === 'assistant')
        .map(({ message }) => message.content[0].text), expected);
    }
    client.send({ cmd: 'fork_session_at', through_seq: 999, req: 4 });
    assert.equal((await client.waitFor((event) => event.req === 4)).type, 'error');
    assert.equal((await getSessionMessages(sessionId, { dir: root })).length, 4);
  });
  const oldPrompt = { seq: 3, text: 'Replace this' };
  await engine.rewindBefore(oldPrompt, undefined, [
    { seq: 1, text: 'Keep this' }, oldPrompt, { seq: 5, text: 'Replace this' },
  ]);
  await new Promise((accept) => engine.prompt('Edited', [], { id: edits, accept, effort: 'high' }));
  assert.equal(options.resume, sessionId);
  assert.equal(options.resumeSessionAt, answer);
  assert.equal(options.effort, 'high');
  assert.deepEqual(summaries, [undefined], 'the summary of the longer conversation is gone');

  await engine.rewindBefore({ submission_id: first, text: 'Keep this' });
  await new Promise((accept) => engine.prompt('Edited', [], { id: edits, accept }));
  assert.equal(options.resume, undefined);
  assert.equal(options.resumeSessionAt, undefined);
  assert.notEqual(options.sessionId, sessionId);
  assert.deepEqual(events, [sessionId, options.sessionId]);
});

test('Claude reports working when it starts a turn by itself after a background task notification', { timeout: 3000 }, async (t) => {
  const start = (id) => ({ type: 'stream_event', parent_tool_use_id: null, event: { type: 'message_start', message: { id } } });
  const s = fixture(t, undefined, () => [
    start('prompted'),
    result(),
    { type: 'system', subtype: 'task_notification', task_id: 'bg', status: 'completed' },
    start('notified'),
    result(),
  ]);
  s.engine.prompt('run in background');
  await s.waitForTurns(2);
  assert.deepEqual(s.states, [
    { state: 'idle', kind: 'turn_complete' },
    { state: 'working', kind: undefined },
    { state: 'idle', kind: 'turn_complete' },
  ]);
});

test('Claude marks a delivered shell notification working before streaming a response', { timeout: 3000 }, async (t) => {
  const activity = [];
  const s = fixture(t, undefined, () => [
    { type: 'system', subtype: 'task_started', task_id: 'shell', tool_use_id: 'bash', task_type: 'local_bash', is_backgrounded: true },
    { ...result(), uuid: 'prompted' },
    { type: 'user', parent_tool_use_id: null, origin: { kind: 'task-notification' }, message: { content: 'Shell finished' } },
    { type: 'system', subtype: 'task_notification', task_id: 'shell', status: 'completed' },
    { ...result(), uuid: 'notified', origin: { kind: 'task-notification' } },
  ], {}, { onShellActivity: (running) => activity.push(running) });
  s.engine.prompt('Run checks in the background');
  await s.waitForTurns(2);
  assert.deepEqual(activity, [true, false]);
  assert.deepEqual(s.states, [
    { state: 'idle', kind: 'turn_complete' },
    { state: 'working', kind: undefined },
    { state: 'idle', kind: 'turn_complete' },
  ]);
});

test('Claude composer interrupt stops background shells while the main turn is idle', { timeout: 3000 }, async (t) => {
  const stopped = [];
  const s = fixture(t, undefined, () => [
    { type: 'system', subtype: 'task_started', task_id: 'shell-a', tool_use_id: 'bash-a', task_type: 'local_bash', is_backgrounded: true },
    { type: 'system', subtype: 'task_started', task_id: 'shell-b', tool_use_id: 'bash-b', task_type: 'local_bash', is_backgrounded: true },
    { type: 'system', subtype: 'task_started', task_id: 'agent', tool_use_id: 'agent-call', task_type: 'local_agent', is_backgrounded: true },
    result(),
  ], { async stopTask(id) { stopped.push(id); } });
  s.engine.prompt('Run checks');
  await s.waitForTurns(1);
  await s.engine.interrupt();
  assert.deepEqual(stopped, ['shell-a', 'shell-b']);
  assert.equal(s.events.filter(({ type }) => type === 'turn_end').length, 1);
});


function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

const steerControls = {
  capabilities: ['interrupt_cancel_queued_v1'],
  async request() {},
  async backgroundTasks() { return true; },
};

test('Claude steers in the same logical turn across the cut-off result and echoes exactly once', { timeout: 3000 }, async (t) => {
  const firstStarted = deferred();
  const cutFirstStep = deferred();
  const steerRead = deferred();
  const finishSteer = deferred();
  const s = fixture(t, undefined, async function* (model, n, message) {
    if (n === 1) {
      yield { ...assistant(model, [{ type: 'text', text: 'Original reply' }]), user_message_uuid: message.uuid };
      firstStarted.resolve();
      await cutFirstStep.promise;
      yield {
        ...result(true), uuid: 'cut-off', terminal_reason: 'aborted_streaming', user_message_uuid: message.uuid,
      };
    } else {
      steerRead.resolve(message);
      await finishSteer.promise;
      yield { type: 'user', isReplay: true, uuid: message.uuid, parent_tool_use_id: null };
      yield { ...assistant(model, [{ type: 'text', text: 'Steered reply' }]), user_message_uuid: message.uuid };
      // A duplicate receipt at result time does not submit the message again.
      yield { ...result(), uuid: 'done', user_message_uuids: ['original', message.uuid] };
    }
  }, steerControls);
  const accepted = [];
  s.engine.prompt('Start', [], { id: 'original', accept: (id) => accepted.push(id) });
  await firstStarted.promise;
  const steer = s.engine.steer('Change direction', [{ media_type: 'image/png', data_b64: 'aGVsbG8=' }], {
    id: 'steer', expectedTurnId: 'original', accept: () => accepted.push('steer'),
  });
  cutFirstStep.resolve();
  assert.deepEqual(await steerRead.promise, {
    type: 'user',
    message: {
      role: 'user',
      content: [
        { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'aGVsbG8=' } },
        { type: 'text', text: 'Change direction' },
      ],
    },
    parent_tool_use_id: null, session_id: 'engine-id', uuid: 'steer', origin: { kind: 'human' }, priority: 'now',
  });
  assert.deepEqual(s.states, []);
  assert.deepEqual(accepted, ['original']);
  finishSteer.resolve();
  await steer;
  await s.waitForTurns(1);
  assert.deepEqual(accepted, ['original', 'steer']);
  assert.deepEqual(s.states, [{ state: 'idle', kind: 'turn_complete' }]);
  assert.equal(s.events.filter(({ type }) => type === 'turn_end').length, 1);
  await assert.rejects(s.engine.steer('Too late', [], { id: 'late', expectedTurnId: 'original' }), /active turn/);
});

for (const read of [false, true]) {
  test(`Claude ${read ? 'keeps' : 'gives back'} a steered message that it has ${read ? '' : 'not '}read`, { timeout: 3000 }, async (t) => {
    const firstStarted = deferred();
    const finish = deferred();
    const taken = deferred();
    const requests = [];
    const s = fixture(t, undefined, async function* (model, n, message) {
      if (n === 1) {
        yield { ...assistant(model, [{ type: 'text', text: 'Original reply' }]), user_message_uuid: message.uuid };
        firstStarted.resolve();
        await taken.promise;
        // Claude tells of the end of the command before it answers the request.
        if (!read) yield { type: 'command_lifecycle', command_uuid: 'steer', state: 'cancelled' };
        else yield { type: 'user', isReplay: true, uuid: 'steer', parent_tool_use_id: null };
        await finish.promise;
        yield { ...result(), uuid: 'done', user_message_uuids: read ? ['original', 'steer'] : ['original'] };
      }
    }, { ...steerControls, async request(request) {
      requests.push(request);
      taken.resolve();
      await new Promise((resolve) => setTimeout(resolve, 20));
      return { response: { cancelled: !read } };
    } });
    const accepted = [];
    s.engine.prompt('Start', [], { id: 'original', accept: (id) => accepted.push(id) });
    await firstStarted.promise;
    const steer = s.engine.steer('Change direction', [], { id: 'steer', expectedTurnId: 'original', accept: () => accepted.push('steer') });
    const outcome = steer.then(() => 'read', (error) => error.code);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(await s.engine.cancelSteer('other'), false);
    assert.equal(await s.engine.cancelSteer('steer'), !read);
    assert.deepEqual(requests, [{ subtype: 'cancel_async_message', message_uuid: 'steer' }]);
    assert.equal(await outcome, read ? 'read' : 'steer_cancelled');
    assert.deepEqual(accepted, read ? ['original', 'steer'] : ['original']);
    finish.resolve();
    // The turn goes on and ends as if nothing had been sent.
    await s.waitForTurns(1);
    assert.deepEqual(s.states, [{ state: 'idle', kind: 'turn_complete' }]);
    assert.equal(s.events.filter(({ type }) => type === 'turn_end').length, 1);
  });
}

test('Claude ends the turn of a message that it took into a turn of its own', { timeout: 3000 }, async (t) => {
  const notified = { ...result(), origin: { kind: 'task-notification' } };
  const other = deferred();
  const finish = deferred();
  const s = fixture(t, undefined, async function* (model, n, message) {
    if (n === 1) return yield { ...result(), uuid: 'prompted', user_message_uuids: [message.uuid] };
    // This one ended before Claude got to the message.
    yield { ...notified, uuid: 'before' };
    yield { ...assistant(model), user_message_uuids: [message.uuid] };
    other.resolve();
    await finish.promise;
    yield { ...notified, uuid: 'with-message', user_message_uuids: [message.uuid] };
  });
  s.engine.prompt('Run it in the background', [], { id: 'first', accept() {} });
  await s.waitForTurns(1);
  s.engine.prompt('And this', [], { id: 'second', accept() {} });
  await other.promise;
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(s.events.filter(({ type }) => type === 'turn_end').length, 1);
  finish.resolve();
  await s.waitForTurns(2);
  assert.deepEqual(s.states.at(-1), { state: 'idle', kind: 'turn_complete' });
});

test('Claude reports a turn that it starts before the first message', { timeout: 3000 }, async (t) => {
  const events = [];
  const due = deferred();
  const ended = deferred();
  const engine = createClaudeEngine({
    cwd: '/tmp', mode: 'ask', resumeId: 'saved', onEngineSession() {}, onInitialModelSettled() {}, onModelFallback() {},
    onTurnState: (state) => { events.push(state); if (state === 'idle') ended.resolve(); },
    emit: (type) => events.push(type),
  }, () => ({
    async supportedCommands() { return []; },
    async *[Symbol.asyncIterator]() {
      await due.promise;
      yield { type: 'system', subtype: 'init', session_id: 'saved', model: 'claude-default' };
      yield { type: 'stream_event', parent_tool_use_id: null, event: { type: 'message_start', message: { id: 'm1' } } };
      yield { ...result(), uuid: 'scheduled' };
    },
  }));
  t.after(() => engine.shutdown());
  await engine.listCommands();
  // Nothing runs yet, so there is nothing to stop.
  await engine.interrupt();
  due.resolve();
  await ended.promise;
  assert.deepEqual(events.filter((event) => ['turn_started', 'working', 'turn_end', 'idle'].includes(event)), ['turn_started', 'working', 'turn_end', 'idle']);
});

for (const outcome of ['read', 'taken back', 'stopped']) {
  test(`Claude is steered in a turn that it started by itself, and the message is ${outcome}`, { timeout: 3000 }, async (t) => {
    const notified = { origin: { kind: 'task-notification' } };
    const started = deferred();
    const cut = deferred();
    const texts = [];
    const s = fixture(t, undefined, async function* (model, n, message) {
      texts.push(message.message.content.at(-1).text);
      if (n === 1) {
        yield { ...result(), uuid: 'prompted', user_message_uuids: [message.uuid] };
        yield { type: 'stream_event', parent_tool_use_id: null, event: { type: 'message_start', message: { id: 'm2' } } };
        started.resolve();
        await cut.promise;
        // Claude names no message in the turn that it started, also not when a message cuts it off.
        yield { ...result(), ...notified, uuid: 'cut-off', terminal_reason: 'aborted_tools' };
      } else if (outcome === 'read' || message.uuid !== 'steer') {
        yield { ...assistant(model, [{ type: 'text', text: 'Reply' }]), user_message_uuid: message.uuid };
        yield { ...result(), origin: { kind: 'human' }, uuid: `done-${n}`, user_message_uuids: [message.uuid] };
      }
    }, { ...steerControls, request: async () => ({ response: { cancelled: true } }) });
    s.engine.prompt('Start', [], { id: 'original', accept() {} });
    await started.promise;
    await s.waitForTurns(1);
    const turns = s.events.filter(({ type }) => type === 'turn_started');
    assert.equal(turns.length, 1);
    const expectedTurnId = turns[0].agent_turn_id;
    await assert.rejects(s.engine.steer('Too late', [], { id: 'late', expectedTurnId: 'original' }), /active turn/);
    const accepted = [];
    const steer = s.engine.steer('Change direction', [], { id: 'steer', expectedTurnId, accept: () => accepted.push('steer') })
      .then(() => 'read', (error) => error.code);
    await new Promise((resolve) => setImmediate(resolve));
    if (outcome === 'taken back') assert.equal(await s.engine.cancelSteer('steer'), true);
    if (outcome === 'stopped') await s.engine.interrupt();
    cut.resolve();
    assert.equal(await steer, { read: 'read', 'taken back': 'steer_cancelled', stopped: 'steer_unconfirmed' }[outcome]);
    await s.waitForTurns(2);
    assert.deepEqual(accepted, outcome === 'read' ? ['steer'] : []);
    if (outcome === 'taken back') assert.match(texts.at(-1), /^The user took back the message/);
    assert.deepEqual(s.states, [
      { state: 'idle', kind: 'turn_complete' },
      { state: 'working', kind: undefined },
      { state: 'idle', kind: outcome === 'stopped' ? undefined : 'turn_complete' },
    ]);
    assert.equal(s.events.filter(({ type }) => type === 'turn_end').length, 2);
    await assert.rejects(s.engine.steer('Too late', [], { id: 'late', expectedTurnId }), /active turn/);
  });
}

test('Claude goes on when the message that cut off its step is taken back', { timeout: 3000 }, async (t) => {
  const started = deferred();
  const cut = deferred();
  const texts = [];
  const s = fixture(t, undefined, async function* (model, n, message) {
    texts.push(message.message.content.at(-1).text);
    if (n === 1) {
      yield { ...assistant(model, [{ type: 'text', text: 'Original reply' }]), user_message_uuid: message.uuid };
      started.resolve();
      await cut.promise;
      yield { ...result(), uuid: 'cut-off', terminal_reason: 'aborted_tools', user_message_uuids: [message.uuid] };
    } else if (message.uuid !== 'steer') {
      yield { ...assistant(model, [{ type: 'text', text: 'Rest of the reply' }]), user_message_uuid: message.uuid };
      yield { ...result(), uuid: 'done', user_message_uuids: [message.uuid] };
    }
  }, { ...steerControls, request: async () => ({ response: { cancelled: true } }) });
  s.engine.prompt('Start', [], { id: 'original', accept() {} });
  await started.promise;
  const steer = s.engine.steer('Change direction', [], { id: 'steer', expectedTurnId: 'original', accept() {} });
  const refused = assert.rejects(steer, { code: 'steer_cancelled' });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(await s.engine.cancelSteer('steer'), true);
  await refused;
  cut.resolve();
  await s.waitForTurns(1);
  // The real Claude drops the message that was taken back; this stand-in reads it and says nothing.
  assert.match(texts.at(-1), /^The user took back the message/);
  assert.deepEqual(s.events.filter(({ type }) => type === 'assistant_message').map(({ blocks }) => blocks[0].text), ['Original reply', 'Rest of the reply']);
  assert.equal(s.events.filter(({ type }) => type === 'turn_end').length, 1);
});

test('Claude never gets a steered message that is taken back while its tasks move to the background', { timeout: 3000 }, async (t) => {
  const started = deferred();
  const moved = deferred();
  const finish = deferred();
  const prompts = [];
  const s = fixture(t, undefined, async function* (model, n, message) {
    prompts.push(message.uuid);
    yield { ...assistant(model, [{ type: 'text', text: 'Original reply' }]), user_message_uuid: message.uuid };
    started.resolve();
    await finish.promise;
    yield { ...result(), uuid: 'done', user_message_uuids: [message.uuid] };
  }, { ...steerControls, backgroundTasks: () => moved.promise });
  s.engine.prompt('Start', [], { id: 'original', accept() {} });
  await started.promise;
  const steer = s.engine.steer('Change direction', [], { id: 'steer', expectedTurnId: 'original', accept() {} });
  assert.equal(await s.engine.cancelSteer('steer'), true);
  moved.resolve(true);
  await assert.rejects(steer, { code: 'steer_cancelled' });
  finish.resolve();
  await s.waitForTurns(1);
  assert.deepEqual(prompts, ['original']);
});

test('Claude keeps its running subagents when it is steered, and is not steered when it cannot', { timeout: 3000 }, async (t) => {
  for (const kept of [true, false]) {
    const calls = [];
    const started = deferred();
    const finish = deferred();
    const s = fixture(t, undefined, async function* (model, n, message) {
      if (n > 1) calls.push('message');
      yield { ...assistant(model), user_message_uuid: message.uuid };
      started.resolve();
      if (n === 1) await finish.promise;
      yield { ...result(), uuid: `result-${n}`, user_message_uuid: message.uuid };
    }, {
      ...steerControls,
      async backgroundTasks() {
        calls.push('background');
        if (!kept) throw new Error('Background tasks are disabled.');
      },
    });
    s.engine.prompt('Start', [], { id: 'original', accept() {} });
    await started.promise;
    const steer = s.engine.steer('Change direction', [], { id: 'steer', expectedTurnId: 'original', accept() {} });
    if (!kept) await assert.rejects(steer, /disabled/);
    finish.resolve();
    if (kept) await steer;
    await s.waitForTurns(1);
    assert.deepEqual(calls, kept ? ['background', 'message'] : ['background']);
  }
});

test('Claude records a steer from the final result before ending the turn even after the request timed out', { timeout: 3000 }, async (t) => {
  const ready = deferred();
  const cutFirstStep = deferred();
  const finish = deferred();
  const s = fixture(t, undefined, async function* (model, n, message) {
    if (n === 1) {
      yield { ...assistant(model), user_message_uuid: message.uuid };
      ready.resolve();
      await cutFirstStep.promise;
      // The first step can finish just as Claude receives the new input.
      yield { ...result(), uuid: 'first', user_message_uuid: message.uuid };
    } else {
      await finish.promise;
      yield { ...result(), uuid: 'second', user_message_uuid: message.uuid };
    }
  }, steerControls, { steerReceiptTimeoutMs: 15 });
  s.engine.prompt('Start', [], { id: 'original', accept() {} });
  await ready.promise;
  await assert.rejects(s.engine.steer('Wrong turn', [], { id: 'wrong', expectedTurnId: 'different' }), /active turn/);
  const steer = s.engine.steer('New direction', [], {
    id: 'steer', expectedTurnId: 'original',
    accept: () => {
      assert.ok(!s.events.some(({ type }) => type === 'turn_end'));
      s.events.push({ type: 'accepted_steer' });
    },
  });
  cutFirstStep.resolve();
  await Promise.all([
    assert.rejects(steer, { code: 'steer_unconfirmed' }),
    new Promise((resolve) => setTimeout(resolve, 25)),
  ]);
  assert.deepEqual(s.states, []);
  finish.resolve();
  await s.waitForTurns(1);
  assert.deepEqual(s.events.filter(({ type }) => ['turn_end', 'accepted_steer'].includes(type)).map(({ type }) => type),
    ['accepted_steer', 'turn_end']);
  assert.deepEqual(s.states, [{ state: 'idle', kind: 'turn_complete' }]);
});

test('Claude Stop cancels inputs already sent for a pending steer', { timeout: 3000 }, async (t) => {
  const started = deferred();
  const stopped = deferred();
  const controls = { ...steerControls, async request(params) { stopped.resolve(params); } };
  const s = fixture(t, undefined, async function* (model, _n, message) {
    yield { ...assistant(model), user_message_uuid: message.uuid };
    started.resolve();
    await stopped.promise;
    yield { ...result(true), uuid: 'stopped', terminal_reason: 'aborted_streaming', user_message_uuid: message.uuid };
  }, controls);
  s.engine.prompt('Start', [], { id: 'original', accept() {} });
  await started.promise;
  const steer = s.engine.steer('Change course', [], { id: 'steer', expectedTurnId: 'original' });
  const unconfirmed = assert.rejects(steer, { code: 'steer_unconfirmed' });
  await new Promise(setImmediate);
  await s.engine.interrupt();
  assert.deepEqual(await stopped.promise, { subtype: 'interrupt', cancel_queued: true });
  await unconfirmed;
  await s.waitForTurns(1);
  assert.equal(s.events.find(({ type }) => type === 'turn_end').interrupted, true);
  assert.deepEqual(s.states, [{ state: 'idle', kind: undefined }]);
});
