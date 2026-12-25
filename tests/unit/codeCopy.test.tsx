import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { CodeBlock, RunCommand } from '@/components/conversation/CodeBlock';
import { toast } from '@/components/ui/toast';

vi.mock('@/components/ui/toast', () => ({ toast: vi.fn() }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it('confirms only a completed write and allows retry after a clipboard error', async () => {
  let finish = () => {};
  const writeText = vi.fn()
    .mockRejectedValueOnce(new Error('Clipboard denied'))
    .mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve; }));
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  render(<CodeBlock code="pnpm test" plain />);
  const copy = screen.getByRole('button', { name: 'Copy code' });
  copy.focus();
  fireEvent.click(copy);
  await waitFor(() => expect(toast).toHaveBeenCalledWith('Could not copy code. Try again.', 'error'));
  expect(screen.queryByText('Copied')).toBeNull();
  fireEvent.click(copy);
  expect(screen.getByText('Copying…')).toBeTruthy();
  expect(screen.queryByText('Copied')).toBeNull();
  finish();
  expect(await screen.findByText('Copied')).toBeTruthy();
  expect(writeText).toHaveBeenLastCalledWith('pnpm test');
});

it('runs only a shell block, and only where a terminal can open', () => {
  const run = vi.fn();
  const block = (lang: string, plain = false, command: typeof run | null = run) => (
    <RunCommand.Provider value={command}><CodeBlock code={'pnpm test\n'} lang={lang} plain={plain} /></RunCommand.Provider>
  );
  const { rerender } = render(block('bash'));
  fireEvent.click(screen.getByRole('button', { name: 'Run in terminal' }));
  expect(run).toHaveBeenCalledExactlyOnceWith('pnpm test\n');
  for (const other of [block('ts'), block('bash', true), block('bash', false, null)]) {
    rerender(other);
    expect(screen.queryByRole('button', { name: 'Run in terminal' })).toBeNull();
  }
});

it('wraps long lines until the user turns it off', () => {
  const { container } = render(<CodeBlock code="long" plain />);
  const wrap = screen.getByRole('button', { name: 'Wrap lines', pressed: true });
  expect(container.querySelector('pre')?.className).toContain('whitespace-pre-wrap');
  fireEvent.click(wrap);
  expect(container.querySelector('pre')?.className).not.toContain('whitespace-pre-wrap');
});
