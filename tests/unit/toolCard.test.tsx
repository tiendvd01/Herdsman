import { expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { TooltipProvider } from '@/components/ui/tooltip';
import { ToolCard } from '@/components/conversation/ToolCard';
import type { Item } from '@/stores/useSessionStore';
import { HomeDirectory } from '@/lib/homePath';
import { api } from '@/lib/api';

it('shows the complete Bash command as plain text in expanded details', () => {
  const command = '  cd "/a long path"\nprintf "%s" \'<tag>\'  ';
  const { container } = render(<ToolCard item={{
    kind: 'tool', key: '1', tool_use_id: 'one', tool: 'Bash',
    input: { command, description: 'Check frontend', timeout: 300000 }, steps: 0, ts: 1,
    result: { content: '(Bash completed with no output)', is_error: false },
  }} />, { wrapper: TooltipProvider });

  expect(screen.queryByLabelText('Shell command')).toBeNull();
  fireEvent.click(screen.getByRole('button'));
  expect(screen.getByLabelText('Shell command').textContent).toBe(command);
  expect(container.textContent).not.toContain('Check frontend');
  expect(screen.getByText('(Bash completed with no output)')).toBeTruthy();
});

it('shows what goes into a tool and what comes out in the code size of the settings', () => {
  render(<ToolCard item={{
    kind: 'tool', key: '1', tool_use_id: 'one', tool: 'Grep', input: { pattern: 'x' }, steps: 0, ts: 1,
    result: { content: 'a.ts:1:x', is_error: false },
  }} />, { wrapper: TooltipProvider });
  fireEvent.click(screen.getByRole('button'));
  for (const text of [/"pattern": "x"/, 'a.ts:1:x']) {
    expect(screen.getByText(text).className).toMatch(/text-content-code.*text-muted-foreground/);
  }
});

it('renders typed results in order under the tool that produced them', () => {
  const { container } = render(<ToolCard item={{
    kind: 'tool', key: '1', tool_use_id: 'one', tool: 'MCP',
    input: { name: 'demo/results' }, steps: 0, ts: 1,
    result: {
      content: 'legacy preview', is_error: false,
      parts: [
        { kind: 'text', text: 'Found results' },
        { kind: 'image', media_type: 'image/png', data_b64: 'AA==' },
        { kind: 'json', value: { count: 1 } },
        { kind: 'unsupported', format: 'audio' },
      ],
    },
  }} />, { wrapper: TooltipProvider });
  fireEvent.click(screen.getByRole('button'));
  expect(screen.getByRole('img', { name: 'Tool result image' }).getAttribute('src')).toBe('data:image/png;base64,AA==');
  expect(screen.getByText(/"count": 1/)).toBeTruthy();
  expect(screen.getByText('Unsupported tool result (audio).')).toBeTruthy();
  expect(container.textContent).toMatch(/Found results[\s\S]*"count": 1[\s\S]*Unsupported tool result/);
  expect(screen.queryByText('legacy preview')).toBeNull();
});

it('loads large tool results only on demand in bounded chunks and handles a missing result', async () => {
  const id = '00112233445566778899aabbccddeeff';
  const fullText = '✓'.repeat(48 * 1024);
  const encoded = new TextEncoder().encode(JSON.stringify([{ kind: 'text', text: fullText }]));
  expect(encoded[128 * 1024] & 0xc0).toBe(0x80);
  const read = vi.spyOn(api, 'sessionToolContent').mockImplementation(async (_session, _id, _bytes, offset) => {
    if (read.mock.calls.length === 1) throw new Error('File not available');
    return encoded.slice(offset, offset + 128 * 1024).buffer;
  });
  try {
    render(<ToolCard sessionId="session-one" item={{
      kind: 'tool', key: '1', tool_use_id: 'one', tool: 'MCP',
      input: {}, steps: 0, ts: 1,
      result: { content: 'Result preview', is_error: false, content_ref: { id, bytes: encoded.byteLength } },
    }} />, { wrapper: TooltipProvider });
    fireEvent.click(screen.getByRole('button', { name: /MCP/ }));
    expect(screen.getByText('Result preview')).toBeTruthy();
    expect(read).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Load full result' }));
    expect((await screen.findByRole('status')).textContent).toBe('Tool result unavailable.');
    fireEvent.click(screen.getByRole('button', { name: 'Load full result' }));
    expect(await screen.findByText(fullText)).toBeTruthy();
    expect(read.mock.calls.slice(1)).toEqual([
      ['session-one', id, encoded.byteLength, 0],
      ['session-one', id, encoded.byteLength, 128 * 1024],
    ]);
  } finally {
    read.mockRestore();
  }
});

it.each(['Bash', 'Read'])('keeps generic details for %s without a command', (tool) => {
  const input = { file_path: 'notes.txt' };
  const { container } = render(<ToolCard item={{
    kind: 'tool', key: '1', tool_use_id: 'one', tool, input, steps: 0, ts: 1,
  }} />, { wrapper: TooltipProvider });

  fireEvent.click(screen.getByRole('button'));
  expect(container.querySelector('pre')?.textContent).toBe(JSON.stringify(input, null, 2));
});

it('shows running Bash output as text and keeps the card open on failure', () => {
  const item: Extract<Item, { kind: 'tool' }> = {
    kind: 'tool', key: '1', tool_use_id: 'one', tool: 'Bash', input: { command: 'test backend' }, steps: 0, ts: 1,
    shell: { status: 'running', output: 'starting\n<img src=x>\n', truncated: true },
  };
  const { container, rerender } = render(<ToolCard item={item} />, { wrapper: TooltipProvider });
  fireEvent.click(screen.getByRole('button'));
  expect(screen.getByText('Running')).toBeTruthy();
  expect(screen.getByText('Earlier output omitted.')).toBeTruthy();
  expect(container.textContent).toContain('starting\n<img src=x>');
  expect(container.querySelector('img')).toBeNull();

  rerender(<ToolCard item={{ ...item, shell: { ...item.shell, status: 'failed' }, result: { content: 'Exit code 3\nstarting\n<img src=x>\nfailed', is_error: true } }} />);
  expect(screen.getByText('Failed', { exact: true })).toBeTruthy();
  expect(container.textContent).toContain('Exit code 3');
  expect(screen.queryByText('Earlier output omitted.')).toBeNull();
});

it('previews Codex command output and exposes the final command, exit code and output', () => {
  const item: Extract<Item, { kind: 'tool' }> = {
    kind: 'tool', key: '1', tool_use_id: 'codex-shell', tool: 'Bash',
    input: { command: 'printf test', cwd: '/project' }, steps: 0, ts: 1, previewOutput: true,
    shell: { status: 'running', output: 'one\ntwo\nthree\nfour' },
  };
  const { container, rerender } = render(<ToolCard item={item} />, { wrapper: TooltipProvider });
  expect(container.querySelector('pre')?.textContent).toBe('one\ntwo\nthree');
  const toggle = screen.getByRole('button', { name: /printf test.*Running/ });
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  fireEvent.click(toggle);
  expect(screen.getByLabelText('Live shell output').textContent).toBe('one\ntwo\nthree\nfour');
  rerender(<ToolCard item={{
    ...item,
    shell: { ...item.shell, status: 'failed', exit_code: 3, duration_ms: 55, permission: 'cancelled' },
    result: { content: 'final output', is_error: true },
  }} />);
  expect(screen.getByText('Exited (3)')).toBeTruthy();
  expect(screen.getByText('Exit code 3')).toBeTruthy();
  expect(screen.getByLabelText('Shell output').textContent).toBe('final output');
  expect(screen.queryByLabelText('Live shell output')).toBeNull();
});

it.each(['Read', 'Write', 'Edit', 'MultiEdit'])('opens the original %s path independently of the details toggle', (tool) => {
  const path = '/home/dev/worktree/src/a long filename.ts';
  const openFile = vi.fn();
  render(
    <HomeDirectory.Provider value="/home/dev">
      <ToolCard openFile={openFile} item={{
        kind: 'tool', key: '1', tool_use_id: 'one', tool, steps: 0, ts: 1,
        input: { file_path: path, content: 'const value = 1;' },
      }} />
    </HomeDirectory.Provider>,
    { wrapper: TooltipProvider },
  );

  const link = screen.getByRole('link', { name: '~/worktree/src/a long filename.ts' });
  const toggle = screen.getByRole('button');
  for (let i = 0; i < 2; i += 1) {
    const expanded = toggle.getAttribute('aria-expanded');
    fireEvent.click(link);
    expect(toggle.getAttribute('aria-expanded')).toBe(expanded);
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).not.toBe(expanded);
  }
  expect(openFile.mock.calls).toEqual([[path], [path]]);
});

it('shows elapsed progress before a Claude tool completes and keeps it in the expanded result', () => {
  const item: Extract<Item, { kind: 'tool' }> = {
    kind: 'tool', key: '1', tool_use_id: 'read', tool: 'Read', input: { file_path: '/tmp/a.txt' },
    steps: 0, ts: 1, progress: 'Elapsed: 31 s',
  };
  const { rerender } = render(<ToolCard item={item} />, { wrapper: TooltipProvider });
  expect(screen.getByText('Elapsed: 31 s')).toBeTruthy();
  rerender(<ToolCard item={{ ...item, result: { is_error: false, content: 'Read successfully' } }} />);
  expect(screen.queryByText('Elapsed: 31 s')).toBeNull();
  fireEvent.click(screen.getByRole('button'));
  expect(screen.getByText('Elapsed: 31 s')).toBeTruthy();
  expect(screen.getByText('Read successfully')).toBeTruthy();
});

it('collapses completed edit details and lets the user inspect the diff', () => {
  render(<ToolCard item={{
    kind: 'tool', key: 'edit', tool_use_id: 'edit', tool: 'Edit', steps: 0, ts: 0,
    input: { file_path: 'file.ts', old_string: 'before', new_string: 'after' },
    result: { content: '', is_error: false },
  }} />, { wrapper: TooltipProvider });
  const toggle = screen.getByRole('button');
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  expect(screen.queryByTestId('diff')).toBeNull();
  fireEvent.click(toggle);
  expect(screen.getByTestId('diff').textContent).toContain('after');
});
