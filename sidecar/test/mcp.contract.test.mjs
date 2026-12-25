// MCP servers reach Claude through a short-lived 0600 file, never through argv.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Client as McpClient } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { createClaudeEngine } from '../src/providers/claude/engine.mjs';
import { Client, startSidecar, tmpDataDir } from './helpers.mjs';

test('Claude receives the MCP servers Herdsman chose for the session', async (t) => {
  let options;
  const mcpServers = { tools: { type: 'stdio', command: 'npx', args: ['-y', 'server'], env: { TOKEN: 'x' } } };
  const herdsmanMcp = { command: 'node', args: ['herdsman-mcp.mjs'] };
  const engine = createClaudeEngine({
    cwd: '/tmp', mode: 'ask', mcpServers, herdsmanMcp, emit() {}, onEngineSession() {}, onTurnState() {},
  }, (query) => {
    options = query.options;
    return { async supportedCommands() { return []; }, async *[Symbol.asyncIterator]() {} };
  });
  t.after(() => engine.shutdown());
  await engine.listCommands();
  assert.deepEqual(options.mcpServers, { ...mcpServers, herdsman: herdsmanMcp });
  assert.deepEqual(options.settingSources, ['user', 'project', 'local']);
});

test('Claude gets no mcpServers option when none were chosen', async (t) => {
  let options;
  const engine = createClaudeEngine({
    cwd: '/tmp', mode: 'ask', emit() {}, onEngineSession() {}, onTurnState() {},
  }, (query) => {
    options = query.options;
    return { async supportedCommands() { return []; }, async *[Symbol.asyncIterator]() {} };
  });
  t.after(() => engine.shutdown());
  await engine.listCommands();
  assert.ok(!('mcpServers' in options));
});

test('a failed Herdsman MCP server is reported without stopping the session', async (t) => {
  const events = [];
  const engine = createClaudeEngine({
    cwd: '/tmp', mode: 'ask', mcpServers: { tools: { command: 'missing' } }, herdsmanMcp: { command: 'missing' },
    emit: (type, data) => events.push({ type, ...data }), onEngineSession() {}, onTurnState() {},
  }, () => ({
    async supportedCommands() { return []; },
    async *[Symbol.asyncIterator]() {
      yield { type: 'system', subtype: 'init', session_id: 'x', model: 'm', mcp_servers: [
        { name: 'tools', status: 'failed' }, { name: 'native', status: 'failed' }, { name: 'herdsman', status: 'failed' },
      ] };
    },
  }));
  t.after(() => engine.shutdown());
  await engine.listCommands();
  await new Promise((r) => setTimeout(r, 20));
  const warnings = events.filter((e) => e.type === 'project_skills_warning').map((e) => e.message);
  assert.deepEqual(warnings, ['tools: MCP server failed to connect', 'herdsman: MCP server failed to connect']);
});

test('the sidecar deletes the MCP file as soon as it starts', async (t) => {
  const dataDir = tmpDataDir();
  const file = path.join(dataDir, 'mcp-servers.json');
  fs.writeFileSync(file, JSON.stringify({ tools: { command: 'npx' } }), { mode: 0o600 });
  const sc = await startSidecar({ dataDir, mcpServersFile: file });
  t.after(() => sc.stop());
  assert.equal(fs.existsSync(file), false);
  assert.equal(fs.statSync(sc.sock).mode & 0o777, 0o600);
  assert.equal(fs.statSync(path.dirname(sc.sock)).mode & 0o777, 0o700);
});

test('an unreadable MCP file becomes a warning and the session still opens', async (t) => {
  const dataDir = tmpDataDir();
  const file = path.join(dataDir, 'mcp-servers.json');
  fs.writeFileSync(file, '{not json', { mode: 0o600 });
  const sc = await startSidecar({ dataDir, mcpServersFile: file });
  const c = await Client.connect(sc.sock);
  t.after(async () => {
    c.sock.destroy();
    await sc.stop();
  });
  await c.hello();
  await c.subscribe(0);
  const warning = await c.waitFor((e) => e.type === 'project_skills_warning');
  assert.equal(warning.message, 'Could not load MCP servers for this session');
  assert.equal(fs.existsSync(file), false);
  await c.waitFor((e) => e.type === 'session_started');
});

// servers Claude loads by itself that the project turned off.
test('disabled MCP servers reach Claude as a deny list in flag settings', async (t) => {
  let options;
  const engine = createClaudeEngine({
    cwd: '/tmp', mode: 'ask', mcpDenied: ['codegraph', 'sora-pms'], emit() {}, onEngineSession() {}, onTurnState() {},
  }, (query) => {
    options = query.options;
    return { async supportedCommands() { return []; }, async *[Symbol.asyncIterator]() {} };
  });
  t.after(() => engine.shutdown());
  await engine.listCommands();
  assert.deepEqual(options.settings, { deniedMcpServers: [{ serverName: 'codegraph' }, { serverName: 'sora-pms' }] });
});

test('Claude gets no settings option when nothing is disabled', async (t) => {
  let options;
  const engine = createClaudeEngine({
    cwd: '/tmp', mode: 'ask', mcpDenied: [], emit() {}, onEngineSession() {}, onTurnState() {},
  }, (query) => {
    options = query.options;
    return { async supportedCommands() { return []; }, async *[Symbol.asyncIterator]() {} };
  });
  t.after(() => engine.shutdown());
  await engine.listCommands();
  assert.ok(!('settings' in options));
});

test('the sidecar keeps the deny file so resume can read it again', async (t) => {
  const dataDir = tmpDataDir();
  const file = path.join(dataDir, 'mcp-denied.json');
  fs.writeFileSync(file, JSON.stringify(['codegraph']));
  const sc = await startSidecar({ dataDir, mcpDeniedFile: file });
  const c = await Client.connect(sc.sock);
  t.after(async () => {
    c.sock.destroy();
    await sc.stop();
  });
  await c.hello();
  await c.subscribe(0);
  await c.waitFor((e) => e.type === 'session_started');
  assert.equal(fs.existsSync(file), true);
});

test('an unreadable deny file becomes a warning and the session still opens', async (t) => {
  const dataDir = tmpDataDir();
  const file = path.join(dataDir, 'mcp-denied.json');
  fs.writeFileSync(file, '{"codegraph": true}');
  const sc = await startSidecar({ dataDir, mcpDeniedFile: file });
  const c = await Client.connect(sc.sock);
  t.after(async () => {
    c.sock.destroy();
    await sc.stop();
  });
  await c.hello();
  await c.subscribe(0);
  const warning = await c.waitFor((e) => e.type === 'project_skills_warning');
  assert.equal(warning.message, 'Could not load disabled MCP servers for this session');
  await c.waitFor((e) => e.type === 'session_started');
});

test('the Herdsman MCP server shows messages and pages without the app', async (t) => {
  const dataDir = tmpDataDir();
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const client = new McpClient({ name: 'herdsman-test', version: '1.0.0' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: ['src/herdsman-mcp.mjs', dataDir, 's1'], cwd: path.join(import.meta.dirname, '..') }));
  t.after(() => client.close());
  const call = async (name, args) => {
    const { isError, content, structuredContent } = await client.callTool({ name, arguments: args });
    return isError ? content[0].text : structuredContent;
  };
  const { tools } = await client.listTools();
  for (const name of ['show_message', 'show_page']) assert.equal(tools.find((tool) => tool.name === name).annotations.readOnlyHint, true);

  assert.deepEqual(await call('show_message', { message: '# Draft' }), { shown: true });
  assert.equal(await call('show_message', { message: ' ' }), 'Give the message to show.');

  const { page } = await call('show_page', { title: 'Layouts', html: '<p>One</p>' });
  assert.match(page, /^s1\.[0-9a-f]{32}$/);
  const saved = (page) => path.join(dataDir, 'sessions', 's1', 'pages', `${page.split('.')[1]}.html`);
  assert.equal(fs.readFileSync(saved(page), 'utf8'), '<p>One</p>');
  assert.equal(fs.statSync(saved(page)).mode & 0o777, 0o600);

  const file = path.join(dataDir, 'report.html');
  fs.writeFileSync(file, '<p>Two</p>');
  const copy = await call('show_page', { title: 'Report', path: file });
  fs.writeFileSync(file, '<p>Changed</p>');
  assert.equal(fs.readFileSync(saved(copy.page), 'utf8'), '<p>Two</p>');

  const notAPage = 'path must be the absolute path of an .html file.';
  for (const path of ['report.html', '/etc/hosts', '']) assert.equal(await call('show_page', { title: 'Report', path }), notAPage);
  assert.equal(await call('show_page', { title: 'Report', path: file, html: '<p>Three</p>' }), 'Give either html or path.');
  assert.equal(await call('show_page', { title: 'Report', html: '\n' }), 'The page is empty.');
  assert.equal(await call('show_page', { html: '<p>Four</p>' }), 'Give the page a title.');
  fs.truncateSync(file, 9 * 1024 * 1024);
  assert.equal(await call('show_page', { title: 'Report', path: file }), 'The page is too large. The limit is 8 MiB.');
  assert.equal(fs.readdirSync(path.dirname(saved(page))).length, 2);
});
