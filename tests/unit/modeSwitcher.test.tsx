// Permission mode in the model picker: the button and the control name the mode of the session, for every engine.
import { beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Provider as TooltipProvider } from '@radix-ui/react-tooltip';
import type { Engine, PermissionMode } from '@/lib/types';

vi.mock('@/lib/api', () => ({
  api: {
    sessionListModels: vi.fn(async () => ({ models: [], current: 'gpt-luna', fast_mode: false })),
    sessionSetPermissionMode: vi.fn(async () => undefined),
  },
  errMsg: (e: unknown) => String(e),
  errCode: () => undefined,
}));

import { api } from '@/lib/api';
import { modeLabel } from '@/components/composer/ModeSwitcher';
import { ModelSwitcher } from '@/components/composer/ModelSwitcher';
import { useProviderStore } from '@/stores/useProviderStore';
import { testProviders, testSession } from './testSession';

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.scrollIntoView ??= () => {};
});

beforeEach(() => vi.mocked(api.sessionSetPermissionMode).mockClear());

function renderPicker(mode: PermissionMode, engine: Engine = 'codex', provider_id: string = engine) {
  const qc = new QueryClient();
  const session = testSession({ engine, provider_id, model: 'gpt-luna' });
  const ui = (current: PermissionMode) => (
    <QueryClientProvider client={qc}><TooltipProvider><ModelSwitcher session={session} mode={current} /></TooltipProvider></QueryClientProvider>
  );
  const view = render(ui(mode));
  return (next: PermissionMode) => view.rerender(ui(next));
}

const picker = () => screen.getByRole('button', { name: /^Model: / });
const control = () => screen.getByRole('button', { name: /^Permission mode: / });
const modes = () => screen.getByRole('group', { name: 'Permission mode' });
const mode = (name: string) => within(modes()).getByRole('button', { name });
const pressed = () => within(modes()).getAllByRole('button', { pressed: true }).map((button) => button.getAttribute('aria-label'));

async function openModes() {
  fireEvent.click(picker());
  fireEvent.click(await screen.findByRole('button', { name: /^Permission mode: / }));
  await screen.findByRole('group', { name: 'Permission mode' });
}

it('names the mode on the button of the picker, in the picker and as the current one', async () => {
  renderPicker('ask');
  expect(picker().getAttribute('aria-label')).toContain('Permissions: Read-only');
  await openModes();
  expect(control().textContent).toBe('Read-only');
  expect(pressed()).toEqual(['Read-only']);
  expect(within(modes()).getAllByRole('button').map((button) => button.getAttribute('aria-label')))
    .toEqual(['Read-only', 'Ask', 'Auto', 'Bypass', 'Custom']);
});

it('switches a Codex session away from read-only mode and back', async () => {
  const setMode = renderPicker('ask');
  await openModes();
  fireEvent.click(mode('Read-only'));
  expect(api.sessionSetPermissionMode).not.toHaveBeenCalled();
  fireEvent.click(mode('Ask'));
  await waitFor(() => expect(api.sessionSetPermissionMode).toHaveBeenLastCalledWith('s1', 'auto', false));

  setMode('auto');
  expect(pressed()).toEqual(['Ask']);
  fireEvent.click(mode('Read-only'));
  await waitFor(() => expect(api.sessionSetPermissionMode).toHaveBeenLastCalledWith('s1', 'ask', false));
});

it('says what the mode under the pointer allows', async () => {
  renderPicker('ask', 'claude');
  await openModes();
  fireEvent.blur(mode('Ask'));
  expect(screen.getByText('Wait for approval before each action')).toBeTruthy();
  fireEvent.pointerEnter(mode('Edit'));
  expect(screen.getByText('Allow file edits; ask before shell commands')).toBeTruthy();
  fireEvent.pointerLeave(mode('Edit'));
  expect(screen.getByText('Wait for approval before each action')).toBeTruthy();
});

it('turns Bypass on only after a confirmation, and keeps the picker open', async () => {
  renderPicker('ask', 'claude');
  await openModes();
  mode('Bypass').focus();
  fireEvent.click(mode('Bypass'));
  fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  expect(api.sessionSetPermissionMode).not.toHaveBeenCalled();
  await waitFor(() => expect(document.activeElement).toBe(mode('Bypass')));
  fireEvent.click(mode('Bypass'));
  fireEvent.click(await screen.findByRole('button', { name: 'Turn on' }));
  await waitFor(() => expect(api.sessionSetPermissionMode).toHaveBeenCalledExactlyOnceWith('s1', 'bypass', true));
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  expect(modes()).toBeTruthy();
});

it.each([['claude', 'claude', 'Claude'], ['codex', 'codex', 'Codex'], ['claude', 'personal', 'Personal']] as const)(
  'says for the sessions of which provider Bypass becomes the default (%s, %s)', async (engine, provider, name) => {
    useProviderStore.setState({ providers: testProviders() });
    try {
      renderPicker('ask', engine, provider);
      await openModes();
      fireEvent.click(mode('Bypass'));
      expect(await screen.findByText(new RegExp(`This becomes the default for new ${name} sessions until you change modes\\.`))).toBeTruthy();
    } finally {
      useProviderStore.setState(useProviderStore.getInitialState(), true);
    }
  });

it('labels modes per engine and shows an unknown mode as stored', () => {
  expect(modeLabel('codex', 'ask')).toBe('Read-only');
  expect(modeLabel('codex', 'auto')).toBe('Ask');
  expect(modeLabel('claude', 'ask')).toBe('Ask');
  expect(modeLabel('claude', 'bypass')).toBe('Bypass');
  expect(modeLabel('claude', 'custom')).toBe('custom');
});
