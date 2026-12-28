import { expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { TooltipProvider } from '@/components/ui/tooltip';
import { RunCommand } from '@/components/conversation/CodeBlock';
import { ToolCard } from '@/components/conversation/ToolCard';
import type { Item } from '@/stores/useSessionStore';
import { HomeDirectory } from '@/lib/homePath';
import { api } from '@/lib/api';

const fields = () => screen.getAllByRole('term').map((name) => [name.textContent, name.nextElementSibling?.textContent]);

function openTool(tool: string, input: Record<string, unknown>, content = '', is_error = false) {
  render(<ToolCard item={{ kind: 'tool', key: '1', tool_use_id: 'one', tool, input, steps: 0, ts: 1, result: { content, is_error } }} />, { wrapper: TooltipProvider });
  const row = screen.getByRole('button');
  fireEvent.click(row);
  return row.textContent;
}

it.each([
  ['Skill', { skill: 'claude-api', args: 'Which models?' }, 'Skill · claude-apiWhich models?', [['args', 'Which models?']]],
  ['mcp__codegraph__codegraph_explore', { query: 'ToolCard', maxFiles: 4 }, 'codegraph · exploreToolCard', [['query', 'ToolCard'], ['maxFiles', '4']]],
  ['MCP', { name: 'codegraph/codegraph_explore', arguments: { query: 'ToolCard' } }, 'codegraph · exploreToolCard', [['query', 'ToolCard']]],
])('names a call of %s and lists its fields', (tool, input, title, expected) => {
  expect(openTool(tool, input, 'done')).toContain(title);
  expect(fields()).toEqual(expected);
});

it('lists the fields of a JSON answer, also of the objects in it, and keeps line breaks', () => {
  openTool('mcp__log__day', {}, '{"day":1,"lines":[{"note":"a\\nb"},{"note":"c"}],"tags":["x"]}');
  expect(fields()).toEqual([['day', '1'], ['lines', 'notea\nbnotec'], ['note', 'a\nb'], ['note', 'c'], ['tags', '["x"]']]);
});

it('leaves a JSON answer as it is where JavaScript would change a number', () => {
  const text = '{"id":12345678901234567890}';
  openTool('mcp__log__day', {}, text);
  expect(screen.getByText(text)).toBeTruthy();
});

it('draws the Markdown of a web page without a button that runs its commands', () => {
  render(<RunCommand.Provider value={vi.fn()}><ToolCard item={{ kind: 'tool', key: '1', tool_use_id: 'one', tool: 'WebFetch', steps: 0, ts: 1,
    input: { url: 'https://example.com/a' }, result: { content: '## Install\n\n```bash\nrm -rf x\n```', is_error: false } }} /></RunCommand.Provider>, { wrapper: TooltipProvider });
  fireEvent.click(screen.getByRole('button'));
  expect(screen.getByRole('heading', { name: 'Install' })).toBeTruthy();
  expect(screen.getByRole('link', { name: 'https://example.com/a' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Run in terminal' })).toBeNull();
});

it('says so when a web page gave nothing', () => {
  openTool('WebFetch', { url: 'https://example.com' });
  expect(screen.getByText('(no output)')).toBeTruthy();
});

it('shows the output of a command once and without its color codes', () => {
  const output = '\x1b[32m✓\x1b[39m 14 passed';
  const { container } = render(<ToolCard item={{ kind: 'tool', key: '1', tool_use_id: 'one', tool: 'Bash', input: { command: 'test' }, steps: 0, ts: 1,
    shell: { status: 'success', output }, result: { content: output, is_error: false } }} />, { wrapper: TooltipProvider });
  fireEvent.click(screen.getByRole('button'));
  expect(screen.getByLabelText('Shell output').textContent).toBe('✓ 14 passed');
  expect(container.textContent?.match(/14 passed/g)).toHaveLength(1);
});

it('shows the complete Bash command as plain text in expanded details', () => {
  const command = '  cd "/a long path"\nprintf "%s" \'<tag>\'  ';
  render(<ToolCard item={{
    kind: 'tool', key: '1', tool_use_id: 'one', tool: 'Bash',
    input: { command, description: 'Check frontend', timeout: 300000 }, steps: 0, ts: 1,
    result: { content: '(Bash completed with no output)', is_error: false },
  }} />, { wrapper: TooltipProvider });

  expect(screen.queryByLabelText('Shell command')).toBeNull();
  fireEvent.click(screen.getByRole('button'));
  expect(screen.getByLabelText('Shell command').textContent).toBe(command);
  expect(screen.getByText('(Bash completed with no output)')).toBeTruthy();
});

it.each([
  [{ command: 'cd /work/app; pnpm test', description: 'Run the tests' }, 'Run the testspnpm test'],
  [{ command: 'cd /work/app; S=/tmp/x\n\nA=1 && git status; cd $S' }, 'git status; cd $S'],
  [{ command: 'A=1 node a.js' }, 'A=1 node a.js'],
  [{ command: 'D=$(mktemp -d); ls $D' }, 'D=$(mktemp -d); ls $D'],
  [{ command: 'cd /work/app;' }, 'cd /work/app;'],
])('shows what the agent says about a command, and what it does: %o', (input, title) => {
  expect(openTool('Bash', input)).toBe(`Bash${title}Succeeded`);
  expect(screen.getByLabelText('Shell command').textContent).toBe(input.command);
});

it('colours a command by its syntax in the row and in the details, and keeps its text', async () => {
  const command = 'cd /work/app; rg -n "foo" src |\n  head -5';
  openTool('Bash', { command });
  const details = screen.getByLabelText('Shell command');
  const quoted = await screen.findAllByText('"foo"');
  expect(quoted.map((token) => token.style.color)).toEqual(['var(--syntax-string)', 'var(--syntax-string)']);
  expect(details.contains(quoted[0])).toBe(false);
  expect(details.textContent).toBe(command);
});

it('shows what goes into a tool and what comes out in the code size of the settings', () => {
  render(<ToolCard item={{
    kind: 'tool', key: '1', tool_use_id: 'one', tool: 'Grep', input: { pattern: 'x' }, steps: 0, ts: 1,
    result: { content: 'a.ts:1:x', is_error: false },
  }} />, { wrapper: TooltipProvider });
  fireEvent.click(screen.getByRole('button'));
  expect(screen.getByRole('term').closest('dl')?.className).toMatch(/text-content-code/);
  expect(screen.getByText('a.ts:1:x').className).toMatch(/text-content-code.*text-muted-foreground/);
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
  expect(screen.getByRole('term').textContent).toBe('count');
  expect(screen.getByText('Unsupported tool result (audio).')).toBeTruthy();
  expect(container.textContent).toMatch(/Found results[\s\S]*count1[\s\S]*Unsupported tool result/);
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
  render(<ToolCard item={{
    kind: 'tool', key: '1', tool_use_id: 'one', tool, input, steps: 0, ts: 1,
  }} />, { wrapper: TooltipProvider });

  fireEvent.click(screen.getByRole('button'));
  expect(fields()).toEqual([['file_path', 'notes.txt']]);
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

it('says how long Codex waits', () => {
  render(<ToolCard item={{ kind: 'tool', key: 'wait', tool_use_id: 'wait', tool: 'Wait', steps: 0, ts: 0, input: { duration_ms: 90_000 } }} />, { wrapper: TooltipProvider });
  expect(screen.getByRole('button').textContent).toContain('Wait1m 30s');
});
