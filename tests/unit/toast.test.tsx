import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Toaster, toast } from '@/components/ui/toast';

beforeEach(() => {
  // Only what counts the time of a toast: its fade runs on real frames.
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  render(<Toaster />);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
const undo = { label: 'Undo', run: () => {} };

it.each([
  ['a plain toast', 'info', undefined, 3500],
  ['an error toast', 'error', undefined, 7000],
  ['a toast with an action', 'info', undo, 10_000],
] as const)('closes %s after its duration', async (_, tone, action, ms) => {
  act(() => toast('Closed “demo”.', tone, action));
  wait(ms - 100);
  expect(screen.getByText('Closed “demo”.')).toBeTruthy();
  wait(100);
  await vi.waitFor(() => expect(screen.queryByText('Closed “demo”.')).toBeNull());
});

it('keeps a hovered toast open and gives it its full time again once the pointer leaves', async () => {
  act(() => toast('Closed “demo”.', 'info', undo));
  const item = screen.getByRole('status');
  wait(9000);
  fireEvent.pointerEnter(item);
  wait(20_000);
  expect(screen.getByRole('status')).toBeTruthy();
  fireEvent.pointerLeave(item);
  wait(9900);
  expect(screen.getByRole('status')).toBeTruthy();
  wait(100);
  await vi.waitFor(() => expect(screen.queryByRole('status')).toBeNull());
});

it('keeps a toast open while focus is inside it and gives it its full time again on blur', async () => {
  act(() => toast('Closed “demo”.', 'info', undo));
  const action = screen.getByRole('button', { name: 'Undo' });
  const dismiss = screen.getByRole('button', { name: 'Dismiss' });
  fireEvent.focus(action);
  wait(20_000);
  fireEvent.blur(action, { relatedTarget: dismiss });
  wait(20_000);
  expect(screen.getByRole('status')).toBeTruthy();
  fireEvent.blur(dismiss, { relatedTarget: document.body });
  wait(9900);
  expect(screen.getByRole('status')).toBeTruthy();
  wait(100);
  await vi.waitFor(() => expect(screen.queryByRole('status')).toBeNull());
});
