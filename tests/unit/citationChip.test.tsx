// Citations in the message box: their chips and the comment field of each.
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Provider as TooltipProvider } from '@radix-ui/react-tooltip';
import type { SessionStatus } from '@/lib/types';

vi.mock('@/lib/api', () => ({
  api: {
    sessionPromptQueue: vi.fn(async () => undefined),
    sessionInterrupt: vi.fn(async () => undefined),
    sessionListCommands: vi.fn(async () => ({ commands: [] })),
  },
  errMsg: (error: Error) => error.message,
  errCode: () => undefined,
}));
vi.mock('@/components/conversation/MessageList', () => ({ COLUMN: '' }));
vi.mock('@/components/composer/ModelSwitcher', () => ({ ModelSwitcher: () => null, useModelList: () => ({}) }));
vi.mock('@/components/ui/toast', () => ({ toast: vi.fn() }));
vi.mock('@/lib/platform', () => ({ IS_MAC: true, TRAFFIC_LIGHTS_PAD: '' }));

import { api } from '@/lib/api';
import { addComposerCitation, clearComposerDraft, Composer, useDrafts } from '@/components/composer/Composer';
import { readCitations, type Citation } from '@/lib/citations';
import { useSessionStore } from '@/stores/useSessionStore';
import './messageBox';
import { testSession } from './testSession';

const queue = vi.mocked(api.sessionPromptQueue);
const session = testSession();
const onJump = vi.fn();

function show(status: SessionStatus = 'idle') {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TooltipProvider>
        <Composer session={session} status={status} mode="ask" agentName="Claude" onJumpToCitation={onJump} />
      </TooltipProvider>
    </QueryClientProvider>,
  );
}

const cite = (text: string, values: Partial<Citation> = {}, comment = false) =>
  act(() => addComposerCitation(session.id, { source: `row:${text}`, author: 'Claude', text, ...values }, { comment }));
const messageBox = () => screen.getByLabelText<HTMLTextAreaElement>('Message the agent');
const field = () => screen.queryByLabelText<HTMLTextAreaElement>('Comment on cited passage');
const chips = () => within(screen.getByRole('list', { name: 'Citations' })).getAllByRole('listitem');
const comments = () => useDrafts.getState().get(session.id)?.citations.map((citation) => citation.comment);
const type = (box: HTMLElement, value: string) => fireEvent.change(box, { target: { value } });
const press = (target: Element, key: string, init: KeyboardEventInit = {}) => act(async () => { fireEvent.keyDown(target, { key, ...init }); });
// Radix listens for a click outside only from the task after the field opens.
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)));
// The message box takes the focus in the frame after it shows, also from a button.
const boxFocused = () => act(() => new Promise((resolve) => requestAnimationFrame(resolve)));

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});
beforeEach(() => {
  vi.clearAllMocks();
  useSessionStore.getState().reset(session.id);
  clearComposerDraft(session.id);
});
afterEach(cleanup);

it('opens the comment field after Cite, and Enter saves the comment and gives the focus back', async () => {
  show();
  cite('All done', {}, true);
  expect(document.activeElement).toBe(field());
  type(field()!, 'This is wrong');
  await press(field()!, 'Enter', { shiftKey: true });
  expect(field()).not.toBeNull();
  await press(field()!, 'Enter');
  expect(field()).toBeNull();
  expect(comments()).toEqual(['This is wrong']);
  expect(within(chips()[0]).getByRole('button', { name: 'Edit comment' })).toBeTruthy();
  expect(document.activeElement).toBe(messageBox());
});

it('closes without a change on Esc and Cancel, and reopens from the chip', async () => {
  show();
  cite('All done', { comment: 'Old' });
  fireEvent.click(within(chips()[0]).getByRole('button', { name: 'Edit comment' }));
  expect(field()!.value).toBe('Old');
  type(field()!, 'New');
  await press(field()!, 'Escape');
  expect(field()).toBeNull();
  expect(comments()).toEqual(['Old']);
  expect(document.activeElement).toBe(messageBox());

  fireEvent.click(within(chips()[0]).getByRole('button', { name: 'Edit comment' }));
  type(field()!, 'New');
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(comments()).toEqual(['Old']);
  expect(document.activeElement).toBe(messageBox());

  // Esc in the message box does not take the citation away.
  await press(messageBox(), 'Escape');
  expect(chips()).toHaveLength(1);
});

it('keeps what was typed when the user clicks elsewhere, and leaves the focus there', async () => {
  show();
  await boxFocused();
  cite('All done', {}, true);
  await settle();
  type(field()!, 'Keep this');
  const elsewhere = document.body.appendChild(document.createElement('button'));
  fireEvent.pointerDown(elsewhere, { button: 0, pointerType: 'mouse' });
  act(() => elsewhere.focus());
  fireEvent.click(elsewhere);
  await settle();
  expect(field()).toBeNull();
  expect(comments()).toEqual(['Keep this']);
  expect(document.activeElement).toBe(elsewhere);
  elsewhere.remove();
});

it('opens the field of the next passage when Cite is clicked while a field is open', async () => {
  show();
  cite('First', {}, true);
  await settle();
  type(field()!, 'About the first');
  const citeButton = document.body.appendChild(document.createElement('button'));
  citeButton.addEventListener('click', () => addComposerCitation(session.id, { source: 'row:Second', author: 'Claude', text: 'Second' }, { comment: true }));
  fireEvent.pointerDown(citeButton, { button: 0, pointerType: 'mouse' });
  fireEvent.click(citeButton);
  await settle();
  expect(comments()).toEqual(['About the first', undefined]);
  expect(field()?.value).toBe('');
  expect(document.activeElement).toBe(field());
  citeButton.remove();
});

it('saves and sends with Cmd+Enter, even with no text', async () => {
  show();
  cite('All done', {}, true);
  type(field()!, 'Look again');
  await press(field()!, 'Enter', { metaKey: true });
  expect(queue).toHaveBeenCalledOnce();
  const { text } = queue.mock.calls[0][1] as { text: string };
  expect(readCitations(text)).toEqual({
    text: '',
    citations: [{ id: '1', source: 'row:All done', author: 'Claude', text: 'All done', comment: 'Look again' }],
  });
  expect(useDrafts.getState().get(session.id)).toBeUndefined();
});

it('does not save a comment over 8,000 characters', async () => {
  show();
  cite('All done', {}, true);
  await settle();
  type(field()!, 'x'.repeat(8001));
  expect(screen.getByRole('alert').textContent).toBe('A comment can hold up to 8,000 characters.');
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Save' }).disabled).toBe(true);
  await press(field()!, 'Enter');
  fireEvent.pointerDown(document.body, { button: 0, pointerType: 'mouse' });
  fireEvent.click(document.body);
  await settle();
  expect(field()).not.toBeNull();
  expect(comments()).toEqual([undefined]);
});

it('removes one chip and keeps the others, the text and the order', () => {
  show();
  type(messageBox(), 'Fix these');
  cite('First');
  cite('Second');
  cite('Third');
  cite('Second');
  expect(chips().map((chip) => chip.textContent)).toEqual(['Claude: First', 'Claude: Second', 'Claude: Third']);
  fireEvent.click(within(chips()[1]).getByRole('button', { name: 'Remove citation' }));
  expect(chips().map((chip) => chip.textContent)).toEqual(['Claude: First', 'Claude: Third']);
  expect(messageBox().value).toBe('Fix these');
  expect(document.activeElement).toBe(messageBox());
  fireEvent.click(screen.getByRole('button', { name: 'Claude: Third' }));
  expect(onJump).toHaveBeenCalledWith(expect.objectContaining({ source: 'row:Third', text: 'Third' }));
});

it('queues citations without text while the agent works', async () => {
  show('working');
  cite('All done');
  expect(screen.queryByRole('button', { name: 'Stop' })).not.toBeNull();
  const queueButton = screen.getByRole<HTMLButtonElement>('button', { name: 'Queue message' });
  expect(queueButton.disabled).toBe(false);
  await act(async () => { fireEvent.click(queueButton); });
  expect(queue).toHaveBeenCalledWith(session.id, expect.objectContaining({ kind: 'enqueue', text: expect.stringMatching(/^<citations>\n/) }));
});
