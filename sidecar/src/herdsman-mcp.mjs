import { randomUUID } from 'node:crypto';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { createConnection } from 'node:net';
import { isAbsolute, join } from 'node:path';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';

const [dataDir, session] = process.argv.slice(2);
const PAGE_BYTES = 8 * 1024 * 1024;

const DISPATCH = { type: 'string', description: 'The ID that came with the task.' };

function tool(name, description, properties, required, readOnlyHint = false) {
  return {
    name, description,
    inputSchema: { type: 'object', properties, required, additionalProperties: false },
    annotations: { readOnlyHint, destructiveHint: false, openWorldHint: false },
  };
}

const tools = [
  {
    name: 'project_context',
    description: 'Get the Herdsman project of this thread, the folder and branch in which the thread works, and the Git default branch, local branches, and branches already checked out. Use this before choosing a branch for a new worktree.',
    inputSchema: { type: 'object', additionalProperties: false },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'create_worktree',
    description: 'Create a Git worktree in the current project and start a new Herdsman thread in it. Returns the ID of the new thread with its branch and absolute path. Your current thread stays in its own folder. Use the returned path explicitly when working in the new worktree.',
    inputSchema: {
      type: 'object',
      properties: {
        branch: { type: 'string', description: 'The Git branch to create or check out, for example fix/import-amount-columns.' },
        base_branch: { type: 'string', description: 'Local branch from which a new branch starts. Omit it to start from the latest commit of the default branch on the remote (default_base in project_context). Name the local default branch to include commits that are not pushed.' },
        title: { type: 'string', description: 'Title of the new thread. Omit it unless the user asks for one: the thread is named after its first message.' },
        existing: { type: 'boolean', description: 'Set true to check out an existing local branch. The branch must not already be checked out. Omit base_branch.' },
      },
      required: ['branch'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  tool('worker_start',
    'Start one supervised agent (a worker) in a new worktree from the committed tip of the current branch. Up to ten can be active. Provide a self-contained task and a stable request ID. Reuse the same request ID if a response is lost. Returns the dispatch immediately. Herdsman wakes this thread when the worker finishes, so end the turn instead of waiting.',
    {
      request_id: { type: 'string', maxLength: 100, description: 'An ID of your own for this start, such as review-login. The same ID never starts a second worker.' },
      title: { type: 'string', maxLength: 100, description: 'Title of the thread of the worker.' },
      spec: { type: 'string', maxLength: 4000, description: 'The task. The worker knows nothing of this conversation.' },
      engine: { enum: ['claude', 'codex'], description: 'The agent that does the task.' },
    }, ['request_id', 'title', 'spec', 'engine']),
  tool('worker_list',
    'List the workers of this thread with their state and, once finished, their report. Herdsman wakes this thread when a worker finishes, so do not poll. Set wait_for to a dispatch ID only for a result expected within 20 seconds.',
    { wait_for: { type: 'string', description: 'The dispatch ID of the worker to wait for.' } }, [], true),
  tool('worker_message',
    'Send a message to a worker of this thread: a correction, an answer to what it needs, or more work that builds on what it knows. A worker in the middle of a turn reads it when that turn ends. One that has ended goes on in its own thread and worktree, counts as active again and reports again, so read its outcome with worker_list first. Herdsman wakes this thread when it has ended. A worker that the user stopped takes no messages.',
    {
      dispatch_id: { type: 'string', description: 'The dispatch ID of the worker.' },
      message: { type: 'string', maxLength: 4000, description: 'The message. The worker knows its own task and work, but nothing of this conversation.' },
    }, ['dispatch_id', 'message']),
  tool('worker_progress',
    'Report a progress milestone for the dispatch assigned to this worker.',
    { dispatch_id: DISPATCH, note: { type: 'string', maxLength: 500, description: 'What is done now.' } }, ['dispatch_id', 'note']),
  tool('worker_done',
    'Finish the dispatch assigned to this worker and send the result to the coordinator. Include changes, checks, and blockers in the summary.',
    {
      dispatch_id: DISPATCH,
      outcome: { enum: ['succeeded', 'failed'], description: 'Whether the task is done.' },
      summary: { type: 'string', maxLength: 3000, description: 'The report for the coordinator.' },
    }, ['dispatch_id', 'outcome', 'summary']),
  tool('show_message',
    'Show the user a Markdown message at once. It stays in view when the work of your turn is folded away, unlike what you write between tool calls. Use it only for what the user must read and your reply at the end will not hold, such as a draft that you go on to use. Do not repeat it in your reply.',
    { message: { type: 'string', description: 'The whole message, as Markdown.' } }, ['message'], true),
  tool('show_page',
    'Show the user an HTML page that you made, inside the conversation, such as an interactive mockup or designs to compare. Use Markdown for text, tables, diagrams and plain charts. Give either html or path. '
      + 'The page must hold all it needs: styles and scripts inline, pictures and fonts as data: URLs. It runs apart from the app, without network, files, storage or dialogs. '
      + 'Its frame is as wide as your reply, about 400 to 1300 px, and has a border and the title below it. So use fluid widths, and leave out a heading with the title, an outer card and a page background. The content sets the height: do not use vh units. '
      + 'Use the colors and fonts of the app, which follow its light and dark themes. They are CSS variables: --background, --foreground, --surface, --muted, --muted-foreground, --border, --primary, --primary-foreground, --accent, --destructive, --code, --chart-1 to --chart-5, --info, --success, --attention and --failed for states (each with a -foreground for text on it), --radius, --font-sans and --font-mono.',
    {
      title: { type: 'string', maxLength: 200, description: 'Shown below the page.' },
      html: { type: 'string', description: 'The HTML of the page.' },
      path: { type: 'string', description: 'Absolute path of an .html file, for a page that you wrote or generated on disk. Later changes of the file do not change the page.' },
    }, ['title'], true),
];

/** The tools that need nothing from the app: the conversation shows what is in the call or in the file. */
const local = {
  show_message({ message }) {
    if (typeof message !== 'string' || !message.trim()) throw new Error('Give the message to show.');
    return { shown: true };
  },
  async show_page({ title, html, path }) {
    if (typeof title !== 'string' || !title.trim()) throw new Error('Give the page a title.');
    if ((typeof html === 'string') === (typeof path === 'string')) throw new Error('Give either html or path.');
    let page = html;
    if (typeof path === 'string') {
      const file = isAbsolute(path) && /\.html?$/i.test(path) ? await stat(path) : undefined;
      if (!file?.isFile()) throw new Error('path must be the absolute path of an .html file.');
      if (file.size > PAGE_BYTES) throw new Error('The page is too large. The limit is 8 MiB.');
      page = await readFile(path, 'utf8');
    }
    if (!page.trim()) throw new Error('The page is empty.');
    const id = randomUUID().replaceAll('-', '');
    const dir = join(dataDir, 'sessions', session, 'pages');
    await mkdir(dir, { recursive: true, mode: 0o700 });
    await writeFile(join(dir, `${id}.html`), page, { mode: 0o600 });
    return { shown: true, page: `${session}.${id}` };
  },
};

async function callHerdsman(method, args) {
  const key = await readFile(join(dataDir, 'sessions', session, 'herdsman-mcp-key'), 'utf8');
  return new Promise((resolve, reject) => {
    let reply = '';
    const socket = createConnection(join(dataDir, 'sock', 'herdsman-mcp.sock'));
    socket.setEncoding('utf8');
    socket.setTimeout(120_000, () => socket.destroy(new Error('Herdsman did not respond. Check its thread list before retrying.')));
    socket.once('connect', () => socket.end(JSON.stringify({ session, key, method, arguments: args }) + '\n'));
    socket.on('data', (chunk) => { reply += chunk; });
    socket.once('error', (error) => {
      reject(error.code === 'ENOENT' || error.code === 'ECONNREFUSED'
        ? new Error('Open the Herdsman desktop app to use its tools.') : error);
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

const server = new Server({ name: 'herdsman', version: '0.1.0' }, { capabilities: { tools: {} } });
server.setRequestHandler(ListToolsRequestSchema, () => ({ tools }));
server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
  try {
    if (!tools.some(({ name }) => name === params.name)) throw new Error('Unknown Herdsman tool.');
    const result = Object.hasOwn(local, params.name)
      ? await local[params.name](params.arguments ?? {}) : await callHerdsman(params.name, params.arguments ?? {});
    return { content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: result };
  } catch (error) {
    return { isError: true, content: [{ type: 'text', text: error.message }] };
  }
});
await server.connect(new StdioServerTransport());
