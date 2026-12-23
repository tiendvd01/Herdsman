import { readFile } from 'node:fs/promises';
import { createConnection } from 'node:net';
import { join } from 'node:path';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';

const [dataDir, session] = process.argv.slice(2);
function workerTool(name, description, properties, required, readOnlyHint = false) {
  return {
    name, description,
    inputSchema: { type: 'object', properties, required, additionalProperties: false },
    annotations: { readOnlyHint, destructiveHint: false, openWorldHint: false },
  };
}

const tools = [
  {
    name: 'workspace_context',
    description: 'Get the active Herdsman project and workspace, plus the Git default branch, local branches, and branches already checked out. Use this before choosing a branch for a new worktree.',
    inputSchema: { type: 'object', additionalProperties: false },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'create_worktree',
    description: 'Create a sibling Herdsman workspace backed by a Git worktree in the current project. By default, the workspace display name is the Git branch name. Set name only if the user explicitly requests a custom workspace display name. Returns the absolute path, branch, workspace ID, and new session ID. Your current session stays in its original workspace. Use the returned path explicitly when working in the new checkout.',
    inputSchema: {
      type: 'object',
      properties: {
        branch: { type: 'string', description: 'The Git branch to create or check out, for example fix/import-amount-columns. Also used as the workspace display name when name is omitted.' },
        base_branch: { type: 'string', description: 'Local base branch for a new branch. Omit to use the project default.' },
        name: { type: 'string', description: 'Custom workspace label shown in the sidebar. Omit to use the branch name. Supply only when the user explicitly asks for a different workspace label. An issue title or task summary alone does not request a custom label.' },
        existing: { type: 'boolean', description: 'Set true to check out an existing local branch. The branch must not already be checked out. Omit base_branch.' },
      },
      required: ['branch'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  workerTool('worker_start',
    'Start one supervised agent (a worker) in a new worktree from the committed tip of the current branch. Up to two can be active. Provide a self-contained task and a stable request ID. Reuse the same request ID if a response is lost. Returns the dispatch immediately. Herdsman wakes this session when the worker finishes, so end the turn instead of waiting.',
    {
      request_id: { type: 'string', maxLength: 100 },
      title: { type: 'string', maxLength: 100 },
      spec: { type: 'string', maxLength: 4000 },
      engine: { enum: ['claude', 'codex'] },
    }, ['request_id', 'title', 'spec', 'engine']),
  workerTool('worker_list',
    'List the workers of this session with their state and, once finished, their report. Herdsman wakes this session when a worker finishes, so do not poll. Set wait_for to a dispatch ID only for a result expected within 20 seconds.',
    { wait_for: { type: 'string' } }, [], true),
  workerTool('worker_progress',
    'Report a progress milestone for the dispatch assigned to this worker session.',
    { dispatch_id: { type: 'string' }, note: { type: 'string', maxLength: 500 } }, ['dispatch_id', 'note']),
  workerTool('worker_done',
    'Finish the dispatch assigned to this worker session and send the result to the coordinator. Include changes, checks, and blockers in the summary.',
    {
      dispatch_id: { type: 'string' },
      outcome: { enum: ['succeeded', 'failed'] },
      summary: { type: 'string', maxLength: 3000 },
    }, ['dispatch_id', 'outcome', 'summary']),
];

async function callHerdsman(method, args) {
  const key = await readFile(join(dataDir, 'sessions', session, 'workspace-mcp-key'), 'utf8');
  return new Promise((resolve, reject) => {
    let reply = '';
    const socket = createConnection(join(dataDir, 'sock', 'workspace-mcp.sock'));
    socket.setEncoding('utf8');
    socket.setTimeout(120_000, () => socket.destroy(new Error('Herdsman did not respond. Check its workspace list before retrying.')));
    socket.once('connect', () => socket.end(JSON.stringify({ session, key, method, arguments: args }) + '\n'));
    socket.on('data', (chunk) => { reply += chunk; });
    socket.once('error', (error) => {
      reject(error.code === 'ENOENT' || error.code === 'ECONNREFUSED'
        ? new Error('Open the Herdsman desktop app to use its workspace tools.') : error);
    });
    socket.once('end', () => {
      try {
        const response = JSON.parse(reply);
        if (response.error) throw new Error(response.error.message);
        resolve(response.result);
      } catch (error) {
        reject(error);
      }
    });
  });
}

const server = new Server({ name: 'herdsman-workspace', version: '0.1.0' }, { capabilities: { tools: {} } });
server.setRequestHandler(ListToolsRequestSchema, () => ({ tools }));
server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
  try {
    if (!tools.some(({ name }) => name === params.name)) throw new Error('Unknown Herdsman workspace tool.');
    const result = await callHerdsman(params.name, params.arguments ?? {});
    return { content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: result };
  } catch (error) {
    return { isError: true, content: [{ type: 'text', text: error.message }] };
  }
});
await server.connect(new StdioServerTransport());
