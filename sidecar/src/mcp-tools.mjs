#!/usr/bin/env node
// The tools of one MCP server, as an agent gets them. The definition { path, config } comes on stdin, because it can hold secrets.
// stdout gets [{ name, description, inputSchema }]. When it fails, the last line on stderr is the reason and the exit code is 1.
import { json } from 'node:stream/consumers';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { plainText, startError } from './launch.mjs';

// A server that npx has to download first needs a while. The app waits a little longer.
const PATIENCE = { timeout: 45_000 };

/** Claude fills in ${NAME} and ${NAME:-default} too. */
function fill(value) {
  if (typeof value === 'string') {
    return value.replace(/\$\{(\w+)(?::-([^}]*))?\}/g, (text, name, standard) => process.env[name] ?? standard ?? text);
  }
  if (Array.isArray(value)) return value.map(fill);
  return value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([key, part]) => [key, fill(part)])) : value;
}

function transportOf({ type, command, args = [], env, url, headers }) {
  if (!url) return new StdioClientTransport({ command, args, env: { ...process.env, ...env }, stderr: 'pipe' });
  const Transport = { sse: SSEClientTransport, http: StreamableHTTPClientTransport, 'streamable-http': StreamableHTTPClientTransport }[type ?? 'http'];
  if (!Transport) throw new Error(`Herdsman cannot read the tools of a server of the type ${type}.`);
  return new Transport(new URL(url), { requestInit: { headers } });
}

/** Puts what a schema refers to in its place. A definition that holds itself stays a name there. */
function inline(value, root, above = []) {
  if (Array.isArray(value)) return value.map((part) => inline(part, root, above));
  if (!value || typeof value !== 'object') return value;
  const { $ref } = value;
  if (typeof $ref !== 'string') return Object.fromEntries(Object.entries(value).map(([key, part]) => [key, inline(part, root, above)]));
  const { $ref: _, ...own } = value;
  const target = $ref.startsWith('#/') && !above.includes($ref)
    ? $ref.slice(2).split('/').reduce((part, key) => part?.[key.replaceAll('~1', '/').replaceAll('~0', '~')], root) : undefined;
  return { ...inline(target ?? { type: $ref.split('/').at(-1) }, root, [...above, $ref]), ...inline(own, root, above) };
}

/** A tool can be there only for the app that shows the pages of the server. */
const forAgents = ({ _meta }) => !Array.isArray(_meta?.ui?.visibility) || _meta.ui.visibility.includes('model');

let said = '';
let config;
const client = new Client({ name: 'herdsman', version: '0.1.0' });
try {
  const input = await json(process.stdin).catch(() => { throw new Error('Could not read the definition of this server.'); });
  if (input.path) process.env.PATH = input.path;
  config = fill(input.config);
  const transport = transportOf(config);
  transport.stderr?.setEncoding('utf8').on('data', (chunk) => { said = (said + chunk).slice(-4000); });
  await client.connect(transport, PATIENCE);
  const tools = [];
  // A server without the capability has none.
  for (let cursor, more = !!client.getServerCapabilities()?.tools; more; more = !!cursor) {
    const page = await client.listTools({ cursor }, PATIENCE);
    tools.push(...page.tools);
    cursor = page.nextCursor;
  }
  const answer = JSON.stringify(tools.filter(forAgents).map(({ name, description, inputSchema }) => {
    const { $defs, definitions, ...schema } = inputSchema;
    return { name, description, inputSchema: inline(schema, inputSchema) };
  }));
  // A pipe takes a long answer in parts, and the end of this process would cut it off.
  await new Promise((resolve) => { process.stdout.write(`${answer}\n`, resolve); });
} catch (error) {
  const reason = error.code === 'ENOENT' && config?.command ? startError(config.command).message
    : error.code === 401 || error.name === 'UnauthorizedError' ? 'This server needs a sign-in that only the agent has.'
    // A server that ends at its start says why itself.
    : [error.message, plainText(said).split('\n').at(-1)].filter(Boolean).join(' ');
  console.error(reason.replace(/\s+/g, ' ').slice(0, 500));
  process.exitCode = 1;
}
await client.close().catch(() => {});
process.exit();
