import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createCodexActivity } from '../src/providers/codex/activity.mjs';
import { EventLog } from '../src/eventlog.mjs';
import { prepareToolResult, toolResult } from '../src/tool-result.mjs';

test('preserves ordered Claude and Codex result parts, including structured content', () => {
  const image = { kind: 'image', media_type: 'image/png', data_b64: 'AA==' };
  const structured = { matches: ['demo'] };
  const expected = [
    { kind: 'text', text: 'Found demo' }, image,
    { kind: 'unsupported', format: 'audio' }, { kind: 'json', value: structured },
  ];
  assert.deepEqual(toolResult([
    { type: 'text', text: 'Found demo' },
    { type: 'image', source: { media_type: 'image/png', data: 'AA==' } },
    { type: 'audio' },
  ], structured).parts, expected);

  const events = [];
  const activity = createCodexActivity((type, fields) => events.push({ type, ...fields }));
  activity.onNotification('item/completed', {
    item: {
      type: 'mcpToolCall', id: 'mcp-result', server: 'demo', tool: 'search', status: 'completed',
      result: { content: [
        { type: 'text', text: 'Found demo' },
        { type: 'image', mimeType: 'image/png', data: 'AA==' },
        { type: 'audio' },
      ], structuredContent: structured },
    },
  });
  assert.deepEqual(events.map(({ type, tool_use_id }) => [type, tool_use_id]), [
    ['tool_use', 'mcp-result'], ['tool_result', 'mcp-result'],
  ]);
  assert.deepEqual(events[1].parts, expected);
  assert.deepEqual(toolResult([{ type: 'inputImage', imageUrl: 'https://example.test/demo.png' }]).parts,
    [{ kind: 'unsupported', format: 'image' }]);
  assert.deepEqual(toolResult('old-style text'), { content: 'old-style text' });
  assert.deepEqual(toolResult([{ type: 'tool_reference', tool_name: 'WebFetch' }, { type: 'tool_reference', tool_name: 'TaskStop' }]),
    { content: 'WebFetch\nTaskStop' });
});

test('defers large parts through a private session file with a durable history reference', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'herdsman-tool-result-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const source = '✓'.repeat(48 * 1024);
  const payload = prepareToolResult(dir, {
    tool_use_id: 'large', is_error: false, ...toolResult(source, { count: source.length }),
  });
  assert.equal(payload.parts, undefined);
  assert.ok(payload.content.length <= 2048);
  const log = new EventLog(dir);
  log.append('tool_result', payload);
  const replayed = [...new EventLog(dir).readFrom()][0];
  assert.equal(replayed.tool_use_id, 'large');
  const file = path.join(dir, 'tool-results', replayed.content_ref.id);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.equal(fs.statSync(file).size, replayed.content_ref.bytes);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), [
    { kind: 'text', text: source }, { kind: 'json', value: { count: source.length } },
  ]);
  const oversized = prepareToolResult(dir, toolResult('x'.repeat(8 * 1024 * 1024)));
  assert.equal(oversized.content_ref, undefined);
  assert.equal(oversized.parts.at(-1).kind, 'unsupported');
  assert.deepEqual(fs.readdirSync(path.dirname(file)), [replayed.content_ref.id]);
  const escapedText = '\u0001'.repeat(64 * 1024);
  const escaped = prepareToolResult(dir, toolResult(escapedText));
  assert.ok(escaped.content_ref);
  assert.ok(Buffer.byteLength(JSON.stringify(escaped)) < 32 * 1024);
});
