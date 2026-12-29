// A Claude CLI for tests, which calls no model. It writes its arguments and its account variables next to its copy.
// Files in CLAUDE_CONFIG_DIR control it: `auth.json` is what `auth status` says, `update-fails` makes `update` fail.
// It answers "hold" once there is a file `release`, and ends at "die". At "serve" it starts a background command, which ends
// with the file `release`: then it starts a turn by itself. After "ask" a subagent in the background asks to run a command.
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';

const args = process.argv.slice(2);
const home = process.env.CLAUDE_CONFIG_DIR ?? '';
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => /^(ANTHROPIC|CLAUDE|TEST)_/.test(name)));
fs.appendFileSync(process.argv[1] + '.log', JSON.stringify({ args, env }) + '\n');
const send = (message) => console.log(JSON.stringify(message));
const has = (name) => fs.existsSync(path.join(home, name));

const models = [
  { value: 'default', displayName: 'Default', resolvedModel: 'claude-big', supportedEffortLevels: ['low', 'high'] },
  { value: 'haiku', displayName: 'Haiku', description: 'Small' },
];
const commands = [{ name: 'review', description: 'Review', argumentHint: '[file]', builtin: true }];
// Like Claude, it names the skills of a plugin only when it gets the plugin.
if (args.some((arg) => arg.endsWith('/project-skills'))) commands.push({ name: 'herdsman-project:delivery', description: 'Delivery', argumentHint: '' });
const answers = {
  // Without the last one the SDK takes it for a version that cannot read the MCP servers of a session.
  initialize: { models, commands, agents: [], account: {}, output_style: 'default', available_output_styles: ['default'], mcp_servers_applied: true },
  get_usage: { rate_limits_available: true, rate_limits: { seven_day: { utilization: 7, resets_at: null } } },
};

if (args[0] === '--version') console.log('2.1.358 (Claude Code)');
else if (args[0] === 'auth' && args[1] === 'status') {
  const auth = has('auth.json') ? JSON.parse(fs.readFileSync(path.join(home, 'auth.json'), 'utf8')) : { loggedIn: false, authMethod: 'none' };
  console.log(JSON.stringify({ ...auth, configDirectory: home }, null, 2));
  process.exitCode = auth.loggedIn ? 0 : 1;
} else if (args[0] === 'auth') {
  console.log('Signing in to ' + home);
  process.exitCode = 3;
} else if (args[0] === 'agents') send([{ sessionId: 'running-1', kind: 'interactive' }]);
else if (args[0] === 'update') {
  console.log('\x1b[1mChecking for updates\x1b[0m');
  if (has('update-fails')) {
    console.error('\x1b[31mCould not find out how Claude Code was installed.\x1b[0m');
    process.exitCode = 1;
  }
} else {
  const session_id = args.map((arg) => /^--(?:resume|session-id)=(.+)$/.exec(arg)?.[1]).find(Boolean) ?? 'session-1';
  readline.createInterface({ input: process.stdin }).on('line', async (line) => {
    const { type, request, request_id, message, uuid } = JSON.parse(line);
    if (type === 'control_request') {
      send({ type: 'control_response', response: { subtype: 'success', request_id, response: answers[request.subtype] ?? {} } });
    }
    if (type !== 'user') return;
    const text = message.content.at(-1).text;
    if (text === 'die') process.exit(1);
    while (text === 'hold' && !has('release')) await new Promise((resolve) => setTimeout(resolve, 20));
    const frame = { session_id, parent_tool_use_id: null, user_message_uuid: uuid };
    send({ type: 'system', subtype: 'init', session_id, model: 'claude-big' });
    const task = { type: 'system', task_id: 'serve', tool_use_id: 'serve', session_id };
    if (text === 'serve') send({ ...task, subtype: 'task_started', task_type: 'local_bash', is_backgrounded: true, description: 'Serve' });
    send({ type: 'assistant', ...frame, message: { id: `msg-${uuid}`, model: 'claude-big', content: [{ type: 'text', text: `GOT ${text}` }] } });
    send({ type: 'result', subtype: 'success', is_error: false, uuid: `result-${uuid}`, ...frame });
    if (text === 'ask') send({ type: 'control_request', request_id: 'ask', request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'ls' }, tool_use_id: 'ask', agent_id: 'subagent' } });
    if (text !== 'serve') return;
    while (!has('release')) await new Promise((resolve) => setTimeout(resolve, 20));
    send({ ...task, subtype: 'task_notification', status: 'completed' });
    send({ type: 'system', subtype: 'session_state_changed', state: 'running', session_id });
  });
}
