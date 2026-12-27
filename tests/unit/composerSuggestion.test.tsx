// What Claude expects the user to write next: where the message box shows it, and how the user takes it.
import { beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Provider as TooltipProvider } from '@radix-ui/react-tooltip';
import type { AgentEvent, SessionStatus } from '@/lib/types';

vi.mock('@/lib/api', () => ({
  api: {
    sessionPrompt: vi.fn(),
    sessionPromptQueue: vi.fn(),
    sessionListCommands: vi.fn(async () => ({ commands: [] })),
  },
  errMsg: (error: unknown) => String(error),
  errCode: () => undefined,
}));
vi.mock('@/components/conversation/MessageList', () => ({ COLUMN: '' }));
vi.mock('@/components/composer/ModelSwitcher', () => ({ ModelSwitcher: () => null, useModelList: () => ({}) }));

import { api } from '@/lib/api';
import { clearComposerDraft, Composer } from '@/components/composer/Composer';
import { useSessionStore } from '@/stores/useSessionStore';
import './messageBox';
import { testSession } from './testSession';

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

let seq = 0;
const apply = (event: Record<string, unknown>) => act(() => {
  useSessionStore.getState().applyEvents('s1', [{ seq: ++seq, ts: 1, ...event } as AgentEvent]);
});

beforeEach(() => {
  vi.clearAllMocks();
  useSessionStore.getState().release('s1');
  clearComposerDraft('s1');
  apply({ type: 'prompt_suggestion', text: 'run the tests' });
});

const composer = (status: SessionStatus) => (
  <QueryClientProvider client={new QueryClient()}>
    <TooltipProvider>
      <Composer session={testSession()} status={status} mode="ask" />
    </TooltipProvider>
  </QueryClientProvider>
);
const box = () => screen.getByLabelText('Message the agent') as HTMLTextAreaElement;
const button = () => screen.queryByRole('button', { name: 'Use the suggestion (Tab)' });

it.each([
  ['Tab', () => fireEvent.keyDown(box(), { key: 'Tab' })],
  ['the right arrow key', () => fireEvent.keyDown(box(), { key: 'ArrowRight' })],
  ['the button', () => !fireEvent.click(button()!)],
])('puts the suggestion into the box with %s and does not send it', (_, take) => {
  render(composer('idle'));
  expect(screen.getByText('run the tests')).toBeTruthy();
  // The box says it as well, for a screen reader.
  expect(box().placeholder).toBe('run the tests (Tab to use)');
  take();
  expect(box().value).toBe('run the tests');
  expect(document.activeElement).toBe(box());
  expect(button()).toBeNull();
  // With text in the box, the keys do what they always do.
  expect(fireEvent.keyDown(box(), { key: 'Tab' })).toBe(true);
  fireEvent.keyDown(box(), { key: 'ArrowRight' });
  expect(api.sessionPromptQueue).not.toHaveBeenCalled();
});

it('leaves other keys alone, and shows the suggestion again once the box is empty', () => {
  render(composer('idle'));
  expect(fireEvent.keyDown(box(), { key: 'Tab', shiftKey: true })).toBe(true);
  expect(fireEvent.keyDown(box(), { key: 'ArrowRight', altKey: true })).toBe(true);
  expect(box().value).toBe('');
  fireEvent.change(box(), { target: { value: 'my own' } });
  expect(button()).toBeNull();
  fireEvent.change(box(), { target: { value: '' } });
  expect(button()).toBeTruthy();
});

it('suggests nothing while the agent works', () => {
  render(composer('working'));
  expect(box().placeholder).toMatch(/is working/);
  expect(button()).toBeNull();
  expect(fireEvent.keyDown(box(), { key: 'Tab' })).toBe(true);
});
