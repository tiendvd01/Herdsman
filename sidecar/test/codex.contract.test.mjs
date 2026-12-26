import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { test } from 'node:test';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { Client, startSidecar, tmpDataDir } from './helpers.mjs';
import { probes } from '../src/providers/codex/probes.mjs';
import { createCodexActivity } from '../src/providers/codex/activity.mjs';
import { CODEX_WORKER_NOTE, CONDUCTOR_PROMPT, SHOW_PROMPT } from '../src/conductor.mjs';

test('Codex hides fast quiet hooks and shows slow hooks, warnings, and failures', ({ mock }) => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const events = [];
  const activity = createCodexActivity((type, event) => events.push({ type, ...event }));
  const start = (id) => activity.onNotification('hook/started', { run: { id, eventName: 'stop' } });
  const complete = (id, status = 'completed', entries = []) =>
    activity.onNotification('hook/completed', { run: { id, status, entries, eventName: 'stop' } });

  start('quiet');
  complete('quiet', 'completed', [{ kind: 'context', text: 'Model-only context' }]);
  start('abandoned');
  activity.finishTurn('completed');
  mock.timers.tick(300);
  assert.deepEqual(events, []);

  start('slow');
  mock.timers.tick(299);
  assert.deepEqual(events, []);
  mock.timers.tick(1);
  assert.equal(events[0].tool_use_id, 'slow');
  assert.equal(events[0].type, 'tool_use');
  complete('slow');

  start('warning');
  complete('warning', 'completed', [{ kind: 'warning', text: 'Hook warning' }]);
  start('failed');
  complete('failed', 'failed');
  mock.timers.tick(300);
  assert.deepEqual(events.map(({ tool_use_id, type }) => [tool_use_id, type]), [
    ['slow', 'tool_use'], ['slow', 'tool_result'],
    ['warning', 'tool_use'], ['warning', 'tool_result'],
    ['failed', 'tool_use'], ['failed', 'tool_result'],
  ]);
  assert.equal(events[3].content, 'Hook warning');
  assert.equal(events[5].is_error, true);
});

const fixture = `
import readline from 'node:readline';
import fs from 'node:fs';
import path from 'node:path';
const cwd = process.cwd();
const thread = {
  id: 'thread-from-cli', cwd, name: 'CLI conversation', preview: 'Old prompt', updatedAt: 1700000000,
  turns: [{ id: 'old-turn', items: [
    { type: 'userMessage', id: 'old-user', content: [{ type: 'text', text: 'Old prompt' }] },
    { type: 'reasoning', id: 'old-reasoning', summary: ['Earlier reasoning'] },
    { type: 'commandExecution', id: 'old-command', command: 'pwd', cwd, status: 'completed', aggregatedOutput: cwd, exitCode: 0 },
    { type: 'agentMessage', id: 'old-reply', text: 'Old reply' },
  ] }],
};
const outside = { id: 'other', cwd: '/', preview: 'Outside prompt', updatedAt: 1700000001, status: { type: 'active' }, turns: [] };
let turn = 0;
let childStatus = 'inProgress';
let childBackground = true;
let rootBackground = true;
let lateBackground = false;
let questionEnabled = false;
let reasoningEffort = 'medium';
let extraRoots = [];
const skillAt = (root, scope) => {
  try {
    const file = fs.realpathSync(path.join(root, 'SKILL.md'));
    const body = fs.readFileSync(file, 'utf8');
    const name = body.match(/^name: (.+)$/m)?.[1];
    const description = body.match(/^description: (.+)$/m)?.[1];
    return name && description ? [{ name, description, path: file, scope, enabled: name !== 'disabled-skill', pluginId: null }] : [];
  } catch { return []; }
};
const skillsIn = (root, scope) => !fs.existsSync(root) ? [] : fs.readdirSync(root).flatMap((name) =>
  skillAt(path.join(root, name), scope));
// Like Codex, saves a thread with its first turn and lets only one server at a time write to it.
const unsaved = path.join(path.dirname(process.argv[1]), 'thread-unsaved');
const writer = path.join(path.dirname(process.argv[1]), 'thread-writer');
const hasOtherWriter = () => {
  try {
    const pid = Number(fs.readFileSync(writer, 'utf8'));
    process.kill(pid, 0);
    return pid !== process.pid;
  } catch { return false; }
};
const textId = (text, turn) => text === 'show permissions' ? 'permissions-' + process.pid + '-' + turn : 'item-' + turn;
const send = (message) => console.log(JSON.stringify(message));
const notify = (method, params) => send({ method, params: { threadId: thread.id, ...params } });
const complete = (status, timing) => notify('turn/completed', { turn: { id: String(turn), status, ...timing } });
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  const msg = JSON.parse(line);
  if (fs.existsSync(path.join(cwd, 'record-probe'))) fs.appendFileSync(path.join(cwd, 'record-probe'), msg.method + '\\n');
  if (fs.existsSync(path.join(cwd, 'record-requests'))) fs.appendFileSync(path.join(cwd, 'record-requests'), line + '\\n');
  const result = (value = {}) => send({ id: msg.id, result: value });
  switch (msg.method) {
    case 'initialize':
      questionEnabled = msg.params.capabilities?.experimentalApi === true &&
        process.argv.includes('default_mode_request_user_input');
      result();
      break;
    case 'account/read': result({ requiresOpenaiAuth: true, account: { type: 'chatgpt' } }); break;
    case 'account/rateLimits/read': result({ rateLimits: {
      primary: { usedPercent: 41, windowDurationMins: 300, resetsAt: 1900000000 },
      secondary: { usedPercent: 6 + turn, windowDurationMins: 10080 },
    } }); break;
    case 'thread/list': {
      if (msg.params.currentAccountOnly !== true || msg.params.archived !== false || msg.params.sourceKinds.join(',') !== 'cli,exec,vscode,appServer') {
        send({ id: msg.id, error: { code: -32602, message: 'Expected every conversation of the current account' } });
      } else {
        result(msg.params.cursor ? { data: [outside], nextCursor: null } : { data: [thread], nextCursor: 'next' });
      }
      break;
    }
    case 'thread/read':
      if (msg.params.threadId === 'child-thread') {
        const id = fs.existsSync(path.join(cwd, 'child-turn-replaced')) ? 'next-child-turn' : 'child-turn';
        result({ thread: { id: 'child-thread', turns: [{ id, status: childStatus, items: [
          { id: 'child-reasoning', type: 'reasoning', summary: ['Inspecting'] },
          { id: 'child-reply', type: 'agentMessage', text: 'Child progress' },
        ] }] } });
      } else result({ thread: msg.params.threadId === outside.id ? outside : thread });
      break;
    case 'thread/revert': {
      const index = thread.turns.findIndex(({ id }) => id === msg.params.beforeTurnId);
      if (msg.params.threadId !== thread.id || index < 0) {
        send({ id: msg.id, error: { code: -32602, message: 'Wrong rewind target' } });
        break;
      }
      fs.writeFileSync(path.join(cwd, 'rewound-turn'), msg.params.beforeTurnId);
      thread.turns.splice(index);
      result({ thread: { ...thread, turns: [] } });
      break;
    }
    case 'thread/backgroundTerminals/list':
      if (msg.params.threadId === 'child-thread') {
        if (fs.existsSync(path.join(cwd, 'child-not-loaded'))) {
          send({ id: msg.id, error: { code: -32600, message: 'thread not found' } });
          break;
        }
        result({ data: childBackground ? [{ processId: 'child-shell', command: 'Child checks' }] : [], nextCursor: null });
        break;
      }
      if (msg.params.threadId !== thread.id) throw new Error('Wrong background task thread');
      result({ data: [
        ...(rootBackground ? [{ processId: 'background-one', itemId: 'background-item', command: 'Run checks' }] : []),
        ...(lateBackground ? [{ processId: 'background-late', command: 'Late checks' }] : []),
      ], nextCursor: null });
      notify('item/commandExecution/outputDelta', { itemId: 'background-item', delta: 'Late output' });
      break;
    case 'thread/backgroundTerminals/terminate':
      if (msg.params.threadId === 'child-thread' && msg.params.processId === 'child-shell') {
        childBackground = false;
        fs.writeFileSync(path.join(cwd, 'child-shell-stopped'), '');
        result();
        break;
      }
      if (msg.params.threadId === thread.id && msg.params.processId === 'background-late') {
        lateBackground = false;
        fs.writeFileSync(path.join(cwd, 'late-shell-stopped'), '');
        result();
        break;
      }
      if (msg.params.threadId !== thread.id || msg.params.processId !== 'background-one') throw new Error('Wrong background task target');
      rootBackground = fs.existsSync(path.join(cwd, 'background-still-running'));
      lateBackground ||= fs.existsSync(path.join(cwd, 'late-shell-during-drain'));
      if (!rootBackground) fs.writeFileSync(path.join(cwd, 'root-shell-stopped'), '');
      result();
      break;
    case 'turn/steer':
      if (msg.params.threadId === thread.id && msg.params.expectedTurnId === String(turn)) {
        const text = msg.params.input[0].text;
        if (text === 'reject this steer') {
          send({ id: msg.id, error: { code: -32602, message: 'Rejected steer' } });
          break;
        }
        if (text === 'ambiguous steer') {
          result({ turnId: 'unexpected' });
          break;
        }
        if (!msg.params.clientUserMessageId || !text.startsWith('Change direction') ||
            !text.includes('Attached files') || msg.params.input[1]?.url !== 'data:image/png;base64,YWJj') {
          throw new Error('Unexpected steer');
        }
        const item = {
          type: 'userMessage', id: 'steer-' + turn, clientId: msg.params.clientUserMessageId, content: msg.params.input,
        };
        thread.turns.at(-1).items.push(item);
        notify('item/started', { turnId: String(turn), item });
        notify('item/completed', { turnId: String(turn), item });
        complete('completed');
        result({ turnId: String(turn) });
        break;
      }
      if (msg.params.threadId !== 'child-thread' || msg.params.expectedTurnId !== 'child-turn' ||
          msg.params.input[0].text !== 'Check the tests') {
        send({ id: msg.id, error: { code: -32602, message: 'Wrong steer target' } });
      } else result({ turnId: 'child-turn' });
      break;
    case 'model/list': {
      const model = (name, efforts) => ({
        model: name, displayName: name, isDefault: name === 'test-model',
        contextWindow: name === 'test-model' ? 1000 : undefined,
        defaultReasoningEffort: efforts[0],
        supportedReasoningEfforts: efforts.map((effort) => ({ reasoningEffort: effort, description: effort + ' reasoning' })),
        serviceTiers: name === 'test-model' ? [{ id: 'priority', name: 'Fast', description: '' }] : [],
      });
      result(msg.params.cursor ? { data: [model('limited-model', [])] }
        : { data: [model('test-model', ['medium', 'high'])], nextCursor: 'next-model' });
      break;
    }
    case 'skills/extraRoots/set': extraRoots = msg.params.extraRoots; result(); break;
    case 'skills/list': result({ data: [{ cwd: msg.params.cwds[0], skills: [
      ...extraRoots.flatMap((root) => skillAt(root, 'user')),
      ...skillsIn(path.join(msg.params.cwds[0], '.agents/skills'), 'repo'),
    ] }] }); break;
    case 'config/read':
      if (fs.existsSync(path.join(cwd, 'config-crash'))) process.exit(1);
      if (fs.existsSync(path.join(cwd, 'config-error'))) {
        send({ id: msg.id, error: { code: -32603, message: 'Invalid config.toml' } });
        break;
      }
      result({ config: {
        developer_instructions: fs.existsSync(path.join(cwd, 'own-instructions')) ? fs.readFileSync(path.join(cwd, 'own-instructions'), 'utf8') : null,
        mcp_servers: { 'fixture-tool': { enabled: true } },
        model_reasoning_effort: process.env.CODEX_HOME && fs.existsSync(path.join(process.env.CODEX_HOME, 'reasoning-config')) ? 'high' : undefined,
      } });
      break;
    case 'thread/start':
      if (msg.params.ephemeral) {
        if (msg.params.approvalPolicy !== 'never' || msg.params.permissions !== ':read-only' ||
            msg.params.environments?.length !== 0 || msg.params.config.mcp_servers['fixture-tool']?.enabled !== false) {
          throw new Error('Expected a tool-free read-only title thread');
        }
        result({ thread: { id: 'title-thread', ephemeral: true }, approvalPolicy: 'never', sandbox: { type: 'readOnly' } });
      } else if (fs.existsSync(path.join(cwd, 'slow-shutdown-init'))) {
        setTimeout(() => result({ thread, model: 'test-model' }), 5000);
      } else {
        fs.writeFileSync(writer, String(process.pid));
        fs.writeFileSync(unsaved, '');
        result({ thread, model: 'test-model' });
      }
      break;
    case 'thread/resume':
      if (msg.params.threadId === 'unused-thread' || fs.existsSync(unsaved)) send({ id: msg.id, error: { code: -32602, message: 'no rollout found' } });
      else if (hasOtherWriter()) send({ id: msg.id, error: { code: -32600, message: 'thread already has an active writer' } });
      else if (fs.existsSync(path.join(cwd, 'hold-resume'))) fs.writeFileSync(path.join(cwd, 'resume-held'), '');
      else {
        fs.writeFileSync(writer, String(process.pid));
        result({ thread, model: msg.params.model ?? 'test-model', reasoningEffort });
      }
      break;
    case 'thread/compact/start':
      result();
      turn++;
      notify('turn/started', { turn: { id: String(turn) } });
      notify('item/completed', { item: { type: 'contextCompaction', id: 'compacted' } });
      complete('completed');
      break;
    case 'turn/start': {
      const text = msg.params.input[0].text;
      if (msg.params.threadId === 'title-thread') {
        if (msg.params.outputSchema?.required[0] !== 'title') throw new Error('Expected structured title output');
        const title = text.includes('nửa đêm') ? JSON.stringify({ title: 'Sửa lỗi ngày lúc nửa đêm' }) : 'Invalid JSON';
        result({ turn: { id: 'title-turn' } });
        notify('item/agentMessage/delta', { threadId: 'title-thread', itemId: 'title-reply', delta: title });
        notify('item/completed', { threadId: 'title-thread', item: { type: 'agentMessage', id: 'title-reply', text: title } });
        notify('turn/completed', { threadId: 'title-thread', turn: { id: 'title-turn', status: 'completed' } });
        break;
      }
      const stopBeforeReply = path.join(cwd, 'hold-turn-reply');
      if (text === 'handoff recovery' && fs.existsSync(stopBeforeReply)) {
        fs.writeFileSync(path.join(cwd, 'received-turn'), msg.params.clientUserMessageId);
        break;
      }
      if (text === 'reject effort') {
        send({ id: msg.id, error: { code: -32602, message: 'Reasoning level rejected' } });
        break;
      }
      reasoningEffort = msg.params.effort ?? reasoningEffort;
      fs.rmSync(unsaved, { force: true });
      turn++;
      const hasSkill = msg.params.input.some((part) => part.type === 'skill');
      const itemId = hasSkill ? 'skill-' + process.pid + '-' + turn : textId(msg.params.input[0].text, turn);
      const entry = { id: String(turn), items: [{ type: 'userMessage', id: 'user-' + turn, content: msg.params.input }] };
      thread.turns.push(entry);
      if (text === 'start during shutdown') {
        fs.writeFileSync(path.join(cwd, 'starting-turn-sent'), entry.id);
        setTimeout(() => result({ turn: { id: entry.id } }), 450);
        break;
      }
      result({ turn: { id: entry.id } });
      send({ method: 'account/rateLimits/updated', params: { rateLimits: {
        primary: { usedPercent: 43, windowDurationMins: 300, resetsAt: 1900000000 },
      } } });
      notify('turn/started', { turn: { id: String(turn) } });
      notify('item/agentMessage/delta', { itemId, delta: 'Streaming reply' });
      if (text === 'spawn for inspection') {
        send({ method: 'thread/started', params: { thread: {
          id: 'unrelated', parentThreadId: 'other-parent', agentNickname: 'Unrelated',
        } } });
        send({ method: 'thread/started', params: { thread: {
          id: 'child-thread', parentThreadId: thread.id, agentNickname: 'Reviewer', model: 'test-model',
        } } });
        send({ method: 'turn/started', params: { threadId: 'child-thread', turn: { id: 'child-turn' } } });
        notify('item/completed', { item: {
          id: 'spawn-child', type: 'collabAgentToolCall', tool: 'spawnAgent', status: 'completed',
          receiverThreadIds: ['child-thread'], agentsStates: { 'child-thread': { status: 'running' } },
          prompt: 'Inspect the tests',
        } });
        notify('item/completed', { item: {
          id: 'spawn-failed', type: 'collabAgentToolCall', tool: 'spawnAgent', status: 'failed', receiverThreadIds: [], error: { message: 'No slot is free' },
        } });
        notify('item/started', { item: { id: 'background-item', type: 'commandExecution', command: 'Run checks', processId: 'background-one', status: 'inProgress' } });
        break;
      }
      if (text === 'measure usage' || text === 'hold usage') {
        const first = { inputTokens: 450, cachedInputTokens: 300, outputTokens: 30, totalTokens: 480 };
        const last = { inputTokens: 700, cachedInputTokens: 500, outputTokens: 100, totalTokens: 800 };
        const historical = { inputTokens: 1200, cachedInputTokens: 900, outputTokens: 200, totalTokens: 1400 };
        const sum = (...calls) => Object.fromEntries(Object.keys(first).map((key) => [
          key, calls.reduce((total, call) => total + call[key], 0),
        ]));
        const prior = text === 'hold usage' ? sum(historical, first, last) : historical;
        for (const [latest, total] of [[first, sum(prior, first)], [last, sum(prior, first, last)]]) {
          notify('thread/tokenUsage/updated', {
            turnId: String(turn), tokenUsage: { last: latest, total, modelContextWindow: 1000 },
          });
        }
      }
      if (text === 'show activity') {
        const current = (method, params) => notify(method, { turnId: String(turn), ...params });
        const command = { id: 'automatic', type: 'commandExecution', command: 'printf test', cwd, status: 'inProgress' };
        const run = { id: 'test-hook', eventName: 'preToolUse', sourcePath: '/test/hooks.json' };
        current('hook/started', { run: { ...run, status: 'running' } });
        current('hook/completed', { run: { ...run, status: 'completed', entries: [
          { kind: 'warning', text: 'Hook warning' },
          { kind: 'context', text: 'Model-only hook context' },
        ] } });
        current('item/reasoning/summaryTextDelta', { itemId: 'think', summaryIndex: 0, delta: 'Review' });
        current('item/reasoning/summaryTextDelta', { itemId: 'think', summaryIndex: 1, delta: 'Check output' });
        current('item/reasoning/textDelta', { itemId: 'think', contentIndex: 0, delta: 'Private reasoning' });
        current('item/completed', { item: { id: 'think', type: 'reasoning', summary: ['Review files', 'Check output'], content: ['Private reasoning'] } });
        current('item/plan/delta', { itemId: 'proposal', delta: 'Draft plan' });
        current('item/completed', { item: { id: 'proposal', type: 'plan', text: 'Final proposed plan' } });
        current('turn/plan/updated', { plan: [{ step: 'Run checks', status: 'inProgress' }] });
        current('item/started', { item: command });
        current('item/commandExecution/outputDelta', { itemId: command.id, delta: 'First line\\n' });
        current('item/commandExecution/outputDelta', { itemId: command.id, delta: 'Foreign turn', turnId: 'stale' });
        current('item/started', { item: { ...command, id: 'approved' } });
        send({ id: 'activity-approval', method: 'item/commandExecution/requestApproval', params: {
          threadId: thread.id, turnId: String(turn), itemId: 'approved',
        } });
      } else if (text === 'approve command' || text === '$claude-only approve') {
        send({ id: 'command', method: 'item/commandExecution/requestApproval', params: {
          threadId: thread.id, itemId, command: 'printf test', cwd, reason: 'Needs the network',
        } });
      } else if (text === 'ask questions' && questionEnabled) {
        send({ id: 'question-' + turn, method: 'item/tool/requestUserInput', params: {
          threadId: thread.id, turnId: String(turn), itemId, isBlocking: true,
          questions: [
            { id: 'scope', header: 'Scope', question: 'Which scope?', options: [{ label: 'Small', description: 'One file' }] },
            { id: 'detail', question: 'Any detail?', options: null, isSecret: true },
          ],
        } });
      } else if (text === 'ask without waiting') {
        notify('item/completed', { item: { type: 'agentMessage', id: 'asked', text: 'Which port?\\n- 3000\\n- 4000\\nAny host?', delivery: 'async',
          questions: [{ title: 'Which port?', options: ['3000', '4000'] }, { title: 'Any host?', options: null }] } });
        // Codex names these fields in each of its messages.
        notify('item/completed', { item: { type: 'agentMessage', id: itemId, text: 'Going on', delivery: null, questions: null } });
        complete('completed');
      } else if (text === 'approve edit') {
        notify('item/started', { item: { type: 'fileChange', id: itemId, changes: [{ path: 'demo.md', diff: '-before\\n+after' }] } });
        send({ id: 'edit', method: 'item/fileChange/requestApproval', params: { threadId: thread.id, itemId } });
      } else if (text === 'show permissions' || text.startsWith('show permissions\\n\\n') || hasSkill) {
        notify('item/completed', { item: { type: 'agentMessage', id: itemId, text: JSON.stringify({ ...msg.params, reasoningEffort, serverPid: process.pid }) } });
        complete('completed');
      } else if (text === 'interrupt' || text === 'hold usage') {
        notify('item/started', { item: { type: 'commandExecution', id: 'interrupted', command: 'printf test', cwd, status: 'inProgress' } });
        notify('item/commandExecution/outputDelta', { itemId: 'interrupted', delta: 'Partial output' });
      } else {
        notify('item/completed', { item: { type: 'agentMessage', id: itemId, text: 'Final reply' } });
        complete('completed', text === 'measure usage' ? { durationMs: 133000, completedAt: 1700000123 } : undefined);
      }
      break;
    }
    case 'thread/unsubscribe': result(); break;
    case 'turn/interrupt':
      if (msg.params.threadId === 'child-thread' && msg.params.turnId === 'child-turn') {
        childStatus = 'interrupted';
        result();
        send({ method: 'turn/completed', params: { threadId: 'child-thread', turn: { id: 'child-turn', status: 'interrupted' } } });
      } else if (msg.params.threadId === thread.id) {
        if (fs.existsSync(path.join(cwd, 'starting-turn-sent'))) {
          fs.writeFileSync(path.join(cwd, 'root-turn-interrupted'), msg.params.turnId);
        }
        result();
        complete('interrupted');
      } else {
        send({ id: msg.id, error: { code: -32602, message: 'Wrong interrupt target' } });
      }
      break;
    default:
      if (msg.id === 'activity-approval') {
        const current = (method, params) => notify(method, { turnId: String(turn), ...params });
        const command = { type: 'commandExecution', command: 'printf test', cwd };
        current('item/commandExecution/outputDelta', { itemId: 'automatic', delta: 'Second line' });
        current('item/completed', { item: { ...command, id: 'automatic', status: 'failed', exitCode: 3, durationMs: 55, aggregatedOutput: 'Final output' } });
        current('item/commandExecution/outputDelta', { itemId: 'approved', delta: 'Approved output' });
        current('item/completed', { item: { ...command, id: 'approved', status: msg.result.decision === 'accept' ? 'completed' : 'declined', exitCode: 0 } });
        const patch = { type: 'fileChange', id: 'patch', status: 'inProgress', changes: [{ path: 'demo.md', diff: '-before\\n+after' }] };
        current('item/started', { item: patch });
        current('item/fileChange/patchUpdated', { itemId: patch.id, changes: [{ path: 'demo.md', diff: '-before\\n+new' }] });
        current('item/completed', { item: { ...patch, status: 'completed', changes: [
          { path: 'demo.md', diff: '-before\\n+final' },
          { path: 'added.txt', kind: { type: 'add' }, diff: 'new line  \\n' },
          { path: 'deleted.txt', kind: { type: 'delete' }, diff: '+old line\\n' },
        ] } });
        current('turn/diff/updated', { diff: '--- a/demo.md\\n+++ b/demo.md\\n-before\\n+final' });
        const mcp = { type: 'mcpToolCall', id: 'remote', server: 'tools', tool: 'lookup', arguments: { name: 'demo' }, status: 'inProgress' };
        current('item/started', { item: mcp });
        current('item/mcpToolCall/progress', { itemId: mcp.id, message: 'Looking up demo' });
        current('item/completed', { item: { ...mcp, status: 'completed', result: { content: [{ type: 'text', text: 'Found demo' }] } } });
        current('item/completed', { item: { type: 'webSearch', id: 'web', query: 'example' } });
        current('turn/plan/updated', { plan: [{ step: 'Run checks', status: 'completed' }] });
        current('item/completed', { item: { type: 'agentMessage', id: 'activity-reply', text: 'Final reply' } });
        complete('completed');
      } else if (msg.id === 'question-' + turn && msg.result?.answers) {
        // Report the values the mock engine received without logging the secret.
        const { scope, detail } = msg.result.answers;
        const text = !scope && !detail ? 'Skipped questions' :
          JSON.stringify({ scope: scope?.answers, detailMatches: detail?.answers?.[0] === 'typed answer' });
        notify('item/completed', { item: { type: 'agentMessage', id: 'answers-' + turn, text } });
        complete('completed');
      } else if (msg.result?.decision) {
        notify('item/completed', { item: { type: 'agentMessage', id: 'decision-' + turn, text: msg.result.decision } });
        complete('completed');
      }
  }
});
`;

test('Codex can list its conversations without opening a thread', async (t) => {
  const cwd = fs.realpathSync(tmpDataDir());
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const binary = path.join(cwd, 'codex-fixture');
  fs.writeFileSync(binary, '#!/bin/sh\nexec "' + process.execPath + '" "' + binary + '.mjs" "$@"\n', { mode: 0o700 });
  fs.writeFileSync(binary + '.mjs', fixture);
  const log = path.join(cwd, 'record-probe');
  fs.writeFileSync(log, '');

  const catalog = await probes.models({ binary, cwd });
  assert.equal(catalog.default_model, 'test-model');
  assert.deepEqual(catalog.models.map(({ value, reasoning_efforts }) =>
    [value, reasoning_efforts.map(({ value }) => value)]), [
    ['test-model', ['medium', 'high']], ['limited-model', []],
  ]);

  assert.deepEqual(await probes.threads({ binary, cwd }), [
    { id: 'thread-from-cli', cwd, name: 'CLI conversation', preview: 'Old prompt', updated_at: 1700000000000 },
    { id: 'other', cwd: '/', name: '', preview: 'Outside prompt', updated_at: 1700000001000 },
  ]);
  assert.deepEqual(fs.readFileSync(log, 'utf8').split('\n').filter((method) => method.startsWith('thread/')), [
    'thread/list', 'thread/list',
  ]);
});

test('Codex loads a thread of another folder only when that folder is gone', async (t) => {
  const dataDir = fs.realpathSync(tmpDataDir());
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 5 }));
  const elsewhere = path.join(dataDir, 'worktree');
  fs.mkdirSync(elsewhere);
  const binary = path.join(dataDir, 'codex-fixture');
  fs.writeFileSync(binary, `#!/bin/sh\nexec "${process.execPath}" "${binary}.mjs" "$@"\n`, { mode: 0o700 });
  fs.writeFileSync(binary + '.mjs', fixture
    .replace("id: 'thread-from-cli', cwd,", `id: 'thread-from-cli', cwd: ${JSON.stringify(elsewhere)},`)
    // Like Codex, which moves a thread to the folder in which it is resumed.
    .replace("case 'thread/resume':", "case 'thread/resume': thread.cwd = msg.params.cwd;"));
  const read = () => probes.thread({ binary, cwd: dataDir }, 'thread-from-cli');
  await assert.rejects(read(), /belongs to a different folder/);
  fs.rmdirSync(elsewhere);
  assert.deepEqual(await read(), { id: 'thread-from-cli', name: 'CLI conversation' });

  const dir = path.join(dataDir, 'sessions', 's1');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify({ engine_session_id: 'thread-from-cli' }));
  const sidecar = await startSidecar({ dataDir, cwd: dataDir, binary, engine: 'codex' });
  t.after(() => sidecar.stop());
  const client = await Client.connect(sidecar.sock);
  t.after(() => client.close());
  await client.hello();
  await client.subscribe();
  await client.waitFor((event) => event.type === 'engine_session' && event.engine_session_id === 'thread-from-cli');
  assert.ok(client.events.some((event) => event.type === 'user_message' && event.text === 'Old prompt'));
});

test('Codex lists and invokes readable project skills by folder and path', async (t) => {
  const dataDir = fs.realpathSync(tmpDataDir());
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const binary = path.join(dataDir, 'codex-fixture');
  fs.writeFileSync(binary, `#!/bin/sh\nexec "${process.execPath}" "${binary}.mjs" "$@"\n`, { mode: 0o700 });
  fs.writeFileSync(binary + '.mjs', fixture);
  const main = path.join(dataDir, 'main');
  const worktree = path.join(dataDir, 'worktree');
  const empty = path.join(dataDir, 'empty');
  fs.mkdirSync(empty);

  function skill(folder, root, name, description) {
    const dir = path.join(folder, root, 'skills', name);
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, 'SKILL.md');
    fs.writeFileSync(file, `---\nname: ${name}\ndescription: ${description}\n---\nTest instruction.\n`);
    return file;
  }
  const native = skill(main, '.agents', 'shared', 'Main native definition');
  skill(main, '.claude', 'shared', 'Lower priority definition');
  const claude = skill(main, '.claude', 'claude-only', 'Claude definition');
  const linked = skill(main, '.claude', 'linked', 'Linked definition');
  fs.symlinkSync(path.dirname(linked), path.join(main, '.agents/skills/linked'));
  fs.symlinkSync('missing-dir', path.join(main, '.agents/skills/broken'));
  skill(main, '.agents', 'disabled-skill', 'Disabled definition');

  const alternate = skill(worktree, '.claude', 'shared', 'Worktree definition');
  const external = skill(main, '.claude', 'outside', 'Outside definition');
  fs.symlinkSync(path.dirname(external), path.join(worktree, '.claude/skills/outside'));
  fs.mkdirSync(path.join(worktree, '.agents/skills'), { recursive: true });
  fs.symlinkSync(path.dirname(linked), path.join(worktree, '.agents/skills/linked'));

  let req = 0;
  async function withSession(cwd, sid, run) {
    const sidecar = await startSidecar({ dataDir, sid, cwd, binary, engine: 'codex' });
    let client;
    try {
      client = await Client.connect(sidecar.sock);
      await client.hello();
      await client.subscribe(0);
      await run(client, sidecar.sock);
    } catch (error) {
      throw new Error(`Codex session ${sid}: ${JSON.stringify(client?.events.slice(-8))}`, { cause: error });
    } finally {
      client?.close();
      await sidecar.stop();
    }
  }
  async function commands(client) {
    const id = ++req;
    client.send({ cmd: 'list_commands', req: id });
    const reply = await client.waitFor((e) => e.req === id);
    assert.equal(reply.type, 'commands', JSON.stringify(reply));
    assert.equal(new Set(reply.commands.map(({ name }) => name)).size, reply.commands.length);
    return Object.fromEntries(reply.commands.map(({ name, description }) => [name, description]));
  }
  async function prompt(client, text, images = []) {
    client.send({ cmd: 'prompt', text, images });
    const user = await client.waitFor((e) => e.type === 'user_message' && e.text === text);
    const reply = await client.waitFor((e) => e.type === 'assistant_message' && e.seq > user.seq);
    return reply.blocks[0].text;
  }
  async function invoke(client, text, file, name, images = []) {
    const params = JSON.parse(await prompt(client, text, images));
    assert.equal(params.input[0].text, text);
    assert.deepEqual(params.input.find((part) => part.type === 'skill'), { type: 'skill', name, path: file });
    assert.equal(params.approvalPolicy, 'on-request');
    assert.equal(params.sandboxPolicy.type, 'readOnly');
    return params.input;
  }
  await withSession(main, 'main', async (client, sock) => {
    const listed = await commands(client);
    assert.deepEqual(listed, {
      compact: 'Compact context', shared: 'Main native definition', 'claude-only': 'Claude definition', linked: 'Linked definition',
      outside: 'Outside definition',
    });
    // Before there is a session, the same skills are known.
    const before = (await probes.models({ binary, cwd: main })).commands;
    assert.deepEqual({ compact: 'Compact context', ...Object.fromEntries(before.map(({ name, description }) => [name, description])) }, listed);
    await invoke(client, '$shared from picker', native, 'shared');
    await invoke(client, '/linked by hand', linked, 'linked');
    const image = { media_type: 'image/png', data_b64: 'aW1hZ2U=' };
    const input = await invoke(client, '$claude-only with attachment', claude, 'claude-only', [image]);
    assert.deepEqual(input.find((part) => part.type === 'image'), { type: 'image', url: 'data:image/png;base64,aW1hZ2U=' });

    client.send({ cmd: 'prompt', text: '$claude-only approve' });
    const request = await client.waitFor((e) => e.type === 'permission_request');
    const reconnected = await Client.connect(sock);
    try {
      await reconnected.hello();
      await reconnected.subscribe(0);
      const pending = await reconnected.waitFor((e) => e.type === 'permission_request');
      assert.equal(pending.id, request.id);
      reconnected.send({ cmd: 'permission_response', id: pending.id, decision: 'deny' });
      await reconnected.waitFor((e) => e.type === 'assistant_message' && e.blocks[0].text === 'decline');
    } finally {
      reconnected.close();
    }

    client.send({ cmd: 'set_permission_mode', mode: 'custom' });
    await client.waitFor((e) => e.type === 'permission_mode_changed' && e.mode === 'custom');
    const params = JSON.parse(await prompt(client, '$claude-only after permission reset'));
    assert.deepEqual(params.input.at(-1), { type: 'skill', name: 'claude-only', path: claude });
    assert.equal(params.sandboxPolicy, undefined);

    fs.unlinkSync(claude);
    assert.match(await prompt(client, '$claude-only after removal'), /claude-only.*no longer available/i);
    assert.equal(await prompt(client, 'ordinary prompt after removal'), 'Final reply');
  });
  await withSession(worktree, 'tree', async (client) => {
    await invoke(client, '$shared in worktree', alternate, 'shared');
    assert.deepEqual(await commands(client), { compact: 'Compact context', shared: 'Worktree definition' });
    assert.match(await prompt(client, '$linked from the other folder'), /linked.*outside the folder/);
  });
  skill(worktree, '.claude', 'shared', 'Updated worktree definition');
  await withSession(worktree, 'tree', async (client) => {
    assert.deepEqual(await commands(client), { compact: 'Compact context', shared: 'Updated worktree definition' });
    await invoke(client, '$shared after resume', alternate, 'shared');
  });
  await withSession(empty, 'empty', async (client) => {
    assert.deepEqual(await commands(client), { compact: 'Compact context' });
    assert.equal(await prompt(client, 'ordinary prompt in empty folder'), 'Final reply');
  });
});

test('Codex reads and steers a child thread identified by the parent turn', async (t) => {
  const dataDir = tmpDataDir();
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 5 }));
  const binary = path.join(dataDir, 'codex-fixture');
  fs.writeFileSync(binary, `#!/bin/sh\nexec "${process.execPath}" "${binary}.mjs" "$@"\n`, { mode: 0o700 });
  fs.writeFileSync(binary + '.mjs', fixture);
  const start = () => startSidecar({ dataDir, cwd: dataDir, binary, engine: 'codex' });
  let sidecar = await start();
  t.after(() => sidecar.stop());
  const client = await Client.connect(sidecar.sock);
  t.after(() => client.close());
  await client.hello();
  await client.subscribe(0);
  client.send({ cmd: 'prompt', text: 'spawn for inspection' });
  const child = await client.waitFor((e) => e.type === 'activity_status' && e.agent_id === 'child-thread' && e.status === 'running');
  assert.equal(child.label, 'Reviewer');
  assert.equal(child.agent_model, 'test-model');
  assert.equal((await client.waitFor((e) => e.agent_prompt === 'Inspect the tests')).agent_tool_use_id, 'spawn-child');
  const failed = await client.waitFor((e) => e.activity_id === 'codex-agent:spawn-failed');
  assert.deepEqual([failed.status, failed.agent_tool_use_id, failed.detail], ['failed', 'spawn-failed', 'No slot is free']);
  assert.ok(!client.events.some((e) => e.agent_id === 'unrelated'));
  client.send({ req: 11, cmd: 'read_subagent_output', target: 'child-thread' });
  assert.equal((await client.waitFor((e) => e.req === 11)).text, 'Child progress');
  client.send({ req: 19, cmd: 'read_subagent_output', target: 'child-thread', rich: true });
  const rich = await client.waitFor((e) => e.req === 19);
  assert.deepEqual(rich.events.map(({ type }) => type), ['activity_text', 'assistant_message']);
  assert.deepEqual(rich.events[0].sections, ['Inspecting']);

  client.send({ req: 12, cmd: 'send_subagent_message', target: 'child-thread', message: 'Check the tests' });
  assert.equal((await client.waitFor((e) => e.req === 12)).type, 'ack');
  client.send({ req: 13, cmd: 'read_subagent_output', target: 'other' });
  assert.equal((await client.waitFor((e) => e.req === 13)).type, 'error');
  const root = { id: 'background-one', label: 'Run checks', item_id: 'background-item' };
  client.send({ req: 24, cmd: 'list_background_tasks' });
  assert.deepEqual((await client.waitFor((e) => e.req === 24)).tasks, [root, { id: 'child-shell', label: 'Child checks' }]);
  const notLoaded = path.join(dataDir, 'child-not-loaded');
  fs.writeFileSync(notLoaded, '');
  client.send({ req: 25, cmd: 'list_background_tasks' });
  assert.deepEqual((await client.waitFor((e) => e.req === 25)).tasks, [root]);
  fs.unlinkSync(notLoaded);
  client.send({ req: 15, cmd: 'stop_task', target: 'unrelated' });
  assert.equal((await client.waitFor((e) => e.req === 15)).type, 'error');
  const childTurn = await client.waitFor((e) => e.agent_id === 'child-thread' && e.agent_turn_id === 'child-turn');
  const replacement = path.join(dataDir, 'child-turn-replaced');
  fs.writeFileSync(replacement, '');
  client.send({ req: 22, cmd: 'stop_task', target: 'child-thread', expected_turn_id: childTurn.agent_turn_id });
  assert.equal((await client.waitFor((e) => e.req === 22)).code, 'task_changed');
  assert.equal(fs.existsSync(path.join(dataDir, 'child-shell-stopped')), false);
  fs.unlinkSync(replacement);
  client.send({ req: 16, cmd: 'stop_task', target: 'child-thread', expected_turn_id: childTurn.agent_turn_id });
  assert.equal((await client.waitFor((e) => e.req === 16)).type, 'ack');
  await client.waitFor((e) => e.agent_id === 'child-thread' && e.status === 'stopped');
  assert.equal(fs.existsSync(path.join(dataDir, 'child-shell-stopped')), true);
  client.send({ req: 20, cmd: 'interrupt' });
  await client.waitFor((e) => e.type === 'turn_end' && e.interrupted);
  client.send({ req: 17, cmd: 'list_background_tasks' });
  assert.deepEqual((await client.waitFor((e) => e.req === 17)).tasks, [{ id: 'background-one', label: 'Run checks', item_id: 'background-item' }]);
  await client.waitFor((e) => e.type === 'shell_update' && e.tool_use_id === 'background-item' && e.output_delta === 'Late output');
  const survivor = path.join(dataDir, 'background-still-running');
  fs.writeFileSync(survivor, '');
  client.send({ req: 21, cmd: 'stop_task', target: 'background-one', background: true });
  assert.equal((await client.waitFor((e) => e.req === 21)).type, 'error');
  fs.unlinkSync(survivor);
  client.send({ req: 18, cmd: 'stop_task', target: 'background-one', background: true });
  assert.equal((await client.waitFor((e) => e.req === 18)).type, 'ack');


  await sidecar.stop();
  sidecar = await start();
  const reconnected = await Client.connect(sidecar.sock);
  t.after(() => reconnected.close());
  await reconnected.hello();
  await reconnected.subscribe(0);
  await reconnected.waitFor((e) => e.type === 'engine_session' && e.seq > child.seq);
  reconnected.send({ req: 14, cmd: 'read_subagent_output', target: 'child-thread' });
  assert.equal((await reconnected.waitFor((e) => e.req === 14)).text, 'Child progress');
});

test('Codex session shutdown drains background terminals before closing the connection', async (t) => {
  const dataDir = tmpDataDir();
  const binary = path.join(dataDir, 'codex-fixture');
  fs.writeFileSync(binary, '#!/bin/sh\nexec "' + process.execPath + '" "' + binary + '.mjs" "$@"\n', { mode: 0o700 });
  fs.writeFileSync(binary + '.mjs', fixture);
  fs.writeFileSync(path.join(dataDir, 'late-shell-during-drain'), '');
  const sidecar = await startSidecar({ dataDir, cwd: dataDir, binary, engine: 'codex' });
  const client = await Client.connect(sidecar.sock);
  t.after(async () => {
    client.close();
    await sidecar.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });
  await client.hello();
  client.send({ cmd: 'prompt', text: 'start during shutdown' });
  const starting = path.join(dataDir, 'starting-turn-sent');
  for (let i = 0; !fs.existsSync(starting) && i < 100; i++) await delay(20);
  assert.ok(fs.existsSync(starting));
  client.send({ req: 1, cmd: 'shutdown', drain: true });
  assert.equal((await client.waitFor((e) => e.req === 1)).type, 'ack');
  assert.equal(fs.readFileSync(path.join(dataDir, 'root-turn-interrupted'), 'utf8'), fs.readFileSync(starting, 'utf8'));
  assert.equal(fs.existsSync(path.join(dataDir, 'root-shell-stopped')), true);
  assert.equal(fs.existsSync(path.join(dataDir, 'late-shell-stopped')), true);
});

test('A Codex session can be closed while it reconnects', async (t) => {
  const dataDir = fs.realpathSync(tmpDataDir());
  const binary = path.join(dataDir, 'codex-fixture');
  fs.writeFileSync(binary, '#!/bin/sh\nexec "' + process.execPath + '" "' + binary + '.mjs" "$@"\n', { mode: 0o700 });
  fs.writeFileSync(binary + '.mjs', fixture);
  const sidecar = await startSidecar({ dataDir, cwd: dataDir, binary, engine: 'codex' });
  const client = await Client.connect(sidecar.sock);
  t.after(async () => {
    client.close();
    await sidecar.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });
  const exit = once(sidecar.child, 'exit');
  await client.hello();
  await client.subscribe();
  client.send({ cmd: 'prompt_with_reasoning', text: 'hello', submission_id: randomUUID(), reasoning_effort: 'high' });
  await client.waitFor((e) => e.type === 'turn_end');
  fs.writeFileSync(path.join(dataDir, 'hold-resume'), '');
  client.send({ cmd: 'prompt_with_reasoning', text: 'hello', submission_id: randomUUID(), reasoning_effort: null });
  const held = path.join(dataDir, 'resume-held');
  for (let i = 0; !fs.existsSync(held) && i < 100; i++) await delay(20);
  assert.ok(fs.existsSync(held));
  client.send({ req: 1, cmd: 'shutdown', drain: true });
  assert.equal((await client.waitFor((e) => e.req === 1)).type, 'ack');
  assert.deepEqual(await exit, [0, null]);
});

test('Codex questions that do not wait for an answer reach the app with their options', async (t) => {
  const dataDir = tmpDataDir();
  const binary = path.join(dataDir, 'codex-fixture');
  fs.writeFileSync(binary, `#!/bin/sh\nexec "${process.execPath}" "${binary}.mjs" "$@"\n`, { mode: 0o700 });
  fs.writeFileSync(binary + '.mjs', fixture.replace("{ type: 'agentMessage', id: 'old-reply', text: 'Old reply' }",
    "{ type: 'agentMessage', id: 'old-reply', text: 'Old question', delivery: 'async', questions: [{ title: 'Old question', options: null }] }"));
  const dir = path.join(dataDir, 'sessions', 's1');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify({ engine_session_id: 'thread-from-cli' }));
  const sidecar = await startSidecar({ dataDir, binary, engine: 'codex' });
  t.after(async () => {
    await sidecar.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });
  const client = await Client.connect(sidecar.sock);
  t.after(() => client.close());
  await client.hello();
  await client.subscribe();
  const message = (id) => client.waitFor((e) => e.type === 'assistant_message' && e.message_id === id);
  const question = (id, text, ...labels) => ({
    id, question: text, options: labels.map((label) => ({ label, description: '' })), multiSelect: false, isSecret: false,
  });
  assert.deepEqual((await message('old-reply')).questions, [question('0', 'Old question')]);

  client.send({ cmd: 'prompt', text: 'ask without waiting' });
  const asked = await message('asked');
  assert.deepEqual(asked.questions, [question('0', 'Which port?', '3000', '4000'), question('1', 'Any host?')]);
  await client.waitFor((e) => e.type === 'turn_end' && e.seq > asked.seq);
  assert.ok(!client.events.some((e) => e.type === 'permission_request' || e.state === 'blocked'));
  assert.ok(!('questions' in client.events.find((e) => e.type === 'assistant_message' && e.blocks[0].text === 'Going on')));
  // The question of the live turn is reported, the one that was read back is not.
  assert.deepEqual(client.events.filter((e) => e.kind === 'question').map(({ seq, state }) => [seq > asked.seq, state]), [[true, 'working']]);
});

test('A late Codex shutdown still closes the sidecar after reporting a timeout', { timeout: 12000 }, async (t) => {
  const dataDir = tmpDataDir();
  const binary = path.join(dataDir, 'codex-fixture');
  fs.writeFileSync(binary, '#!/bin/sh\nexec "' + process.execPath + '" "' + binary + '.mjs" "$@"\n', { mode: 0o700 });
  fs.writeFileSync(binary + '.mjs', fixture);
  fs.writeFileSync(path.join(dataDir, 'slow-shutdown-init'), '');
  const sidecar = await startSidecar({ dataDir, cwd: dataDir, binary, engine: 'codex' });
  const client = await Client.connect(sidecar.sock);
  t.after(async () => {
    client.close();
    await sidecar.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });
  const exit = once(sidecar.child, 'exit');
  await client.hello();
  client.send({ req: 1, cmd: 'shutdown', drain: true });
  assert.equal((await client.waitFor((e) => e.req === 1, 6000)).code, 'shutdown_unconfirmed');
  assert.deepEqual(await exit, [0, null]);
});

test('Codex history, live turns, approval reconnect and interrupt use the existing sidecar socket', async (t) => {
  const dataDir = tmpDataDir();
  const binary = path.join(dataDir, 'codex-fixture');
  fs.writeFileSync(binary, `#!/bin/sh\nexec "${process.execPath}" "${binary}.mjs" "$@"\n`, { mode: 0o700 });
  fs.writeFileSync(binary + '.mjs', fixture);
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const usage = await probes.usage({ binary, cwd: os.tmpdir() });
  assert.deepEqual(usage.limits, {
    five_hour: { pct: 41, resets_at: new Date(1900000000 * 1000).toISOString() },
    seven_day: { pct: 6, resets_at: null },
  });
  const dir = path.join(dataDir, 'sessions', 's1');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify({ engine_session_id: 'thread-from-cli' }));
  const start = () => startSidecar({ dataDir, binary, engine: 'codex' });
  const first = await start();
  let client;
  async function attach(from = 0) {
    const socket = await Client.connect(first.sock);
    await socket.hello();
    await socket.subscribe(from);
    return socket;
  }
  try {
    client = await attach();
    await client.waitFor((e) => e.type === 'engine_session' && e.engine_session_id === 'thread-from-cli');
    assert.equal(client.events.filter((e) => e.type === 'user_message' && e.text === 'Old prompt').length, 1);
    assert.ok(client.events.some((e) => e.type === 'activity_text' && e.activity_id === 'old-reasoning' && e.sections[0] === 'Earlier reasoning'));
    assert.ok(client.events.some((e) => e.type === 'shell_update' && e.tool_use_id === 'old-command' && e.exit_code === 0));

    client.send({ cmd: 'prompt', text: 'approve command' });
    await client.waitFor((e) => e.type === 'delta' && e.text === 'Streaming reply');
    const request = await client.waitFor((e) => e.type === 'permission_request');
    assert.equal(request.input.command, 'printf test');
    assert.equal(request.reason, 'Needs the network');
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf8')).session_title, 'CLI conversation');
    client.close();

    client = await attach();
    assert.equal((await client.waitFor((e) => e.type === 'permission_request')).id, request.id);
    client.send({ cmd: 'permission_response', id: request.id, decision: 'deny' });
    // The assistant message can arrive before Codex releases the current turn.
    const declined = await client.waitFor((e) => e.type === 'assistant_message' && e.blocks[0].text === 'decline');
    await client.waitFor((e) => e.type === 'turn_end' && e.seq > declined.seq);

    client.send({ cmd: 'prompt', text: 'approve edit' });
    const edit = await client.waitFor((e) => e.type === 'permission_request' && e.tool === 'Edit');
    assert.match(edit.input.unified_diff, /-before\n\+after/);
    client.send({ cmd: 'permission_response', id: edit.id, decision: 'allow' });
    const accepted = await client.waitFor((e) => e.type === 'assistant_message' && e.blocks[0].text === 'accept');
    await client.waitFor((e) => e.type === 'turn_end' && e.seq > accepted.seq);

    client.send({ cmd: 'prompt', text: 'interrupt' });
    await client.waitFor((e) => e.type === 'delta' && e.message_id === 'item-3');
    await client.waitFor((e) => e.type === 'shell_update' && e.tool_use_id === 'interrupted' && e.output_delta);
    client.send({ cmd: 'interrupt' });
    await client.waitFor((e) => e.type === 'turn_end' && e.interrupted);
    assert.ok(client.events.some((e) => e.type === 'shell_update' && e.tool_use_id === 'interrupted' && e.status === 'interrupted'));

    client.send({ cmd: 'prompt', text: 'ask questions' });
    const question = await client.waitFor((e) => e.type === 'permission_request' && e.tool === 'UserQuestion');
    assert.equal(question.input.questions[0].header, 'Scope');
    assert.equal(question.input.questions[1].isSecret, true);
    assert.equal((await client.waitFor((e) => e.type === 'status' && e.seq > question.seq)).kind, 'question');
    client.close();
    client = await attach();
    const replay = await client.waitFor((e) => e.type === 'permission_request' && e.id === question.id);
    assert.deepEqual(replay.input, question.input);
    client.send({ cmd: 'permission_response', id: question.id, decision: 'allow', updated_input: { answers: { scope: ['Small'] } } });
    await client.waitFor((e) => e.type === 'error' && e.code === 'invalid_answers');
    client.send({
      cmd: 'permission_response', id: question.id, decision: 'allow',
      updated_input: { answers: { scope: ['Small'], detail: ['typed answer'] } },
    });
    const answer = await client.waitFor((e) => e.type === 'assistant_message' && e.message_id === 'answers-4');
    await client.waitFor((e) => e.type === 'turn_end' && e.seq > answer.seq);
    assert.deepEqual(JSON.parse(answer.blocks[0].text), { scope: ['Small'], detailMatches: true });
    const ended = (id) => client.events.find((e) => e.type === 'permission_resolved' && e.id === id);
    assert.deepEqual(ended(question.id).questions, [{ question: 'Which scope?', answers: ['Small'] }, { question: 'Any detail?' }]);
    assert.equal(ended(question.id).tool_use_id, question.tool_use_id);
    assert.equal(fs.readFileSync(path.join(dir, 'events.ndjson'), 'utf8').includes('typed answer'), false);

    client.send({ cmd: 'prompt', text: 'ask questions' });
    const skipped = await client.waitFor((e) => e.type === 'permission_request' && e.tool === 'UserQuestion' && e.id !== question.id);
    client.send({ cmd: 'permission_response', id: skipped.id, decision: 'deny' });
    const skippedReply = await client.waitFor((e) => e.type === 'assistant_message' && e.blocks[0].text === 'Skipped questions');
    await client.waitFor((e) => e.type === 'turn_end' && e.seq > skippedReply.seq);
    const unanswered = [{ question: 'Which scope?' }, { question: 'Any detail?' }];
    assert.equal(ended(skipped.id).decision, 'deny');
    assert.deepEqual(ended(skipped.id).questions, unanswered);

    client.send({ cmd: 'prompt', text: 'ask questions' });
    const stopped = await client.waitFor((e) => e.type === 'permission_request' && e.tool === 'UserQuestion' &&
      e.id !== question.id && e.id !== skipped.id);
    client.send({ cmd: 'interrupt' });
    await client.waitFor((e) => e.type === 'permission_resolved' && e.id === stopped.id && e.decision === 'cancelled');
    await client.waitFor((e) => e.type === 'turn_end' && e.seq > stopped.seq && e.interrupted);
    assert.deepEqual(ended(stopped.id).questions, unanswered);

    let previousServerPid;
    for (const [mode, expectedPolicy, expectedReviewer, expectedSandbox] of [
      ['auto', 'on-request', 'user', 'workspaceWrite'],
      ['accept_edits', 'on-request', 'auto_review', 'workspaceWrite'],
      ['bypass', 'never', 'user', 'dangerFullAccess'],
      ['custom', undefined, undefined, undefined],
    ]) {
      client.send({ cmd: 'set_permission_mode', mode });
      const changed = await client.waitFor((e) => e.type === 'permission_mode_changed' && e.mode === mode);
      client.send({ cmd: 'prompt', text: 'show permissions' });
      const reply = await client.waitFor((e) => e.type === 'assistant_message' && e.seq > changed.seq);
      await client.waitFor((e) => e.type === 'turn_end' && e.seq > reply.seq);
      const params = JSON.parse(reply.blocks[0].text);
      assert.equal(params.approvalPolicy, expectedPolicy);
      assert.equal(params.approvalsReviewer, expectedReviewer);
      assert.equal(params.sandboxPolicy?.type, expectedSandbox);
      if (mode === 'custom') assert.notEqual(params.serverPid, previousServerPid);
      previousServerPid = params.serverPid;
    }

    client.send({ cmd: 'prompt', text: 'measure usage' });
    const snapshot = await client.waitFor((e) => e.type === 'usage_snapshot' && e.context_pct === 80);
    assert.deepEqual(snapshot.context_tokens, { used: 800, max: 1000 });
    const measured = await client.waitFor((e) => e.type === 'turn_end' && e.seq > snapshot.seq);
    assert.deepEqual(client.events.filter((e) => e.type === 'turn_usage').map((e) => [e.seq, e.output_tokens]), [
      [null, 30], [null, 130],
    ]);
    assert.deepEqual(measured.usage, {
      input_tokens: 1150, cache_read_input_tokens: 800, output_tokens: 130,
    });
    assert.equal(measured.duration_ms, 133000);
    assert.equal(measured.completed_at, 1700000123000);

    client.send({ cmd: 'prompt', text: '/compact' });
    const compacted = await client.waitFor((e) => e.type === 'usage_snapshot' && e.seq > measured.seq
      && e.context_pct === null && e.limits === null);
    assert.equal(compacted.context_tokens, null);
    const compactTurn = await client.waitFor((e) => e.type === 'turn_end' && e.seq > compacted.seq && !e.is_error);
    assert.ok(Number.isInteger(compactTurn.duration_ms) && compactTurn.duration_ms >= 0);

    client.close();
    client = await attach();
    assert.equal(client.events.some((e) => e.type === 'turn_usage'), false);
    client.send({ cmd: 'prompt', text: 'hold usage' });
    await client.waitFor((e) => e.type === 'turn_usage' && e.output_tokens === 130);
    client.close();
    client = await attach();
    assert.deepEqual(client.events.filter((e) => e.type === 'turn_usage').map((e) => [e.seq, e.output_tokens]), [[null, 130]]);
  } finally {
    client?.close();
    await first.stop();
  }

  const reopened = await start();
  try {
    client = await attach();
    await client.waitFor((e) => e.type === 'engine_session' && e.seq > 10);
    assert.equal(client.events.filter((e) => e.type === 'user_message' && e.text === 'Old prompt').length, 1);
  } finally {
    client?.close();
    await reopened.stop();
  }
});

test('Codex saves a generated title without adding its turn to the conversation', async (t) => {
  const dataDir = tmpDataDir();
  const binary = path.join(dataDir, 'codex-fixture');
  fs.writeFileSync(binary, `#!/bin/sh\nexec "${process.execPath}" "${binary}.mjs" "$@"\n`, { mode: 0o700 });
  const prompt = 'Giúp mình kiểm tra vì sao lịch hiện sai ngày lúc nửa đêm';
  fs.writeFileSync(binary + '.mjs', fixture.replace("name: 'CLI conversation', preview: 'Old prompt'", `name: null, preview: '${prompt}'`));
  const sidecar = await startSidecar({ dataDir, binary, engine: 'codex' });
  const client = await Client.connect(sidecar.sock);
  t.after(async () => {
    client.close();
    await sidecar.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });
  await client.hello();
  await client.subscribe(0);
  client.send({ cmd: 'prompt', text: prompt });
  await client.waitFor((e) => e.type === 'turn_end');
  const metaPath = path.join(dataDir, 'sessions', 's1', 'meta.json');
  const readTitle = () => JSON.parse(fs.readFileSync(metaPath, 'utf8')).session_title;
  for (let attempt = 0; attempt < 50 && !readTitle(); attempt++) await delay(20);
  assert.equal(readTitle(), 'Sửa lỗi ngày lúc nửa đêm');
  assert.equal(client.events.filter((event) => event.type === 'assistant_message').length, 1);
  assert.equal(client.events.filter((event) => event.type === 'turn_end').length, 1);
  assert.equal(client.events.some((event) => event.message_id === 'title-reply'), false);
});

test('Codex gets the instructions of Herdsman behind those of the user on every connection of a thread', async (t) => {
  const dataDir = fs.realpathSync(tmpDataDir());
  const binary = path.join(dataDir, 'codex-fixture');
  fs.writeFileSync(binary, `#!/bin/sh\nexec "${process.execPath}" "${binary}.mjs" "$@"\n`, { mode: 0o700 });
  // Without a name the thread gets a generated title.
  fs.writeFileSync(binary + '.mjs', fixture.replace("name: 'CLI conversation'", 'name: null'));
  const log = path.join(dataDir, 'record-requests');
  const requests = () => fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map(JSON.parse);
  let sidecar;
  let client;
  const stop = async () => {
    client?.close();
    await sidecar?.stop();
  };
  t.after(async () => {
    await stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });
  async function start(sid, options) {
    await stop();
    fs.writeFileSync(log, '');
    sidecar = await startSidecar({ dataDir, sid, cwd: dataDir, binary, engine: 'codex', ...options });
    client = await Client.connect(sidecar.sock);
    await client.hello();
    await client.subscribe();
  }
  const ready = () => client.waitFor((event) => event.type === 'engine_session');
  const threads = () => requests().filter(({ method }) => ['thread/start', 'thread/resume'].includes(method))
    .map(({ method, params }) => [params.ephemeral ? 'title' : method, params.developerInstructions]);
  const notes = () => requests().filter(({ method }) => method === 'turn/start').map(({ params }) => params.additionalContext);
  const note = { herdsman: { kind: 'application', value: CODEX_WORKER_NOTE } };
  const meta = (sid) => JSON.parse(fs.readFileSync(path.join(dataDir, 'sessions', sid, 'meta.json'), 'utf8'));
  async function submit(effort) {
    const id = randomUUID();
    client.send({ cmd: 'prompt_with_reasoning', text: 'hello', submission_id: id, reasoning_effort: effort });
    const user = await client.waitFor((event) => event.type === 'user_message' && event.submission_id === id);
    await client.waitFor((event) => event.type === 'turn_end' && event.seq > user.seq);
  }

  fs.writeFileSync(path.join(dataDir, 'own-instructions'), 'Answer in rhymes.');
  const both = `Answer in rhymes.\n\n${CONDUCTOR_PROMPT}\n\n${SHOW_PROMPT}`;
  const conductor = { conductor: true };
  await start('s1', conductor);
  await submit('high');
  for (let attempt = 0; attempt < 50 && !meta('s1').session_title; attempt++) await delay(20);
  // Going back to the default effort reconnects.
  await submit(null);
  assert.deepEqual(threads(), [['thread/start', both], ['title', undefined], ['thread/resume', both]]);
  assert.deepEqual(notes(), [note, undefined, note]);
  await start('s1', conductor);
  await submit('high');
  assert.deepEqual(threads(), [['thread/resume', both]]);

  await start('worker', { herdsmanMcp: true });
  await submit('high');
  assert.deepEqual(threads().filter(([method]) => method !== 'title'), [['thread/start', `Answer in rhymes.\n\n${SHOW_PROMPT}`]]);
  assert.ok(notes().every((context) => context === undefined));

  await start('plain');
  await submit('high');
  assert.deepEqual(threads().filter(([method]) => method !== 'title'), [['thread/start', undefined]]);
  assert.ok(notes().every((context) => context === undefined));
  assert.ok(!requests().some(({ method }) => method === 'config/read'));

  fs.unlinkSync(path.join(dataDir, 'own-instructions'));
  await start('no-own-text', conductor);
  await ready();
  assert.deepEqual(threads(), [['thread/start', `${CONDUCTOR_PROMPT}\n\n${SHOW_PROMPT}`]]);

  fs.writeFileSync(path.join(dataDir, 'config-error'), '');
  await start('config-error', conductor);
  await submit('high');
  assert.deepEqual(threads().filter(([method]) => method !== 'title'), [['thread/start', undefined]]);
  assert.ok(notes().every((context) => context === undefined));

  // A connection lost before thread/start must not leave the session waiting for a thread ID.
  fs.writeFileSync(path.join(dataDir, 'config-crash'), '');
  await start('config-crash', conductor);
  await client.waitFor((event) => event.type === 'assistant_message' && event.blocks[0].text.startsWith('Codex disconnected.'));
  assert.ok(!meta('config-crash').assigning_engine_id);
});

test('Codex streams and replays transcript activity before and after reconnecting', async (t) => {
  const dataDir = tmpDataDir();
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 5 }));
  const binary = path.join(dataDir, 'codex-fixture');
  fs.writeFileSync(binary, `#!/bin/sh\nexec "${process.execPath}" "${binary}.mjs" "$@"\n`, { mode: 0o700 });
  fs.writeFileSync(binary + '.mjs', fixture.replace("name: 'CLI conversation', preview: 'Old prompt'", "name: null, preview: '  Show   activity  '"));
  const sidecar = await startSidecar({ dataDir, binary, engine: 'codex' });
  t.after(() => sidecar.stop());
  async function connect() {
    const client = await Client.connect(sidecar.sock);
    t.after(() => client.close());
    await client.hello();
    await client.subscribe(0);
    return client;
  }
  const first = await connect();
  first.send({ cmd: 'prompt', text: 'show activity' });
  const permission = await first.waitFor((e) => e.type === 'permission_request');
  assert.equal(permission.input.command, 'printf test');
  assert.equal(permission.tool_use_id, 'approved');
  assert.equal(first.events.some((e) => e.type === 'turn_end'), false);
  assert.ok(first.events.some((e) => e.type === 'shell_update' && e.tool_use_id === 'automatic' && e.output_delta === 'First line\n'));
  first.close();
  await first.closed;

  const second = await connect();
  assert.ok(second.events.some((e) => e.type === 'permission_request' && e.id === permission.id));
  assert.equal(second.events.filter((e) => e.type === 'tool_use' && e.tool === 'Bash').length, 2);
  second.send({ cmd: 'permission_response', id: permission.id, decision: 'allow' });
  await second.waitFor((e) => e.type === 'turn_end');
  const metaPath = path.join(dataDir, 'sessions', 's1', 'meta.json');
  const readTitle = () => JSON.parse(fs.readFileSync(metaPath, 'utf8')).session_title;
  for (let attempt = 0; attempt < 50 && !readTitle(); attempt++) await delay(20);
  assert.equal(readTitle(), 'Show activity');
  const replay = await connect();
  const activity = (client) => client.events.filter((e) =>
    ['activity_text', 'tool_use', 'shell_update', 'tool_update', 'tool_result'].includes(e.type));
  assert.deepEqual(activity(replay), activity(second));
  assert.deepEqual(replay.events.filter((e) => e.tool_use_id === 'test-hook').map((e) => e.tool ?? e.content),
    ['Hook', 'Hook warning']);
  assert.equal(JSON.stringify(activity(replay)).includes('Private reasoning'), false);
  assert.equal(JSON.stringify(activity(replay)).includes('Foreign turn'), false);
  const updates = (type, id) => replay.events.filter((e) => e.type === type && e.tool_use_id === id);
  const thinking = replay.events.filter((e) => e.type === 'activity_text' && e.activity_id === 'think');
  assert.deepEqual(thinking.map((e) => e.delta ?? e.sections), ['Review', 'Check output', ['Review files', 'Check output']]);
  assert.equal(replay.events.findLast((e) => e.activity_id === 'proposal').sections[0], 'Final proposed plan');
  assert.equal(replay.events.findLast((e) => e.activity === 'checklist').steps[0].status, 'completed');
  assert.deepEqual(updates('shell_update', 'automatic').map((e) => e.output_delta ?? e.status),
    ['running', 'First line\n', 'Second line', 'failed']);
  assert.equal(updates('shell_update', 'automatic').at(-1).exit_code, 3);
  assert.equal(updates('tool_result', 'automatic')[0].content, 'Final output');
  assert.equal(updates('shell_update', 'approved').at(-1).status, 'success');
  assert.match(updates('tool_update', 'patch')[0].input.unified_diff, /\+new/);
  const finalPatch = updates('tool_result', 'patch')[0].input.unified_diff;
  assert.match(finalPatch, /\+final/);
  assert.ok(finalPatch.includes('--- /dev/null\n+++ b/added.txt\n+new line  \n'));
  assert.ok(finalPatch.includes('--- a/deleted.txt\n+++ /dev/null\n-+old line\n'));
  assert.equal(updates('tool_use', 'diff:1')[0].tool, 'Turn diff');
  assert.equal(updates('tool_result', 'diff:1')[0].is_error, false);
  assert.equal(updates('tool_update', 'remote')[0].progress, 'Looking up demo');
  assert.match(updates('tool_result', 'remote')[0].content, /Found demo/);
  assert.equal(updates('tool_use', 'web')[0].input.query, 'example');
});

test('Codex replaces an unused thread only when its metadata was not recovered', async (t) => {
  const dataDir = tmpDataDir();
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const binary = path.join(dataDir, 'codex-fixture');
  fs.writeFileSync(binary, `#!/bin/sh\nexec "${process.execPath}" "${binary}.mjs" "$@"\n`, { mode: 0o700 });
  fs.writeFileSync(binary + '.mjs', fixture);
  const dir = path.join(dataDir, 'sessions', 's1');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify({ engine_session_id: 'unused-thread' }));
  const events = [
    { seq: 1, type: 'session_started', resumed: false },
    { seq: 2, type: 'codex_history_imported' },
  ];
  fs.writeFileSync(path.join(dir, 'events.ndjson'), events.map((event) => JSON.stringify(event)).join('\n') + '\n');
  const sidecar = await startSidecar({ dataDir, binary, engine: 'codex' });
  let client;
  try {
    client = await Client.connect(sidecar.sock);
    await client.hello();
    await client.subscribe(0);
    await client.waitFor((event) => event.type === 'engine_session' && event.engine_session_id === 'thread-from-cli');
  } finally {
    client?.close();
    await sidecar.stop();
  }

  fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify({
    engine_session_id: 'unused-thread', recovered_identity: true,
  }));
  fs.writeFileSync(path.join(dir, 'events.ndjson'), events.map((event) => JSON.stringify(event)).join('\n') + '\n');
  const recovered = await startSidecar({ dataDir, binary, engine: 'codex' });
  try {
    client = await Client.connect(recovered.sock);
    await client.hello();
    await client.subscribe(0);
    await client.waitFor((event) => event.type === 'turn_end' && event.is_error);
    const snapshot = JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf8'));
    assert.equal(snapshot.engine_session_id, 'unused-thread');
    assert.ok(!client.events.some((event) => event.type === 'engine_session'));
  } finally {
    client?.close();
    await recovered.stop();
  }
});

test('an idle Codex prompt survives a process crash between turn/start and its reply', { timeout: 15000 }, async (t) => {
  const dataDir = fs.realpathSync(tmpDataDir());
  const binary = path.join(dataDir, 'codex-fixture');
  fs.writeFileSync(binary, `#!/bin/sh\nexec "${process.execPath}" "${binary}.mjs" "$@"\n`, { mode: 0o700 });
  fs.writeFileSync(binary + '.mjs', fixture);
  const options = { dataDir, cwd: dataDir, binary, engine: 'codex', env: { ...process.env, CODEX_HOME: dataDir } };
  const gate = path.join(dataDir, 'hold-turn-reply');
  const received = path.join(dataDir, 'received-turn');
  fs.writeFileSync(gate, '');
  let sidecar = await startSidecar(options);
  let client;
  t.after(async () => {
    client?.close();
    await sidecar.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });
  client = await Client.connect(sidecar.sock);
  await client.hello();
  await client.subscribe();
  const id = randomUUID();
  const prompt = { cmd: 'queue_prompt', id, text: 'handoff recovery' };
  client.send(prompt);
  await client.waitFor((event) => event.type === 'prompt_queue' && event.entries[0]?.state === 'dispatching');
  for (let i = 0; i < 100 && !fs.existsSync(received); i++) await delay(20);
  assert.equal(fs.readFileSync(received, 'utf8'), id);
  client.close();
  await sidecar.stop();
  fs.unlinkSync(gate);

  sidecar = await startSidecar(options);
  client = await Client.connect(sidecar.sock);
  await client.hello();
  await client.subscribe();
  const restored = await client.waitFor((event) => event.type === 'prompt_queue' && event.entries[0]?.state === 'uncertain');
  assert.equal(restored.entries[0].id, id);
  client.send({ ...prompt, req: 'duplicate' });
  assert.equal((await client.waitFor((event) => event.req === 'duplicate')).type, 'ack');
  assert.ok(!client.events.some((event) => event.type === 'user_message' && event.submission_id === id));
  client.send({ cmd: 'retry_queued_prompt', id });
  const next = await client.waitFor((event) => event.type === 'user_message' && event.text === prompt.text);
  assert.notEqual(next.submission_id, id);
});

test('Codex applies the selected effort, resets to the defaults of the folder, and rejects before logging a draft', async (t) => {
  const dataDir = fs.realpathSync(tmpDataDir());
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 5 }));
  const binary = path.join(dataDir, 'codex-fixture');
  fs.writeFileSync(binary, `#!/bin/sh\nexec "${process.execPath}" "${binary}.mjs" "$@"\n`, { mode: 0o700 });
  fs.writeFileSync(binary + '.mjs', fixture);
  fs.writeFileSync(path.join(dataDir, 'models_cache.json'), JSON.stringify({
    models: [{ slug: 'limited-model', context_window: 2000 }],
  }));
  const sidecar = await startSidecar({
    dataDir, sid: 'reasoning', binary, engine: 'codex', env: { ...process.env, CODEX_HOME: dataDir },
  });
  t.after(() => sidecar.stop());
  const client = await Client.connect(sidecar.sock);
  t.after(() => client.close());
  await client.hello();
  await client.subscribe(0);
  await client.waitFor((e) => e.type === 'engine_session');

  let req = 0;
  async function command(cmd, args = {}) {
    const id = ++req;
    client.send({ cmd, ...args, req: id });
    return client.waitFor((e) => e.req === id);
  }
  const models = await command('list_models');
  assert.equal(models.default_model, 'test-model');
  assert.equal(models.default_reasoning_effort, 'medium');
  fs.writeFileSync(path.join(dataDir, 'reasoning-config'), '');
  assert.equal((await command('list_models')).default_reasoning_effort, 'high');
  assert.deepEqual(models.models.map((row) => row.context_window), [1000, 2000]);
  assert.deepEqual(models.models.map((row) => row.reasoning_efforts.map((option) => option.value)), [['medium', 'high'], []]);
  assert.equal((await command('check_reasoning', { effort: 'high', model: 'test-model' })).type, 'ack');
  assert.equal((await command('check_reasoning', { effort: 'high' })).type, 'ack');
  assert.equal((await command('check_reasoning', { effort: 'unsupported' })).type, 'error');

  async function submit(effort, text, images = []) {
    const id = `00000000-0000-4000-8000-${String(req).padStart(12, '0')}`;
    assert.equal((await command('prompt_with_reasoning', {
      text, images, submission_id: id, reasoning_effort: effort,
    })).type, 'ack');
    return client.waitFor((e) => e.submission_id === id);
  }

  const image = { media_type: 'image/png', data_b64: 'YWJj' };
  const rejected = await submit('high', 'reject effort', [image]);
  assert.equal(rejected.status, 'rejected');
  assert.equal(client.events.some((e) => e.type === 'user_message' && e.text === 'reject effort'), false);
  assert.deepEqual(fs.readdirSync(path.join(dataDir, 'sessions/reasoning/images')), []);

  async function sent(effort) {
    const user = await submit(effort, 'show permissions');
    assert.equal(user.type, 'user_message');
    const reply = await client.waitFor((e) => e.type === 'assistant_message' && e.seq > user.seq);
    await client.waitFor((e) => e.type === 'turn_end' && e.seq > reply.seq);
    return JSON.parse(reply.blocks[0].text);
  }

  const first = await sent(null);
  const high = await sent('high');
  const repeat = await sent('high');
  // Another app has the thread, and lets it go again.
  const writer = path.join(dataDir, 'thread-writer');
  fs.writeFileSync(writer, String(process.pid));
  assert.equal((await submit(null, 'show permissions')).status, 'rejected');
  fs.unlinkSync(writer);
  const reset = await sent(null);
  assert.equal(first.serverPid, high.serverPid);
  assert.equal(high.effort, 'high');
  assert.equal(high.summary, 'auto');
  assert.equal(high.clientUserMessageId.length, 36);
  assert.equal(repeat.serverPid, high.serverPid);
  assert.equal(reset.reasoningEffort, 'medium');
  assert.equal(reset.effort, undefined);
  assert.equal(reset.threadId, high.threadId);
  assert.notEqual(reset.serverPid, high.serverPid);
  assert.equal(reset.sandboxPolicy?.type, high.sandboxPolicy?.type);

  await command('set_model', { model: 'limited-model' });
  const unsupported = await submit('high', 'should not start');
  assert.equal(unsupported.status, 'rejected');
  assert.match(unsupported.message, /does not support/);
});

test('Codex sends the tier of its fast mode only for a model that has one, also after a restart', { timeout: 15000 }, async (t) => {
  const dataDir = fs.realpathSync(tmpDataDir());
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 5 }));
  const binary = path.join(dataDir, 'codex-fixture');
  fs.writeFileSync(binary, `#!/bin/sh\nexec "${process.execPath}" "${binary}.mjs" "$@"\n`, { mode: 0o700 });
  fs.writeFileSync(binary + '.mjs', fixture);
  let req = 0;
  async function open() {
    const sidecar = await startSidecar({ dataDir, sid: 'fast', binary, engine: 'codex' });
    const client = await Client.connect(sidecar.sock);
    t.after(async () => { client.close(); await sidecar.stop(); });
    await client.hello();
    await client.subscribe(0);
    await client.waitFor((e) => e.type === 'engine_session');
    const command = (cmd, args = {}) => {
      const id = ++req;
      client.send({ cmd, ...args, req: id });
      return client.waitFor((e) => e.req === id);
    };
    async function tier() {
      const id = `00000000-0000-4000-8000-${String(++req).padStart(12, '0')}`;
      await command('prompt_with_reasoning', { text: 'show permissions', submission_id: id });
      const user = await client.waitFor((e) => e.submission_id === id);
      const reply = await client.waitFor((e) => e.type === 'assistant_message' && e.seq > user.seq);
      await client.waitFor((e) => e.type === 'turn_end' && e.seq > reply.seq);
      return JSON.parse(reply.blocks[0].text).serviceTier;
    }
    return { sidecar, client, command, tier };
  }

  const first = await open();
  const list = await first.command('list_models');
  assert.equal(list.fast_mode, false);
  assert.deepEqual(list.models.map(({ fast_tier }) => fast_tier), ['priority', undefined]);
  assert.equal(await first.tier(), undefined);
  assert.equal((await first.command('set_fast_mode', { enabled: true })).type, 'ack');
  assert.equal(await first.tier(), 'priority');
  await first.command('set_model', { model: 'limited-model' });
  assert.equal(await first.tier(), 'default');
  await first.command('set_model', { model: 'test-model' });
  first.client.close();
  await first.sidecar.stop();

  const second = await open();
  assert.equal((await second.command('list_models')).fast_mode, true);
  assert.equal(await second.tier(), 'priority');
  await second.command('set_fast_mode', { enabled: false });
  assert.equal(await second.tier(), 'default');
});

test('Codex explicitly steers the identified main turn without enqueuing or replaying', async (t) => {
  const dataDir = fs.realpathSync(tmpDataDir());
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const binary = path.join(dataDir, 'codex-fixture');
  fs.writeFileSync(binary, '#!/bin/sh\nexec "' + process.execPath + '" "' + binary + '.mjs" "$@"\n', { mode: 0o700 });
  fs.writeFileSync(binary + '.mjs', fixture);
  const sidecar = await startSidecar({ dataDir, binary, engine: 'codex' });
  const client = await Client.connect(sidecar.sock);
  try {
    await client.hello();
    await client.subscribe(0);
    const opening = randomUUID();
    client.send({ cmd: 'queue_prompt', id: opening, text: 'interrupt' });
    const started = await client.waitFor((e) => e.type === 'user_message' && e.submission_id === opening);
    await client.waitFor((e) => e.type === 'tool_use' && e.tool_use_id === 'interrupted');

    const steer = { cmd: 'steer_prompt', id: randomUUID(), text: 'Change direction', expected_turn_id: started.codex_turn_id };
    client.send({ ...steer, expected_turn_id: 'earlier-turn', req: 101 });
    assert.equal((await client.waitFor((e) => e.req === 101)).code, 'steer_unavailable');
    client.send({ ...steer, text: 'reject this steer', req: 102 });
    assert.equal((await client.waitFor((e) => e.req === 102)).type, 'error');
    const ambiguous = { ...steer, id: randomUUID(), text: 'ambiguous steer' };
    client.send({ ...ambiguous, req: 103 });
    assert.equal((await client.waitFor((e) => e.req === 103)).code, 'steer_unconfirmed');
    client.send({ ...ambiguous, req: 104 });
    assert.equal((await client.waitFor((e) => e.req === 104)).code, 'steer_unconfirmed');

    client.send({
      ...steer, req: 105, images: [{ media_type: 'image/png', data_b64: 'YWJj' }],
      files: [{ name: 'notes.txt', data_b64: 'dGV4dA==' }],
    });
    const accepted = await client.waitFor((e) => e.type === 'user_message' && e.submission_id === steer.id);
    const ended = await client.waitFor((e) => e.type === 'turn_end');
    assert.equal(accepted.source, 'steer');
    assert.equal(accepted.agent_turn_id, started.codex_turn_id);
    assert.equal(accepted.files[0].name, 'notes.txt');
    assert.equal(accepted.images[0].media_type, 'image/png');
    assert.ok(accepted.seq < ended.seq);
    assert.equal((await client.waitFor((e) => e.req === 105)).type, 'ack');
    client.send({ ...steer, req: 106 });
    assert.equal((await client.waitFor((e) => e.req === 106)).type, 'ack');
    assert.deepEqual(client.events.filter((e) => e.type === 'user_message').map(({ text }) => text), ['interrupt', 'Change direction']);
    assert.equal(client.events.some((e) => e.type === 'prompt_queue' && e.entries.some(({ id }) => id === steer.id)), false);
  } finally {
    client.close();
    await sidecar.stop();
  }
});

test('Codex queue waits for approval, preserves attachments and pauses on rejection', async (t) => {
  const dataDir = fs.realpathSync(tmpDataDir());
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const binary = path.join(dataDir, 'codex-fixture');
  fs.writeFileSync(binary, '#!/bin/sh\nexec "' + process.execPath + '" "' + binary + '.mjs" "$@"\n', { mode: 0o700 });
  fs.writeFileSync(binary + '.mjs', fixture);
  const sidecar = await startSidecar({ dataDir, binary, engine: 'codex' });
  const client = await Client.connect(sidecar.sock);
  try {
    await client.hello();
    await client.subscribe(0);
    client.send({ cmd: 'prompt', text: 'approve command' });
    const permission = await client.waitFor((e) => e.type === 'permission_request');
    const rejected = '00000000-0000-4000-8000-000000000101';
    const next = '00000000-0000-4000-8000-000000000102';
    client.send({ cmd: 'queue_prompt', id: rejected, text: 'reject effort', reasoning_effort: 'high', req: 101 });
    client.send({
      cmd: 'queue_prompt_with_files', id: next, text: 'show permissions', reasoning_effort: 'high', req: 102,
      files: [{ name: 'archive.zip', data_b64: 'AP8=' }],
      images: [{ media_type: 'image/png', data_b64: 'YWJj' }],
    });
    assert.equal((await client.waitFor((e) => e.req === 102)).type, 'ack');
    assert.equal(client.events.filter((e) => e.type === 'user_message').length, 1);
    client.send({ cmd: 'permission_response', id: permission.id, decision: 'allow' });
    const paused = await client.waitFor((e) => e.type === 'prompt_queue' && e.reason && e.entries[0]?.id === rejected);
    assert.equal(paused.entries[0].state, 'waiting');
    assert.equal(client.events.filter((e) => e.type === 'user_message').length, 1);
    client.send({ cmd: 'cancel_queued_prompt', id: rejected, req: 103 });
    assert.equal((await client.waitFor((e) => e.req === 103)).type, 'ack');
    client.send({ cmd: 'resume_prompt_queue', req: 104 });
    assert.equal((await client.waitFor((e) => e.req === 104)).type, 'ack');
    const user = await client.waitFor((e) => e.type === 'user_message' && e.submission_id === next);
    const reply = await client.waitFor((e) => e.type === 'assistant_message' && e.seq > user.seq);
    const params = JSON.parse(reply.blocks[0].text);
    assert.equal(params.effort, 'high');
    assert.equal(params.input[1].url, 'data:image/png;base64,YWJj');
    assert.equal(user.text, 'show permissions');
    assert.equal(user.files[0].name, 'archive.zip');
    const filePath = path.join(dataDir, 'sessions', 's1', 'files', user.files[0].attachment_id, 'content.zip');
    assert.ok(params.input[0].text.includes(JSON.stringify(filePath)));
    assert.deepEqual(fs.readFileSync(filePath), Buffer.from([0, 255]));
  } finally {
    client.close();
    await sidecar.stop();
  }
});

test('Codex edits a prompt in the same thread and replays the rewind boundary', async (t) => {
  const dataDir = tmpDataDir();
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 5 }));
  const binary = path.join(dataDir, 'codex-fixture');
  fs.writeFileSync(binary, `#!/bin/sh\nexec "${process.execPath}" "${binary}.mjs" "$@"\n`, { mode: 0o700 });
  fs.writeFileSync(binary + '.mjs', fixture);
  let sidecar = await startSidecar({ dataDir, cwd: dataDir, binary, engine: 'codex' });
  t.after(() => sidecar.stop());
  const client = await Client.connect(sidecar.sock);
  t.after(() => client.close());
  await client.hello();
  await client.subscribe();
  const send = async (text) => {
    const lastSeq = client.events.at(-1)?.seq ?? 0;
    client.send({ cmd: 'prompt', text });
    const message = await client.waitFor((event) => event.type === 'user_message' && event.text === text && event.seq > lastSeq);
    await client.waitFor((event) => event.type === 'status' && event.state === 'idle' && event.seq > message.seq);
    return message;
  };
  await send('Keep this prompt');
  const target = await send('Edit this prompt');
  await send('Edit this prompt');
  assert.equal(target.codex_turn_id, undefined);

  const edit = { cmd: 'edit_prompt', id: randomUUID(), before_seq: target.seq };
  client.send({ ...edit, req: 1, text: 'reject effort' });
  assert.equal((await client.waitFor((event) => event.req === 1)).type, 'error');
  await client.waitFor((event) => event.type === 'status' && event.state === 'idle' && event.seq > target.seq
    && client.events.some((entry) => entry.type === 'history_rewind' && entry.seq < event.seq));

  client.send({ ...edit, req: 2, text: 'Replacement prompt' });
  const result = await client.waitFor((event) => event.req === 2);
  assert.equal(result.type, 'ack', JSON.stringify(result));
  const marker = await client.waitFor((event) => event.type === 'history_rewind');
  const edited = await client.waitFor((event) => event.type === 'user_message' && event.text === 'Replacement prompt');
  assert.equal(marker.before_seq, target.seq);
  assert.equal(fs.readFileSync(path.join(dataDir, 'rewound-turn'), 'utf8'), '2');
  assert.ok(edited.seq > marker.seq);
  assert.equal(client.events.filter((event) => event.type === 'history_rewind').length, 1);
  assert.equal(client.events.filter((event) => event.type === 'engine_session').at(-1).engine_session_id, 'thread-from-cli');

  client.close();
  await sidecar.stop();

  // The native thread has lost this turn, but the sidecar stopped before appending the rewind marker.
  const metaPath = path.join(dataDir, 'sessions', 's1', 'meta.json');
  const recovery = { before_seq: edited.seq, edit_id: randomUUID(), turn_id: edited.codex_turn_id };
  fs.writeFileSync(metaPath, JSON.stringify({ ...JSON.parse(fs.readFileSync(metaPath, 'utf8')), pending_codex_rewind: recovery }));
  sidecar = await startSidecar({ dataDir, cwd: dataDir, binary, engine: 'codex' });
  const replay = await Client.connect(sidecar.sock);
  t.after(() => replay.close());
  await replay.hello();
  await replay.subscribe();
  assert.deepEqual(replay.events.find((event) => event.type === 'history_rewind'), marker);
  assert.equal(replay.events.find((event) => event.edit_id === recovery.edit_id)?.before_seq, edited.seq);
  assert.equal(JSON.parse(fs.readFileSync(metaPath, 'utf8')).pending_codex_rewind, null);
});
