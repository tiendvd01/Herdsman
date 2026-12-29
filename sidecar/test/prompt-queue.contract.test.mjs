import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Client, fakeCli, startSidecar, tmpDataDir } from './helpers.mjs';

async function connect(sidecar) {
  const client = await Client.connect(sidecar.sock);
  await client.hello();
  await client.subscribe();
  return client;
}

async function command(client, cmd) {
  const req = randomUUID();
  client.send({ ...cmd, req });
  const reply = await client.waitFor((event) => event.req === req);
  assert.notEqual(reply.type, 'error', reply.message);
}

test('queue survives a client disconnect and dispatches uncancelled messages in separate turns', async () => {
  const sidecar = await startSidecar({ dataDir: tmpDataDir() });
  let client;
  try {
    client = await connect(sidecar);
    await command(client, { cmd: 'prompt', text: 'slow first' });
    const removed = randomUUID();
    const second = randomUUID();
    const third = randomUUID();
    for (const [id, text] of [[second, 'second'], [removed, 'removed'], [third, 'third'], [third, 'third']]) {
      await command(client, { cmd: 'queue_prompt', id, text });
    }
    const waiting = client.events.find((event) => event.type === 'prompt_queue' && event.entries[0]?.id === second);
    assert.equal(waiting.entries[0].state, 'waiting');
    assert.equal(waiting.immediate_id, undefined);
    await command(client, { cmd: 'cancel_queued_prompt', id: removed });
    client.close();
    client = await connect(sidecar);
    const last = await client.waitFor((event) => event.type === 'user_message' && event.text === 'third', 15000);
    const turns = client.events.filter((event) => event.seq <= last.seq && ['user_message', 'turn_end'].includes(event.type));
    assert.deepEqual(turns.map((event) => event.text ?? event.type), ['slow first', 'turn_end', 'second', 'turn_end', 'third']);
  } finally {
    client?.close();
    await sidecar.stop();
  }
});

test('a session goes on working from a compaction to the message behind it', async () => {
  const dataDir = tmpDataDir();
  const sidecar = await startSidecar({ dataDir });
  let client;
  /** The statuses after the first event that `from` matches, up to the end of the turn that has the last word. */
  const statuses = (from, to) => client.events
    .filter((event) => event.type === 'status' && event.seq > from.seq && event.seq <= to.seq)
    .map(({ state, kind }) => kind ? `${state} ${kind}` : state);
  try {
    client = await connect(sidecar);
    const id = randomUUID();
    // Sent together, so that the message is there before the compaction ends.
    client.send({ cmd: 'prompt', text: '/compact' });
    await command(client, { cmd: 'queue_prompt', id, text: 'go on' });
    const compaction = await client.waitFor((event) => event.type === 'user_message' && event.text === '/compact');
    const message = await client.waitFor((event) => event.type === 'user_message' && event.submission_id === id);
    const answered = await client.waitFor((event) => event.type === 'status' && event.seq > message.seq && event.state === 'idle');
    assert.deepEqual(statuses(compaction, answered), ['working', 'working', 'idle turn_complete']);

    // Nothing waits behind this one, so it ends like other turns.
    await command(client, { cmd: 'prompt', text: '/compact' });
    const alone = await client.waitFor((event) => event.type === 'user_message' && event.seq > answered.seq);
    const done = await client.waitFor((event) => event.type === 'status' && event.seq > alone.seq && event.state === 'idle');
    assert.deepEqual(statuses(alone, done), ['working', 'idle turn_complete']);

    // The file of the message is gone by the time it could be sent.
    const lost = randomUUID();
    client.send({ cmd: 'prompt', text: '/compact' });
    client.send({ cmd: 'queue_prompt_with_files', id: lost, text: 'read it', files: [{ name: 'gone.txt', data_b64: 'eA==' }] });
    const waiting = await client.waitFor((event) => event.type === 'prompt_queue' && event.entries[0]?.id === lost);
    fs.rmSync(path.join(dataDir, 'sessions', 's1', 'files', waiting.entries[0].attachments[0].attachment_id), { recursive: true });
    const stuck = await client.waitFor((event) => event.type === 'prompt_queue' && event.entries[0]?.id === lost && event.reason);
    assert.match(stuck.reason, /^Could not send the queued message/);
    assert.equal((await client.waitFor((event) => event.type === 'status' && event.seq > stuck.seq)).state, 'idle');
  } finally {
    client?.close();
    await sidecar.stop();
  }
});

test('a worker message waits for the running turn and is delivered once with its source', async () => {
  const dataDir = tmpDataDir();
  const sidecar = await startSidecar({ dataDir });
  let client;
  try {
    client = await connect(sidecar);
    await command(client, { cmd: 'prompt', text: 'slow first' });
    const id = randomUUID();
    const wake = { cmd: 'queue_prompt', id, text: '[Herdsman] Worker "Docs" has ended.', source: 'worker' };
    await command(client, wake);
    await command(client, wake);
    const delivered = await client.waitFor((event) => event.type === 'user_message' && event.submission_id === id, 15000);
    assert.equal(delivered.source, 'worker');
    await client.waitFor((event) => event.type === 'turn_end' && event.seq > delivered.seq);
    await command(client, wake);
    await command(client, { cmd: 'prompt', text: 'last' });
    const last = await client.waitFor((event) => event.type === 'user_message' && event.text === 'last');
    const turns = client.events.filter((event) => event.seq <= last.seq && ['user_message', 'turn_end'].includes(event.type));
    assert.deepEqual(turns.map((event) => event.text ?? event.interrupted), ['slow first', false, wake.text, false, 'last']);
  } finally {
    client?.close();
    await sidecar.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('a worker message is delivered after a restart, and waits only when the user stopped the agent', async () => {
  const dataDir = tmpDataDir();
  let sidecar = await startSidecar({ dataDir });
  let client;
  const wake = (text) => ({ cmd: 'queue_prompt', id: randomUUID(), text, source: 'worker' });
  const restart = async () => {
    const { seq } = client.events.findLast((event) => event.seq);
    client.close();
    await sidecar.stop();
    sidecar = await startSidecar({ dataDir });
    client = await connect(sidecar);
    await client.waitFor((event) => event.type === 'session_started' && event.seq > seq);
  };
  const delivered = (text) => client.waitFor((event) => event.type === 'user_message' && event.text === text, 15000);
  const queue = () => client.events.findLast((event) => event.type === 'prompt_queue');
  try {
    client = await connect(sidecar);
    await command(client, { cmd: 'prompt', text: 'slow first' });
    await command(client, wake('first wake'));
    assert.equal(queue().entries[0].source, 'worker');
    await restart();
    // The app sends this when the user continues the queue of an ended session.
    await command(client, { cmd: 'resume_prompt_queue' });
    const first = await delivered('first wake');
    await client.waitFor((event) => event.type === 'turn_end' && event.seq > first.seq);

    await command(client, { cmd: 'prompt', text: 'slow second' });
    await command(client, wake('second wake'));
    await command(client, { cmd: 'interrupt' });
    await client.waitFor((event) => event.type === 'turn_end' && event.interrupted);
    for (let round = 0; round < 2; round++) {
      await restart();
      assert.deepEqual([queue().reason, queue().entries.map(({ text }) => text)], ['Stopped by you.', ['second wake']]);
    }

    // The next message of the user goes first, and the queue runs again.
    await command(client, { cmd: 'queue_prompt', id: randomUUID(), text: 'mine' });
    const last = await delivered('second wake');
    const turns = client.events.filter((event) => event.seq <= last.seq && event.type === 'user_message');
    assert.deepEqual(turns.slice(-2).map(({ text, source }) => [text, source]), [['mine', 'app'], ['second wake', 'worker']]);

    // A message that the user queued themselves still waits for them.
    await client.waitFor((event) => event.type === 'turn_end' && event.seq > last.seq);
    await command(client, { cmd: 'prompt', text: 'slow third' });
    await command(client, wake('third wake'));
    await command(client, { cmd: 'queue_prompt', id: randomUUID(), text: 'queued by me' });
    await restart();
    assert.equal(queue().reason, 'Agent session restarted.');
  } finally {
    client?.close();
    await sidecar.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('Stop pauses queued messages and restart preserves them until resume', async () => {
  const dataDir = tmpDataDir();
  let sidecar = await startSidecar({ dataDir });
  let client;
  try {
    client = await connect(sidecar);
    await command(client, { cmd: 'prompt', text: 'slow first' });
    const id = randomUUID();
    const image = { media_type: 'image/png', data_b64: 'aW1hZ2U=' };
    const bytes = Buffer.from([0, 255, 4]);
    const file = { name: 'README', data_b64: bytes.toString('base64') };
    const empty = { name: 'empty', data_b64: '' };
    const enqueue = { cmd: 'queue_prompt_with_files', id, text: 'after restart', images: [image], files: [file, empty] };
    // The sending client leaves before it can observe a command reply.
    client.send({ ...enqueue, req: 'lost-reply' });
    client.close();
    client = await connect(sidecar);
    await client.waitFor((event) => event.type === 'prompt_queue' && event.entries.some((entry) => entry.id === id));
    await command(client, { cmd: 'interrupt' });
    await client.waitFor((event) => event.type === 'turn_end' && event.interrupted);
    assert.equal(client.events.some((event) => event.type === 'user_message' && event.text === 'after restart'), false);
    client.close();
    await sidecar.stop();
    sidecar = await startSidecar({ dataDir });
    client = await connect(sidecar);
    const restored = await client.waitFor((event) => event.type === 'prompt_queue' && event.reason === 'Agent session restarted.');
    assert.deepEqual(restored.entries.map((entry) => [entry.id, entry.text, entry.state]), [[id, 'after restart', 'waiting']]);
    const [attachment, savedFile, savedEmpty] = restored.entries[0].attachments;
    assert.equal(attachment.media_type, image.media_type);
    assert.equal(fs.readFileSync(path.join(dataDir, 'sessions', 's1', 'images', attachment.attachment_id), 'utf8'), image.data_b64);
    await command(client, enqueue);
    await command(client, { cmd: 'resume_prompt_queue' });
    const delivered = await client.waitFor((event) => event.type === 'user_message' && event.submission_id === id);
    assert.deepEqual(delivered.images, [attachment]);
    assert.deepEqual(delivered.files, [savedFile, savedEmpty]);
    const filePath = path.join(dataDir, 'sessions', 's1', 'files', savedFile.attachment_id, 'content');
    assert.equal(savedFile.name, file.name);
    assert.deepEqual(fs.readFileSync(filePath), bytes);
    assert.equal(fs.statSync(path.join(path.dirname(path.dirname(filePath)), savedEmpty.attachment_id, 'content')).size, 0);
    const reply = await client.waitFor((event) => event.type === 'assistant_message' && event.seq > delivered.seq);
    assert.ok(reply.blocks[0].text.includes(JSON.stringify(filePath)));
    await command(client, enqueue);
    assert.equal(client.events.filter((event) => event.type === 'user_message' && event.submission_id === id).length, 1);
  } finally {
    client?.close();
    await sidecar.stop();
  }
});

test('editing text and reordering keep queued attachment identities across a restart', async () => {
  const dataDir = tmpDataDir();
  let sidecar = await startSidecar({ dataDir });
  let client;
  try {
    client = await connect(sidecar);
    await command(client, { cmd: 'prompt', text: 'slow first' });
    const first = randomUUID();
    const second = randomUUID();
    await command(client, { cmd: 'queue_prompt', id: first, text: 'First' });
    await command(client, {
      cmd: 'queue_prompt_with_files', id: second, text: 'Second',
      images: [{ media_type: 'image/png', data_b64: 'aW1hZ2U=' }],
      files: [{ name: 'notes.txt', data_b64: 'dGV4dA==' }],
    });
    const queued = await client.waitFor((event) => event.type === 'prompt_queue' && event.entries[1]?.id === second);
    await command(client, { cmd: 'edit_queued_prompt', id: second, expected_text: 'Second', text: 'Updated second' });
    await command(client, { cmd: 'move_queued_prompt', id: second, before_id: first });
    client.send({ cmd: 'edit_queued_prompt', id: second, expected_text: 'Second', text: 'Stale edit', req: 'stale-edit' });
    assert.equal((await client.waitFor((event) => event.req === 'stale-edit')).code, 'queue_changed');
    await command(client, { cmd: 'interrupt' });
    await client.waitFor((event) => event.type === 'turn_end' && event.interrupted);
    client.close();
    await sidecar.stop();

    sidecar = await startSidecar({ dataDir });
    client = await connect(sidecar);
    const restored = await client.waitFor((event) => event.type === 'prompt_queue' && event.reason === 'Agent session restarted.');
    assert.deepEqual(restored.entries.map(({ id, text }) => [id, text]), [[second, 'Updated second'], [first, 'First']]);
    assert.deepEqual(restored.entries[0].attachments, queued.entries[1].attachments);
    await command(client, { cmd: 'resume_prompt_queue' });
    const sent = await client.waitFor((event) => event.type === 'user_message' && event.submission_id === second);
    assert.deepEqual([...sent.images, ...sent.files], queued.entries[1].attachments);
    const last = await client.waitFor((event) => event.type === 'user_message' && event.submission_id === first);
    assert.ok(last.seq > sent.seq);
  } finally {
    client?.close();
    await sidecar.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('a restart never replays a dispatch with unconfirmed delivery', async () => {
  const dataDir = tmpDataDir();
  let sidecar = await startSidecar({ dataDir });
  let client;
  try {
    client = await connect(sidecar);
    await command(client, { cmd: 'prompt', text: 'slow first' });
    const id = randomUUID();
    await command(client, {
      cmd: 'queue_prompt', id, text: 'unconfirmed',
      images: [{ media_type: 'image/png', data_b64: 'aW1hZ2U=' }],
    });
    client.close();
    await sidecar.stop();

    // Simulate a process exit between saving the dispatch and recording engine acceptance.
    const file = path.join(dataDir, 'sessions', 's1', 'prompt-queue.json');
    const queue = JSON.parse(fs.readFileSync(file, 'utf8'));
    queue.entries[0].state = 'dispatching';
    fs.writeFileSync(file, JSON.stringify(queue));
    sidecar = await startSidecar({ dataDir });
    client = await connect(sidecar);
    const restored = await client.waitFor((event) => event.type === 'prompt_queue' && event.reason === 'Agent session restarted.');
    assert.equal(restored.entries[0].state, 'uncertain');
    client.send({ cmd: 'edit_queued_prompt', id, text: 'unsafe edit', expected_text: 'unconfirmed', req: 'unsafe-edit' });
    assert.equal((await client.waitFor((event) => event.req === 'unsafe-edit')).code, 'queue_changed');
    client.send({ cmd: 'move_queued_prompt', id, before_id: null, req: 'unsafe-move' });
    assert.equal((await client.waitFor((event) => event.req === 'unsafe-move')).code, 'queue_changed');
    client.send({ cmd: 'resume_prompt_queue', req: 1 });
    assert.equal((await client.waitFor((event) => event.req === 1)).code, 'agent_busy');
    assert.equal(client.events.some((event) => event.type === 'user_message' && event.text === 'unconfirmed'), false);
    await command(client, { cmd: 'retry_queued_prompt', id });
    const delivered = await client.waitFor((event) => event.type === 'user_message' && event.text === 'unconfirmed');
    assert.notEqual(delivered.submission_id, id);
    assert.deepEqual(delivered.images, restored.entries[0].attachments);
    client.send({ cmd: 'retry_queued_prompt', id, req: 2 });
    assert.equal((await client.waitFor((event) => event.req === 2)).code, 'agent_busy');
  } finally {
    client?.close();
    await sidecar.stop();
  }
});


test('restart reconciles saved acceptance and replaces a stale nonempty queue projection', async () => {
  const dataDir = tmpDataDir();
  const dir = path.join(dataDir, 'sessions', 's1');
  let sidecar = await startSidecar({ dataDir });
  let client;
  try {
    client = await connect(sidecar);
    const id = randomUUID();
    await command(client, { cmd: 'queue_prompt', id, text: 'already received' });
    await client.waitFor((event) => event.type === 'user_message' && event.submission_id === id);
    const preparing = client.events.find((event) => event.type === 'prompt_queue' && event.entries[0]?.id === id);
    assert.equal(preparing.entries[0].state, 'waiting');
    assert.equal(preparing.immediate_id, id);
    const incoming = client.events.find((event) => event.type === 'prompt_queue' && event.entries[0]?.state === 'dispatching');
    client.close();
    await sidecar.stop();

    const history = path.join(dir, 'events.ndjson');
    const queueFile = path.join(dir, 'prompt-queue.json');
    const records = fs.readFileSync(history, 'utf8').trimEnd().split('\n');
    const acceptance = records.findIndex((record) => {
      const event = JSON.parse(record);
      return event.type === 'user_message' && event.submission_id === id;
    });
    assert.notEqual(acceptance, -1);
    fs.writeFileSync(history, records.slice(0, acceptance + 1).join('\n') + '\n');
    assert.ok(incoming);
    assert.equal(incoming.immediate_id, id);
    // Crash after the history append, before removing the dispatch from the saved queue.
    fs.writeFileSync(queueFile, JSON.stringify({ seen: [id], entries: [incoming.entries[0]], reason: null }));
    sidecar = await startSidecar({ dataDir });
    client = await connect(sidecar);
    const repaired = await client.waitFor((event) => event.type === 'prompt_queue' && !event.entries.length);
    assert.ok(repaired.seq > incoming.seq);
    await command(client, { cmd: 'queue_prompt', id, text: 'already received' });
    assert.equal(client.events.filter((event) => event.type === 'user_message' && event.submission_id === id).length, 1);
  } finally {
    client?.close();
    await sidecar.stop();
  }
});

test('a failed queue write returns a storage error and leaves the same ID available for resubmission', async () => {
  const dataDir = tmpDataDir();
  const sidecar = await startSidecar({ dataDir });
  const client = await connect(sidecar);
  const stage = path.join(dataDir, 'sessions', 's1', 'prompt-queue.json.tmp');
  try {
    fs.mkdirSync(stage);
    const id = randomUUID();
    const prompt = {
      cmd: 'queue_prompt', id, text: 'save after repair',
      images: [{ media_type: 'image/png', data_b64: 'aW1hZ2U=' }],
    };
    client.send({ ...prompt, req: 'disk-error' });
    const failure = await client.waitFor((event) => event.req === 'disk-error');
    assert.equal(failure.code, 'message_storage');
    assert.ok(!client.events.some((event) => event.type === 'user_message'));
    assert.deepEqual(fs.readdirSync(path.join(dataDir, 'sessions', 's1', 'images')), []);

    fs.rmdirSync(stage);
    await command(client, prompt);
    await client.waitFor((event) => event.type === 'user_message' && event.submission_id === id);
  } finally {
    client.close();
    await sidecar.stop();
  }
});

test('a message that comes in through the terminal names the turn that it starts, unless it compacts', { timeout: 15000 }, async (t) => {
  const dataDir = fs.realpathSync(tmpDataDir());
  const sidecar = await startSidecar({
    dataDir, engine: 'claude', binary: fakeCli(dataDir, 'claude'), stdin: 'pipe',
    // The agent reads its input only in a terminal.
    env: { ...process.env, NODE_OPTIONS: '--import=data:text/javascript,process.stdin.isTTY=true;process.stdin.setRawMode=()=>{}' },
  });
  const client = await connect(sidecar);
  t.after(async () => {
    client.close();
    await sidecar.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });
  for (const [text, named] of [['hello', true], ['/compact', false]]) {
    sidecar.child.stdin.write(`${text}\r`);
    const message = await client.waitFor((event) => event.type === 'user_message' && event.text === text);
    assert.equal(message.source, 'hc_send');
    assert.equal(typeof message.agent_turn_id, named ? 'string' : 'undefined');
    await client.waitFor((event) => event.type === 'status' && event.state === 'idle' && event.seq > message.seq);
  }
});
