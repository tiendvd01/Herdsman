// How a session starts with the agent and the account that the app names.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client, fakeCli, launchFile, startSidecar, tmpDataDir } from './helpers.mjs';

const ENTRY = fileURLToPath(new URL('../src/index.mjs', import.meta.url));

function directory(t) {
  const dir = fs.realpathSync(tmpDataDir());
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** A start that ends by itself, with what the app reads about it. */
function failedStart(dataDir, ...flags) {
  const dir = path.join(dataDir, 'sessions', 's1');
  fs.mkdirSync(dir, { recursive: true });
  const { status, stderr } = spawnSync(process.execPath,
    [ENTRY, '--session', 's1', '--cwd', dataDir, '--data-dir', dataDir, ...flags], { encoding: 'utf8', timeout: 5000 });
  const file = path.join(dir, 'metadata-startup-error');
  return { status, stderr, message: fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : undefined, log: path.join(dir, 'events.ndjson') };
}

test('an agent that this version does not know is not replaced by another one', (t) => {
  const dataDir = directory(t);
  const secrets = path.join(dataDir, 'mcp-servers.json');
  fs.writeFileSync(secrets, '{}', { mode: 0o600 });
  for (const engine of ['gemini', 'toString']) {
    const start = failedStart(dataDir, '--engine', engine, '--mcp-servers-file', secrets);
    assert.equal(start.status, 74, start.stderr);
    assert.equal(start.message, `Herdsman does not know the agent "${engine}".`);
    assert.equal(fs.existsSync(start.log), false);
    assert.equal(fs.existsSync(secrets), false);
  }
  assert.equal(failedStart(dataDir).status, 2);
});

test('an agent gets the variables and the arguments of its provider, also when it connects again', { timeout: 30_000 }, async (t) => {
  // A name in `unset` only counts as a prefix with a star, and what the provider sets itself stays.
  const env = { TEST_ACCOUNT: 'other', TEST_ACCOUNT_NAME: 'stays', TEST_KEY_A: 'other', TEST_KEY_B: 'other' };
  const launch = {
    args: ['--one', 'value', '--one', 'again'],
    env: { TEST_SECRET: 'private-token', TEST_KEY_B: 'own' },
    unset: ['TEST_ACCOUNT', 'TEST_KEY_*'],
  };
  const expected = { TEST_ACCOUNT_NAME: 'stays', TEST_KEY_B: 'own', TEST_SECRET: 'private-token' };
  const own = (seen) => Object.fromEntries(Object.entries(seen).filter(([name]) => name.startsWith('TEST_')));
  for (const [engine, before, after] of [['claude', [], '--output-format'], ['codex', ['app-server'], '--listen']]) {
    const dataDir = directory(t);
    const binary = fakeCli(dataDir, engine);
    const providerFile = launchFile(dataDir, launch);
    const sidecar = await startSidecar({ dataDir, cwd: dataDir, engine, binary, providerFile, env: { ...process.env, ...env } });
    const client = await Client.connect(sidecar.sock);
    try {
      assert.equal(fs.existsSync(providerFile), false);
      await client.hello();
      await client.subscribe();
      client.send({ cmd: 'list_models', req: 1 });
      assert.equal((await client.waitFor((event) => event.req === 1)).type, 'models');
      // Codex starts again on the same thread when its own configuration decides about the mode.
      for (const mode of engine === 'codex' ? ['ask', 'custom'] : []) {
        client.send({ cmd: 'set_permission_mode', mode });
        client.send({ cmd: 'prompt', text: mode });
        const answer = await client.waitFor((event) => event.type === 'assistant_message' && event.blocks[0].text === `GOT ${mode}`);
        await client.waitFor((event) => event.type === 'status' && event.state === 'idle' && event.seq > answer.seq);
      }
      const starts = fs.readFileSync(`${binary}.mjs.log`, 'utf8').trim().split('\n').map(JSON.parse)
        .filter(({ method = 'initialize' }) => method === 'initialize');
      assert.equal(starts.length, engine === 'codex' ? 2 : 1);
      for (const start of starts) {
        assert.deepEqual(own(start.env), expected);
        assert.deepEqual(start.args.slice(0, before.length + launch.args.length + 1), [...before, ...launch.args, after]);
      }
      const dir = path.join(dataDir, 'sessions/s1');
      const stored = fs.readdirSync(dir).map((name) => fs.readFileSync(path.join(dir, name), 'utf8'));
      assert.equal(stored.some((text) => text.includes('private-token')), false);
    } finally {
      client.close();
      await sidecar.stop();
    }
  }
});

test('a session does not start when the settings of its provider cannot be read', (t) => {
  const dataDir = directory(t);
  const launch = { env: { TEST_SECRET: 'private-token' } };
  const old = () => {
    const file = launchFile(dataDir, launch);
    fs.utimesSync(file, new Date(), new Date(Date.now() - 16 * 60_000));
    return file;
  };
  const link = () => {
    const target = launchFile(dataDir, launch);
    fs.renameSync(target, `${target}.target`);
    fs.symlinkSync(`${target}.target`, target);
    return target;
  };
  for (const [name, file, kept = false] of [
    ['others can read it', () => launchFile(dataDir, launch, 0o644)],
    ['it is from an earlier start', old],
    ['it is a link', link, true],
    ['it is not JSON', () => launchFile(dataDir, '{"env":{"TEST_SECRET":"private-token"')],
    ['a part is missing', () => launchFile(dataDir, { ...launch, unset: undefined })],
    ['a value is no text', () => launchFile(dataDir, { ...launch, env: { ...launch.env, TEST_NUMBER: 1 } })],
    ['it is not there', () => path.join(dataDir, 'missing.json')],
  ]) {
    const providerFile = file();
    const start = failedStart(dataDir, '--engine', 'echo', '--provider-file', providerFile);
    assert.equal(start.status, 74, `${name}: ${start.stderr}`);
    assert.equal(start.message, 'Could not read the settings of the provider. Try again.', name);
    assert.equal(start.stderr.includes('private-token'), false, name);
    assert.equal(fs.existsSync(providerFile), kept, name);
    assert.equal(fs.existsSync(start.log), false, name);
  }
});

test('a Codex that cannot start says why, and one without an account says where to sign in', { timeout: 30_000 }, async (t) => {
  const dataDir = directory(t);
  const binary = fakeCli(dataDir, 'codex');
  const home = path.join(dataDir, 'home');
  fs.mkdirSync(home);
  const start = async (sid, program) => {
    const providerFile = launchFile(dataDir, { env: { CODEX_HOME: home } });
    const sidecar = await startSidecar({ dataDir, sid, cwd: dataDir, engine: 'codex', binary: program, providerFile });
    const client = await Client.connect(sidecar.sock);
    try {
      await client.hello();
      await client.subscribe();
      await client.waitFor((event) => event.type === 'assistant_message');
      // A second message about the same end would come at once.
      await new Promise((resolve) => setTimeout(resolve, 300));
      return client.events.filter((event) => event.type === 'assistant_message').map((event) => event.blocks[0].text);
    } finally {
      client.close();
      await sidecar.stop();
    }
  };
  fs.writeFileSync(`${binary}.mjs.broken`, 'one\ntwo\n\x1b[31merror: unexpected argument\x1b[0m\n\nUsage: codex app-server\nFor more information, try --help.\n');
  assert.deepEqual(await start('refused', binary),
    ['Codex disconnected. two\nerror: unexpected argument\nUsage: codex app-server\nFor more information, try --help. Resume the thread to reconnect.']);
  fs.rmSync(`${binary}.mjs.broken`);

  // The last words can come after the end, and something that Codex has started can live on with the same stderr.
  const leaving = path.join(dataDir, 'leaving');
  fs.writeFileSync(leaving, '#!/bin/sh\n(echo "error: no more space" >&2; sleep 8) &\nexit 1\n', { mode: 0o700 });
  const began = Date.now();
  assert.deepEqual(await start('leaving', leaving), ['Codex disconnected. error: no more space Resume the thread to reconnect.']);
  assert.ok(Date.now() - began < 5000);

  const missing = path.join(dataDir, 'missing');
  assert.deepEqual(await start('missing', missing),
    [`Codex disconnected. Could not start ${missing}. Check that the program is there and can be run. Resume the thread to reconnect.`]);

  fs.writeFileSync(path.join(home, 'account.json'), JSON.stringify({ account: null, requiresOpenaiAuth: true }));
  assert.deepEqual(await start('signed-out', binary), ['Codex is not signed in. Sign in under Settings → Providers.']);
});

test('an agent waits while only a background command runs, and works in the turn after it', { timeout: 30_000 }, async (t) => {
  const dataDir = directory(t);
  const sidecar = await startSidecar({
    dataDir, cwd: dataDir, engine: 'claude', binary: fakeCli(dataDir, 'claude'), env: { ...process.env, CLAUDE_CONFIG_DIR: dataDir },
  });
  const client = await Client.connect(sidecar.sock);
  const status = (after, state, waiting) => client.waitFor((event) => event.type === 'status' && event.seq > after
    && event.state === state && event.waiting === waiting, 10_000);
  try {
    await client.hello();
    await client.subscribe();
    client.send({ cmd: 'queue_prompt', id: randomUUID(), text: 'serve' });
    const waits = await status(0, 'working', true);
    assert.equal(waits.kind, 'turn_complete');

    // A message does not wait for the command.
    client.send({ cmd: 'queue_prompt', id: randomUUID(), text: 'hello' });
    const works = await status(waits.seq, 'working', undefined);
    const again = await status(works.seq, 'working', true);

    fs.writeFileSync(path.join(dataDir, 'release'), '');
    const own = await status(again.seq, 'working', undefined);
    assert.ok(client.events.some(({ type, text, seq }) => type === 'user_message' && text === 'hello' && seq < again.seq));
    assert.ok(!client.events.some(({ type, seq }) => type === 'user_message' && seq > again.seq && seq < own.seq));
  } finally {
    client.close();
    await sidecar.stop();
  }
});
