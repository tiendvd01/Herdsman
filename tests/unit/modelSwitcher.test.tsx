// model picker in the composer: label, models, search, fast mode, Esc, unsupported agent, other providers.
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Provider as TooltipProvider } from '@radix-ui/react-tooltip';

vi.mock('@/lib/api', () => ({
  api: {
    sessionListModels: vi.fn(),
    sessionSetModel: vi.fn(async () => undefined),
    sessionSetFastMode: vi.fn(async () => undefined),
    sessionSwitchAgent: vi.fn(),
    sessionSetReasoningEffort: vi.fn(async () => undefined),
    modelCatalog: vi.fn(),
  },
  errMsg: (e: unknown) => (e && typeof e === 'object' && 'message' in e ? String((e as { message: string }).message) : String(e)),
  errCode: (e: unknown) => (e && typeof e === 'object' && 'code' in e ? String((e as { code: string }).code) : undefined),
}));

vi.mock('@/components/ui/toast', () => ({ toast: vi.fn() }));

import { api } from '@/lib/api';
import { ModelSwitcher } from '@/components/composer/ModelSwitcher';
import { toast } from '@/components/ui/toast';
import { pressInChat } from '@/lib/keyboardShortcuts';
import type { Session } from '@/lib/types';
import { useProviderStore } from '@/stores/useProviderStore';
import { useSessionStore } from '@/stores/useSessionStore';
import { useUiStore } from '@/stores/useUiStore';
import { testProvider, testProviders, testSession } from './testSession';

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.scrollIntoView ??= () => {};
});

const MODELS = [
  { value: 'claude-opus-5-5', display_name: 'Opus 5.5', description: 'Most capable', fast_tier: 'fast' },
  { value: 'claude-sonnet-5-5', display_name: 'Sonnet 5.5', description: 'Everyday tasks' },
];

const CODEX_MODELS = [{ value: 'gpt-luna', display_name: 'Luna', description: 'Small' }];

function renderPicker(model: string | null = 'claude-opus-5-5', disabled = false, values: Partial<Session> = {}, busy = false, ended = false) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <TooltipProvider>
        <ModelSwitcher session={testSession({ model, ...values })} mode="ask" disabled={disabled} busy={busy} ended={ended} />
      </TooltipProvider>
    </QueryClientProvider>,
  );
}

const button = (label: string) => screen.getByRole<HTMLButtonElement>('button', { name: `Model: ${label}, Permissions: Ask` });
const speed = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });

async function openPicker(label: string) {
  fireEvent.click(button(label));
  return screen.findAllByRole('option');
}

beforeEach(() => {
  vi.unstubAllEnvs();
  vi.mocked(api.sessionListModels).mockReset().mockResolvedValue({ models: MODELS, current: 'claude-opus-5-5', fast_mode: false });
  vi.mocked(api.sessionSetModel).mockClear();
  vi.mocked(api.sessionSetFastMode).mockReset().mockResolvedValue(undefined);
  vi.mocked(api.modelCatalog).mockReset().mockResolvedValue({ models: CODEX_MODELS, current: null, fast_mode: null });
  vi.mocked(api.sessionSwitchAgent).mockReset().mockResolvedValue(testSession({ engine: 'codex', model: 'gpt-luna' }));
  vi.mocked(api.sessionSetReasoningEffort).mockClear();
  useSessionStore.getState().release('s1');
  useProviderStore.setState(useProviderStore.getInitialState(), true);
  useUiStore.setState({ lastProviders: {} });
});

describe('ModelSwitcher', () => {
  it('shows the current model in readable form', () => {
    renderPicker();
    expect(button('Opus 5.5')).toBeTruthy();
  });

  it('lists the models and marks the current one', async () => {
    renderPicker();
    const options = await openPicker('Opus 5.5');
    expect(options.map((option) => [option.textContent, option.title, option.getAttribute('aria-selected')]))
      .toEqual([['Opus 5.5', 'Most capable', 'true'], ['Sonnet 5.5', 'Everyday tasks', 'false']]);
  });

  it('switches to the picked model, by click or from the search field', async () => {
    renderPicker();
    const options = await openPicker('Opus 5.5');
    fireEvent.click(options[1]);
    await waitFor(() => expect(api.sessionSetModel).toHaveBeenCalledExactlyOnceWith('s1', 'claude-sonnet-5-5'));
    await waitFor(() => expect(api.sessionListModels).toHaveBeenCalledTimes(2));
    const search = screen.getByRole('combobox', { name: 'Search models' });
    fireEvent.change(search, { target: { value: 'sonn' } });
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual(['Sonnet 5.5']);
    fireEvent.keyDown(search, { key: 'Enter' });
    await waitFor(() => expect(api.sessionSetModel).toHaveBeenCalledTimes(2));
  });

  it('picking the current model does nothing', async () => {
    renderPicker();
    fireEvent.click((await openPicker('Opus 5.5'))[0]);
    expect(api.sessionSetModel).not.toHaveBeenCalled();
  });

  it('Esc closes the picker without switching', async () => {
    renderPicker();
    await openPicker('Opus 5.5');
    fireEvent.keyDown(screen.getByRole('combobox', { name: 'Search models' }), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(api.sessionSetModel).not.toHaveBeenCalled();
  });

  it('gives the focus back to the control that had it, or else to the message box', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}><TooltipProvider>
        <main tabIndex={-1} data-slot="chat">
          <button>Row</button>
          <form><textarea id="composer-s1" aria-label="Message" /><ModelSwitcher session={testSession({ model: 'claude-opus-5-5' })} mode="ask" /></form>
        </main>
      </TooltipProvider></QueryClientProvider>,
    );
    const message = screen.getByRole('textbox', { name: 'Message' });
    // A press of the mouse leaves the focus on what is around a button in WebKit.
    for (const [before, after] of [[message, message], [screen.getByRole('button', { name: 'Row' }), undefined], [screen.getByRole('main'), message]]) {
      before!.focus();
      act(() => pressInChat('[data-model-picker]'));
      const search = await screen.findByRole('combobox', { name: 'Search models' });
      await waitFor(() => expect(document.activeElement).toBe(search));
      fireEvent.keyDown(search, { key: 'Escape' });
      await waitFor(() => expect(document.activeElement).toBe(after ?? before));
    }
  });

  it('lists a current model the engine does not name', async () => {
    renderPicker('claude-opus-4-1');
    const options = await openPicker('Opus 4.1');
    expect(options).toHaveLength(3);
    expect(options[0].textContent).toContain('Opus 4.1');
  });

  describe('with the models of the other agent', () => {
    const agent = (name: string) => screen.getByRole('button', { name });
    async function browse() {
      await openPicker('Opus 5.5');
      fireEvent.click(agent('Codex'));
      return screen.findByRole('option', { name: /Luna/ });
    }

    it('shows them without a change of the agent', async () => {
      renderPicker();
      const option = await browse();
      expect(api.modelCatalog).toHaveBeenCalledWith('p1', 'codex');
      expect(option.getAttribute('aria-selected')).toBe('false');
      expect(screen.getByText('Pick a model to go on with Codex.')).toBeTruthy();
      expect(screen.queryByRole('group', { name: 'Speed' })).toBeNull();
      fireEvent.keyDown(screen.getByRole('combobox', { name: 'Search models' }), { key: 'Escape' });
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(api.sessionSwitchAgent).not.toHaveBeenCalled();
      await openPicker('Opus 5.5');
      expect(agent('Claude').getAttribute('aria-pressed')).toBe('true');
    });

    it('changes the agent on a pick', async () => {
      useSessionStore.getState().applyEvents('s1', [{ type: 'user_message', seq: 1, ts: 1, text: 'Plan it', source: 'app' }]);
      renderPicker();
      const option = await browse();
      expect(screen.getByText('Codex gets the conversation so far.')).toBeTruthy();
      fireEvent.click(option);
      await waitFor(() => expect(api.sessionSwitchAgent).toHaveBeenCalledExactlyOnceWith('s1', 'codex', 'gpt-luna'));
      expect(screen.queryByRole('dialog')).toBeNull();
      await waitFor(() => expect(api.sessionListModels).toHaveBeenCalledTimes(2));
      expect(api.sessionSetModel).not.toHaveBeenCalled();
      // The next new thread of the project starts with it.
      expect(useUiStore.getState().lastProviders).toEqual({ p1: 'codex' });
    });

    it('says why the change failed and stays with the agent', async () => {
      vi.mocked(api.sessionSwitchAgent).mockRejectedValue({ code: 'agent_switch_failed', message: 'Sign in to Codex.' });
      renderPicker();
      fireEvent.click(await browse());
      await waitFor(() => expect(toast).toHaveBeenCalledWith('Sign in to Codex.', 'error'));
      expect(button('Opus 5.5')).toBeTruthy();
      expect(api.sessionListModels).toHaveBeenCalledTimes(1);
      expect(useUiStore.getState().lastProviders).toEqual({});
    });

    it('waits for the turn to end', async () => {
      renderPicker('claude-opus-5-5', false, {}, true);
      const option = await browse();
      expect(screen.getByText('The agent can change after this turn.')).toBeTruthy();
      expect(option.getAttribute('aria-disabled')).toBe('true');
      fireEvent.click(option);
      expect(api.sessionSwitchAgent).not.toHaveBeenCalled();
    });

    it('offers to try again when they cannot be loaded', async () => {
      vi.mocked(api.modelCatalog).mockRejectedValueOnce({ message: 'Codex is not installed' });
      renderPicker();
      await openPicker('Opus 5.5');
      fireEvent.click(agent('Codex'));
      expect((await screen.findByRole('alert')).textContent).toContain('Codex is not installed');
      fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
      expect(await screen.findByRole('option', { name: /Luna/ })).toBeTruthy();
      expect(api.sessionSwitchAgent).not.toHaveBeenCalled();
    });

    it('leaves a worker with its agent', async () => {
      renderPicker('claude-opus-5-5', false, { coordinator_id: 's0' });
      await openPicker('Opus 5.5');
      expect(agent('Codex').getAttribute('aria-disabled')).toBe('true');
      fireEvent.click(agent('Codex'));
      expect(api.modelCatalog).not.toHaveBeenCalled();
      fireEvent.focus(agent('Codex'));
      expect((await screen.findByRole('tooltip')).textContent).toBe('A worker keeps its agent.');
    });
  });

  describe('with several accounts of one agent', () => {
    const provider = (name: string) => screen.getByRole('button', { name });
    const offered = () => within(screen.getByRole('group', { name: 'Agent' })).getAllByRole('button').map((button) => button.getAttribute('aria-label'));
    const open = async () => {
      fireEvent.click(screen.getByRole('button', { name: /^Model: / }));
      return screen.findAllByRole('option');
    };
    const models = () => screen.getAllByRole('option').map((option) => option.textContent);

    it('offers those that are on, and says which one the session has', async () => {
      vi.stubEnv('DEV', false);
      useProviderStore.setState({ providers: testProviders([
        testProvider(), testProvider({ id: 'off', name: 'Off', enabled: false }), testProvider({ id: 'gone', name: 'Gone', removed: true }),
      ]) });
      const { unmount } = renderPicker();
      expect(screen.getByRole('button', { name: 'Model: Opus 5.5, Permissions: Ask, Provider: Claude' }).title).toBe('Claude · Opus 5.5 · Permissions: Ask');
      await open();
      expect(offered()).toEqual(['Claude', 'Personal', 'Codex']);
      fireEvent.focus(provider('Personal'));
      expect((await screen.findByRole('tooltip')).textContent).toBe('Personal');
      unmount();
      // The one that the session has stays in its place, also when it was turned off or removed.
      for (const [id, name] of [['off', 'Off'], ['gone', 'Gone']]) {
        const view = renderPicker('claude-opus-5-5', false, { provider_id: id });
        await open();
        expect(offered()).toEqual(['Claude', 'Personal', name, 'Codex']);
        expect(provider(name).getAttribute('aria-pressed')).toBe('true');
        expect(models()).toEqual(['Opus 5.5', 'Sonnet 5.5']);
        view.unmount();
      }
    });

    it('gives the session to another account on a pick', async () => {
      useProviderStore.setState({ providers: testProviders() });
      vi.mocked(api.modelCatalog).mockResolvedValue({ models: MODELS, current: null });
      vi.mocked(api.sessionSwitchAgent).mockResolvedValue(testSession({ provider_id: 'personal' }));
      useSessionStore.getState().applyEvents('s1', [{ type: 'user_message', seq: 1, ts: 1, text: 'Plan it', source: 'app' }]);
      renderPicker();
      const search = async () => {
        await open();
        fireEvent.change(screen.getByRole('combobox', { name: 'Search models' }), { target: { value: 'opus' } });
      };
      await search();
      fireEvent.click(provider('Personal'));
      // The list is another one, so the search of the first one is gone.
      expect((await screen.findAllByRole('option')).map((option) => option.getAttribute('aria-selected'))).toEqual(['false', 'false']);
      expect(screen.getByRole<HTMLInputElement>('combobox', { name: 'Search models' }).value).toBe('');
      expect(api.modelCatalog).toHaveBeenCalledWith('p1', 'personal');
      expect(screen.getByText('Personal gets the conversation so far.')).toBeTruthy();
      expect(screen.getByText('Effort and speed can change once Personal runs here.')).toBeTruthy();
      expect(api.sessionSwitchAgent).not.toHaveBeenCalled();
      // The same model as the session has now.
      fireEvent.click(screen.getByRole('option', { name: /Opus 5\.5/ }));
      await waitFor(() => expect(api.sessionSwitchAgent).toHaveBeenCalledExactlyOnceWith('s1', 'personal', 'claude-opus-5-5'));
      expect(api.sessionSetModel).not.toHaveBeenCalled();
    });

    it('lists the models of each account as the user set them, and at once after a change', async () => {
      const preferences = { hidden: ['claude-opus-5-5'], favorites: ['claude-sonnet-5-5'], order: [], custom: ['glm-5'] };
      useProviderStore.setState({ providers: testProviders([testProvider({ models: preferences })]) });
      vi.mocked(api.modelCatalog).mockResolvedValue({ models: MODELS, current: null });
      renderPicker();
      await open();
      expect(models()).toEqual(['Opus 5.5', 'Sonnet 5.5']);
      expect(screen.queryByLabelText('Favorite')).toBeNull();
      fireEvent.click(provider('Personal'));
      await waitFor(() => expect(models()).toEqual(['Sonnet 5.5', 'glm-5']));
      expect(within(screen.getByRole('option', { name: /Sonnet/ })).getByLabelText('Favorite')).toBeTruthy();

      // The model in use stays, also when it is hidden.
      fireEvent.click(provider('Claude'));
      act(() => useProviderStore.setState({ providers: testProviders([testProvider()], { models: { ...preferences, hidden: MODELS.map(({ value }) => value) } }) }));
      expect(models()).toEqual(['Opus 5.5', 'glm-5']);
    });

    it('runs a model that the user added with the default effort', async () => {
      useProviderStore.setState({ providers: testProviders([], { models: { hidden: [], favorites: [], order: [], custom: ['glm-5'] } }) });
      const levels = [{ value: 'high' }];
      vi.mocked(api.sessionListModels).mockResolvedValue({ models: MODELS.map((model) => ({ ...model, reasoning_efforts: levels })), current: 'claude-opus-5-5', fast_mode: false });
      renderPicker('claude-opus-5-5', false, { reasoning_effort: 'high' });
      fireEvent.click((await open()).pop()!);
      await waitFor(() => expect(api.sessionSetModel).toHaveBeenCalledExactlyOnceWith('s1', 'glm-5'));
      expect(api.sessionSetReasoningEffort).not.toHaveBeenCalled();
      act(() => { useSessionStore.getState().applyEvents('s1', [{ type: 'model_changed', seq: 1, ts: 1, model: 'glm-5', previous: 'claude-opus-5-5' }]); });
      await waitFor(() => expect(api.sessionSetReasoningEffort).toHaveBeenCalledExactlyOnceWith('s1', null, 'glm-5', 'high', true));
      expect(screen.getByText('This model has no adjustable reasoning levels.')).toBeTruthy();
      expect(speed('Fast').disabled).toBe(true);
    });
  });

  describe('once the agent has ended', () => {
    const rail = (name: string) => within(screen.getByRole('group', { name: 'Agent' })).getByRole('button', { name });

    it('keeps its own provider locked without asking for a list, and offers the others', async () => {
      renderPicker('claude-opus-5-5', false, { reasoning_effort: 'high' }, false, true);
      fireEvent.click(screen.getByRole('button', { name: 'Model: Opus 5.5, High effort, Permissions: Ask' }));
      expect(await screen.findByText('Resume the thread to change its model.')).toBeTruthy();
      const [option, ...more] = screen.getAllByRole('option');
      expect([option.textContent, option.getAttribute('aria-selected'), option.getAttribute('aria-disabled'), more.length]).toEqual(['Opus 5.5', 'true', 'true', 0]);
      expect(within(screen.getByRole('group', { name: 'Reasoning level' })).getAllByRole<HTMLButtonElement>('button').map(({ textContent, disabled }) => [textContent, disabled]))
        .toEqual([['High', true]]);
      expect(screen.queryByRole('group', { name: 'Speed' })).toBeNull();
      expect(screen.queryByRole('button', { name: /^Permission mode/ })).toBeNull();

      fireEvent.click(rail('Codex'));
      fireEvent.click(await screen.findByRole('option', { name: /Luna/ }));
      await waitFor(() => expect(api.sessionSwitchAgent).toHaveBeenCalledExactlyOnceWith('s1', 'codex', 'gpt-luna'));
      expect(api.sessionListModels).not.toHaveBeenCalled();
      expect(api.sessionSetReasoningEffort).not.toHaveBeenCalled();
    });

    it('opens with the first other provider when its own one was removed, also for a worker', async () => {
      useProviderStore.setState({ providers: testProviders([testProvider({ removed: true })], { enabled: false }) });
      renderPicker('claude-opus-5-5', false, { provider_id: 'personal', coordinator_id: 's0' }, false, true);
      fireEvent.click(screen.getByRole('button', { name: /^Model: / }));
      expect(rail('Codex').getAttribute('aria-pressed')).toBe('true');
      expect(await screen.findByRole('option', { name: /Luna/ })).toBeTruthy();
      fireEvent.click(rail('Personal'));
      expect(screen.getByText('Personal was removed.')).toBeTruthy();
      expect(api.sessionListModels).not.toHaveBeenCalled();
    });

    it('leaves a worker with its provider while that one can be resumed', async () => {
      renderPicker('claude-opus-5-5', false, { coordinator_id: 's0' }, false, true);
      fireEvent.click(screen.getByRole('button', { name: /^Model: / }));
      expect(await screen.findByText('Resume the thread to change its model.')).toBeTruthy();
      expect(rail('Codex').getAttribute('aria-disabled')).toBe('true');
    });

    it('shows the model that the session has, and not that of a provider that did not start', () => {
      useSessionStore.getState().applyEvents('s1', [
        { type: 'session_started', seq: 1, ts: 1, engine: 'claude', model: 'claude-opus-5-5', cwd: '/', permission_mode: 'ask', resumed: false },
        { type: 'agent_switched', seq: 2, ts: 1, from: 'claude', to: 'codex', model: 'gpt-luna', seen_seq: 0 },
      ]);
      renderPicker('claude-opus-5-5', false, {}, false, true);
      expect(button('Opus 5.5')).toBeTruthy();
    });
  });

  it('turns fast mode on once the agent has confirmed it, and off again', async () => {
    renderPicker();
    await openPicker('Opus 5.5');
    fireEvent.click(speed('Fast'));
    await waitFor(() => expect(button('Opus 5.5, Fast')).toBeTruthy());
    expect(api.sessionSetFastMode).toHaveBeenLastCalledWith('s1', true);
    fireEvent.click(speed('Standard'));
    await waitFor(() => expect(button('Opus 5.5')).toBeTruthy());
    expect(api.sessionSetFastMode).toHaveBeenLastCalledWith('s1', false);
  });

  it('stays on Standard for a model without fast mode, whatever the session has', async () => {
    vi.mocked(api.sessionListModels).mockResolvedValue({ models: MODELS, current: 'claude-sonnet-5-5', fast_mode: true });
    renderPicker('claude-sonnet-5-5');
    await openPicker('Sonnet 5.5');
    expect(speed('Fast').disabled).toBe(true);
    expect(speed('Standard').getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByText('Sonnet 5.5 has no fast mode.')).toBeTruthy();
  });

  it('asks for a restart when the agent does not know fast mode', async () => {
    vi.mocked(api.sessionListModels).mockResolvedValue({ models: MODELS, current: 'claude-opus-5-5', fast_mode: null });
    renderPicker();
    await openPicker('Opus 5.5');
    expect(speed('Fast').disabled).toBe(true);
    expect(screen.getByText('Restart the agent session to use fast mode.')).toBeTruthy();
  });

  it('says why an agent cannot switch models', async () => {
    vi.mocked(api.sessionListModels).mockRejectedValue({ code: 'unsupported', message: 'Restart the agent session to switch models' });
    renderPicker();
    fireEvent.click(button('Opus 5.5'));
    expect((await screen.findByRole('alert')).textContent).toContain('Restart the agent session to switch models');
    expect(screen.queryByRole('option')).toBeNull();
  });

  it('lists the models for a sleeping agent without waking it, and wakes it for a choice', async () => {
    const wake = vi.fn(async () => {});
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const view = (
      <QueryClientProvider client={qc}>
        <TooltipProvider><ModelSwitcher session={testSession({ model: 'claude-opus-5-5' })} mode="ask" asleep onWake={wake} /></TooltipProvider>
      </QueryClientProvider>
    );
    vi.mocked(api.modelCatalog).mockResolvedValue({ models: MODELS, current: 'haiku', default_model: 'claude-opus-5-5' } as never);
    render(view);
    await act(async () => {});
    expect(api.sessionListModels).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /^Model:/ }));
    const options = await screen.findAllByRole('option');
    expect(options).toHaveLength(MODELS.length);
    expect(wake).not.toHaveBeenCalled();
    expect(api.sessionListModels).not.toHaveBeenCalled();
    fireEvent.click(options.find((option) => option.getAttribute('aria-selected') !== 'true')!);
    await waitFor(() => expect(api.sessionSetModel).toHaveBeenCalledOnce());
    expect(wake).toHaveBeenCalledOnce();
    expect(wake.mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(api.sessionSetModel).mock.invocationCallOrder[0]);
  });

  it('is disabled when the composer is disabled', () => {
    renderPicker('claude-opus-5-5', true);
    expect(button('Opus 5.5').disabled).toBe(true);
  });
});
