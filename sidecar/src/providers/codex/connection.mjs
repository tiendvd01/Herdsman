import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { existsSync, realpathSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { plainText, startError } from '../../launch.mjs';

/** Codex names the tier of its fast mode "priority", and "fast" in some versions. */
export const isFastTier = (id) => id === 'priority' || id === 'fast';

export function connectCodex({ binary = 'codex', args = [], cwd, herdsmanMcp, patienceMs = 15000 }, onEvent = () => {}, onExit = () => {}) {
  // The last value of an option counts, so what the app sets comes after the arguments of the user.
  const command = ['app-server', ...args, '--listen', 'stdio://', '--enable', 'default_mode_request_user_input'];
  if (herdsmanMcp) {
    const key = 'mcp_servers.herdsman';
    command.push('-c', `${key}.enabled=true`, '-c', `${key}.command=${JSON.stringify(herdsmanMcp.command)}`,
      '-c', `${key}.args=${JSON.stringify(herdsmanMcp.args)}`);
  }
  const child = spawn(binary, command, { cwd });
  const requests = new Map();
  let nextId = 0;
  let ended = false;
  let ending;
  let stderr = '';
  child.stderr.setEncoding('utf8').on('data', (chunk) => { stderr = (stderr + chunk).slice(-4000); });
  child.stderr.unref();
  function disconnected() {
    if (ended) return;
    ended = true;
    clearTimeout(ending);
    const reason = plainText(stderr).split('\n').filter((line) => line.trim()).slice(-4).join('\n') || 'Check your Codex installation.';
    for (const { reject, timer } of requests.values()) {
      clearTimeout(timer);
      reject(Object.assign(new Error(`Codex App Server disconnected. ${reason}`), { disconnected: true }));
    }
    requests.clear();
    onExit(reason);
  }
  // Its last words can come after its end. A program that it has started can hold the pipe for longer, so nothing waits for that.
  const end = () => { ending ??= setTimeout(disconnected, 200); };
  child.once('error', () => {
    stderr ||= startError(binary).message;
    disconnected();
  });
  child.once('exit', end);
  child.once('close', disconnected);
  child.stdin.on('error', end);

  function write(message) {
    if (!ended) child.stdin.write(JSON.stringify(message) + '\n');
  }
  createInterface({ input: child.stdout }).on('line', (line) => {
    let message;
    try { message = JSON.parse(line); } catch { return; }
    if (!message.method && requests.has(message.id)) {
      const { resolve, reject, method, timer } = requests.get(message.id);
      requests.delete(message.id);
      clearTimeout(timer);
      if (message.error) reject(Object.assign(new Error(`Codex rejected ${method}. Check sign-in, folder and thread availability.`), { rejected: true, code: message.error.code }));
      else resolve(message.result);
    } else if (message.method) {
      const respond = (result) => write({ id: message.id, result });
      const unsupported = () => write({ id: message.id, error: { code: -32601, message: 'Unsupported request' } });
      void Promise.resolve().then(() => onEvent(message, respond, unsupported)).catch(() => {
        if (message.id != null) unsupported();
      });
    }
  });

  const rpc = {
    get available() { return !ended; },
    request(method, params, timeoutMs = patienceMs) {
      if (ended) return Promise.reject(Object.assign(new Error('Codex App Server is unavailable.'), { unavailable: true }));
      return new Promise((resolve, reject) => {
        const id = ++nextId;
        const timer = setTimeout(() => {
          requests.delete(id);
          reject(Object.assign(new Error(`Codex timed out during ${method}.`), { timedOut: true }));
        }, timeoutMs);
        requests.set(id, { method, resolve, reject, timer });
        write({ id, method, params });
      });
    },
    close() { child.kill(); },
    closeAndWait() {
      if (child.exitCode !== null || child.signalCode !== null || !child.pid) return;
      return new Promise((resolve) => {
        child.once('exit', resolve);
        child.kill();
      });
    },
  };
  rpc.ready = rpc.request('initialize', {
    clientInfo: { name: 'herdsman', title: 'Herdsman', version: '0.1.0' },
    capabilities: { experimentalApi: true },
  })
    .then((info) => {
      write({ method: 'initialized' });
      return info;
    });
  return rpc;
}

export async function verifyAccount(rpc) {
  await rpc.ready;
  const account = await rpc.request('account/read', { refreshToken: false });
  if (account.requiresOpenaiAuth && !account.account) {
    throw new Error('Codex is not signed in. Sign in under Settings → Providers.');
  }
}

export function sameDirectory(left, right) {
  try { return realpathSync(left) === realpathSync(right); } catch { return false; }
}

export async function readThread(rpc, cwd, threadId, includeTurns) {
  const { thread } = await rpc.request('thread/read', { threadId, includeTurns });
  // A thread whose own folder is gone can continue in another one. Resuming moves it there.
  if (existsSync(thread.cwd) && !sameDirectory(thread.cwd, cwd)) throw new Error('This Codex thread belongs to a different folder.');
  if (thread.status?.type === 'active') throw new Error('Finish the current Codex turn before opening this thread.');
  return thread;
}

export async function readModels(connection, includeHidden = false) {
  let cachedModels = [];
  try {
    const home = process.env.CODEX_HOME || join(homedir(), '.codex');
    const cache = JSON.parse(readFileSync(join(home, 'models_cache.json'), 'utf8'));
    if (Array.isArray(cache.models)) cachedModels = cache.models;
  } catch {}
  await connection.ready;
  const models = [];
  let defaultModel;
  let cursor;
  do {
    const page = await connection.request('model/list', { cursor, ...(includeHidden ? { includeHidden: true } : {}) });
    models.push(...page.data.map((row) => {
      if (!includeHidden && row.isDefault) defaultModel = row.model;
      const contextWindow = row.contextWindow ?? cachedModels.find((entry) => entry.slug === row.model)?.context_window;
      const fastTier = row.serviceTiers?.find(({ id }) => isFastTier(id))?.id;
      return {
        value: row.model,
        display_name: row.displayName,
        description: row.description,
        ...(contextWindow > 0 ? { context_window: contextWindow } : {}),
        ...(fastTier ? { fast_tier: fastTier } : {}),
        ...(row.defaultReasoningEffort ? { default_reasoning_effort: row.defaultReasoningEffort } : {}),
        ...(Array.isArray(row.supportedReasoningEfforts) ? {
          reasoning_efforts: row.supportedReasoningEfforts.map(({ reasoningEffort, description }) => ({ value: reasoningEffort, description })),
        } : {}),
      };
    }));
    cursor = page.nextCursor;
  } while (cursor);
  return { models, default_model: defaultModel ?? null };
}
