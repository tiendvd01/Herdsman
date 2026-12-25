import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SessionView } from '@/components/conversation/SessionView';
import { TooltipProvider } from '@/components/ui/tooltip';
import { readCitations } from '@/lib/citations';
import { useSessionStore } from '@/stores/useSessionStore';
import { testSession } from './testSession';

const ask = vi.fn<(question: string) => Promise<string>>();

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(360);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(360);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 600, 360));
});

afterEach(() => {
  cleanup();
  clearMocks();
  vi.restoreAllMocks();
  ask.mockReset();
  useSessionStore.getState().release('claude');
  useSessionStore.getState().release('codex');
});

async function open(engine: 'claude' | 'codex') {
  const session = testSession({ id: engine, engine });
  mockIPC((command, args) => {
    if (command === 'session_open') {
      useSessionStore.getState().applyEvents(session.id, [
        { type: 'assistant_message', seq: 1, ts: 1, message_id: 'm', blocks: [{ kind: 'text', text: 'The loop stops early.' }] },
      ]);
    }
    if (command === 'session_list_commands') return { commands: [] };
    if (command === 'session_list_models') return { models: [] };
    if (command === 'session_side_question') return ask((args as { question: string }).question);
  });
  render(
    <QueryClientProvider client={new QueryClient()}><TooltipProvider><SessionView session={session} /></TooltipProvider></QueryClientProvider>,
  );
  const box = screen.getByLabelText<HTMLTextAreaElement>('Message the agent');
  await waitFor(() => expect(box.disabled).toBe(false));
  fireEvent.change(box, { target: { value: 'My draft' } });
  const range = document.createRange();
  range.selectNodeContents(screen.getByText('The loop stops early.'));
  Object.assign(range, { getBoundingClientRect: () => new DOMRect(12, 80, 60, 16) });
  window.getSelection()!.removeAllRanges();
  window.getSelection()!.addRange(range);
  fireEvent(document, new Event('selectionchange'));
  return box;
}

it('asks Claude about a selected passage and goes on from its answers, beside the draft', async () => {
  const box = await open('claude');
  fireEvent.click(screen.getByRole('button', { name: 'Ask aside' }));
  const panel = within(await screen.findByRole('dialog', { name: 'Side question' }));
  const input = panel.getByRole<HTMLTextAreaElement>('textbox', { name: 'Side question' });
  expect(document.activeElement).toBe(input);
  expect(panel.getByText('The loop stops early.')).toBeTruthy();
  expect(panel.getByRole<HTMLButtonElement>('button', { name: 'Ask' }).disabled).toBe(true);

  ask.mockResolvedValueOnce('It skips the last row.').mockResolvedValueOnce('Since March.');
  fireEvent.change(input, { target: { value: 'Which loop?' } });
  fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
  expect(ask).not.toHaveBeenCalled();
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(await panel.findByText('It skips the last row.')).toBeTruthy();
  expect(readCitations(ask.mock.calls[0][0])).toMatchObject({ text: 'Which loop?', citations: [{ author: 'Claude', text: 'The loop stops early.' }] });
  expect(input.value).toBe('');
  expect(panel.queryByRole('button', { name: 'Remove passage' })).toBeNull();

  fireEvent.change(input, { target: { value: 'Since when?' } });
  fireEvent.click(panel.getByRole('button', { name: 'Ask' }));
  expect(await panel.findByText('Since March.')).toBeTruthy();
  const next = ask.mock.calls[1][0];
  expect(next.indexOf('Which loop?')).toBeLessThan(next.indexOf('Your answer:\nIt skips the last row.'));
  expect(next.endsWith('The side question now:\n\nSince when?')).toBe(true);
  expect(box.value).toBe('My draft');
});

it('gives the question and its passage back when it could not be asked', async () => {
  await open('claude');
  fireEvent.click(screen.getByRole('button', { name: 'Ask aside' }));
  const panel = within(await screen.findByRole('dialog', { name: 'Side question' }));
  const input = panel.getByRole<HTMLTextAreaElement>('textbox', { name: 'Side question' });
  ask.mockRejectedValueOnce({ code: 'x', message: 'Claude is offline.' });
  fireEvent.change(input, { target: { value: 'Which loop?' } });
  fireEvent.keyDown(input, { key: 'Enter' });
  expect((await panel.findByRole('alert')).textContent).toBe('Claude is offline.');
  await waitFor(() => expect(input.value).toBe('Which loop?'));
  expect(panel.getByRole('button', { name: 'Remove passage' })).toBeTruthy();
});

it('offers only Cite where the agent has no side questions', async () => {
  await open('codex');
  expect(screen.getByRole('button', { name: 'Cite' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Ask aside' })).toBeNull();
});
