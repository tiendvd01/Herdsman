// Permission mode menu: the session's current mode is named and listed as checked, for every engine.
import { beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { PermissionMode, Session } from '@/lib/types';

vi.mock('@/lib/api', () => ({
  api: { sessionSetPermissionMode: vi.fn(async () => undefined) },
  errMsg: (e: unknown) => String(e),
}));

import { api } from '@/lib/api';
import { ModeSwitcher, modeLabel } from '@/components/composer/ModeSwitcher';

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

const session: Session = {
  id: 's1', workspace_id: 'w1', engine: 'codex', hc_terminal: 't1', title: null, status: 'idle',
  permission_mode: 'ask', model: null, engine_session_id: null, last_seen_seq: 0, pinned_tab: true,
  created_at: 0, updated_at: 0, ended_at: null,
};

function renderSwitcher(mode: PermissionMode) {
  const qc = new QueryClient();
  const ui = (current: PermissionMode) => (
    <QueryClientProvider client={qc}><ModeSwitcher session={session} mode={current} /></QueryClientProvider>
  );
  const view = render(ui(mode));
  return (next: PermissionMode) => view.rerender(ui(next));
}

async function openMenu(label: string) {
  fireEvent.keyDown(screen.getByRole('button', { name: `Permission mode: ${label}` }), { key: 'Enter' });
  return screen.findByRole('menu');
}

it('names read-only mode of a Codex session and lists it as the current mode', async () => {
  renderSwitcher('ask');
  expect(screen.getByRole('button', { name: 'Permission mode: Read-only' }).textContent).toBe('Read-only');
  await openMenu('Read-only');
  const checked = screen.getAllByRole('menuitemradio', { checked: true });
  expect(checked).toHaveLength(1);
  expect(checked[0].textContent).toMatch(/^Read-only/);
});

it('switches a Codex session away from read-only mode and back', async () => {
  const setMode = renderSwitcher('ask');
  await openMenu('Read-only');
  fireEvent.click(screen.getByRole('menuitemradio', { name: /^Ask/ }));
  await waitFor(() => expect(api.sessionSetPermissionMode).toHaveBeenLastCalledWith('s1', 'auto', false));
  await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());

  setMode('auto');
  await openMenu('Ask');
  expect(screen.getByRole('menuitemradio', { name: /^Ask/ }).getAttribute('aria-checked')).toBe('true');
  fireEvent.click(screen.getByRole('menuitemradio', { name: /^Read-only/ }));
  await waitFor(() => expect(api.sessionSetPermissionMode).toHaveBeenLastCalledWith('s1', 'ask', false));
});

it('labels modes per engine and shows an unknown mode as stored', () => {
  expect(modeLabel('codex', 'ask')).toBe('Read-only');
  expect(modeLabel('codex', 'auto')).toBe('Ask');
  expect(modeLabel('claude', 'ask')).toBe('Ask');
  expect(modeLabel('claude', 'bypass')).toBe('Bypass');
  expect(modeLabel('claude', 'custom')).toBe('custom');
});
