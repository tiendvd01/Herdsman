// The providers: accounts of Claude and Codex. Many small components need their names and colours, also without a query client.
import { create } from 'zustand';
import { api } from '@/lib/api';
import type { Engine, Provider } from '@/lib/types';

/** What the agents are called, whichever account they use. */
export const ENGINE_LABEL: Record<Engine, string> = { claude: 'Claude', codex: 'Codex', echo: 'Echo' };

/** A provider for which nothing is set. */
const plain = (engine: Engine, id: string = engine): Provider => ({
  id, engine, name: ENGINE_LABEL[engine] ?? engine, color: null, enabled: true, removed: false,
  binary: null, home: null, args: [], env: [], usage: true, models: { hidden: [], favorites: [], order: [], custom: [] },
  compact_idle: true, compact_ahead: true, compact_at: null,
});

/** In the order of the backend. Until there is a list, it has the two that always exist. */
export const useProviderStore = create<{ providers: Provider[] }>(() => ({ providers: [plain('claude'), plain('codex')] }));

let latest: Promise<Provider[]>;

/** Two changes can follow each other so quickly that the first answer comes last, so each call waits for the newest one. */
async function settle(request: Promise<Provider[]>): Promise<void> {
  const providers = await request.catch((error) => { if (request === latest) throw error; });
  if (request !== latest) return settle(latest);
  if (providers?.length) useProviderStore.setState({ providers });
}

/** Resolves once the store has the newest list, also when a later call asked for it. */
export const loadProviders = () => settle(latest = api.providerList());

/** Puts a provider that was changed in the list. */
export const putProvider = (provider: Provider) =>
  useProviderStore.setState(({ providers }) => ({ providers: providers.map((other) => other.id === provider.id ? provider : other) }));

/** The provider with this ID. Without one, or while the list does not have it, only its agent is known. */
export const findProvider = (providers: Provider[], id?: string | null, engine = id as Engine) =>
  providers.find((provider) => provider.id === id) ?? plain(engine, id ?? engine);

export const useProvider = (id: string | null | undefined, engine: Engine) =>
  findProvider(useProviderStore((s) => s.providers), id, engine);

export const isOn = ({ enabled, removed }: Provider) => enabled && !removed;

/** Where nothing can start, because no provider is on. */
export const TURN_ON = 'Turn on a provider under Settings → Providers.' as const;

/** The provider of a new session chat: the one that is stored in it, else the `last` one of its project, else the first one that is on. */
export const chatProvider = (providers: Provider[], id: string, last?: string) =>
  findProvider(providers, id || ((providers.find((provider) => provider.id === last && isOn(provider)) ?? providers.find(isOn))?.id ?? 'claude'));

/** Whether the name of the agent does not say which provider it is. */
export const needsName = (providers: Provider[], { engine, name }: Provider) =>
  name !== ENGINE_LABEL[engine] || providers.filter((other) => other.engine === engine && !other.removed).length > 1;
