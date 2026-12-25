// The kinds of agents. This file loads none of them, because the record of a conversation only needs their names.
const SLASH_COMMAND = /^\/[a-z][\w:-]*(?=\s|$)/i;

export const KINDS = {
  claude: { label: 'Claude', command: SLASH_COMMAND, load: () => import('./claude/index.mjs') },
  codex: { label: 'Codex', command: /^[/$][a-z][\w:-]*(?=\s|$)/i, load: () => import('./codex/index.mjs') },
  echo: { label: 'Echo', command: SLASH_COMMAND, load: () => import('./echo/index.mjs') },
};

export async function loadProvider(engine) {
  if (!Object.hasOwn(KINDS, engine)) throw new Error(`Herdsman does not know the agent "${engine}".`);
  return KINDS[engine].load();
}
