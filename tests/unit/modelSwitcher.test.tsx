// model picker in the composer: label, models, search, fast mode, Esc, unsupported agent.
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Provider as TooltipProvider } from '@radix-ui/react-tooltip';

vi.mock('@/lib/api', () => ({
  api: {
    sessionListModels: vi.fn(),
    sessionSetModel: vi.fn(async () => undefined),
    sessionSetFastMode: vi.fn(async () => undefined),
    sessionSwitchAgent: vi.fn(),
    modelCatalog: vi.fn(),
  },
  errMsg: (e: unknown) => (e && typeof e === 'object' && 'message' in e ? String((e as { message: string }).message) : String(e)),
  errCode: (e: unknown) => (e && typeof e === 'object' && 'code' in e ? String((e as { code: string }).code) : undefined),
}));

vi.mock('@/components/ui/toast', () => ({ toast: vi.fn() }));

import { api } from '@/lib/api';
import { ModelSwitcher } from '@/components/composer/ModelSwitcher';
import { toast } from '@/components/ui/toast';
import type { Session } from '@/lib/types';
import { useSessionStore } from '@/stores/useSessionStore';
import { testSession } from './testSession';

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

function renderPicker(model: string | null = 'claude-opus-5-5', disabled = false, values: Partial<Session> = {}, busy = false) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <TooltipProvider>
        <ModelSwitcher session={testSession({ model, ...values })} mode="ask" disabled={disabled} busy={busy} />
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
  vi.mocked(api.sessionListModels).mockReset().mockResolvedValue({ models: MODELS, current: 'claude-opus-5-5', fast_mode: false });
  vi.mocked(api.sessionSetModel).mockClear();
  vi.mocked(api.sessionSetFastMode).mockReset().mockResolvedValue(undefined);
  vi.mocked(api.modelCatalog).mockReset().mockResolvedValue({ models: CODEX_MODELS, current: null, fast_mode: null });
  vi.mocked(api.sessionSwitchAgent).mockReset().mockResolvedValue(testSession({ engine: 'codex', model: 'gpt-luna' }));
  useSessionStore.getState().release('s1');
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
    });

    it('says why the change failed and stays with the agent', async () => {
      vi.mocked(api.sessionSwitchAgent).mockRejectedValue({ code: 'agent_switch_failed', message: 'Sign in to Codex.' });
      renderPicker();
      fireEvent.click(await browse());
      await waitFor(() => expect(toast).toHaveBeenCalledWith('Sign in to Codex.', 'error'));
      expect(button('Opus 5.5')).toBeTruthy();
      expect(api.sessionListModels).toHaveBeenCalledTimes(1);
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
    expect(screen.getByText('Restart this session to use fast mode.')).toBeTruthy();
  });

  it('says why an agent cannot switch models', async () => {
    vi.mocked(api.sessionListModels).mockRejectedValue({ code: 'unsupported', message: 'Restart this session to switch models' });
    renderPicker();
    fireEvent.click(button('Opus 5.5'));
    expect((await screen.findByRole('alert')).textContent).toContain('Restart this session to switch models');
    expect(screen.queryByRole('option')).toBeNull();
  });

  it('is disabled when the composer is disabled', () => {
    renderPicker('claude-opus-5-5', true);
    expect(button('Opus 5.5').disabled).toBe(true);
  });
});
