import { connectCodex, readModels, readThread, verifyAccount } from './connection.mjs';
import { listCodexProjectSkills, skillCommands } from './skills.mjs';

/** Asks an app server and ends it with the answer. */
async function askCodex(launch, question) {
  const rpc = connectCodex(launch);
  try {
    return await question(rpc);
  } finally {
    rpc.close();
  }
}

/** Asks for something that Codex only gives to an account. */
const askAccount = (launch, question) => askCodex(launch, async (rpc) => {
  await verifyAccount(rpc);
  return question(rpc);
});

async function* storedThreads(rpc) {
  // Codex stores the source `vscode` for threads that were started through its app server, as Herdsman starts them.
  const sourceKinds = ['cli', 'exec', 'vscode', 'appServer'];
  let cursor;
  do {
    const page = await rpc.request('thread/list', {
      cursor, archived: false, currentAccountOnly: true, sourceKinds, limit: 100,
    });
    yield* page.data;
    cursor = page.nextCursor;
  } while (cursor);
}

function usageWindows(snapshot) {
  const limits = {};
  for (const [fallback, window] of [['five_hour', snapshot?.primary], ['seven_day', snapshot?.secondary]]) {
    if (!Number.isFinite(window?.usedPercent)) continue;
    const key = window.windowDurationMins == null ? fallback
      : window.windowDurationMins === 300 ? 'five_hour'
      : window.windowDurationMins === 10080 ? 'seven_day' : null;
    if (!key) continue;
    const reset = new Date(Number.isFinite(window.resetsAt) ? window.resetsAt * 1000 : NaN);
    limits[key] = { pct: window.usedPercent, resets_at: Number.isFinite(reset.getTime()) ? reset.toISOString() : null };
  }
  return limits;
}

const METHODS = { chatgpt: 'subscription', apiKey: 'api_key' };

export const probes = {
  release: '@openai/codex/latest',
  login: ['login'],
  // The caller limits the time, not the connection: Codex may be renewing its sign-in.
  account: (launch) => askCodex({ ...launch, patienceMs: 60_000 }, async (rpc) => {
    const { codexHome } = await rpc.ready;
    const { account, requiresOpenaiAuth } = await rpc.request('account/read', { refreshToken: false });
    return {
      signed_in: account ? true : requiresOpenaiAuth ? false : null, account: account?.email ?? null, plan: account?.planType ?? null,
      method: account ? METHODS[account.type] ?? 'other' : null, home: codexHome ?? null,
    };
  }),
  models: (launch) => askAccount(launch, async (rpc) => ({
    ...await readModels(rpc), current: null,
    // The models count without the skills too.
    commands: await listCodexProjectSkills(rpc, launch.cwd).then(({ skills }) => skillCommands(skills), () => []),
  })),
  usage(launch) {
    const ts = Date.now();
    return askCodex(launch, async (rpc) => {
      await rpc.ready;
      const response = await rpc.request('account/rateLimits/read', {});
      const snapshot = response.rateLimitsByLimitId?.codex ?? response.rateLimits;
      if (snapshot?.limitId && snapshot.limitId !== 'codex') return null;
      const limits = usageWindows(snapshot);
      return Object.keys(limits).length ? { ts, limits } : null;
    });
  },
  threads: (launch) => askAccount(launch, async (rpc) => {
    const threads = [];
    for await (const thread of storedThreads(rpc)) {
      threads.push({
        id: thread.id, cwd: thread.cwd, name: thread.name || '', preview: thread.preview || '',
        updated_at: (thread.updatedAt ?? 0) * 1000,
      });
    }
    return threads;
  }),
  thread: (launch, id) => askAccount(launch, async (rpc) => {
    const thread = await readThread(rpc, launch.cwd, id, false);
    return { id: thread.id, name: thread.name || thread.preview || thread.id };
  }),
};
