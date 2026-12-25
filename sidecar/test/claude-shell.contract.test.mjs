import { test } from 'node:test';
import assert from 'node:assert/strict';
import { trackClaudeShells } from '../src/providers/claude/shell.mjs';
import { trackClaudeTasks } from '../src/providers/claude/activity.mjs';

const flush = async () => new Promise((resolve) => setImmediate(resolve));

test('Claude requires a terminal task event after a Stop ACK and can retry', async () => {
  const tasks = trackClaudeTasks(() => {}, 150);
  const shell = {
    task_id: 'shell', run_id: '1', task_type: 'local_bash', is_backgrounded: true,
  };
  tasks.update({ ...shell, subtype: 'task_started', description: 'Dev server' });
  tasks.update({ subtype: 'task_started', task_id: 'watcher', ambient: true });
  const target = 'claude-task:shell:1';
  assert.deepEqual(tasks.running(), [{ id: target, label: 'Dev server' }]);
  await assert.rejects(tasks.stop(target, { stopTask: async () => {} }), { code: 'task_stop_unknown' });

  let requests = 0;
  const stream = { stopTask: async (id) => {
    assert.equal(id, 'shell');
    requests++;
  } };
  const first = tasks.stop(target, stream);
  const second = tasks.stop(target, stream);
  await flush();
  assert.equal(requests, 1);
  tasks.update({ ...shell, subtype: 'task_notification', status: 'stopped' });
  await Promise.all([first, second]);
  assert.deepEqual(tasks.running(), []);
});

test('Claude drains foreground shells and agent tasks even when a task is hidden', async () => {
  const tasks = trackClaudeTasks(() => {});
  for (const [task_id, task_type] of [['shell', 'local_bash'], ['agent', 'local_agent']]) {
    tasks.update({ subtype: 'task_started', task_id, task_type, skip_transcript: true });
  }
  const stopped = [];
  await tasks.drain({ async stopTask(task_id) {
    stopped.push(task_id);
    if (task_id === 'shell') {
      tasks.update({ subtype: 'task_started', task_id: 'late-shell', task_type: 'local_bash' });
    }
    tasks.update({ subtype: 'task_notification', task_id, status: 'stopped' });
  } });
  assert.deepEqual(stopped, ['shell', 'agent', 'late-shell']);
});

test('Claude tracks independent Bash tasks and keeps output after interruption', async () => {
  const events = [];
  const output = new Map([
    ['a', { output: 'early a\n', truncated: false }],
    ['b', { output: 'tail b\n', truncated: true }],
  ]);
  const shells = trackClaudeShells({ getTaskOutput: async (id) => output.get(id) }, (_, fields) => events.push(fields));
  try {
    shells.start({ task_type: 'local_agent', task_id: 'ignore', tool_use_id: 'ignored' });
    shells.start({ task_type: 'local_bash', task_id: 'a', tool_use_id: 'one' });
    shells.start({ task_type: 'local_bash', task_id: 'b', tool_use_id: 'two', is_backgrounded: true });
    await flush();
    output.set('a', { output: '', truncated: false });
    await shells.finish({ task_id: 'a', status: 'stopped' });
    shells.close();
    assert.deepEqual(events, [
      { tool_use_id: 'one', status: 'running', background: false },
      { tool_use_id: 'two', status: 'running', background: true },
      { tool_use_id: 'one', output: 'early a\n', truncated: false, unavailable: false },
      { tool_use_id: 'two', output: 'tail b\n', truncated: true, unavailable: false },
      { tool_use_id: 'one', status: 'interrupted' },
      { tool_use_id: 'two', status: 'unknown', unavailable: true },
    ]);
  } finally {
    shells.close();
  }
});

test('Claude preserves task status when live reads are unavailable', async () => {
  const events = [];
  const shells = trackClaudeShells({}, (_, fields) => events.push(fields));
  try {
    shells.start({ task_type: 'local_bash', task_id: 'a', tool_use_id: 'one' });
    await shells.finish({ task_id: 'a', status: 'completed' });
    assert.deepEqual(events, [
      { tool_use_id: 'one', status: 'running', background: false },
      { tool_use_id: 'one', unavailable: true },
      { tool_use_id: 'one', status: 'success' },
    ]);
  } finally {
    shells.close();
  }
});
