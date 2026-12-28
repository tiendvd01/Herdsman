import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { query } from '@anthropic-ai/claude-agent-sdk';
import { createClaudeEngine } from '../src/providers/claude/engine.mjs';
import { prepareCompactions } from '../src/providers/claude/compaction.mjs';
import { Client, fakeCli, startSidecar, tmpDataDir } from './helpers.mjs';

const SESSION = 'claude-1';
const near = { tokens: 750, compactsAt: 1000, session: SESSION, step: 'the step Read a.txt' };

/** Claude, as the hooks of a compaction see it. */
function fixture({ saved, answer = async () => ({ response: 'All about a.txt.' }) } = {}) {
  const questions = [];
  const stored = [];
  const compaction = prepareCompactions({ saved, save: (value) => stored.push(value), ask: (question) => (questions.push(question), answer()) });
  const { PreCompact: [{ hooks: [before] }], SessionStart: [{ matcher, hooks: after }] } = compaction.hooks;
  assert.equal(matcher, 'compact');
  return {
    ...compaction, questions, stored,
    /** What a compaction gets: the instructions for the summary, and the text behind it. */
    async compact(input = {}) {
      const { systemMessage } = await before({ session_id: SESSION, trigger: 'auto', custom_instructions: null, ...input });
      const parts = await Promise.all(after.map((hook) => hook({ session_id: SESSION, source: 'compact', ...input })));
      return { instructions: systemMessage, parts: parts.flatMap(({ hookSpecificOutput }) => hookSpecificOutput ? [hookSpecificOutput.additionalContext] : []) };
    },
  };
}
const NOTHING = { instructions: undefined, parts: [] };

test('a summary is asked for once from three quarters on, and the next compaction gets it', async () => {
  const c = fixture();
  for (const early of [{ tokens: 749 }, { tokens: undefined }, { compactsAt: undefined }, { compactsAt: null }, { step: undefined }]) await c.reached({ ...near, ...early });
  assert.equal(c.questions.length, 0);
  await Promise.all([c.reached(near), c.reached({ ...near, tokens: 800, step: 'the step Read b.txt' })]);
  await c.reached({ ...near, tokens: 900 });
  assert.equal(c.questions.length, 1);
  assert.match(c.questions[0], /every request of the user word for word/);
  assert.deepEqual(c.stored, [{ session: SESSION, step: near.step, text: 'All about a.txt.' }]);

  // Stopped, so it comes again.
  await c.compact();
  const { instructions, parts } = await c.compact();
  assert.match(instructions, /up to and including the step Read a\.txt is already written.*one <summary> block only/);
  assert.equal(parts.length, 1);
  assert.match(parts[0], /up to and including the step Read a\.txt\..*\n\nAll about a\.txt\.$/);

  c.forget();
  assert.equal(c.stored.at(-1), undefined);
  assert.deepEqual(await c.compact(), NOTHING);
  await c.reached(near);
  assert.equal(c.questions.length, 2, 'the next compaction gets one of its own');
});

test('a long summary arrives whole in parts that Claude does not cut, and one that is too long is left out', async () => {
  const text = Array.from({ length: 35_000 / 5 }, (_, i) => String(i).padStart(5, ' ')).join('');
  const long = fixture({ answer: async () => ({ response: text }) });
  await long.reached(near);
  const { parts } = await long.compact();
  assert.equal(parts.length, 4);
  assert.ok(parts.every((part) => part.length < 10_000));
  assert.ok(parts.join('').endsWith(`\n\n${text}`));

  const over = fixture({ answer: async () => ({ response: text.repeat(2) }) });
  await over.reached(near);
  assert.deepEqual([await over.compact(), over.stored], [NOTHING, []]);
});

test('a compaction runs as before without a summary that is ready', async () => {
  let release;
  const late = fixture({ answer: () => new Promise((resolve) => { release = resolve; }) });
  const asked = late.reached(near);
  assert.deepEqual(await late.compact(), NOTHING);
  release({ response: 'Too late.' });
  await asked;
  assert.deepEqual([await late.compact(), late.stored], [NOTHING, []]);

  for (const answer of [async () => { throw new Error('offline'); }, async () => null, async () => undefined, async () => ({ response: 'An error.', synthetic: true })]) {
    const failed = fixture({ answer });
    await failed.reached(near);
    assert.deepEqual([await failed.compact(), failed.stored], [NOTHING, []]);
  }
});

test('a summary stays with its conversation', async () => {
  const c = fixture({ saved: { session: SESSION, step: 'the step Read a.txt', text: 'Saved.' } });
  await c.reached(near);
  assert.equal(c.questions.length, 0, 'the one from before the agent slept still counts');
  assert.deepEqual(await c.compact({ agent_id: 'subagent' }), NOTHING);
  assert.deepEqual(await c.compact({ session_id: 'other' }), NOTHING);
  assert.deepEqual(await c.compact({ trigger: 'manual', custom_instructions: 'keep the test names' }), NOTHING);
  assert.match((await c.compact({ trigger: 'manual', custom_instructions: '' })).parts[0], /Saved\.$/);
  await c.reached({ ...near, session: 'other' });
  assert.equal(c.questions.length, 1);
});

test('the engine names the last step that Claude knew, and forgets the summary after a compaction', { timeout: 3000 }, async (t) => {
  const saved = [];
  const asked = [];
  const reply = (id, input_tokens, content = []) => ({ type: 'assistant', message: { id, model: 'claude-default', content, usage: { input_tokens } } });
  const read = (id) => ({ type: 'tool_use', id, name: 'Read', input: { file_path: `${id}.txt` } });
  const done = (id) => ({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'text' }] } });
  const pause = () => new Promise(setImmediate);
  let ended;
  const end = new Promise((resolve) => { ended = resolve; });
  const engine = createClaudeEngine({
    cwd: '/tmp', mode: 'ask', resumeId: SESSION, emit() {}, onEngineSession() {}, onTurnState: ended,
    compactAhead: { save: (summary) => saved.push(summary?.step) },
  }, ({ prompt, options }) => ({
    async getContextUsage() { return { totalTokens: 1, rawMaxTokens: 2000, isAutoCompactEnabled: true, autoCompactThreshold: 1000 }; },
    async setModel() {},
    async askSideQuestion(question) {
      asked.push(question);
      return { response: 'Summary.', synthetic: false };
    },
    async *[Symbol.asyncIterator]() {
      for await (const _ of prompt) {
        yield reply('1', 100, [read('a')]);
        await pause();
        yield done('a');
        yield reply('2', 200, [read('b')]);
        yield { ...reply('sub', 990), parent_tool_use_id: 'agent' };
        await pause();
        assert.equal(asked.length, 0);
        // Claude has not read the result of this step when it writes the rest of the same reply.
        yield done('b');
        yield reply('2', 800);
        await pause();
        yield { type: 'system', subtype: 'compact_boundary' };
        yield reply('3', 900);
        await pause();
        yield { type: 'result', subtype: 'success', is_error: false };
      }
    },
    settings: options,
  }));
  t.after(() => engine.shutdown());
  engine.prompt('go');
  await end;
  await engine.setModel('claude-other');
  assert.equal(asked.length, 2);
  assert.deepEqual(saved, ['the step Read {"file_path":"a.txt"}', undefined, 'the step Read {"file_path":"b.txt"}']);
});

test('the summary outlives the sidecar, and goes when preparing is turned off', { timeout: 20_000 }, async (t) => {
  const dataDir = tmpDataDir();
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const meta = path.join(dataDir, 'sessions', 's1', 'meta.json');
  const prepared_summary = { session: 'session-1', step: 'the step Read a.txt', text: 'Saved.' };
  const binary = fakeCli(dataDir, 'claude');
  const start = async (compactAhead) => {
    const sidecar = await startSidecar({ dataDir, engine: 'claude', binary, compactAhead });
    const client = await Client.connect(sidecar.sock);
    await client.hello();
    const stored = JSON.parse(fs.readFileSync(meta, 'utf8'));
    client.close();
    await sidecar.stop();
    return stored;
  };
  fs.writeFileSync(meta, JSON.stringify({ ...await start(true), engine_session_id: 'session-1', prepared_summary }));
  assert.deepEqual((await start(true)).prepared_summary, prepared_summary);
  assert.equal('prepared_summary' in await start(false), false);
});

// It is not in the types of the SDK, so an update can take it away without a word.
test('the Agent SDK can still ask a question beside the turn', () => {
  const stream = query({ prompt: (async function* () {})(), options: { pathToClaudeCodeExecutable: process.execPath, executableArgs: ['--version'] } });
  try {
    assert.equal(typeof stream.askSideQuestion, 'function');
  } finally {
    stream.close();
  }
});
