// A session that goes on with another agent. The app stops the sidecar, writes metadata for the other agent and starts it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client, startSidecar, tmpDataDir } from './helpers.mjs';

const CODEX = fileURLToPath(new URL('./fixtures/fake-codex.mjs', import.meta.url));

function setup(t) {
  const dataDir = fs.realpathSync(tmpDataDir());
  const codexBinary = path.join(dataDir, 'codex');
  fs.writeFileSync(codexBinary, `#!/bin/sh\nexec "${process.execPath}" "${codexBinary}.mjs" "$@"\n`, { mode: 0o700 });
  fs.copyFileSync(CODEX, `${codexBinary}.mjs`);
  const metaFile = path.join(dataDir, 'sessions/s1/meta.json');
  const meta = () => JSON.parse(fs.readFileSync(metaFile, 'utf8'));
  let sidecar;
  let client;
  let starts = 0;
  t.after(async () => {
    client?.close();
    await sidecar?.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });
  const command = (cmd) => {
    const req = randomUUID();
    client.send({ ...cmd, req });
    return client.waitFor((event) => event.req === req, 10_000);
  };
  return {
    meta, command,
    backgroundTask: `${codexBinary}.mjs.background`,
    client: () => client,
    requests: () => fs.readFileSync(`${codexBinary}.mjs.log`, 'utf8').trim().split('\n').map(JSON.parse),
    async start(engine) {
      sidecar = await startSidecar({ dataDir, engine, codexBinary, cwd: dataDir });
      client = await Client.connect(sidecar.sock);
      await client.hello();
      await client.subscribe(0);
      starts++;
      await client.waitFor(() => client.events.filter(({ type }) => type === 'session_started').length === starts);
    },
    async stop() {
      client.close();
      await sidecar.stop();
    },
    /** What the app does between two agents. */
    async switchTo(engine, threadId) {
      await this.stop();
      fs.writeFileSync(metaFile, JSON.stringify({ engine, cwd: dataDir, permission_mode: 'ask', model: null, session_title: 'Title', ...(threadId && { engine_session_id: threadId }) }));
      await this.start(engine);
    },
    /** Sends a message and gives back what the agent got. */
    async say(text) {
      const id = randomUUID();
      const reply = await command({ cmd: 'queue_prompt', id, text });
      assert.equal(reply.type, 'ack', reply.message);
      const message = await client.waitFor((event) => event.type === 'user_message' && event.submission_id === id, 10_000);
      const answer = await client.waitFor((event) => event.type === 'assistant_message' && event.seq > message.seq, 10_000);
      await client.waitFor((event) => event.type === 'turn_end' && event.seq > answer.seq, 10_000);
      await client.waitFor((event) => event.type === 'status' && event.state === 'idle' && event.seq > answer.seq, 10_000);
      return { message, got: answer.blocks[0].text };
    },
  };
}
const RECORD = '<earlier_conversation>';
// The test agents answer with what they got, so a later part of a record can hold an earlier one.
const firstEntry = (got) => got.split('\n\n').find((part) => /^(User|Codex|Echo): /.test(part));

test('the first message after a switch tells the agent what happened, also after a restart', { timeout: 60_000 }, async (t) => {
  const s = setup(t);
  await s.start('echo');
  await s.say('remember the word plum');
  const echo = s.meta().engine_session_id;

  await s.switchTo('codex');
  const event = await s.client().waitFor(({ type }) => type === 'agent_switched');
  assert.deepEqual([event.from, event.to, event.seen_seq], ['echo', 'codex', 0]);
  await s.client().waitFor(({ type, model }) => type === 'engine_session' && model === 'test-model');
  await s.stop();
  await s.start('codex');
  // Codex had not saved the thread, so it starts another one and the switch is not written again.
  await s.client().waitFor(({ type, seq }) => type === 'engine_session' && seq > s.client().events.findLast((e) => e.type === 'session_started').seq);
  assert.equal(s.client().events.filter(({ type }) => type === 'agent_switched').length, 1);

  assert.equal((await s.say('/review')).got, 'GOT /review');
  const first = await s.say('which word?');
  assert.equal(first.message.text, 'which word?');
  assert.ok(first.got.startsWith(`GOT ${RECORD}`), first.got);
  assert.match(first.got, /User: remember the word plum/);
  assert.ok(first.got.endsWith('The new message follows.\n\nwhich word?'));
  assert.equal((await s.say('thanks')).got, 'GOT thanks');
  const codex = s.meta().engine_session_id;

  // Echo goes on in its thread and only learns what Codex did.
  await s.switchTo('echo', echo);
  assert.equal(s.meta().engine_session_id, echo);
  const back = await s.say('go on');
  assert.equal(firstEntry(back.got), 'User: /review');
  assert.match(back.got, /User: which word\?/);
  assert.match(back.got, /Codex: GOT thanks/);

  // Codex returns to its saved thread without reading it into the conversation again.
  const before = s.requests().length;
  await s.switchTo('codex', codex);
  const again = await s.say('and now?');
  assert.equal(firstEntry(again.got), 'User: go on');
  const later = s.requests().slice(before).map(({ method, params }) => [method, params.threadId]);
  assert.ok(later.some(([method, id]) => method === 'thread/resume' && id === codex));
  assert.ok(!later.some(([method]) => method === 'thread/read' || method === 'thread/start'));
});

test('an agent whose thread is gone gets the whole conversation', { timeout: 30_000 }, async (t) => {
  const s = setup(t);
  await s.start('echo');
  await s.say('one');
  await s.switchTo('codex');
  await s.say('two');
  await s.switchTo('echo');
  const { got } = await s.say('three');
  assert.match(got, /User: one/);
  assert.match(got, /User: two/);
});

test('a stay without a message changes nothing for the agent that returns', { timeout: 30_000 }, async (t) => {
  const s = setup(t);
  await s.start('echo');
  await s.say('one');
  const echo = s.meta().engine_session_id;
  await s.switchTo('codex');
  await s.switchTo('echo', echo);
  assert.doesNotMatch((await s.say('two')).got, /earlier_conversation/);
});

test('only messages since the switch can be edited, and the first one brings the record again', { timeout: 30_000 }, async (t) => {
  const s = setup(t);
  await s.start('echo');
  const old = await s.say('one');
  await s.switchTo('codex');
  const first = await s.say('two');
  const refused = await s.command({ cmd: 'edit_prompt', id: randomUUID(), before_seq: old.message.seq, text: 'uno' });
  assert.match(refused.message, /another agent/);

  const id = randomUUID();
  const reply = await s.command({ cmd: 'edit_prompt', id, before_seq: first.message.seq, text: 'zwei' });
  assert.equal(reply.type, 'ack', reply.message);
  const message = await s.client().waitFor((event) => event.submission_id === id);
  assert.equal(message.text, 'zwei');
  const answer = await s.client().waitFor((event) => event.type === 'assistant_message' && event.seq > message.seq);
  assert.ok(answer.blocks[0].text.startsWith(`GOT ${RECORD}`));
  assert.doesNotMatch(answer.blocks[0].text, /User: two/);
});

test('shutdown_if_idle leaves a busy agent alone and stops an idle one', { timeout: 30_000 }, async (t) => {
  const s = setup(t);
  await s.start('echo');
  await s.command({ cmd: 'prompt', text: 'slow answer' });
  assert.equal((await s.command({ cmd: 'shutdown_if_idle' })).code, 'agent_busy');
  const queued = randomUUID();
  await s.command({ cmd: 'queue_prompt', id: queued, text: 'bash please' });
  await s.command({ cmd: 'interrupt' });
  await s.client().waitFor((event) => event.type === 'prompt_queue' && event.reason);
  await s.client().waitFor((event) => event.type === 'turn_end');
  assert.equal((await s.command({ cmd: 'shutdown_if_idle' })).code, 'agent_busy', 'a message waits');
  await s.command({ cmd: 'resume_prompt_queue' });
  const request = await s.client().waitFor((event) => event.type === 'permission_request', 10_000);
  assert.equal((await s.command({ cmd: 'shutdown_if_idle' })).code, 'agent_busy', 'a request is open');
  await s.command({ cmd: 'permission_response', id: request.id, decision: 'deny' });
  await s.client().waitFor((event) => event.type === 'status' && event.state === 'idle' && event.seq > request.seq, 10_000);
  assert.equal((await s.command({ cmd: 'shutdown_if_idle' })).type, 'ack');
  await s.client().waitFor((event) => event.type === 'status' && event.state === 'done');
});

test('shutdown_if_idle waits for a background task', { timeout: 30_000 }, async (t) => {
  const s = setup(t);
  await s.start('codex');
  await s.say('start the server');
  fs.writeFileSync(s.backgroundTask, '');
  const refused = await s.command({ cmd: 'shutdown_if_idle' });
  assert.equal(refused.code, 'background_tasks', refused.message);
  assert.equal((await s.say('still here?')).got, 'GOT still here?');
  fs.rmSync(s.backgroundTask);
  assert.equal((await s.command({ cmd: 'shutdown_if_idle' })).type, 'ack');
});
