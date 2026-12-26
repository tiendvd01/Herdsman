// A side chat goes on from a copy of the conversation of its session.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SIDE_CHAT_NOTE } from '../src/conductor.mjs';
import { Client, fakeCli, launchFile, startSidecar, tmpDataDir } from './helpers.mjs';

const THREAD = '00000000-0000-4000-8000-000000000001';

function folder(t) {
  const dir = fs.realpathSync(tmpDataDir());
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('the first message of a side chat tells Claude where it is, and the log keeps what the user wrote', { timeout: 30_000 }, async (t) => {
  const dataDir = folder(t);
  const dir = path.join(dataDir, 'sessions/side');
  fs.mkdirSync(dir, { recursive: true });
  // As the app leaves a side chat that has no message yet.
  fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify({ engine_session_id: THREAD, model: null, permission_mode: 'ask', fast_mode: false }));
  fs.writeFileSync(path.join(dir, 'events.ndjson'), `${JSON.stringify({ seq: 1, ts: 1, type: 'status', state: 'done', kind: 'asleep' })}\n`);
  const binary = fakeCli(dataDir, 'claude');
  let sidecar;
  let client;
  t.after(async () => {
    client?.close();
    await sidecar?.stop();
  });
  const start = async () => {
    client?.close();
    await sidecar?.stop();
    const providerFile = launchFile(dataDir, { env: { CLAUDE_CONFIG_DIR: dataDir } });
    sidecar = await startSidecar({ dataDir, sid: 'side', cwd: dataDir, engine: 'claude', binary, providerFile, sideChat: true });
    client = await Client.connect(sidecar.sock);
    await client.hello();
    await client.subscribe(0);
  };
  /** Sends a message and gives back what Claude got. */
  const say = async (text) => {
    const id = randomUUID();
    client.send({ cmd: 'queue_prompt', id, text });
    const message = await client.waitFor((event) => event.type === 'user_message' && event.submission_id === id);
    const answer = await client.waitFor((event) => event.type === 'assistant_message' && event.seq > message.seq);
    await client.waitFor((event) => event.type === 'status' && event.state === 'idle' && event.seq > answer.seq);
    return [message.text, answer.blocks[0].text];
  };

  await start();
  // Claude only knows a command at the start of a message.
  assert.deepEqual(await say('/review'), ['/review', 'GOT /review']);
  assert.deepEqual(await say('Which config?'), ['Which config?', `GOT ${SIDE_CHAT_NOTE}\n\nWhich config?`]);
  assert.deepEqual(await say('And why?'), ['And why?', 'GOT And why?']);
  await start();
  assert.deepEqual(await say('Since when?'), ['Since when?', 'GOT Since when?']);
  const [{ args }] = fs.readFileSync(`${binary}.mjs.log`, 'utf8').trim().split('\n').map(JSON.parse);
  assert.ok(args.includes(`--resume=${THREAD}`), args.join(' '));
});

test('a conversation is copied as far as it is written', (t) => {
  const dir = folder(t);
  const transcripts = path.join(dir, 'projects', dir.replace(/[^a-zA-Z0-9]/g, '-'));
  fs.mkdirSync(transcripts, { recursive: true });
  const entry = (n, type, content) => ({
    uuid: `00000000-0000-4000-8000-0000000000${10 + n}`, parentUuid: n ? `00000000-0000-4000-8000-0000000000${9 + n}` : null,
    type, sessionId: THREAD, cwd: dir, timestamp: '2026-01-02T03:04:05.000Z', message: { id: `msg-${n}`, role: type, content },
  });
  // Its last command has no result yet.
  const original = [
    entry(0, 'user', 'Run the tests'),
    entry(1, 'assistant', [{ type: 'text', text: 'They run.' }, { type: 'tool_use', id: 'tool-1', name: 'Bash', input: { command: 'pnpm test' } }]),
  ].map((line) => `${JSON.stringify(line)}\n`).join('');
  fs.writeFileSync(path.join(transcripts, `${THREAD}.jsonl`), original);
  const fork = (id) => {
    const launch = { binary: 'claude', args: [], env: { CLAUDE_CONFIG_DIR: dir }, unset: [] };
    const probe = fileURLToPath(new URL('../src/probe.mjs', import.meta.url));
    return spawnSync(process.execPath, [probe, 'claude', 'fork', id], { cwd: dir, input: JSON.stringify(launch), encoding: 'utf8', timeout: 20_000 });
  };

  const { status, stdout, stderr } = fork(THREAD);
  assert.equal(status, 0, stderr);
  const copy = JSON.parse(stdout);
  assert.match(copy, /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
  assert.notEqual(copy, THREAD);
  const messages = fs.readFileSync(path.join(transcripts, `${copy}.jsonl`), 'utf8').trim().split('\n').map(JSON.parse).filter(({ message }) => message);
  assert.deepEqual(messages.map(({ message }) => message.content), original.trim().split('\n').map((line) => JSON.parse(line).message.content));
  assert.equal(fs.readFileSync(path.join(transcripts, `${THREAD}.jsonl`), 'utf8'), original);

  const missing = fork('00000000-0000-4000-8000-0000000000ff');
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /not found/i);
});
