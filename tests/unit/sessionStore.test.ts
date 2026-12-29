import { describe, expect, it } from 'vitest';
import { applyEvent, useSessionStore, type SessionView } from '@/stores/useSessionStore';
import type { AgentEvent } from '@/lib/types';

const view = (): SessionView => ({ items: [], toolIndex: {}, streaming: null, pending: [], mode: null, status: null, turnStartedAt: null, lastSeq: 0, ctxPct: null, model: null, submissions: {}, loaded: false, closed: false, error: null });
const ev = (e: Record<string, unknown>) => ({ ts: 1, ...e }) as AgentEvent;

describe('applyEvent', () => {
  it('hides Claude task notifications saved by older transcript imports', () => {
    const v = view();
    const text = '<task-notification>\n<status>completed</status>\n</task-notification>';
    applyEvent(v, ev({ seq: 1, type: 'user_message', text, source: 'app', transcript_uuid: 'imported' }));
    expect(v.items).toEqual([]);
    expect(v.lastSeq).toBe(1);

    applyEvent(v, ev({ seq: 2, type: 'user_message', text, source: 'app', submission_id: 'sent' }));
    expect(v.items).toHaveLength(1);
  });

  it('stream delta rồi thay bằng message hoàn chỉnh', () => {
    const v = view();
    applyEvent(v, ev({ seq: 1, type: 'user_message', text: 'hi', source: 'app' }));
    applyEvent(v, ev({ seq: null, type: 'delta', message_id: 'm1', text: 'Xin ' }));
    applyEvent(v, ev({ seq: null, type: 'delta', message_id: 'm1', text: 'chào' }));
    expect(v.streaming?.text).toBe('Xin chào');
    applyEvent(v, ev({ seq: 2, type: 'assistant_message', message_id: 'm1', blocks: [{ kind: 'text', text: 'Xin chào' }] }));
    expect(v.streaming).toBeNull();
    expect(v.items.map((i) => i.kind)).toEqual(['user', 'assistant']);
  });

  it('replays a rewind and retains only the prefix and replacement turn', () => {
    const v = view();
    for (const event of [
      { seq: 1, type: 'user_message', text: 'Keep', source: 'app' },
      { seq: 2, type: 'tool_use', tool_use_id: 'keep', tool: 'Read', input: {} },
      { seq: 3, type: 'user_message', text: 'Replace', source: 'app' },
      { seq: 4, type: 'tool_use', tool_use_id: 'drop', tool: 'Read', input: {} },
      { seq: 5, type: 'history_rewind', before_seq: 3, edit_id: 'edit' },
      { seq: 6, type: 'user_message', text: 'Edited prompt', source: 'app' },
    ]) applyEvent(v, ev(event));

    expect(v.items.filter((item) => item.kind === 'user').map((item) => item.text)).toEqual(['Keep', 'Edited prompt']);
    expect(v.toolIndex).toEqual({ keep: 1 });
    expect(v.lastSeq).toBe(6);
  });

  it('bỏ qua event trùng khi phát lại', () => {
    const v = view();
    const e = ev({ seq: 5, type: 'user_message', text: 'a', source: 'app' });
    applyEvent(v, e);
    applyEvent(v, e);
    expect(v.items).toHaveLength(1);
  });

  it('tool_result gắn vào đúng tool card; permission chờ rồi được giải quyết', () => {
    const v = view();
    applyEvent(v, ev({ seq: 1, type: 'tool_use', tool_use_id: 't1', tool: 'Edit', input: { file_path: 'a', old_string: 'x', new_string: 'y' } }));
    applyEvent(v, ev({ seq: 2, type: 'permission_request', id: 'p1', tool: 'Edit', input: {}, cwd: '/' }));
    expect(v.pending).toHaveLength(1);
    applyEvent(v, ev({ seq: 3, type: 'permission_resolved', id: 'p1', decision: 'allow', by: 'user' }));
    expect(v.pending).toHaveLength(0);
    applyEvent(v, ev({ seq: 4, type: 'tool_result', tool_use_id: 't1', is_error: false, content: 'ok' }));
    const tool = v.items[0];
    expect(tool.kind === 'tool' && tool.result?.content).toBe('ok');
  });

  it('puts an ended question in the place of the tool step, live and from a saved session', () => {
    const questions = [{ question: 'Which files?', answers: ['Docs'] }, { question: 'Token?' }];
    const resolved = { type: 'permission_resolved', id: 'p1', decision: 'allow', by: 'user', tool_use_id: 'ask', questions };
    const log = (request: Record<string, unknown>) => [
      { type: 'tool_use', tool_use_id: 'ask', tool: 'AskUserQuestion', input: {} }, request, { type: 'tool_use', tool_use_id: 'read', tool: 'Read', input: {} },
      resolved, { type: 'tool_result', tool_use_id: 'ask', is_error: false, content: 'raw answer' },
      { type: 'tool_result', tool_use_id: 'read', is_error: false, content: 'ok' },
      // Codex has no step for its questions.
      { ...resolved, id: 'p2', tool_use_id: 'item-1', decision: 'deny', questions: [{ question: 'Go on?' }] },
    ];
    for (const request of [
      { type: 'permission_request', id: 'p1', tool: 'UserQuestion', input: { questions: [] }, cwd: '/', tool_use_id: 'ask' },
      { type: 'history_checkpoint' },
    ]) {
      const v = view();
      log(request).forEach((event, i) => applyEvent(v, ev({ seq: i + 1, ...event })));
      const items = v.items.filter((item) => item.kind !== 'permission_boundary');
      expect(items.map((item) => item.kind)).toEqual(['question', 'tool', 'question']);
      expect(items[0]).toMatchObject({ decision: 'allow', questions });
      expect(items[1]).toMatchObject({ tool: 'Read', result: { content: 'ok' } });
      expect(items[2]).toMatchObject({ decision: 'deny', questions: [{ question: 'Go on?' }] });
      expect(v.pending).toEqual([]);
    }
  });

  it('keeps the step of a question whose agent does not record it', () => {
    const v = view();
    applyEvent(v, ev({ seq: 1, type: 'tool_use', tool_use_id: 'ask', tool: 'AskUserQuestion', input: {} }));
    applyEvent(v, ev({ seq: 2, type: 'permission_request', id: 'p1', tool: 'UserQuestion', input: { questions: [] }, cwd: '/', tool_use_id: 'ask' }));
    applyEvent(v, ev({ seq: 3, type: 'permission_resolved', id: 'p1', decision: 'allow', by: 'user' }));
    expect(v.items.map((item) => item.kind)).toEqual(['tool', 'permission_boundary']);
  });

  it('keeps a question that the agent did not wait for until it is answered', () => {
    const ask = (text: string) => ({ type: 'assistant_message', message_id: text, blocks: [{ kind: 'text', text }],
      questions: [{ id: '0', question: text, options: [], multiSelect: false, isSecret: false }] });
    const say = (text: string, source = 'app') => ({ type: 'user_message', text, source });
    const open = (...events: Record<string, unknown>[]) => {
      const v = view();
      events.forEach((event, i) => applyEvent(v, ev({ seq: i + 1, ...event })));
      return v.asked?.map(({ questions, seq }) => [questions[0].question, seq]) ?? [];
    };
    const both = [ask('Port?'), ask('Host?')];
    expect(open(...both, { type: 'turn_end', interrupted: false })).toEqual([['Port?', 1], ['Host?', 2]]);
    expect(open(...both, { type: 'turn_end', interrupted: true })).toEqual([]);
    expect(open(...both, say('Port?\n3000', 'steer'))).toEqual([['Host?', 2]]);
    expect(open(...both, say('Port?\n3000\n\nHost?\nlocal'))).toEqual([]);
    // Written before the user saw a question, or not by the user.
    expect(open(...both, say('Then run the tests'), say('[Herdsman] A worker has ended', 'worker'))).toHaveLength(2);
    // An answer that was given in the terminal can have any words.
    expect(open(...both, say('3000, on this machine', 'terminal'))).toEqual([]);
    expect(open(ask('Port?'), say('Go on'), ask('Host?'), { type: 'history_rewind', before_seq: 2, edit_id: 'edit' })).toEqual([['Port?', 1]]);
    expect(open(...both, { type: 'agent_switched', from: 'codex', to: 'claude', seen_seq: 0 })).toEqual([]);
  });

  it('leaves another step alone that has the ID of a question', () => {
    const v = view();
    applyEvent(v, ev({ seq: 1, type: 'tool_use', tool_use_id: 'exec-1', tool: 'Bash', input: { command: 'ls' } }));
    applyEvent(v, ev({ seq: 2, type: 'permission_resolved', id: 'p1', decision: 'allow', by: 'user', tool_use_id: 'exec-1', questions: [{ question: 'Port?', answers: ['3000'] }] }));
    expect(v.items.map((item) => item.kind)).toEqual(['tool', 'question']);
  });

  it('removes replayed permission requests that are no longer pending in the runtime', () => {
    const v = view();
    applyEvent(v, ev({ seq: 1, type: 'tool_use', tool_use_id: 't1', tool: 'Bash', input: {}, live_shell: true }));
    applyEvent(v, ev({ seq: 2, type: 'permission_request', id: 'p1', tool: 'Bash', input: {}, cwd: '/', tool_use_id: 't1' }));
    applyEvent(v, ev({ seq: 3, type: 'permission_request', id: 'p2', tool: 'Edit', input: {}, cwd: '/', reason: 'Outside the project' }));
    applyEvent(v, ev({ seq: null, type: 'permission_snapshot', ids: ['p2'] }));
    expect(v.pending).toMatchObject([{ id: 'p2', reason: 'Outside the project' }]);
    expect(v.items[0]).toMatchObject({ shell: { permission: 'cancelled' } });
    expect(v.lastSeq).toBe(3);
  });

  it('event của sub-agent không chen vào hội thoại chính mà đếm bước', () => {
    const v = view();
    applyEvent(v, ev({ seq: 1, type: 'tool_use', tool_use_id: 'task1', tool: 'Task', input: { description: 'x' } }));
    applyEvent(v, ev({ seq: 2, type: 'tool_use', tool_use_id: 'sub', tool: 'Read', input: {}, parent_tool_use_id: 'task1' }));
    expect(v.items).toHaveLength(1);
    expect(v.items[0].kind === 'tool' && v.items[0].steps).toBe(1);
  });

  it('keeps live output and completed text scoped to the subagent that produced it', () => {
    const v = view();
    applyEvent(v, ev({ seq: 1, type: 'activity_status', activity_id: 'run', status: 'running', agent_id: 'child', agent_tool_use_id: 'task' }));
    applyEvent(v, ev({ seq: null, type: 'delta', parent_tool_use_id: 'task', message_id: 'child-message', text: 'Partial' }));
    applyEvent(v, ev({ seq: null, type: 'delta', parent_tool_use_id: 'other', message_id: 'other-message', text: 'Parallel' }));
    expect(v.subagents?.task.streaming?.text).toBe('Partial');
    expect(v.streaming).toBeNull();
    applyEvent(v, ev({ seq: 2, type: 'assistant_message', parent_tool_use_id: 'task', message_id: 'child-message', blocks: [{ kind: 'text', text: 'Completed' }] }));
    expect(v.subagents?.task?.items).toMatchObject([{ kind: 'assistant', blocks: [{ kind: 'text', text: 'Completed' }] }]);
    expect(v.subagents?.task?.streaming).toBeNull();
    expect(v.subagents?.other.streaming?.text).toBe('Parallel');
    expect(v.items).toMatchObject([{ agentId: 'child', agentToolUseId: 'task', status: 'running' }]);
  });

  it('chế độ quyền và trạng thái', () => {
    const v = view();
    applyEvent(v, ev({ seq: 1, type: 'session_started', engine: 'echo', model: null, cwd: '/', permission_mode: 'ask', resumed: false }));
    applyEvent(v, ev({ seq: 2, type: 'permission_mode_changed', mode: 'bypass' }));
    applyEvent(v, ev({ seq: 3, type: 'status', state: 'blocked', kind: 'permission' }));
    expect(v.mode).toBe('bypass');
    expect(v.status).toBe('blocked');
  });

  it('shows the fallback notice and uses Claude’s reported default model', () => {
    const v = view();
    applyEvent(v, ev({ seq: 1, type: 'session_started', engine: 'claude', model: 'unavailable', cwd: '/x', permission_mode: 'ask' }));
    applyEvent(v, ev({ seq: 2, type: 'model_fallback', unavailable_model: 'unavailable', message: 'Using the default model.' }));
    expect(v.model).toBeNull();
    expect(v.items).toMatchObject([{ kind: 'notice', tone: 'info', text: 'Using the default model.' }]);
    applyEvent(v, ev({ seq: 3, type: 'engine_session', engine_session_id: 'claude-id', model: 'claude-sonnet' }));
    expect(v.model).toBe('claude-sonnet');
  });

  it('shows the storage error and recovery notice in the same session', () => {
    const v = view();
    applyEvent(v, ev({ seq: 1, type: 'error', message: 'Could not save thread metadata.' }));
    applyEvent(v, ev({ seq: 2, type: 'status', state: 'error', kind: 'metadata_write' }));
    expect(v.status).toBe('error');
    applyEvent(v, ev({ seq: 3, type: 'session_notice', message: 'Thread metadata was recovered.' }));
    expect(v.items).toMatchObject([
      { kind: 'notice', tone: 'error', text: 'Could not save thread metadata.' },
      { kind: 'notice', tone: 'info', text: 'Thread metadata was recovered.' },
    ]);
  });

  it('keeps the author of each message when the agent changes', () => {
    const v = view();
    let seq = 0;
    const add = (...events: Record<string, unknown>[]) => { for (const event of events) applyEvent(v, ev({ seq: ++seq, ...event })); };
    const start = (engine: string) => ({ type: 'session_started', engine, model: null, permission_mode: 'ask', cwd: '/', resumed: true });
    const say = (text: string) => ({ type: 'user_message', text, source: 'app' });
    const answer = (text: string) => ({ type: 'assistant_message', message_id: text, blocks: [{ kind: 'text', text }] });
    const go = (from: string, to: string, model?: string) => ({ type: 'agent_switched', from, to, model, seen_seq: 0 });
    const lines = () => v.items.flatMap((item) => item.kind === 'notice' ? [item.text] : item.kind === 'switch' ? [`${item.from.provider} to ${item.to.provider}`] : []);

    // Imported, so it begins before the first start.
    add(say('Imported'), answer('From Claude'), start('claude'));
    add({ type: 'usage_snapshot', context_tokens: { used: 10, max: 100 }, limits: null },
      { type: 'session_notice', message: 'Limit reached', tone: 'error', usage_limit: {} });
    expect(v.usageLimit?.blocked).toBe(true);
    expect(v.lockedSeq).toBeUndefined();
    add(go('claude', 'codex', 'gpt'), start('codex'), say('Go on'), answer('From Codex'));
    expect(v).toMatchObject({ engine: 'codex', model: 'gpt', ctxPct: null, contextTokens: null, lockedSeq: 1 });
    expect(v.usageLimit).toBeUndefined();
    expect(lines()).toEqual(['Agent resumed — the conversation continues.', 'claude to codex']);
    expect(v.items.flatMap((item) => item.kind === 'user' || item.kind === 'assistant' ? [item.engine] : [])).toEqual(['claude', 'claude', 'codex', 'codex']);

    // Claude gets no message before Codex is back, as when it does not start.
    const locked = v.lockedSeq;
    add(go('codex', 'claude'), start('claude'));
    expect(v).toMatchObject({ engine: 'claude', model: null, lockedSeq: 8 });
    expect(lines()).toHaveLength(3);
    add(go('claude', 'codex', 'gpt'), start('codex'));
    expect(v.lockedSeq).toBe(locked);
    expect(lines()).toHaveLength(2);
    add(start('codex'));
    expect(lines().pop()).toMatch(/Agent resumed/);

    const imported = view();
    for (const [index, event] of [answer('From Claude'), go('claude', 'codex')].entries()) applyEvent(imported, ev({ seq: index + 1, ...event }));
    expect(imported.items[0]).toMatchObject({ kind: 'assistant', engine: 'claude', provider: 'claude' });
  });

  it('tells two accounts of one agent apart', () => {
    const v = view();
    const log: AgentEvent[] = [];
    const add = (...events: Record<string, unknown>[]) => {
      for (const event of events) {
        log.push(ev({ seq: log.length + 1, ...event }));
        applyEvent(v, log[log.length - 1]);
      }
    };
    const start = (provider_id?: string) => ({ type: 'session_started', engine: 'claude', provider_id, model: null, permission_mode: 'ask', cwd: '/', resumed: true });
    const say = (text: string) => ({ type: 'user_message', text, source: 'app' });
    const go = (from_provider_id: string | undefined, to_provider_id: string) =>
      ({ type: 'agent_switched', from: 'claude', to: 'claude', from_provider_id, to_provider_id, seen_seq: 0 });
    const switches = () => v.items.flatMap((item) => item.kind === 'switch' ? [[item.from.provider, item.to.provider]] : []);

    // The log starts before there were added accounts.
    add(say('Imported'), start(), say('Plan it'), go(undefined, 'personal'), start('personal'));
    expect(v).toMatchObject({ engine: 'claude', provider: 'personal', lockedSeq: 3 });
    add(say('Do step 1'));
    expect(v.items.flatMap((item) => item.kind === 'user' ? [item.provider] : [])).toEqual(['claude', 'claude', 'personal']);
    expect(switches()).toEqual([['claude', 'personal']]);

    // An account that does not start says why, and leaves no line once the session has the one before again.
    add(go('personal', 'work'), { type: 'error', code: 'agent', message: 'Claude did not start.', recoverable: true });
    expect(switches()).toEqual([['claude', 'personal'], ['personal', 'work']]);
    add(go('work', 'personal'), start('personal'));
    expect(v).toMatchObject({ provider: 'personal', lockedSeq: 3 });
    expect(switches()).toEqual([['claude', 'personal']]);
    expect(v.items.some((item) => item.kind === 'notice' && item.text === 'Claude did not start.')).toBe(true);

    // Two switches without a message between them are one.
    add(say('Do step 2'), go('personal', 'work'), start('work'), go('work', 'claude'), start());
    expect(switches()).toEqual([['claude', 'personal'], ['personal', 'claude']]);
    // The store holds the same, although it works on drafts.
    useSessionStore.getState().applyEvents('accounts', log);
    expect(useSessionStore.getState().sessions.accounts.items).toEqual(v.items);
    useSessionStore.getState().release('accounts');
  });

  it('model_changed đổi model và chèn notice một lần', () => {
    const v = view();
    applyEvent(v, ev({ seq: 1, type: 'session_started', engine: 'claude', model: 'claude-opus-5-5', cwd: '/x', permission_mode: 'ask', resumed: false }));
    applyEvent(v, ev({ seq: 2, type: 'model_changed', model: 'claude-sonnet-5-5', previous: 'claude-opus-5-5' }));
    applyEvent(v, ev({ seq: 2, type: 'model_changed', model: 'claude-sonnet-5-5', previous: 'claude-opus-5-5' }));
    expect(v.model).toBe('claude-sonnet-5-5');
    const notices = v.items.filter((i) => i.kind === 'notice');
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatchObject({ tone: 'info', text: 'Switched model to Sonnet 5.5' });
  });
});

it('replays shell output by tool use ID without associating it with identical commands', () => {
  const v = view();
  const input = { command: 'test backend' };
  const events = [
    { seq: 1, type: 'tool_use', tool_use_id: 'a', tool: 'Bash', input, live_shell: true },
    { seq: 2, type: 'tool_use', tool_use_id: 'b', tool: 'Bash', input, live_shell: true },
    { seq: 3, type: 'permission_request', tool_use_id: 'b', id: 'p', tool: 'Bash', input, cwd: '/' },
    { seq: 4, type: 'permission_resolved', id: 'p', decision: 'deny', by: 'user' },
    { seq: 5, type: 'shell_update', tool_use_id: 'a', status: 'running' },
    { seq: 6, type: 'shell_update', tool_use_id: 'a', output: 'first line\n', truncated: false },
    { seq: 7, type: 'shell_update', tool_use_id: 'a', output: 'later tail\n', truncated: true },
    { seq: 8, type: 'shell_update', tool_use_id: 'a', status: 'interrupted' },
    { seq: 9, type: 'tool_use', tool_use_id: 'legacy', tool: 'Bash', input },
    { seq: 10, type: 'tool_result', tool_use_id: 'legacy', is_error: false, content: 'legacy result' },
  ];
  for (const event of [...events, events[6]]) applyEvent(v, ev(event));
  const tools = v.items.filter((item) => item.kind === 'tool');
  expect(tools.map((item) => item.shell)).toEqual([
    { output: 'later tail\n', truncated: true, status: 'interrupted' },
    { permission: 'denied' },
    undefined,
  ]);
  expect(tools[2]).toMatchObject({ result: { content: 'legacy result' } });
});

it('replays reasoning, plan and shell deltas in place and uses final data', () => {
  const v = view();
  const events = [
    { type: 'activity_text', activity: 'thinking', activity_id: 'think', section: 0, delta: 'Read' },
    { type: 'tool_use', tool_use_id: 'hook', tool: 'Hook', input: { name: 'preToolUse' } },
    { type: 'tool_result', tool_use_id: 'hook', content: '', is_error: false },
    { type: 'tool_use', tool_use_id: 'bash', tool: 'Bash', input: { command: 'printf test' }, live_shell: true, preview_output: true },
    { type: 'shell_update', tool_use_id: 'bash', status: 'running', output_delta: 'first\n' },
    { type: 'activity_text', activity: 'thinking', activity_id: 'think', section: 1, delta: 'Check' },
    { type: 'shell_update', tool_use_id: 'bash', output_delta: 'second\n' },
    { type: 'activity_text', activity: 'checklist', activity_id: 'plan:turn', sections: [''], steps: [{ step: 'Run tests', status: 'inProgress' }] },
    { type: 'activity_text', activity: 'thinking', activity_id: 'think', sections: ['Read files', 'Check tests'], complete: true },
    { type: 'shell_update', tool_use_id: 'bash', status: 'failed', output: 'final\n', exit_code: 3, duration_ms: 55 },
    { type: 'activity_text', activity: 'checklist', activity_id: 'plan:turn', sections: [''], steps: [{ step: 'Run tests', status: 'completed' }] },
  ].map((event, index) => ev({ seq: index + 1, ...event }));
  for (const event of events.slice(0, 8)) applyEvent(v, event);
  expect(v.items).toMatchObject([
    { kind: 'activity', activity: 'thinking', sections: ['Read', 'Check'] },
    { kind: 'tool', tool: 'Hook', result: { is_error: false, content: '' } },
    { kind: 'tool', shell: { status: 'running', output: 'first\nsecond\n' }, previewOutput: true },
    { kind: 'activity', activity: 'checklist', steps: [{ step: 'Run tests', status: 'inProgress' }] },
  ]);
  for (const event of events.slice(8)) applyEvent(v, event);
  applyEvent(v, events[6]);
  expect(v.items).toMatchObject([
    { kind: 'activity', sections: ['Read files', 'Check tests'] },
    { kind: 'tool', tool: 'Hook', result: { is_error: false, content: '' } },
    { kind: 'tool', shell: { status: 'failed', output: 'final\n', exit_code: 3, duration_ms: 55 } },
    { kind: 'activity', steps: [{ step: 'Run tests', status: 'completed' }] },
  ]);
});

it('keeps a suggestion until a turn starts or the conversation is rewound', () => {
  const v = view();
  applyEvent(v, ev({ seq: 1, type: 'prompt_suggestion', text: 'run the tests' }));
  applyEvent(v, ev({ seq: 2, type: 'status', state: 'idle', kind: null }));
  expect(v.suggestion).toBe('run the tests');
  applyEvent(v, ev({ seq: 3, type: 'status', state: 'working', kind: null }));
  expect(v.suggestion).toBeUndefined();
  applyEvent(v, ev({ seq: 4, type: 'prompt_suggestion', text: 'commit it' }));
  applyEvent(v, ev({ seq: 5, type: 'history_rewind', before_seq: 1, edit_id: 'e' }));
  expect(v.suggestion).toBeUndefined();
});

it('knows the turn that Claude started by itself until it ends', () => {
  const v = view();
  applyEvent(v, ev({ seq: 1, type: 'user_message', text: 'Build it', source: 'app', agent_turn_id: 'prompted' }));
  applyEvent(v, ev({ seq: 2, type: 'turn_end', interrupted: false }));
  expect(v.activeTurnId).toBeUndefined();
  applyEvent(v, ev({ seq: 3, type: 'turn_started', agent_turn_id: 'own' }));
  applyEvent(v, ev({ seq: 4, type: 'status', state: 'working', kind: null }));
  applyEvent(v, ev({ seq: 5, type: 'user_message', text: 'Only once', source: 'steer', agent_turn_id: 'own' }));
  expect(v.activeTurnId).toBe('own');
  applyEvent(v, ev({ seq: 6, type: 'turn_end', interrupted: false }));
  expect(v.activeTurnId).toBeUndefined();
});

it('knows when the last turn ended, however it ended', () => {
  const v = view();
  applyEvent(v, ev({ seq: 1, ts: 100, type: 'turn_end', interrupted: false }));
  expect(v.turnEndedAt).toBe(100);
  applyEvent(v, ev({ seq: 2, ts: 200, type: 'turn_end', interrupted: true }));
  expect(v.turnEndedAt).toBe(200);
  applyEvent(v, ev({ seq: 3, ts: 300, type: 'turn_end', interrupted: false, is_error: true }));
  expect(v.turnEndedAt).toBe(300);
  // The agent starts again later, for example to list its models, without reading the conversation.
  applyEvent(v, ev({ seq: 4, ts: 900, type: 'session_started', engine: 'claude', resumed: true, permission_mode: 'ask' }));
  applyEvent(v, ev({ seq: 5, ts: 900, type: 'usage_snapshot', context_tokens: { used: 5, max: 10 }, limits: null }));
  expect(v.turnEndedAt).toBe(300);
});

it('keeps what the model holds until the agent that starts again knows it', () => {
  const v = view();
  let seq = 0;
  const context = (context_tokens: object) => applyEvent(v, ev({ seq: ++seq, ts: seq, type: 'usage_snapshot', context_pct: null, context_tokens, limits: null }));
  context({ used: 300, max: 1000, compacts_at: 400 });
  context({ used: 310, max: null });
  expect(v).toMatchObject({ ctxPct: 31, contextTokens: { used: 310, max: 1000, compacts_at: 400 } });
  context({ used: 320, max: null, compacts_at: null });
  expect(v.contextTokens).toEqual({ used: 320, max: 1000, compacts_at: null });
  applyEvent(v, ev({ seq: ++seq, ts: seq, type: 'model_changed', model: 'small', previous: null }));
  context({ used: 330, max: null });
  expect(v).toMatchObject({ ctxPct: null, contextTokens: { used: 330, max: null } });
  // An older version of the agent took the size that was chosen for what the model holds.
  context({ used: 340, max: 500 });
  context({ used: 350, max: null });
  expect(v.contextTokens).toEqual({ used: 350, max: null });
});

it('restores Claude activity after reopening and applies later progress without appending duplicates', () => {
  const recorded = [
    { seq: 1, type: 'activity_text', activity: 'thinking', activity_id: 'think', delta: 'Partial', section: 0 },
    { seq: 2, type: 'activity_status', activity_id: 'task-a', label: 'Review files', status: 'running' },
    { seq: 3, type: 'activity_status', activity_id: 'task-b', label: 'Write summary', status: 'completed' },
    { seq: 4, type: 'turn_end', interrupted: false, is_error: true, duration_ms: 1200, cost_scope: 'session' },
    { seq: 5, type: 'session_notice', message: 'Context compacted.' },
  ];
  const beforeClose = view();
  for (const event of recorded) applyEvent(beforeClose, ev(event));
  const reopened = view();
  for (const event of [...recorded, ...recorded]) applyEvent(reopened, ev(event));
  expect(reopened.items).toEqual(beforeClose.items);
  applyEvent(reopened, ev({ seq: 6, type: 'session_started', engine: 'claude', resumed: true, permission_mode: 'ask' }));
  expect(reopened.items[1]).toMatchObject({ status: 'unknown' });
  expect(reopened.items[2]).toMatchObject({ status: 'completed' });
  expect(reopened.items[3]).toMatchObject({ failed: true, durationMs: 1200 });
  applyEvent(reopened, ev({ seq: 7, type: 'activity_status', activity_id: 'task-a', status: 'completed', detail: 'Confirmed' }));
  expect(reopened.items[1]).toMatchObject({ status: 'completed', detail: 'Confirmed' });
  expect(reopened.items).toHaveLength(6);
});

it('acknowledges only the applied prefix, then fills a gap once per session', () => {
  const store = useSessionStore.getState();
  const message = (seq: number) => ev({ seq, type: 'user_message', text: String(seq), source: 'app' });
  store.reset('reconnect');
  store.reset('other');
  expect(store.applyEvents('reconnect', [message(1), message(3)], { sequenced: true })).toBe(1);
  expect(store.applyEvents('other', [message(1)], { sequenced: true })).toBe(1);
  expect(store.applyEvents('reconnect', [message(1), message(2), message(3)], { sequenced: true })).toBe(3);
  // Nothing shows before the log is read to its end.
  expect(useSessionStore.getState().sessions.reconnect).toMatchObject({ items: [], loaded: false });
  store.applyEvents('reconnect', [], { synced: true });
  store.applyEvents('other', [], { syncError: 'Reconnecting' });
  const views = useSessionStore.getState().sessions;
  expect(views.reconnect.items.map((item) => item.key)).toEqual(['1-user_message', '2-user_message', '3-user_message']);
  expect(views.other.items).toHaveLength(1);
  // From then on each batch shows at once.
  store.applyEvents('reconnect', [message(4)], { sequenced: true });
  expect(useSessionStore.getState().sessions.reconnect.items).toHaveLength(4);
  store.release('reconnect');
  store.release('other');
});
