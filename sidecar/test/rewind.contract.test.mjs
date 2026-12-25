// An edit changes the conversation of the agent and the log of the session. A journal in the metadata holds both together.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { Client, fakeCli, launchFile, startSidecar, tmpDataDir } from './helpers.mjs';

const THREAD = '00000000-0000-4000-8000-000000000001';
const NEXT_THREAD = '00000000-0000-4000-8000-000000000002';
const KEPT = '00000000-0000-4000-8000-000000000011';
const TYPO = '00000000-0000-4000-8000-000000000012';
const EDIT = '00000000-0000-4000-8000-000000000013';

function setup(t, engine) {
  const dataDir = fs.realpathSync(tmpDataDir());
  const dir = path.join(dataDir, 'sessions/s1');
  fs.mkdirSync(dir, { recursive: true });
  const binary = fakeCli(dataDir, engine);
  let sidecar;
  t.after(async () => {
    await sidecar?.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });
  return {
    dataDir, dir, binary,
    meta: () => JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf8')),
    log: () => fs.readFileSync(path.join(dir, 'events.ndjson'), 'utf8').trim().split('\n').map(JSON.parse),
    write(meta, events) {
      fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify({ engine, cwd: dataDir, permission_mode: 'ask', model: null, inherited_model: false, ...meta }));
      fs.writeFileSync(path.join(dir, 'events.ndjson'), events.map((event, i) => `${JSON.stringify({ seq: i + 1, ts: i + 1, ...event })}\n`).join(''));
    },
    /** What Claude Code stores: the conversation of a thread, one prompt after the other. */
    transcript(thread, ...prompts) {
      const folder = path.join(dataDir, 'projects', dataDir.replace(/[^a-zA-Z0-9]/g, '-'));
      fs.mkdirSync(folder, { recursive: true });
      fs.writeFileSync(path.join(folder, `${thread}.jsonl`), prompts.map(([uuid, text], i) => `${JSON.stringify({
        uuid, parentUuid: prompts[i - 1]?.[0] ?? null, type: 'user', sessionId: thread, cwd: dataDir,
        timestamp: new Date().toISOString(), message: { role: 'user', content: [{ type: 'text', text }] },
      })}\n`).join(''));
    },
    async start() {
      // The recovery already reads the conversations of the provider, so it needs the folder of the launch file.
      const providerFile = launchFile(dataDir, { env: { CLAUDE_CONFIG_DIR: dataDir, CODEX_HOME: dataDir } });
      sidecar = await startSidecar({ dataDir, cwd: dataDir, engine, binary, providerFile });
      const client = await Client.connect(sidecar.sock);
      await client.hello();
      await client.subscribe();
      return client;
    },
    async stop(client) {
      client.close();
      await sidecar.stop();
    },
  };
}

const started = (engine) => ({ type: 'session_started', engine, model: null, cwd: '/', permission_mode: 'ask', resumed: false });
const user = (text, extra) => ({ type: 'user_message', text, images: [], source: 'app', ...extra });
/** The events that a start has added to a log of this length, without those that every start writes. */
const added = (events, length) => events.slice(length).filter(({ type }) => ['history_rewind', 'user_message', 'error'].includes(type))
  .map(({ type, before_seq, edit_id, text, submission_id, code }) => JSON.parse(JSON.stringify({ type, before_seq, edit_id, text, submission_id, code })));

test('Claude finishes or drops an edit that a crash has left behind', { timeout: 30_000 }, async (t) => {
  const events = [started('claude'), user('Keep this', { submission_id: KEPT }), user('Typo', { submission_id: TYPO })];
  const pending = {
    id: EDIT, before_seq: 3, session_id: NEXT_THREAD,
    message: { text: 'Fixed', source: 'app', submission_id: EDIT, images: [], files: [] },
  };
  const mark = { type: 'history_rewind', before_seq: 3, edit_id: EDIT };
  const fixed = user('Fixed', { submission_id: EDIT });
  for (const [name, stored, log, expected, thread] of [
    ['Claude has the message', [[KEPT, 'Keep this'], [EDIT, 'Fixed']], events, [mark, { type: 'user_message', text: 'Fixed', submission_id: EDIT }], NEXT_THREAD],
    ['Claude does not have it', [[KEPT, 'Keep this']], events, [], THREAD],
    ['the log was marked already', [], [...events, mark], [{ type: 'user_message', text: 'Fixed', submission_id: EDIT }], NEXT_THREAD],
    ['the log has it too', [[EDIT, 'Fixed']], [...events, mark, fixed], [], THREAD],
  ]) {
    await t.test(name, async (t) => {
      const s = setup(t, 'claude');
      s.write({ engine_session_id: THREAD, pending_claude_rewind: pending }, log);
      s.transcript(NEXT_THREAD, ...stored);
      const client = await s.start();
      assert.deepEqual(added(s.log(), log.length), expected);
      assert.equal(s.meta().pending_claude_rewind, null);
      assert.equal(s.meta().engine_session_id, thread);
      await s.stop(client);
    });
  }
});

test('Codex marks an edit after a crash only when its thread has lost the turn', { timeout: 30_000 }, async (t) => {
  const events = [started('codex'), { type: 'codex_history_imported' }, user('Typo', { codex_turn_id: 'turn-1' })];
  const mark = { type: 'history_rewind', before_seq: 3, edit_id: EDIT };
  for (const [name, turn_id, log, expected] of [
    ['the turn is gone', 'turn-0', events, [mark]],
    ['the turn is still there', 'turn-1', events, []],
    ['the log was marked already', 'turn-0', [...events, mark], []],
  ]) {
    await t.test(name, async (t) => {
      const s = setup(t, 'codex');
      fs.mkdirSync(path.join(s.dataDir, 'test-threads'));
      fs.writeFileSync(path.join(s.dataDir, 'test-threads/thread-1'), '');
      s.write({ engine_session_id: 'thread-1', pending_codex_rewind: { before_seq: 3, edit_id: EDIT, turn_id } }, log);
      const client = await s.start();
      assert.deepEqual(added(s.log(), log.length), expected);
      assert.equal(s.meta().pending_codex_rewind, null);
      await s.stop(client);
    });
  }
  await t.test('Codex cannot say it, so the journal stays', async (t) => {
    const s = setup(t, 'codex');
    const pending = { before_seq: 3, edit_id: EDIT, turn_id: 'turn-0' };
    s.write({ engine_session_id: 'thread-1', pending_codex_rewind: pending }, events);
    const client = await s.start();
    assert.deepEqual(added(s.log(), events.length), [{ type: 'error', code: 'rewind_recovery' }]);
    assert.deepEqual(s.meta().pending_codex_rewind, pending);
    client.send({ cmd: 'prompt', text: 'go on', req: 1 });
    assert.equal((await client.waitFor((event) => event.req === 1)).code, 'rewind_recovery');
    await s.stop(client);
  });
});

test('an edit in Claude changes the log when Claude has the message, and not when Claude ends', { timeout: 30_000 }, async (t) => {
  const s = setup(t, 'claude');
  s.write({ engine_session_id: THREAD }, [started('claude'), user('Keep this', { submission_id: KEPT }), user('Typo', { submission_id: TYPO })]);
  s.transcript(THREAD, [KEPT, 'Keep this'], [TYPO, 'Typo']);
  let client = await s.start();
  const edit = (id, text) => {
    client.send({ cmd: 'edit_prompt', id, before_seq: 3, text, req: id });
    return client.waitFor((event) => event.req === id, 10_000);
  };

  const lost = await edit(randomUUID(), 'die');
  assert.match(lost.message, /Could not confirm/);
  assert.equal(s.log().some(({ type }) => type === 'history_rewind'), false);
  assert.equal(s.meta().pending_claude_rewind, null);

  // A failed agent takes no edits until the session starts again.
  await s.stop(client);
  client = await s.start();
  const { length } = s.log();
  const reply = edit(EDIT, 'hold');
  for (let i = 0; i < 250 && !s.meta().pending_claude_rewind; i++) await delay(20);
  assert.deepEqual(s.meta().pending_claude_rewind, {
    id: EDIT, before_seq: 3, session_id: THREAD,
    message: { text: 'hold', source: 'app', submission_id: EDIT, images: [], files: [] },
  });
  assert.equal(s.log().some(({ type }) => type === 'history_rewind'), false);
  fs.writeFileSync(path.join(s.dataDir, 'release'), '');
  assert.equal((await reply).type, 'ack', JSON.stringify(await reply));
  assert.deepEqual(added(s.log(), length), [
    { type: 'history_rewind', before_seq: 3, edit_id: EDIT }, { type: 'user_message', text: 'hold', submission_id: EDIT },
  ]);
  assert.equal(s.meta().pending_claude_rewind, null);
  const { args } = fs.readFileSync(`${s.binary}.mjs.log`, 'utf8').trim().split('\n').map(JSON.parse).at(-1);
  assert.ok(args.includes(`--resume=${THREAD}`) && args.includes(`--resume-session-at=${KEPT}`), args.join(' '));
  await s.stop(client);
});
