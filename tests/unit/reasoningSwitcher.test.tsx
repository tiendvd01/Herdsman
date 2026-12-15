import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Provider as TooltipProvider } from '@radix-ui/react-tooltip';
import { beforeAll, beforeEach, expect, it, vi } from 'vitest';
import type { Session } from '@/lib/types';

vi.mock('@/lib/api', () => ({
  api: {
    sessionListModels: vi.fn(),
    sessionListCommands: vi.fn(async () => ({ commands: [] })),
    sessionSetReasoningEffort: vi.fn(async () => undefined),
    sessionPromptQueue: vi.fn(async () => undefined),
  },
  errCode: (error: { code?: string }) => error.code,
  errMsg: (error: Error) => error.message,
}));
vi.mock('@/components/conversation/MessageList', () => ({ COLUMN: '', HistoryAttachment: () => null }));
vi.mock('@/components/composer/ModeSwitcher', () => ({ ModeSwitcher: () => null }));
vi.mock('@/components/composer/UsageIndicators', () => ({ UsageIndicators: () => null }));

import { api } from '@/lib/api';
import { Composer } from '@/components/composer/Composer';
import { useSessionStore } from '@/stores/useSessionStore';

const session: Session = {
  id: 'reasoning-session', workspace_id: 'w1', engine: 'codex', hc_terminal: 't1', title: null,
  status: 'idle', permission_mode: 'ask', model: 'test-model', reasoning_effort: null,
  engine_session_id: null, last_seen_seq: 0, pinned_tab: true, created_at: 0, updated_at: 0, ended_at: null,
};
const models = [{
  value: 'test-model', display_name: 'Test Model', description: '',
  reasoning_efforts: [{ value: 'high', description: 'More reasoning' }],
}, {
  value: 'limited-model', display_name: 'Limited Model', description: '', reasoning_efforts: [],
}];

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.scrollIntoView ??= () => {};
});

beforeEach(() => {
  vi.clearAllMocks();
  useSessionStore.getState().reset(session.id);
  vi.mocked(api.sessionListModels).mockReset().mockResolvedValue({ models, current: 'test-model' });
});

function renderComposer(initial: Partial<Session> = {}) {
  const qc = new QueryClient();
  const wrapper = (s: Session) => (
    <QueryClientProvider client={qc}>
      <TooltipProvider><Composer session={s} status={s.status} mode="ask" /></TooltipProvider>
    </QueryClientProvider>
  );
  const view = render(wrapper({ ...session, ...initial }));
  return (next: Partial<Session>) => view.rerender(wrapper({ ...session, ...next }));
}

const openMenu = (level: string) =>
  fireEvent.keyDown(screen.getByRole('button', { name: `Reasoning: ${level}` }), { key: 'Enter' });

it('offers Default and the effective model’s levels through a keyboard-accessible menu', async () => {
  vi.mocked(api.sessionListModels).mockResolvedValue({
    models, current: 'test-model', default_reasoning_effort: 'medium',
  });
  const update = renderComposer({ model: null });
  await screen.findByRole('button', { name: 'Reasoning: Medium' });
  openMenu('Medium');
  const high = await screen.findByRole('menuitemradio', { name: /High/ });
  expect(screen.getByRole('menuitemradio', { name: 'Default' }).getAttribute('aria-checked')).toBe('true');
  fireEvent.click(high);
  await waitFor(() => expect(api.sessionSetReasoningEffort).toHaveBeenCalledWith(session.id, 'high', 'test-model', null));
  update({ reasoning_effort: 'high', status: 'blocked' });
  expect((screen.getByRole('button', { name: 'Reasoning: High' }) as HTMLButtonElement).disabled).toBe(true);
});

it('offers Claude effort for the default model before the first message', async () => {
  vi.mocked(api.sessionListModels).mockResolvedValue({
    models, current: null, default_model: 'test-model', default_reasoning_effort: 'medium',
  });
  renderComposer({ engine: 'claude', model: null });
  await screen.findByRole('button', { name: 'Reasoning: Medium' });
  openMenu('Medium');
  fireEvent.click(await screen.findByRole('menuitemradio', { name: /High/ }));
  await waitFor(() => expect(api.sessionSetReasoningEffort).toHaveBeenCalledWith(session.id, 'high', null, null));
  await waitFor(() => expect(api.sessionListModels).toHaveBeenCalledTimes(2));
});

it('shows Auto until the default effort for the newly selected model is available', async () => {
  vi.mocked(api.sessionListModels).mockResolvedValue({
    models, current: 'test-model', default_reasoning_effort: 'medium',
  });
  const update = renderComposer();
  await screen.findByRole('button', { name: 'Reasoning: Medium' });
  update({ model: 'limited-model' });
  expect(screen.getByRole('button', { name: 'Reasoning: Auto' })).toBeTruthy();
});

it('preserves an effort during a catalog failure and clears it after confirmed incompatibility', async () => {
  vi.mocked(api.sessionListModels).mockRejectedValue({ code: 'unsupported', message: 'Catalog unavailable' });
  const update = renderComposer({ reasoning_effort: 'high' });
  openMenu('High');
  expect(await screen.findByText('Could not load reasoning levels.')).toBeTruthy();
  expect(api.sessionSetReasoningEffort).not.toHaveBeenCalled();
  vi.mocked(api.sessionListModels).mockResolvedValue({ models, current: 'limited-model' });
  update({ model: 'limited-model', reasoning_effort: 'high' });
  fireEvent.click(screen.getByRole('menuitem', { name: 'Retry' }));
  await waitFor(() => expect(api.sessionSetReasoningEffort).toHaveBeenCalledWith(session.id, null, 'limited-model', 'high', true));
});

it('clears the draft after durable enqueue and shows a later reasoning rejection in the queue', async () => {
  renderComposer({ id: 'draft-session', reasoning_effort: 'high' });
  const editor = screen.getByLabelText('Message the agent') as HTMLTextAreaElement;
  const send = screen.getByRole('button', { name: 'Send' }) as HTMLButtonElement;
  const file = new File(['image'], 'draft.png', { type: 'image/png' });
  Object.defineProperty(file, 'arrayBuffer', { value: async () => new Uint8Array([1, 2]).buffer });
  const createUrl = URL.createObjectURL;
  URL.createObjectURL = vi.fn(() => 'blob:reasoning-test');
  try {
    fireEvent.change(editor, { target: { value: 'Please review this' } });
    fireEvent.paste(editor, { clipboardData: { files: [file] } });
    expect(await screen.findByRole('button', { name: 'Remove draft.png' })).toBeTruthy();
    fireEvent.click(send);
    await waitFor(() => expect(editor.value).toBe(''));
    const [id, action] = vi.mocked(api.sessionPromptQueue).mock.calls[0];
    expect(action).toMatchObject({ kind: 'enqueue', text: 'Please review this', images: [{ media_type: 'image/png', data_b64: 'AQI=' }] });
    if (action.kind !== 'enqueue') throw new Error('Expected enqueue');
    act(() => useSessionStore.getState().applyEvents(id, [{
      type: 'prompt_queue', seq: 1, ts: 1, reason: 'Codex rejected the turn.',
      entries: [{ id: action.message_id, text: action.text, state: 'waiting', attachments: [{ attachment_id: 'image', media_type: 'image/png' }] }],
    }]));
    fireEvent.click(screen.getByText('1 queued · Paused').closest('summary')!);
    expect(screen.getByText('Codex rejected the turn.')).toBeTruthy();
    expect(screen.getByText('Please review this')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Remove draft.png' })).toBeNull();
  } finally {
    URL.createObjectURL = createUrl;
  }
});
