// The list of providers: what the app knows before it is loaded, when it is loaded again, and which one stands for what.
import type { PropsWithChildren } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { emit } from '@tauri-apps/api/event';
import { clearMocks, mockIPC, mockWindows } from '@tauri-apps/api/mocks';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import { useBackendEvents } from '@/lib/events';
import type { Provider } from '@/lib/types';
import { chatProvider, findProvider, loadProviders, needsName, useProviderStore } from '@/stores/useProviderStore';
import { testProvider, testProviders } from './testSession';

const names = () => useProviderStore.getState().providers.map(({ name }) => name);

beforeEach(() => useProviderStore.setState(useProviderStore.getInitialState(), true));
afterEach(() => {
  clearMocks();
  vi.restoreAllMocks();
});

describe('loadProviders', () => {
  it('has the two that always exist until it gets a list', async () => {
    expect(names()).toEqual(['Claude', 'Codex']);
    const list = vi.spyOn(api, 'providerList');
    for (const nothing of [null, undefined, []]) {
      list.mockResolvedValue(nothing as unknown as Provider[]);
      await loadProviders();
      expect(names()).toEqual(['Claude', 'Codex']);
    }
    list.mockRejectedValue(new Error('No database'));
    await expect(loadProviders()).rejects.toThrow('No database');
    expect(names()).toEqual(['Claude', 'Codex']);

    list.mockResolvedValue(testProviders());
    await loadProviders();
    expect(names()).toEqual(['Claude', 'Personal', 'Codex']);
  });

  it('keeps the newest list when an older answer comes later', async () => {
    let older = (_: Provider[]) => {};
    vi.spyOn(api, 'providerList').mockReturnValueOnce(new Promise((resolve) => { older = resolve; })).mockResolvedValueOnce(testProviders());
    const first = loadProviders();
    await loadProviders();
    older(testProviders([]));
    await first;
    expect(names()).toEqual(['Claude', 'Personal', 'Codex']);
  });

  it('ends each call with the newest list, also when an older answer failed', async () => {
    let older = (_: Error) => {};
    let newer = (_: Provider[]) => {};
    vi.spyOn(api, 'providerList')
      .mockReturnValueOnce(new Promise((_, reject) => { older = reject; }))
      .mockReturnValueOnce(new Promise((resolve) => { newer = resolve; }));
    let ended = false;
    // As the dialog that added a provider, while the event of the change loads the list again.
    const first = loadProviders().then(() => { ended = true; });
    const second = loadProviders();
    older(new Error('No database'));
    await new Promise((resolve) => setTimeout(resolve));
    expect(ended).toBe(false);
    newer(testProviders());
    await Promise.all([first, second]);
    expect(names()).toEqual(['Claude', 'Personal', 'Codex']);
  });

  it('loads after each change', async () => {
    let list = testProviders();
    mockWindows('main');
    mockIPC((command) => command === 'provider_list' ? list : null, { shouldMockEvents: true });
    const client = new QueryClient();
    client.setQueryData(['model-catalog', 'p1', 'claude'], { models: [], current: null });
    const { unmount } = renderHook(useBackendEvents, {
      wrapper: ({ children }: PropsWithChildren) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
    });
    await act(() => emit('providers:changed', {}));
    await waitFor(() => expect(names()).toEqual(['Claude', 'Personal', 'Codex']));
    list = testProviders([], { name: 'Work' });
    await act(() => emit('providers:changed', {}));
    await waitFor(() => expect(names()).toEqual(['Work', 'Codex']));
    // Another program or key can list other models.
    expect(client.getQueryState(['model-catalog', 'p1', 'claude'])?.isInvalidated).toBe(true);
    // The listeners go while the mock is still there.
    await act(async () => unmount());
  });
});

it('knows only the agent of a provider that is not in the list', () => {
  const providers = testProviders([], { name: 'Work', color: 2 });
  expect(findProvider(providers, 'claude', 'claude')).toMatchObject({ name: 'Work', color: 2 });
  expect(findProvider(providers, '01UNKNOWN', 'claude')).toMatchObject({ id: '01UNKNOWN', name: 'Claude', color: null });
  expect(findProvider(providers, null, 'claude')).toMatchObject({ name: 'Claude', color: null });
  expect(findProvider(providers, 'echo')).toMatchObject({ engine: 'echo', name: 'Echo' });
});

it('gives a new chat the first provider that is on, and one that is stored whatever its state', () => {
  const personal = testProvider();
  expect(chatProvider(testProviders([personal]), '').id).toBe('claude');
  expect(chatProvider(testProviders([personal], { enabled: false }), '').id).toBe('personal');
  expect(chatProvider(testProviders([{ ...personal, removed: true }], { enabled: false }), '').id).toBe('codex');
  expect(chatProvider(testProviders([personal], { enabled: false }, { enabled: false }), 'codex').id).toBe('codex');
});

it('says the name of a provider where the agent alone does not tell which one it is', () => {
  const named = (providers: Provider[]) => providers.map((provider) => needsName(providers, provider));
  expect(named(testProviders([]))).toEqual([false, false]);
  expect(named(testProviders([], { name: 'Work' }))).toEqual([true, false]);
  expect(named(testProviders())).toEqual([true, true, false]);
  expect(named(testProviders([testProvider({ removed: true })]))).toEqual([false, true, false]);
});
