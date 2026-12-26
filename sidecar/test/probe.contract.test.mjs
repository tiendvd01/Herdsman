// What the app asks a provider outside of a session. Stand-ins take the place of the CLIs and of the npm registry.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { fakeCli, launchFile, tmpDataDir } from './helpers.mjs';

const PROBE = fileURLToPath(new URL('../src/probe.mjs', import.meta.url));

function setup(t, engine) {
  const dir = fs.realpathSync(tmpDataDir());
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const home = path.join(dir, 'home');
  fs.mkdirSync(home);
  const binary = fakeCli(dir, engine);
  const registry = path.join(dir, 'registry.json');
  fs.writeFileSync(registry, JSON.stringify({ name: 'cli', version: '9.8.7' }));
  const preload = path.join(dir, 'registry.mjs');
  // Without the file the registry never answers, and the limit of the request comes a hundred times earlier.
  fs.writeFileSync(preload, `
    import fs from 'node:fs';
    AbortSignal.timeout = (ms) => {
      const controller = new AbortController();
      setTimeout(() => controller.abort(), ms / 100);
      return controller.signal;
    };
    globalThis.fetch = async (url, { signal }) => {
      fs.writeFileSync(${JSON.stringify(`${registry}.url`)}, url);
      if (fs.existsSync(${JSON.stringify(registry)})) return new Response(fs.readFileSync(${JSON.stringify(registry)}));
      return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
    };
  `);
  const launch = { path: process.env.PATH, binary, args: ['--of-the-user'], env: { CLAUDE_CONFIG_DIR: home, CODEX_HOME: home }, unset: [] };
  return {
    dir, home, binary, launch,
    command: (action, ...args) => ['--import', preload, PROBE, engine, action, ...args],
    /** Asks as the app does. A text goes to stdin as it is. */
    ask(action, change, ...args) {
      const input = typeof change === 'string' ? change : JSON.stringify({ ...launch, ...change });
      const { status, stdout, stderr } = spawnSync(process.execPath, this.command(action, ...args), { cwd: dir, input, encoding: 'utf8', timeout: 20_000 });
      const reason = stderr.trim().split('\n').at(-1);
      if (status === 0) assert.equal(stdout.trim().split('\n').length, 1, stdout);
      return { status, stdout, stderr, reason, answer: status === 0 ? JSON.parse(stdout) : undefined };
    },
    calls: () => fs.readFileSync(`${binary}.mjs.log`, 'utf8').trim().split('\n').map(JSON.parse),
    asked: () => fs.readFileSync(`${registry}.url`, 'utf8'),
    silenceRegistry: () => fs.rmSync(registry),
    /** Another program in place of the stand-in. */
    program(name, script) {
      const file = path.join(dir, name);
      fs.writeFileSync(file, script, { mode: 0o700 });
      return file;
    },
  };
}

test('the state of Claude says who is signed in, also when the CLI ends with an error code', (t) => {
  const s = setup(t, 'claude');
  for (const [auth, expected] of [
    [{ loggedIn: true, authMethod: 'claude.ai', email: 'user@example.com', subscriptionType: 'max' }, { signed_in: true, account: 'user@example.com', plan: 'Max', method: 'subscription' }],
    [{ loggedIn: true, authMethod: 'api_key', apiKeySource: 'ANTHROPIC_API_KEY' }, { signed_in: true, account: null, plan: null, method: 'api_key' }],
    [{ loggedIn: true, authMethod: 'api_key_helper' }, { signed_in: true, account: null, plan: null, method: 'api_key' }],
    [{ loggedIn: true, authMethod: 'oauth_token' }, { signed_in: true, account: null, plan: null, method: 'other' }],
    [{ loggedIn: false, authMethod: 'none' }, { signed_in: false, account: null, plan: null, method: null }],
  ]) {
    fs.writeFileSync(path.join(s.home, 'auth.json'), JSON.stringify(auth));
    const { answer, reason } = s.ask('status');
    assert.deepEqual(answer, { version: '2.1.358', newest: '9.8.7', ...expected, home: s.home, problem: null }, reason);
  }
  assert.equal(s.asked(), 'https://registry.npmjs.org/@anthropic-ai/claude-code/stable');
  // The check before a start does not wait for the registry.
  fs.rmSync(`${path.join(s.dir, 'registry.json')}.url`);
  const quick = s.ask('status', {}, 'quick');
  assert.deepEqual([quick.answer?.newest, quick.answer?.signed_in], [null, false], quick.reason);
  assert.ok(!fs.existsSync(`${path.join(s.dir, 'registry.json')}.url`));
  // These commands refuse the arguments that a session gets.
  assert.deepEqual([...new Set(s.calls().map(({ args }) => args.join(' ')))].sort(), ['--version', 'auth status --json']);
});

test('the state of Codex comes from its app server', (t) => {
  const s = setup(t, 'codex');
  for (const [account, expected] of [
    [{ account: { type: 'chatgpt', email: 'user@example.com', planType: 'self_serve_business_prolite' }, requiresOpenaiAuth: true }, { signed_in: true, account: 'user@example.com', plan: 'Self serve business prolite', method: 'subscription' }],
    [{ account: { type: 'apiKey' }, requiresOpenaiAuth: true }, { signed_in: true, account: null, plan: null, method: 'api_key' }],
    [{ account: { type: 'amazonBedrock' }, requiresOpenaiAuth: false }, { signed_in: true, account: null, plan: null, method: 'other' }],
    [{ account: null, requiresOpenaiAuth: true }, { signed_in: false, account: null, plan: null, method: null }],
    [{ account: null, requiresOpenaiAuth: false }, { signed_in: null, account: null, plan: null, method: null }],
  ]) {
    fs.writeFileSync(path.join(s.home, 'account.json'), JSON.stringify(account));
    const { answer, reason } = s.ask('status');
    assert.deepEqual(answer, { version: '1.2.3', newest: '9.8.7', ...expected, home: s.home, problem: null }, reason);
  }
  assert.equal(s.asked(), 'https://registry.npmjs.org/@openai/codex/latest');
  assert.ok(s.calls().every(({ args }) => args[0] === 'app-server' && args[1] === '--of-the-user'));
});

test('a part of the state that is missing does not take the others with it', (t) => {
  const s = setup(t, 'claude');
  const old = s.program('old-claude', '#!/bin/sh\n[ "$1" = --version ] && echo "2.0.1 (Claude Code)" && exit\necho "error: unknown option \'--json\'" >&2\nexit 1\n');
  const unknown = { signed_in: null, account: null, plan: null, method: null, home: null };
  const { answer } = s.ask('status', { binary: old });
  assert.deepEqual({ ...answer, problem: null }, { version: '2.0.1', newest: '9.8.7', ...unknown, problem: null });
  assert.match(answer.problem, /does not answer "auth status --json"\. error: unknown option '--json'$/);

  const missing = path.join(s.dir, 'missing/claude');
  s.silenceRegistry();
  assert.deepEqual(s.ask('status', { binary: missing }).answer, {
    version: null, newest: null, ...unknown, problem: `Could not start ${missing}. Check that the program is there and can be run.`,
  });
  const alone = s.ask('status').answer;
  assert.deepEqual([alone.version, alone.newest, alone.signed_in, alone.problem], ['2.1.358', null, false, null]);

  const codex = setup(t, 'codex');
  const refusing = codex.program('refusing', '#!/bin/sh\n[ "$1" = --version ] && echo "codex-cli 1.2.3" && exit\nprintf "error: unexpected argument\\n\\nUsage: codex\\n" >&2\nexit 2\n');
  assert.deepEqual(codex.ask('status', { binary: refusing }).answer, {
    version: '1.2.3', newest: '9.8.7', ...unknown, problem: 'Codex App Server disconnected. error: unexpected argument Usage: codex',
  });
});

test('a CLI that needs Node finds it in the PATH of the app', (t) => {
  for (const engine of ['claude', 'codex']) {
    const s = setup(t, engine);
    fs.mkdirSync(path.join(s.dir, 'bin'));
    fs.symlinkSync(process.execPath, path.join(s.dir, 'bin/node-of-the-app'));
    const binary = s.program('script', `#!/bin/sh\nexec node-of-the-app "${s.binary}.mjs" "$@"\n`);
    const found = s.ask('status', { binary, path: `${path.join(s.dir, 'bin')}:/usr/bin:/bin` }).answer;
    assert.equal(found.problem, null);
    assert.match(found.version, /^\d+\.\d+\.\d+$/);
    const lost = s.ask('status', { binary, path: '/usr/bin:/bin' }).answer;
    assert.deepEqual([lost.version, lost.signed_in], [null, null]);
    assert.match(lost.problem, /node-of-the-app/);
  }
});

test('models, usage and conversations are asked with the arguments of the user', (t) => {
  const claude = setup(t, 'claude');
  const review = { name: 'review', description: 'Review', argument_hint: '[file]', builtin: true };
  assert.deepEqual(claude.ask('models').answer, {
    models: [{ value: 'haiku', display_name: 'Haiku', description: 'Small', reasoning_efforts: [] }], current: null,
    default_model: 'claude-big', default_reasoning_efforts: [{ value: 'low' }, { value: 'high' }], commands: [review],
  });
  // The skills that the app adds to a session are among its commands too.
  const plugin = path.join(claude.dir, 'project-skills');
  fs.mkdirSync(plugin);
  assert.deepEqual(claude.ask('models', {}, plugin).answer.commands, [
    review, { name: 'herdsman-project:delivery', description: 'Delivery', argument_hint: '', builtin: false, plugin: 'herdsman-project' },
  ]);
  assert.deepEqual(claude.ask('usage').answer.limits, { seven_day: { pct: 7, resets_at: null } });
  // Where the app names no program, the probe looks for one as a session does, not on the PATH alone.
  const own = claude.ask('models', { binary: undefined, path: claude.home, env: { ...claude.launch.env, HERDSMAN_CLAUDE_PATH: claude.binary } });
  assert.equal(own.answer?.default_model, 'claude-big', own.reason);
  assert.ok(claude.calls().every(({ args }) => args[0] === '--of-the-user'));
  assert.deepEqual(claude.ask('running').answer, [{ sessionId: 'running-1', kind: 'interactive' }]);
  assert.deepEqual(claude.calls().at(-1).args, ['agents', '--json']);

  const codex = setup(t, 'codex');
  assert.deepEqual(codex.ask('models').answer, { models: [], default_model: null, current: null, commands: [] });
  assert.equal(codex.ask('usage').answer, null);
  assert.deepEqual(codex.ask('threads').answer, []);
  fs.mkdirSync(path.join(codex.home, 'test-threads'));
  fs.writeFileSync(path.join(codex.home, 'test-threads/thread-1'), '');
  assert.deepEqual(codex.ask('thread', {}, 'thread-1').answer, { id: 'thread-1', name: 'thread-1' });
  assert.equal(codex.ask('thread', {}, 'thread-2').status, 1);
  assert.ok(codex.calls().every(({ args }) => args[1] === '--of-the-user'));

  fs.writeFileSync(path.join(codex.home, 'account.json'), JSON.stringify({ account: null, requiresOpenaiAuth: true }));
  const signedOut = codex.ask('models');
  assert.deepEqual([signedOut.status, signedOut.stdout, signedOut.reason], [1, '', 'Codex is not signed in. Sign in under Settings → Providers.']);
});

test('an update says how it ended and what the CLI said', (t) => {
  const s = setup(t, 'claude');
  assert.deepEqual(s.ask('update').answer, { ok: true, output: 'Checking for updates' });
  fs.writeFileSync(path.join(s.home, 'update-fails'), '');
  const failed = s.ask('update').answer;
  assert.equal(failed.ok, false);
  assert.deepEqual(failed.output.split('\n').sort(), ['Checking for updates', 'Could not find out how Claude Code was installed.']);
  assert.deepEqual(s.calls().at(-1).args, ['update']);

  const long = s.program('long', '#!/bin/sh\nhead -c 9000 /dev/zero | tr "\\0" x\nprintf "\\rdone\\r\\n"\n');
  const { output } = s.ask('update', { binary: long }).answer;
  assert.equal(output.length, 4000);
  assert.ok(output.endsWith('x\ndone'));

  const missing = s.ask('update', { binary: path.join(s.dir, 'missing') });
  assert.deepEqual([missing.status, missing.stdout], [1, '']);
  assert.match(missing.reason, /^Could not start .*missing\./);
});

test('signing in gives the terminal to the CLI and ends with it', { timeout: 20_000 }, async (t) => {
  const s = setup(t, 'claude');
  const file = launchFile(s.dir, s.launch);
  const done = spawnSync(process.execPath, s.command('login', file), { cwd: s.dir, encoding: 'utf8' });
  assert.deepEqual([done.status, done.stdout, done.stderr], [3, `Signing in to ${s.home}\n`, '']);
  assert.deepEqual(s.calls().at(-1).args, ['auth', 'login']);
  assert.equal(fs.existsSync(file), false);
  const codex = setup(t, 'codex');
  assert.equal(spawnSync(process.execPath, codex.command('login', launchFile(codex.dir, codex.launch)), { encoding: 'utf8' }).stdout, 'codex login\n');

  const pid = path.join(s.dir, 'pid');
  const waiting = s.program('waiting', `#!/bin/sh\necho $$ > "${pid}"\nexec sleep 30\n`);
  const child = spawn(process.execPath, s.command('login', launchFile(s.dir, { ...s.launch, binary: waiting })));
  while (!fs.existsSync(pid) || !fs.readFileSync(pid, 'utf8')) await delay(20);
  child.kill('SIGHUP');
  assert.deepEqual(await once(child, 'exit'), [1, null]);
  assert.throws(() => process.kill(Number(fs.readFileSync(pid, 'utf8')), 0), { code: 'ESRCH' });
});

test('a launch that cannot be read is not repeated in the reason', (t) => {
  const s = setup(t, 'claude');
  for (const input of ['private-token', '{"env": {"TOKEN": private-token}}', '{"env": {"TOKEN": "private-token"}}', '']) {
    const { status, stdout, stderr } = s.ask('status', input);
    assert.deepEqual([status, stdout, stderr], [1, '', 'Could not read the settings of the provider. Try again.\n']);
  }
  assert.match(s.ask('weather').reason, /does not answer "weather"/);
});
