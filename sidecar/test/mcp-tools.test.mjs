import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { text } from 'node:stream/consumers';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const file = (name) => fileURLToPath(new URL(name, import.meta.url));

async function ask(config, env) {
  const child = spawn(process.execPath, [file('../src/mcp-tools.mjs')], { env: { ...process.env, ...env } });
  child.stdin.end(JSON.stringify({ path: process.env.PATH, config }));
  const [stdout, stderr, [code]] = await Promise.all([text(child.stdout), text(child.stderr), once(child, 'exit')]);
  return code === 0 ? { tools: JSON.parse(stdout) } : { reason: stderr.trim().split('\n').at(-1) };
}

// Longer than what a pipe holds.
const LONG = 'Draws. '.repeat(40_000);
const TOOLS = [
  { name: 'draw', description: LONG, outputSchema: { type: 'object' }, inputSchema: {
    type: 'object', required: ['shape'], properties: { shape: { $ref: '#/$defs/Shape', description: 'What to draw.' } },
    $defs: { Shape: { type: 'object', properties: { inner: { $ref: '#/$defs/Shape' }, size: { $ref: '#/$defs/Size' } } }, Size: { type: 'number' } },
  } },
  { name: 'refresh_page', inputSchema: { type: 'object' }, _meta: { ui: { visibility: ['app'] } } },
];
const answer = ({ id, method, params }) => ({ jsonrpc: '2.0', id, result: method === 'initialize'
  ? { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'test', version: '1' } }
  // One tool on each page.
  : params?.cursor ? { tools: TOOLS.slice(1) } : { tools: TOOLS.slice(0, 1), nextCursor: 'next' } });

test('reads the tools of the built-in server with a description for each input', async () => {
  const { tools } = await ask({ command: process.execPath, args: [file('../src/herdsman-mcp.mjs'), '/nowhere', 'tools'] });
  assert.ok(tools.some(({ name }) => name === 'worker_start'));
  for (const { name, inputSchema } of tools) {
    for (const [input, { description }] of Object.entries(inputSchema.properties ?? {})) assert.ok(description, `${name}.${input}`);
  }
});

test('reads all pages of a server over HTTP, without the tools that no agent sees', async (t) => {
  const seen = new Set();
  const server = createServer(async (request, response) => {
    seen.add(request.headers.authorization);
    if (request.headers.authorization !== 'Bearer s3cr3t') return response.writeHead(401).end();
    if (request.method !== 'POST') return response.writeHead(405).end();
    const message = JSON.parse(await text(request));
    if (message.id === undefined) return response.writeHead(202).end();
    response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(answer(message)));
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const url = `http://127.0.0.1:${server.address().port}/\${MCP_TEST_PATH:-mcp}`;

  const { tools } = await ask({ type: 'http', url, headers: { Authorization: 'Bearer ${MCP_TEST_TOKEN}' } }, { MCP_TEST_TOKEN: 's3cr3t' });
  assert.deepEqual([...seen], ['Bearer s3cr3t']);
  assert.deepEqual(tools, [{ name: 'draw', description: LONG, inputSchema: {
    type: 'object', required: ['shape'], properties: { shape: {
      type: 'object', description: 'What to draw.', properties: { inner: { type: 'Shape' }, size: { type: 'number' } },
    } },
  } }]);

  const { reason } = await ask({ type: 'http', url });
  assert.equal(reason, 'This server needs a sign-in that only the agent has.');
});

test('says why a server does not start', async () => {
  assert.match((await ask({ command: 'no-such-mcp-server' })).reason, /^Could not start no-such-mcp-server\./);
  assert.match((await ask({ command: process.execPath, args: ['-e', 'console.error("TOKEN is missing"); process.exit(1)'] })).reason, /TOKEN is missing$/);
});
