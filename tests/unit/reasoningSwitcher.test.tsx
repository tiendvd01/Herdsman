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
import { testSession } from './testSession';

const session = testSession({ id: 'reasoning-session', engine: 'codex', model: 'test-model' });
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

const findPicker = (label: string) => screen.findByRole('button', { name: `Model: ${label}` });
const level = (name: RegExp) => screen.getByRole<HTMLButtonElement>('button', { name });

it('offers Default and the levels of the model in use,', async () => {
  vi.mocked(api.sessionListModels).mockResolvedValue({
    models, current: 'test-model', default_reasoning_effort: 'medium',
  });
  const update = renderComposer({ model: null });
  fireEvent.click(await findPicker('test-model, Medium effort').catch(() => findPicker('Default, Medium effort')));
  expect(level(/^Default/).getAttribute('aria-pressed')).toBe('true');
  fireEvent.click(level(/^High$/));
  await waitFor(() => expect(api.sessionSetReasoningEffort).toHaveBeenCalledWith(session.id, 'high', 'test-model', null));
  update({ reasoning_effort: 'high', status: 'blocked' });
  expect(level(/^High$/).getAttribute('aria-pressed')).toBe('true');
  expect(level(/^High$/).disabled).toBe(true);
  expect(level(/^Default/).disabled).toBe(true);
});

it('offers Claude effort for the default model before the first message', async () => {
  vi.mocked(api.sessionListModels).mockResolvedValue({
    models, current: null, default_model: 'test-model', default_reasoning_effort: 'medium',
  });
  renderComposer({ engine: 'claude', model: null });
  fireEvent.click(await findPicker('Test Model, Medium effort'));
  fireEvent.click(level(/^High$/));
  await waitFor(() => expect(api.sessionSetReasoningEffort).toHaveBeenCalledWith(session.id, 'high', null, null));
  await waitFor(() => expect(api.sessionListModels).toHaveBeenCalledTimes(2));
});

it('shows no level until the default effort for the newly selected model is available', async () => {
  vi.mocked(api.sessionListModels).mockResolvedValue({
    models, current: 'test-model', default_reasoning_effort: 'medium',
  });
  const update = renderComposer();
  await findPicker('Test Model, Medium effort');
  update({ model: 'limited-model' });
  expect(await findPicker('Limited Model')).toBeTruthy();
});

it('preserves an effort during a catalog failure and clears it after confirmed incompatibility', async () => {
  vi.mocked(api.sessionListModels).mockRejectedValue({ code: 'unsupported', message: 'Catalog unavailable' });
  const update = renderComposer({ reasoning_effort: 'high' });
  fireEvent.click(await findPicker('test-model, High effort'));
  expect(await screen.findByText('Could not load reasoning levels.')).toBeTruthy();
  expect(api.sessionSetReasoningEffort).not.toHaveBeenCalled();
  vi.mocked(api.sessionListModels).mockResolvedValue({ models, current: 'limited-model' });
  update({ model: 'limited-model', reasoning_effort: 'high' });
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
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
