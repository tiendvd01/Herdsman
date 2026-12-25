// A Codex app server for tests. It answers with the text it got, and saves its thread with the first turn.
// It keeps its threads in CODEX_HOME, or without one next to its copy, and refuses a thread that is not there.
// Files next to its copy control it: `.background` makes it list a background task, `.broken` ends it at once with this text.
// A file `account.json` in its home is what `account/read` says.
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
const log = process.argv[1] + '.log';
if (fs.existsSync(process.argv[1] + '.broken')) {
  fs.writeSync(2, fs.readFileSync(process.argv[1] + '.broken'));
  process.exit(1);
}
const args = process.argv.slice(2);
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => /^(OPENAI|CODEX|TEST)_/.test(name)));
const home = process.env.CODEX_HOME || process.argv[1] + '.home';
const threads = path.join(home, 'test-threads');
const saved = (id) => fs.existsSync(path.join(threads, id));
let thread, turn = 0;
const send = (message) => console.log(JSON.stringify(message));
const account = () => {
  try { return JSON.parse(fs.readFileSync(path.join(home, 'account.json'), 'utf8')); } catch { return { account: { type: 'chatgpt' }, requiresOpenaiAuth: true }; }
};
if (args[0] !== 'app-server') {
  console.log(args[0] === '--version' ? 'codex-cli 1.2.3' : `codex ${args.join(' ')}`);
  process.exit();
}
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, method, params } = JSON.parse(line);
  if (id === undefined) return;
  fs.appendFileSync(log, JSON.stringify({ method, params, args, env }) + '\n');
  const result = (value = {}) => send({ id, result: value });
  const cwd = process.cwd();
  if (method === 'initialize') result({ userAgent: 'codex/1.0', codexHome: home, platformFamily: 'unix', platformOs: 'test' });
  else if (method === 'account/read') result(account());
  else if (method === 'model/list') result({ data: [] });
  else if (method === 'skills/list') result({ data: [{ cwd: params.cwds[0], skills: [] }] });
  else if (method === 'thread/backgroundTerminals/list') result({ data: fs.existsSync(process.argv[1] + '.background') ? [{ processId: '7', command: 'pnpm dev', itemId: 'item-bg', cwd: process.cwd() }] : [] });
  else if (method === 'thread/start' && params.ephemeral) send({ id, error: { code: 1, message: 'no title' } });
  else if (method === 'thread/start') result({ thread: thread = { id: 'thread-' + Date.now(), cwd, turns: [] }, model: 'test-model' });
  else if (['thread/resume', 'thread/read'].includes(method) && !saved(params.threadId)) send({ id, error: { code: -32602, message: 'no rollout found' } });
  else if (method === 'thread/resume') result({ thread: thread = { id: params.threadId, cwd, turns: [] }, model: 'test-model' });
  else if (method === 'thread/revert') result({ thread });
  else if (method === 'thread/read') result({ thread: { ...(thread ?? { id: params.threadId, cwd }), turns: [{ id: 'turn-1', items: [] }] } });
  else if (method === 'turn/start') {
    fs.mkdirSync(threads, { recursive: true });
    fs.writeFileSync(path.join(threads, thread.id), '');
    const turnId = 'turn-' + ++turn;
    result({ turn: { id: turnId } });
    const notify = (name, more) => send({ method: name, params: { threadId: thread.id, turnId, ...more } });
    notify('turn/started', { turn: { id: turnId } });
    notify('item/completed', { item: { type: 'agentMessage', id: 'item-' + Date.now() + turn, text: 'GOT ' + params.input[0].text } });
    notify('turn/completed', { turn: { id: turnId, status: 'completed' } });
  } else result({ data: [], thread });
});
