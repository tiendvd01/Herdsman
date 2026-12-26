import { forkSession, query } from '@anthropic-ai/claude-agent-sdk';
import { run } from '../../launch.mjs';
import { InputQueue, mapCommands, modelOptions, resolveClaudeCodeExecutable } from './engine.mjs';

/** Asks a CLI that gets no message, and ends it with the answer. */
async function askClaude({ chosen, args, cwd }, runQuery, options, question) {
  const prompt = new InputQueue();
  const abortController = new AbortController();
  const stream = runQuery({
    prompt,
    options: {
      cwd, persistSession: false, abortController, ...options,
      pathToClaudeCodeExecutable: chosen ?? resolveClaudeCodeExecutable(),
      ...(args && { executableArgs: args }),
    },
  });
  const timeout = setTimeout(() => abortController.abort(), 15_000);
  try {
    return await question(stream);
  } finally {
    clearTimeout(timeout);
    prompt.close();
    stream.close();
  }
}

/** What a new session in this folder offers. `plugin` holds the skills that the app adds to it. */
export function probeClaudeModels(launch, plugin, runQuery = query) {
  const options = plugin ? { plugins: [{ type: 'local', path: plugin, skipMcpDiscovery: true }] } : {};
  return askClaude(launch, runQuery, options, async (stream) => {
    const models = modelOptions(await stream.supportedModels());
    const defaultModel = models.find(({ value }) => value === 'default');
    return { models: models.filter(({ value }) => value !== 'default'), current: null,
      default_model: defaultModel?.resolved_model ?? null, default_reasoning_efforts: defaultModel?.reasoning_efforts,
      commands: mapCommands(await stream.supportedCommands()) };
  });
}

export function probeClaudeUsage(launch, runQuery = query) {
  const ts = Date.now();
  return askClaude(launch, runQuery, { settingSources: [] }, async (stream) => {
    const usage = await stream.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({ skipBehaviors: true });
    if (!usage?.rate_limits_available) return null;
    const limits = {};
    for (const key of ['five_hour', 'seven_day']) {
      const window = usage.rate_limits?.[key];
      if (Number.isFinite(window?.utilization)) {
        limits[key] = { pct: window.utilization, resets_at: window.resets_at ?? null };
      }
    }
    return Object.keys(limits).length ? { ts, limits } : null;
  });
}

/** What a command of the CLI prints as JSON. The arguments of the user are for sessions, and these commands refuse them. */
async function readJson(binary, args) {
  // Nobody signed in also ends with an error code, so only the output counts.
  const { stdout, output } = await run(binary, args);
  try {
    return JSON.parse(stdout);
  } catch {
    throw new Error(`Claude Code does not answer "${args.join(' ')}". ${output.split('\n').at(-1)}`.trim());
  }
}

const METHODS = { 'claude.ai': 'subscription', api_key: 'api_key', api_key_helper: 'api_key' };

export const probes = {
  // What every kind of installation can get.
  release: '@anthropic-ai/claude-code/stable',
  login: ['auth', 'login'],
  async account({ binary }) {
    const { loggedIn, authMethod, email, subscriptionType, configDirectory } = await readJson(binary, ['auth', 'status', '--json']);
    return {
      signed_in: loggedIn ?? null, account: email ?? null, plan: subscriptionType ?? null,
      method: loggedIn ? METHODS[authMethod] ?? 'other' : null, home: configDirectory ?? null,
    };
  },
  models: (launch, plugin) => probeClaudeModels(launch, plugin),
  usage: (launch) => probeClaudeUsage(launch),
  running: ({ binary }) => readJson(binary, ['agents', '--json']),
  /** Copies a conversation of this folder as far as it is written, also while its agent works. */
  fork: async ({ cwd }, id) => (await forkSession(id, { dir: cwd })).sessionId,
};
