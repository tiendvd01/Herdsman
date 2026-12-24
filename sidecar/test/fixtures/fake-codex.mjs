// A Codex app server for tests. It answers with the text it got, and saves its thread with the first turn.
// Files next to a copy of this one control it: `.background` makes it list a background task, `.broken` ends it at once.
import fs from 'node:fs';
import readline from 'node:readline';
const log = process.argv[1] + '.log';
const saved = process.argv[1] + '.saved';
if (fs.existsSync(process.argv[1] + '.broken')) process.exit(1);
let thread, turn = 0;
const send = (message) => console.log(JSON.stringify(message));
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, method, params } = JSON.parse(line);
  if (id === undefined) return;
  fs.appendFileSync(log, JSON.stringify({ method, params }) + '\n');
  const result = (value = {}) => send({ id, result: value });
  const cwd = process.cwd();
  if (method === 'initialize') result({ userAgent: 'codex/1.0', codexHome: cwd, platformFamily: 'unix', platformOs: 'test' });
  else if (method === 'account/read') result({ account: { type: 'chatgpt' }, requiresOpenaiAuth: true });
  else if (method === 'model/list') result({ data: [] });
  else if (method === 'skills/list') result({ data: [{ cwd: params.cwds[0], skills: [] }] });
  else if (method === 'thread/backgroundTerminals/list') result({ data: fs.existsSync(process.argv[1] + '.background') ? [{ processId: '7', command: 'pnpm dev', itemId: 'item-bg', cwd: process.cwd() }] : [] });
  else if (method === 'thread/start' && params.ephemeral) send({ id, error: { code: 1, message: 'no title' } });
  else if (method === 'thread/start') result({ thread: thread = { id: 'thread-' + Date.now(), cwd, turns: [] }, model: 'test-model' });
  else if (method === 'thread/resume') {
    if (!fs.existsSync(saved)) return send({ id, error: { code: -32602, message: 'no rollout found' } });
    result({ thread: thread = { id: params.threadId, cwd, turns: [] }, model: 'test-model' });
  } else if (method === 'thread/revert') result({ thread });
  else if (method === 'thread/read') {
    if (!fs.existsSync(saved)) return send({ id, error: { code: -32602, message: 'no rollout found' } });
    result({ thread: { ...(thread ?? { id: params.threadId, cwd }), turns: [{ id: 'turn-1', items: [] }] } });
  }
  else if (method === 'turn/start') {
    fs.writeFileSync(saved, '');
    const turnId = 'turn-' + ++turn;
    result({ turn: { id: turnId } });
    const notify = (name, more) => send({ method: name, params: { threadId: thread.id, turnId, ...more } });
    notify('turn/started', { turn: { id: turnId } });
    notify('item/completed', { item: { type: 'agentMessage', id: 'item-' + Date.now() + turn, text: 'GOT ' + params.input[0].text } });
    notify('turn/completed', { turn: { id: turnId, status: 'completed' } });
  } else result({ data: [], thread });
});