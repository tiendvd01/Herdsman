// A session that goes on with another agent. The app stops the sidecar, writes metadata for the other agent and starts it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { Client, fakeCli, launchFile, startSidecar, tmpDataDir } from './helpers.mjs';

function setup(t) {
  const dataDir = fs.realpathSync(tmpDataDir());
  const binary = fakeCli(dataDir, 'codex');
  const dir = path.join(dataDir, 'sessions/s1');
  const metaFile = path.join(dir, 'meta.json');
  const meta = () => JSON.parse(fs.readFileSync(metaFile, 'utf8'));
  /** The folder of an account. The first provider of a kind has none of its own. */
  const home = (provider) => path.join(dataDir, `home-${provider}`);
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
    dataDir, dir, home, meta, command,
    backgroundTask: `${binary}.mjs.background`,
    client: () => client,
    requests: () => fs.readFileSync(`${binary}.mjs.log`, 'utf8').trim().split('\n').map(JSON.parse),
    /** Writes a session as it was stored before this start. */
    store(meta, events) {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(metaFile, JSON.stringify(meta));
      fs.writeFileSync(path.join(dir, 'events.ndjson'), events.map((event, i) => `${JSON.stringify({ seq: i + 1, ts: i + 1, ...event })}\n`).join(''));
      starts = events.filter(({ type }) => type === 'session_started').length;
    },
    async start(engine, providerId) {
      const own = providerId && providerId !== engine;
      if (own) fs.mkdirSync(home(providerId), { recursive: true });
      sidecar = await startSidecar({
        dataDir, engine, providerId, binary, cwd: dataDir, env: { ...process.env, CODEX_HOME: '' },
        providerFile: own && launchFile(dataDir, { env: { CODEX_HOME: home(providerId) } }),
      });
      client = await Client.connect(sidecar.sock);
      this.hello = await client.hello();
      await client.subscribe(0);
      starts++;
      await client.waitFor(() => client.events.filter(({ type }) => type === 'session_started').length === starts);
    },
    async stop() {
      client.close();
      await sidecar.stop();
    },
    /** What the app does between two agents. Without a provider it is what the app did before there were providers. */
    async switchTo(engine, threadId, providerId) {
      await this.stop();
      fs.writeFileSync(metaFile, JSON.stringify({ engine, provider_id: providerId, cwd: dataDir, permission_mode: 'ask', model: null, session_title: 'Title', ...(threadId && { engine_session_id: threadId }) }));
      await this.start(engine, providerId);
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

test('two accounts of one agent keep their own threads, and each learns what the other one did', { timeout: 60_000 }, async (t) => {
  const s = setup(t);
  const homes = (requests) => [...new Set(requests.map(({ env }) => env.CODEX_HOME))];
  await s.start('codex', 'codex');
  const old = await s.say('remember the word plum');
  assert.equal(old.got, 'GOT remember the word plum');
  const first = s.meta().engine_session_id;
  assert.deepEqual(homes(s.requests()), ['']);

  // After its first turn Codex is also asked for the name of the thread, which can reach the log later than the end of the turn.
  while (s.requests().at(-1).method !== 'thread/read') await delay(10);
  let before = s.requests().length;
  await s.switchTo('codex', undefined, 'work');
  const event = await s.client().waitFor(({ type }) => type === 'agent_switched');
  assert.deepEqual([event.from, event.to, event.from_provider_id, event.to_provider_id, event.seen_seq], ['codex', 'codex', 'codex', 'work', 0]);
  assert.equal(s.hello.provider_id, 'work');
  assert.deepEqual([s.meta().engine, s.meta().provider_id], ['codex', 'work']);
  await s.stop();
  await s.start('codex', 'work');
  assert.equal(s.client().events.filter(({ type }) => type === 'agent_switched').length, 1);
  assert.deepEqual(s.client().events.filter(({ type }) => type === 'session_started').map((e) => e.provider_id), ['codex', 'work', 'work']);

  const { got } = await s.say('which word?');
  assert.ok(got.startsWith(`GOT ${RECORD}`) && got.endsWith('which word?'), got);
  assert.equal(firstEntry(got), 'User: remember the word plum');
  assert.match(got, /Codex: GOT remember the word plum/);
  const refused = await s.command({ cmd: 'edit_prompt', id: randomUUID(), before_seq: old.message.seq, text: 'pear' });
  assert.match(refused.message, /another agent/);
  assert.deepEqual(homes(s.requests().slice(before)), [s.home('work')]);
  const second = s.meta().engine_session_id;
  assert.notEqual(second, first);

  before = s.requests().length;
  await s.switchTo('codex', first, 'codex');
  const back = await s.say('go on');
  assert.equal(firstEntry(back.got), 'User: which word?');
  const later = s.requests().slice(before);
  assert.deepEqual(homes(later), ['']);
  assert.ok(later.some(({ method, params }) => method === 'thread/resume' && params.threadId === first));
  assert.ok(!later.some(({ method }) => method === 'thread/read' || method === 'thread/start'));
});

test('a thread of one account is not looked for in another one', { timeout: 30_000 }, async (t) => {
  const s = setup(t);
  await s.start('codex', 'codex');
  await s.say('one');
  const first = s.meta().engine_session_id;
  await s.stop();
  await assert.rejects(s.start('codex', 'work'), /belongs to another provider/);
  assert.equal(s.meta().engine_session_id, first);
});

test('a session from before there were providers belongs to the first one of its kind', { timeout: 30_000 }, async (t) => {
  const s = setup(t);
  await s.start('codex');
  const message = await s.say('one');
  await s.stop();
  const { provider_id, ...meta } = s.meta();
  assert.equal(provider_id, 'codex');
  const events = fs.readFileSync(path.join(s.dir, 'events.ndjson'), 'utf8').trim().split('\n').map(JSON.parse)
    .map(({ provider_id, ...event }) => event);
  s.store(meta, events);

  await s.start('codex', 'codex');
  assert.ok(!s.client().events.some(({ type }) => type === 'agent_switched'));
  const id = randomUUID();
  const edited = await s.command({ cmd: 'edit_prompt', id, before_seq: message.message.seq, text: 'uno' });
  assert.equal(edited.type, 'ack', edited.message);

  await s.stop();
  s.store(meta, events);
  await assert.rejects(s.start('codex', 'work'), /belongs to another provider/);
  s.store({ ...meta, provider_id: 'work', engine_session_id: undefined }, events);
  await s.start('codex', 'work');
  const event = await s.client().waitFor(({ type }) => type === 'agent_switched');
  assert.deepEqual([event.from_provider_id, event.to_provider_id], ['codex', 'work']);
});

test('a conversation that no agent has run yet belongs to the one that starts, or to the one that the app names', { timeout: 30_000 }, async (t) => {
  const events = [
    { type: 'user_message', text: 'Plan the work', source: 'app', codex_turn_id: 'turn-1' },
    { type: 'assistant_message', message_id: 'm1', blocks: [{ kind: 'text', text: 'Step 1, step 2' }] },
  ];
  const own = setup(t);
  fs.mkdirSync(path.join(own.dataDir, 'codex.mjs.home/test-threads'), { recursive: true });
  fs.writeFileSync(path.join(own.dataDir, 'codex.mjs.home/test-threads/thread-1'), '');
  own.store({ engine_session_id: 'thread-1' }, [...events, { type: 'codex_history_imported' }]);
  await own.start('codex', 'codex');
  const edited = await own.command({ cmd: 'edit_prompt', id: randomUUID(), before_seq: 1, text: 'Plan it again' });
  assert.equal(edited.type, 'ack', edited.message);
  assert.ok(!own.client().events.some(({ type }) => type === 'agent_switched'));

  const other = setup(t);
  other.store({ engine: 'codex', provider_id: 'work', previous: { engine: 'claude', provider_id: 'personal' }, permission_mode: 'ask', model: null }, events);
  await other.start('codex', 'work');
  const event = await other.client().waitFor(({ type }) => type === 'agent_switched');
  assert.deepEqual([event.from, event.to, event.from_provider_id, event.to_provider_id, event.seen_seq], ['claude', 'codex', 'personal', 'work', 0]);
  const refused = await other.command({ cmd: 'edit_prompt', id: randomUUID(), before_seq: 1, text: 'Plan it again' });
  assert.match(refused.message, /another agent/);
  const { got } = await other.say('do step 2');
  assert.equal(firstEntry(got), 'User: Plan the work');
  assert.match(got, /Claude: Step 1, step 2/);
});

test('waiting messages lose a reasoning level that is of another kind of agent, and keep that of the same kind', { timeout: 30_000 }, async (t) => {
  const s = setup(t);
  const queueFile = path.join(s.dir, 'prompt-queue.json');
  /** Goes to another provider while a message waits, and gives back its reasoning level. */
  async function withQueue(id, ...provider) {
    await s.stop();
    fs.writeFileSync(queueFile, JSON.stringify({
      entries: [{ id, text: 'two', attachments: [], effort: 'max', source: 'app', state: 'waiting' }], seen: [id], reason: null,
    }));
    await s.switchTo(...provider);
    return JSON.parse(fs.readFileSync(queueFile, 'utf8')).entries[0].effort;
  }
  await s.start('echo');
  await s.say('one');
  const id = randomUUID();
  assert.equal(await withQueue(id, 'codex', undefined, 'work'), undefined);
  await s.command({ cmd: 'resume_prompt_queue' });
  const sent = await s.client().waitFor((event) => event.submission_id === id);
  assert.equal(sent.type, 'user_message', sent.message);

  assert.equal(await withQueue(randomUUID(), 'codex', undefined, 'codex'), 'max');
});

test('a switch that the app takes back leaves the reasoning level of a waiting message', { timeout: 30_000 }, async (t) => {
  const s = setup(t);
  const file = (name) => path.join(s.dir, name);
  const effort = () => JSON.parse(fs.readFileSync(file('prompt-queue.json'), 'utf8')).entries[0].effort;
  await s.start('echo');
  await s.command({ cmd: 'prompt', text: 'slow answer' });
  await s.command({ cmd: 'queue_prompt', id: randomUUID(), text: 'two', reasoning_effort: 'max' });
  await s.command({ cmd: 'interrupt' });
  await s.client().waitFor((event) => event.type === 'turn_end');
  await s.stop();
  // The app keeps these for the case that the other agent does not start, and the other agent has already written its own.
  const kept = ['meta.json', 'prompt-queue.json'].map((name) => [name, fs.readFileSync(file(name))]);
  await s.switchTo('codex', undefined, 'work');
  assert.equal(effort(), undefined);
  await s.stop();
  for (const [name, bytes] of kept) fs.writeFileSync(file(name), bytes);
  // The log still names the other agent last.
  await s.start('echo');
  assert.equal(effort(), 'max');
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

test('sleep_if_idle refuses like shutdown_if_idle and ends as asleep', { timeout: 30_000 }, async (t) => {
  const s = setup(t);
  await s.start('echo');
  await s.command({ cmd: 'prompt', text: 'slow answer' });
  assert.equal((await s.command({ cmd: 'sleep_if_idle' })).code, 'agent_busy');
  await s.client().waitFor((event) => event.type === 'status' && event.state === 'idle', 10_000);
  assert.equal((await s.command({ cmd: 'sleep_if_idle' })).type, 'ack');
  const asleep = await s.client().waitFor((event) => event.type === 'status' && event.state === 'done');
  assert.equal(asleep.kind, 'asleep');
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
