// Smoke test Agent SDK: một lượt prompt với Claude thật → assistant_message + turn_end.
// Bỏ qua khi HERDSMAN_SKIP_SMOKE=1 (CI không có tài khoản Claude).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CLAUDE_SMOKE_MODEL, Client, startSidecar, tmpDataDir } from './helpers.mjs';

// Smoke tests talk to real Claude; the cheapest model keeps them affordable.
test('Claude Agent SDK đọc tệp đính kèm của tin đang chờ', { skip: process.env.HERDSMAN_SKIP_SMOKE === '1', timeout: 120000 }, async () => {
  const dataDir = tmpDataDir();
  const cwd = path.join(dataDir, 'workspace');
  fs.mkdirSync(cwd);
  const sc = await startSidecar({ dataDir, cwd, engine: 'claude', model: CLAUDE_SMOKE_MODEL });
  let c;
  try {
    c = await Client.connect(sc.sock);
    await c.hello();
    await c.subscribe(0);
    c.send({ cmd: 'list_models', req: 100 });
    const models = await c.waitFor((e) => e.req === 100);
    assert.ok(models.context_window > 0, 'context window is available before the first prompt');
    c.send({ cmd: 'claude_prompt_with_effort', reasoning_effort: 'low', text: 'Chỉ trả lời đúng một chữ: OK' });
    await c.waitFor((e) => e.type === 'user_message');
    const queued = randomUUID();
    const marker = randomUUID();
    c.send({
      cmd: 'queue_prompt_with_files', id: queued,
      text: 'Use Read on the attached file and reply with its exact contents.',
      files: [{ name: 'marker.txt', data_b64: Buffer.from(marker).toString('base64') }],
      reasoning_effort: 'low', req: 101,
    });
    assert.equal((await c.waitFor((e) => e.req === 101)).type, 'ack');
    const end = await c.waitFor((e) => e.type === 'turn_end' || e.type === 'error', 110000);
    assert.equal(end.type, 'turn_end', JSON.stringify(c.events.filter((e) => e.type === 'error')));
    const status = await c.waitFor((e) => e.type === 'status' && e.seq > end.seq, 10000);
    assert.equal(status.state, 'idle');
    assert.equal(status.kind, 'turn_complete');
    const msg = c.events.find((e) => e.type === 'assistant_message');
    assert.ok(msg, 'có assistant_message');
    assert.match(msg.blocks.map((b) => b.text).join(''), /OK/i);
    assert.ok(c.events.some((e) => e.type === 'engine_session' && e.engine_session_id), 'có id session engine');
    assert.ok(c.events.some((e) => e.type === 'delta'), 'có stream delta');
    const followUp = await c.waitFor((e) => e.type === 'user_message' && e.submission_id === queued, 15000);
    assert.ok(followUp.seq > end.seq);
    assert.equal(followUp.files[0].name, 'marker.txt');
    const result = await c.waitFor((e) => e.seq > followUp.seq &&
      (e.type === 'turn_end' || (e.type === 'permission_request' && e.tool === 'Read')), 30000);
    if (result.type === 'permission_request') {
      c.send({ cmd: 'permission_response', id: result.id, decision: 'allow' });
    }
    const secondEnd = result.type === 'turn_end' ? result :
      await c.waitFor((e) => e.type === 'turn_end' && e.seq > followUp.seq, 30000);
    assert.equal(secondEnd.is_error, false);
    const replies = c.events.filter((e) => e.type === 'assistant_message' && e.seq > followUp.seq);
    assert.ok(replies.some((e) => e.blocks.some((block) => block.kind === 'text' && block.text.includes(marker))));
    const usage = await c.waitFor((e) => e.type === 'usage_snapshot' && e.seq > end.seq && e.context_tokens?.used > 0);
    assert.ok(usage.context_tokens.max > 0);
  } finally {
    c?.close();
    await sc.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

async function waitForBashOutput(client, marker, fromSeq = 0) {
  const hasOutput = (e) => e.seq > fromSeq && e.type === 'shell_update' && e.output?.includes(marker);
  const first = await client.waitFor((e) => hasOutput(e) || (e.seq > fromSeq && e.type === 'permission_request' && e.tool === 'Bash'), 60000);
  if (first.type === 'shell_update') return first;
  assert.ok(!client.events.some((e) => e.seq > fromSeq && e.type === 'shell_update'));
  client.send({ cmd: 'permission_response', id: first.id, decision: 'allow' });
  return client.waitFor((e) => hasOutput(e) && e.tool_use_id === first.tool_use_id, 10000);
}

test('Claude sends Bash output during execution and replays output after reconnect', { skip: process.env.HERDSMAN_SKIP_SMOKE === '1', timeout: 120000 }, async () => {
  const sc = await startSidecar({ dataDir: tmpDataDir(), engine: 'claude', model: CLAUDE_SMOKE_MODEL });
  const clients = [];
  try {
    async function connect(from) {
      const client = await Client.connect(sc.sock);
      clients.push(client);
      await client.hello();
      await client.subscribe(from);
      return client;
    }

    const c = await connect(0);
    c.send({ cmd: 'prompt', text: "Use Bash to run exactly this one foreground command, preserving the failing exit code: printf 'herdsman-start\\n'; sleep 3; printf 'herdsman-away\\n'; sleep 5; printf 'herdsman-error\\n' >&2; exit 3. Do not run any other command." });
    const first = await waitForBashOutput(c, 'herdsman-start');
    assert.ok(!c.events.some((e) => e.type === 'tool_result' && e.tool_use_id === first.tool_use_id));
    c.close();

    await new Promise((resolve) => setTimeout(resolve, 4200));
    const next = await connect(first.seq);
    const away = await next.waitFor((e) => e.type === 'shell_update' && e.output?.includes('herdsman-away'));
    const live = next.events.find((e) => e.type === 'live');
    assert.ok(next.events.indexOf(away) < next.events.indexOf(live), 'output while away arrived during replay');
    const failed = await next.waitFor((e) => e.type === 'shell_update' && e.tool_use_id === first.tool_use_id && e.status === 'failed', 12000);
    const result = await next.waitFor((e) => e.type === 'tool_result' && e.tool_use_id === first.tool_use_id);
    assert.match(result.content, /herdsman-error/);
    next.close();

    const history = await connect(0);
    assert.ok(history.events.some((e) => e.seq === failed.seq));
    assert.ok(history.events.some((e) => e.seq === result.seq));
    const turn = await history.waitFor((e) => e.type === 'turn_end' && e.seq > result.seq, 20000);
    history.send({ cmd: 'prompt', text: "Use Bash to run exactly this one foreground command: printf 'herdsman-success\\n'; sleep 6. Do not run any other command." });
    const firstSuccess = await waitForBashOutput(history, 'herdsman-success', turn.seq);
    assert.notEqual(firstSuccess.tool_use_id, first.tool_use_id);
    await history.waitFor((e) => e.type === 'shell_update' && e.tool_use_id === firstSuccess.tool_use_id && e.status === 'success', 15000);
  } finally {
    for (const c of clients) c.close();
    await sc.stop();
  }
});

test('Claude keeps Bash output when the user interrupts a foreground command', { skip: process.env.HERDSMAN_SKIP_SMOKE === '1', timeout: 90000 }, async () => {
  const sc = await startSidecar({ dataDir: tmpDataDir(), engine: 'claude', model: CLAUDE_SMOKE_MODEL });
  let c;
  try {
    c = await Client.connect(sc.sock);
    await c.hello();
    await c.subscribe(0);
    c.send({ cmd: 'prompt', text: "Use Bash to run exactly this one foreground command: printf 'herdsman-before-interrupt\\n'; sleep 25. Do not run any other command." });
    const first = await waitForBashOutput(c, 'herdsman-before-interrupt');
    c.send({ cmd: 'interrupt' });
    await c.waitFor((e) => e.type === 'shell_update' && e.tool_use_id === first.tool_use_id && e.status === 'interrupted', 10000);
    const lastOutput = c.events.filter((e) => e.type === 'shell_update' && e.tool_use_id === first.tool_use_id && typeof e.output === 'string').at(-1);
    assert.match(lastOutput.output, /herdsman-before-interrupt/);
  } finally {
    c?.close();
    await sc.stop();
  }
});

test('Claude Bash finds tools on the PATH the app passes, not the launcher PATH', { skip: process.env.HERDSMAN_SKIP_SMOKE === '1' || process.platform === 'win32', timeout: 90000 }, async () => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'hsa-bin-'));
  fs.writeFileSync(path.join(bin, 'herdsman-path-probe'), "#!/bin/sh\nprintf 'herdsman-path-found\\n'\n", { mode: 0o755 });
  // hc launches the sidecar with a bare PATH (as in a GUI launch); only --path carries the tool.
  const sc = await startSidecar({
    dataDir: tmpDataDir(), engine: 'claude', model: CLAUDE_SMOKE_MODEL,
    env: { ...process.env, PATH: '/usr/bin:/bin' },
    pathEnv: `${bin}:${process.env.PATH}`,
  });
  let c;
  try {
    c = await Client.connect(sc.sock);
    await c.hello();
    await c.subscribe(0);
    c.send({ cmd: 'prompt', text: 'Use Bash to run exactly this one command: herdsman-path-probe. Do not run any other command.' });
    const request = await c.waitFor((e) => e.type === 'permission_request' && e.tool === 'Bash', 60000);
    c.send({ cmd: 'permission_response', id: request.id, decision: 'allow' });
    const result = await c.waitFor((e) => e.type === 'tool_result' && e.tool_use_id === request.tool_use_id, 20000);
    assert.equal(result.is_error, false);
    assert.match(result.content, /herdsman-path-found/);
  } finally {
    c?.close();
    await sc.stop();
    fs.rmSync(bin, { recursive: true, force: true });
  }
});

test('Claude session commands return a resumable fork, and a side chat knows the conversation', {
  skip: process.env.HERDSMAN_SKIP_SMOKE === '1', timeout: 90000,
}, async () => {
  const { getSessionMessages } = await import('@anthropic-ai/claude-agent-sdk');
  const { probes } = await import('../src/providers/claude/probes.mjs');
  const dataDir = tmpDataDir();
  const cwd = path.join(dataDir, 'workspace');
  fs.mkdirSync(cwd);
  const sc = await startSidecar({ dataDir, cwd, engine: 'claude', model: CLAUDE_SMOKE_MODEL });
  let client;
  let side;
  let aside;
  try {
    client = await Client.connect(sc.sock);
    await client.hello();
    await client.subscribe(0);
    client.send({ cmd: 'fork_session', req: 1 });
    assert.equal((await client.waitFor((e) => e.req === 1)).type, 'error');
    client.send({ cmd: 'prompt', text: 'The config is basalt-6193.toml. Acknowledge with OK.' });
    const started = await client.waitFor((e) => e.type === 'engine_session' && e.engine_session_id, 25000);
    await client.waitFor((e) => e.type === 'status' && e.kind === 'turn_complete', 35000);

    const copy = await probes.fork({ cwd }, started.engine_session_id);
    fs.mkdirSync(path.join(dataDir, 'sessions/side'), { recursive: true });
    fs.writeFileSync(path.join(dataDir, 'sessions/side/meta.json'), JSON.stringify({ engine_session_id: copy }));
    side = await startSidecar({ dataDir, sid: 'side', cwd, engine: 'claude', model: CLAUDE_SMOKE_MODEL, sideChat: true });
    aside = await Client.connect(side.sock);
    await aside.hello();
    await aside.subscribe(0);
    aside.send({ cmd: 'prompt', text: 'Name the config file exactly.' });
    const answer = await aside.waitFor((e) => e.type === 'assistant_message' && e.blocks.some(({ kind }) => kind === 'text'), 30000);
    assert.match(JSON.stringify(answer.blocks), /basalt-6193\.toml/);

    client.send({ cmd: 'fork_session', req: 3 });
    const fork = await client.waitFor((e) => e.req === 3);
    assert.equal(fork.type, 'forked', JSON.stringify(fork));
    assert.notEqual(fork.engine_session_id, started.engine_session_id);
    assert.equal(fork.permission_mode, 'ask');
    assert.ok(fork.model);
    for (const id of [started.engine_session_id, fork.engine_session_id]) {
      const messages = await getSessionMessages(id, { dir: cwd });
      const users = messages.filter(({ type }) => type === 'user');
      assert.equal(users.length, 1);
      assert.match(JSON.stringify(users[0]), /basalt-6193\.toml/);
    }
  } finally {
    client?.close();
    aside?.close();
    await sc.stop();
    await side?.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
