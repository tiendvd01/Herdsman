import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Client, fakeCli, startSidecar, tmpDataDir } from './helpers.mjs';

test('permission_request chờ khi không có app, nối lại vẫn nhận và allow cho agent chạy tiếp', async () => {
  const sc = await startSidecar({ dataDir: tmpDataDir() });
  try {
    const a = await Client.connect(sc.sock);
    await a.hello();
    await a.subscribe(0);
    a.send({ cmd: 'prompt', text: 'hãy edit README' });
    await a.waitFor((e) => e.type === 'user_message');
    a.sock.destroy(); // "tắt app"

    await new Promise((r) => setTimeout(r, 1500)); // agent phải đứng chờ, không tự hết hạn
    const b = await Client.connect(sc.sock);
    const hello = await b.hello();
    assert.equal(hello.status, 'blocked');
    await b.subscribe(0);
    const req = await b.waitFor((e) => e.type === 'permission_request');
    assert.equal(req.tool, 'Edit');
    assert.ok(req.input.old_string !== undefined, 'có dữ liệu để dựng diff');
    assert.ok(!b.events.some((e) => e.type === 'permission_resolved' && e.id === req.id), 'chưa bị tự giải quyết');

    b.send({ cmd: 'permission_response', id: req.id, decision: true, req: 'malformed' });
    const invalid = await b.waitFor((e) => e.req === 'malformed');
    assert.equal(invalid.code, 'invalid_command');
    assert.ok(!b.events.some((e) => e.type === 'permission_resolved' && e.id === req.id));

    b.send({ cmd: 'permission_response', id: req.id, decision: 'allow' });
    const res = await b.waitFor((e) => e.type === 'tool_result');
    assert.equal(res.is_error, false);
    await b.waitFor((e) => e.type === 'turn_end');
    b.close();
  } finally {
    await sc.stop();
  }
});

test('deny → tool không chạy; id lạ → unknown_request', async () => {
  const sc = await startSidecar({ dataDir: tmpDataDir() });
  try {
    const c = await Client.connect(sc.sock);
    await c.hello();
    await c.subscribe(0);
    c.send({ cmd: 'permission_response', id: 'nope', decision: 'allow' });
    const err = await c.waitFor((e) => e.type === 'error');
    assert.equal(err.code, 'unknown_request');
    c.send({ cmd: 'prompt', text: 'chạy bash' });
    const req = await c.waitFor((e) => e.type === 'permission_request');
    c.send({ cmd: 'permission_response', id: req.id, decision: 'deny' });
    const res = await c.waitFor((e) => e.type === 'tool_result');
    assert.equal(res.is_error, true);
    c.close();
  } finally {
    await sc.stop();
  }
});

test('chế độ accept_edits: Edit không hỏi, Bash vẫn hỏi', async () => {
  const sc = await startSidecar({ dataDir: tmpDataDir() });
  try {
    const c = await Client.connect(sc.sock);
    await c.hello();
    await c.subscribe(0);
    c.send({ cmd: 'set_permission_mode', mode: 'accept_edits' });
    await c.waitFor((e) => e.type === 'permission_mode_changed');
    c.send({ cmd: 'prompt', text: 'edit rồi bash' });
    const req = await c.waitFor((e) => e.type === 'permission_request');
    assert.equal(req.tool, 'Bash');
    const edit = c.events.find((e) => e.type === 'tool_result' && e.tool_use_id.endsWith('Edit'));
    assert.equal(edit?.is_error, false);
    c.close();
  } finally {
    await sc.stop();
  }
});

test('only one response applies, and interrupt invalidates the next request', async () => {
  const sc = await startSidecar({ dataDir: tmpDataDir() });
  try {
    const c = await Client.connect(sc.sock);
    await c.hello();
    await c.subscribe();
    c.send({ cmd: 'prompt', text: 'edit README' });
    const first = await c.waitFor((e) => e.type === 'permission_request');
    c.send({ cmd: 'permission_response', id: first.id, decision: 'deny', req: 1 });
    c.send({ cmd: 'permission_response', id: first.id, decision: 'allow', req: 2 });
    const duplicate = await c.waitFor((e) => e.type === 'error' && e.req === 2);
    assert.equal(duplicate.code, 'unknown_request');
    await c.waitFor((e) => e.type === 'turn_end');

    c.send({ cmd: 'prompt', text: 'edit README again' });
    const next = await c.waitFor((e) => e.type === 'permission_request' && e.id !== first.id);
    c.send({ cmd: 'interrupt', req: 3 });
    c.send({ cmd: 'permission_response', id: next.id, decision: 'allow', req: 4 });
    const stale = await c.waitFor((e) => e.type === 'error' && e.req === 4);
    assert.equal(stale.code, 'unknown_request');
    await c.waitFor((e) => e.type === 'permission_resolved' && e.id === next.id && e.decision === 'cancelled');
    c.close();
  } finally {
    await sc.stop();
  }
});

test('shutdown invalidates pending responses and a replacement rejects the old id', async () => {
  const dataDir = tmpDataDir();
  const sc = await startSidecar({ dataDir });
  let replacement;
  try {
    const c = await Client.connect(sc.sock);
    await c.hello();
    await c.subscribe();
    c.send({ cmd: 'prompt', text: 'edit README' });
    const request = await c.waitFor((e) => e.type === 'permission_request');
    c.send({ cmd: 'shutdown', req: 1 });
    c.send({ cmd: 'permission_response', id: request.id, decision: 'allow', req: 2 });
    const stale = await c.waitFor((e) => e.type === 'error' && e.req === 2);
    assert.equal(stale.code, 'unknown_request');
    await c.waitFor((e) => e.type === 'permission_resolved' && e.id === request.id && e.by === 'shutdown');
    await c.closed;
    replacement = await startSidecar({ dataDir });
    const live = await Client.connect(replacement.sock);
    await live.hello();
    live.send({ cmd: 'permission_response', id: request.id, decision: 'allow', req: 3 });
    const old = await live.waitFor((e) => e.type === 'error' && e.req === 3);
    assert.equal(old.code, 'unknown_request');
    live.close();
  } finally {
    await replacement?.stop();
    await sc.stop();
  }
});

test('a question that was open when the agent ended is recorded as not answered', async (t) => {
  const dataDir = tmpDataDir();
  const dir = path.join(dataDir, 'sessions', 's1');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'meta.json'), '{}');
  const request = { type: 'permission_request', cwd: '/', ts: 1 };
  fs.writeFileSync(path.join(dir, 'events.ndjson'), [
    { ...request, seq: 1, id: 'perm_1', tool: 'UserQuestion', tool_use_id: 'ask', input: { questions: [{ id: 'a', question: 'Which files?', options: [] }] } },
    { ...request, seq: 2, id: 'perm_2', tool: 'Bash', input: { command: 'ls' } },
  ].map((event) => JSON.stringify(event) + '\n').join(''));
  const sc = await startSidecar({ dataDir });
  t.after(async () => {
    await sc.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });
  const ended = fs.readFileSync(path.join(dir, 'events.ndjson'), 'utf8').trim().split('\n').map((line) => JSON.parse(line))
    .filter(({ type }) => type === 'permission_resolved').map(({ seq, ts, ...event }) => event);
  const cancelled = { type: 'permission_resolved', decision: 'cancelled', by: 'restart' };
  assert.deepEqual(ended, [
    { ...cancelled, id: 'perm_1', tool_use_id: 'ask', questions: [{ question: 'Which files?' }] },
    { ...cancelled, id: 'perm_2' },
  ]);
});

/** Lets saving the decision of the user fail, for good or the first time only. */
function failToSave(dataDir, always) {
  const preload = path.join(dataDir, 'permission-write-failure.mjs');
  fs.writeFileSync(preload, `
    import { EventLog } from ${JSON.stringify(new URL('../src/eventlog.mjs', import.meta.url).href)};
    const append = EventLog.prototype.append;
    let failed = false;
    EventLog.prototype.append = function (type, fields) {
      if (type === 'permission_resolved' && fields.by === 'user' && (${always} || !failed)) {
        failed = true;
        throw Object.assign(new Error('Simulated storage error'), { code: 'eventlog_write' });
      }
      return append.call(this, type, fields);
    };
  `);
  return preload;
}

test('a question stays open when its answer cannot be saved, and takes the same answer again', async (t) => {
  const dataDir = tmpDataDir();
  const preload = failToSave(dataDir, false);
  const sc = await startSidecar({ dataDir, env: { ...process.env, NODE_OPTIONS: `--import=${preload}` } });
  t.after(async () => {
    await sc.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });
  const c = await Client.connect(sc.sock);
  t.after(() => c.close());
  await c.hello();
  await c.subscribe();
  c.send({ cmd: 'prompt', text: 'question' });
  const request = await c.waitFor((e) => e.type === 'permission_request');
  const answer = { cmd: 'permission_response', id: request.id, decision: 'allow', updated_input: { answers: { runner: ['Vitest'] } } };
  c.send({ ...answer, req: 1 });
  assert.equal((await c.waitFor((e) => e.req === 1)).code, 'eventlog_write');
  assert.ok(!c.events.some((e) => e.type === 'permission_resolved'));
  c.send({ ...answer, req: 2 });
  assert.equal((await c.waitFor((e) => e.req === 2)).type, 'ack');
  assert.equal((await c.waitFor((e) => e.type === 'tool_result')).content, 'Vitest');
  assert.deepEqual((await c.waitFor((e) => e.type === 'permission_resolved')).questions, [{ question: 'Which runner?', answers: ['Vitest'] }]);
});

test('approval fails closed when recording the decision fails and reconnect clears the request', async (t) => {
  const dataDir = tmpDataDir();
  const preload = failToSave(dataDir, true);
  const sc = await startSidecar({ dataDir, env: { ...process.env, NODE_OPTIONS: `--import=${preload}` } });
  t.after(async () => {
    await sc.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });
  const a = await Client.connect(sc.sock);
  await a.hello();
  await a.subscribe();
  a.send({ cmd: 'prompt', text: 'edit README' });
  const request = await a.waitFor((e) => e.type === 'permission_request');
  a.send({ cmd: 'permission_response', id: request.id, decision: 'allow', req: 1 });
  assert.equal((await a.waitFor((e) => e.req === 1)).code, 'eventlog_write');
  assert.equal((await a.waitFor((e) => e.type === 'tool_result')).is_error, true);
  a.close();

  const b = await Client.connect(sc.sock);
  t.after(() => b.close());
  await b.hello();
  await b.subscribe();
  assert.ok(b.events.some((e) => e.type === 'permission_request' && e.id === request.id));
  assert.deepEqual(b.events.findLast((e) => e.type === 'permission_snapshot')?.ids, []);
  b.send({ cmd: 'permission_response', id: request.id, decision: 'allow', req: 2 });
  assert.equal((await b.waitFor((e) => e.req === 2)).code, 'unknown_request');
});

for (const [name, command] of [
  ['trả lời quyền', (id) => ({ cmd: 'permission_response', id, decision: 'allow' })],
  ['bấm Stop', () => ({ cmd: 'interrupt' })],
]) {
  test(`engine báo lỗi khi đang chờ quyền, ${name} → status là error, không kẹt ở working hay blocked`, async () => {
    const sc = await startSidecar({ dataDir: tmpDataDir() });
    try {
      const c = await Client.connect(sc.sock);
      await c.hello();
      await c.subscribe(0);
      c.send({ cmd: 'prompt', text: 'chạy bash rồi crash' });
      const req = await c.waitFor((e) => e.type === 'permission_request');
      await c.waitFor((e) => e.type === 'error' && e.code === 'engine');
      c.send(command(req.id));
      const resolved = await c.waitFor((e) => e.type === 'permission_resolved' && e.id === req.id);
      const status = await c.waitFor((e) => e.type === 'status' && e.seq > resolved.seq);
      assert.equal(status.state, 'error');
      c.close();

      const later = await Client.connect(sc.sock);
      assert.equal((await later.hello()).status, 'error');
      later.close();
    } finally {
      await sc.stop();
    }
  });
}

for (const [name, answer] of [
  ['answered', { cmd: 'permission_response', id: 'perm', decision: 'allow' }],
  ['stopped', { cmd: 'interrupt' }],
]) {
  test(`an agent stays idle when the request of a subagent in the background is ${name}`, { timeout: 15000 }, async (t) => {
    const dataDir = fs.realpathSync(tmpDataDir());
    const sc = await startSidecar({ dataDir, engine: 'claude', binary: fakeCli(dataDir, 'claude') });
    const c = await Client.connect(sc.sock);
    t.after(async () => {
      c.close();
      await sc.stop();
      fs.rmSync(dataDir, { recursive: true, force: true });
    });
    await c.hello();
    await c.subscribe();
    const queue = (id, text) => c.send({ cmd: 'queue_prompt', id: `00000000-0000-4000-8000-00000000000${id}`, text });
    queue(1, 'ask');
    const request = await c.waitFor((e) => e.type === 'permission_request');
    assert.ok(c.events.some((e) => e.type === 'turn_end' && e.seq < request.seq));
    await c.waitFor((e) => e.type === 'status' && e.state === 'blocked');
    c.send({ ...answer, ...(answer.id && { id: request.id }) });
    const { seq } = await c.waitFor((e) => e.type === 'permission_resolved');
    assert.equal((await c.waitFor((e) => e.type === 'status' && e.seq > seq)).state, 'idle');
    // No turn runs, so the next message does not have to wait for one.
    queue(2, 'next');
    await c.waitFor((e) => e.type === 'assistant_message' && e.blocks[0].text === 'GOT next', 3000);
  });
}
