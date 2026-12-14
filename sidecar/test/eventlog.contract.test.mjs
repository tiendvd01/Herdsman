import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { EventLog } from '../src/eventlog.mjs';
import { SocketServer } from '../src/socket.mjs';
import { Client } from './helpers.mjs';

function fixture(t) {
  const dir = fs.mkdtempSync(path.join('/tmp', 'herdsman-replay-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return { dir, file: path.join(dir, 'events.ndjson') };
}

test('new session history is accessible only to its owner', { skip: process.platform === 'win32' }, (t) => {
  const { dir } = fixture(t);
  const log = new EventLog(path.join(dir, 'new-session'));
  log.append('started');
  assert.equal(fs.statSync(log.dir).mode & 0o777, 0o700);
  assert.equal(fs.statSync(log.file).mode & 0o777, 0o600);
});

test('restart preserves a complete record without a newline and repairs a truncated UTF-8 tail', (t) => {
  const { dir, file } = fixture(t);
  fs.writeFileSync(file, '{"seq":9,"type":"old"}');
  assert.equal(new EventLog(dir).append('new').seq, 10);
  fs.appendFileSync(file, Buffer.from('{"seq":11,"type":"cut","text":"🙂"}').subarray(0, -4));
  const log = new EventLog(dir);
  assert.equal(log.append('after_restart').seq, 11);
  assert.deepEqual([...log.readFrom()].map(({ seq, type }) => [seq, type]), [
    [9, 'old'], [10, 'new'], [11, 'after_restart'],
  ]);
});

test('corruption before the end and I/O failure preserve existing history', (t) => {
  const { dir, file } = fixture(t);
  const raw = '{"seq":1,"type":"old"}\n{"cut":\n{"seq":3,"type":"old"}\n';
  fs.writeFileSync(file, raw);
  assert.throws(() => new EventLog(dir), { code: 'eventlog_corrupt' });
  assert.equal(fs.readFileSync(file, 'utf8'), raw);

  fs.writeFileSync(file, '{"seq":1,"type":"old"}\n');
  const log = new EventLog(dir);
  const append = fs.writeFileSync;
  t.mock.method(fs, 'writeFileSync', (fd, bytes) => {
    append(fd, bytes.subarray(0, 3));
    throw Object.assign(new Error('disk full'), { code: 'ENOSPC' });
  });
  assert.throws(() => log.append('failed'), { code: 'eventlog_write' });
  t.mock.restoreAll();
  assert.equal(log.seq, 1);
  assert.equal(log.append('retry').seq, 2);
  assert.deepEqual([...log.readFrom()].map(({ type }) => type), ['old', 'retry']);
});

test('socket replays multiple batches from a cursor and reports the last good event on corruption', async (t) => {
  const { dir, file } = fixture(t);
  fs.writeFileSync(file, Array.from({ length: 325 }, (_, i) =>
    JSON.stringify({ seq: i + 1, type: 'old', text: 'x'.repeat(512) }) + '\n').join(''));
  const log = new EventLog(dir);
  const sock = path.join(dir, 'agent.sock');
  const server = new SocketServer(sock, {
    log,
    info: () => ({}),
    onCommand: () => server.broadcast(log.append('during_replay')),
  });
  await server.listen();
  t.after(() => server.close());
  const client = await Client.connect(sock);
  await client.hello();
  client.sock.write('{"cmd":"subscribe","from_seq":75}\n{"cmd":"append"}\n');
  const live = await client.waitFor((ev) => ev.type === 'live');
  assert.equal(live.last_seq, 326);
  assert.equal(client.events.filter((ev) => ev.type === 'during_replay').length, 1);
  assert.ok(client.events.findIndex((ev) => ev.type === 'during_replay') < client.events.indexOf(live));
  assert.deepEqual(client.events.filter((ev) => ev.type === 'old').map((ev) => ev.seq),
    Array.from({ length: 250 }, (_, i) => i + 76));
  client.close();

  fs.appendFileSync(file, 'invalid\n{"seq":328,"type":"later"}\n');
  const broken = await Client.connect(sock);
  await broken.hello();
  broken.send({ cmd: 'subscribe', from_seq: 150, req: 1 });
  const error = await broken.waitFor((ev) => ev.type === 'error');
  assert.equal(error.code, 'eventlog_corrupt');
  assert.equal(error.last_seq, 326);
  assert.equal(error.replay, true);
  assert.equal(error.req, 1);
  assert.equal(broken.events.some((ev) => ev.type === 'later' || ev.type === 'live'), false);
  broken.close();
});
