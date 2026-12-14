import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';
import { ToolCard } from '@/components/conversation/ToolCard';
import { TooltipProvider } from '@/components/ui/tooltip';
import { MessageList } from '@/components/conversation/MessageList';
import { Markdown } from '@/components/conversation/Markdown';
import { splitWebLinks } from '@/components/conversation/WebLink';
import { api } from '@/lib/api';
import { HomeDirectory } from '@/lib/homePath';

import { useFileStore } from '@/stores/useFileStore';
import { useSessionStore } from '@/stores/useSessionStore';

vi.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: ({ count }: { count: number }) => ({
    getTotalSize: () => count * 120,
    scrollToIndex: () => {},
    getVirtualItems: () => Array.from({ length: count }, (_, index) => ({ key: index, index, start: index * 120 })),
  }),
}));

vi.mock('@/lib/platform', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/platform')>(),
  IS_MAC: true,
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  useFileStore.setState({ tabs: [], active: {} });
  useSessionStore.getState().release('session');
});

it('opens Markdown web links in the desktop browser', () => {
  vi.stubGlobal('isTauri', true);
  const openWebUrl = vi.spyOn(api, 'openWebUrl').mockResolvedValue(undefined);
  render(<Markdown text={'[web](https://example.com/a/b)\n\nhttp://localhost:3000/'} />);

  expect(fireEvent.click(screen.getByRole('link', { name: 'web' }))).toBe(false);
  expect(fireEvent.click(screen.getByRole('link', { name: 'http://localhost:3000/' }))).toBe(false);
  expect(openWebUrl.mock.calls).toEqual([['https://example.com/a/b'], ['http://localhost:3000/']]);
});

it('preserves punctuation around web URLs in plain text', () => {
  expect(splitWebLinks('See (https://example.com/a(b)?q=1), then src/lib/api.ts.'))
    .toEqual(['See (', 'https://example.com/a(b)?q=1', '), then src/lib/api.ts.']);
});

it('opens plain paths, inline paths and Markdown file links while preserving web links and code blocks', async () => {
  const openFile = vi.fn();
  const exists = vi.spyOn(api, 'sessionFileExists').mockImplementation(async (_sessionId, path) =>
    ['src/lib/api.ts', '/workspace/Report draft.md', 'docs/guide.md'].includes(path));
  const client = new QueryClient();
  const text = 'See src/lib/api.ts, `/workspace/Report draft.md` and [guide](docs/guide.md).\n\n'
    + '(3 nút close/minimize/maximize), `docs/deleted.md` and [missing](docs/missing.md).\n\n'
    + '[web](https://example.com/a/b)\n\n```\nsrc/private.txt\n```';
  const { rerender } = render(
    <QueryClientProvider client={client}>
      <Markdown text={text} sessionId="session" openFile={openFile} />
    </QueryClientProvider>,
  );
  expect(screen.queryByRole('link', { name: 'src/lib/api.ts' })).toBeNull();
  expect(openFile).not.toHaveBeenCalled();
  for (const label of ['src/lib/api.ts', '/workspace/Report draft.md', 'guide']) {
    fireEvent.click(await screen.findByRole('link', { name: label }));
  }
  expect(openFile.mock.calls).toEqual([['src/lib/api.ts'], ['/workspace/Report draft.md'], ['docs/guide.md']]);
  expect(screen.getByRole('link', { name: 'web' }).getAttribute('href')).toBe('https://example.com/a/b');
  expect(screen.queryByRole('link', { name: 'src/private.txt' })).toBeNull();
  await waitFor(() => expect(client.getQueryData(['session-file-exists', 'session', 'docs/missing.md', true])).toBe(false));
  for (const label of ['close/minimize/maximize', 'docs/deleted.md', 'missing']) {
    expect(screen.queryByRole('link', { name: label })).toBeNull();
  }
  expect(screen.getByText('(3 nút close/minimize/maximize),', { exact: false })).toBeTruthy();
  expect(exists).toHaveBeenCalledWith('session', 'close/minimize/maximize', true);
  rerender(<QueryClientProvider client={client}><Markdown text={text} /></QueryClientProvider>);
  expect(screen.queryByRole('link', { name: 'src/lib/api.ts' })).toBeNull();
  expect(screen.getByRole('link', { name: 'guide' }).getAttribute('href')).toBe('docs/guide.md');
});

it('opens the resolved tab, keeps its draft and preserves selection after failure or an obsolete read', async () => {
  const document = { text: 'original', writable: true };
  const read = vi.spyOn(api, 'sessionFileRead').mockResolvedValue({ projectId: 'project', path: 'src/file.ts', document });
  const files = useFileStore.getState();
  await files.openSessionFile('session', './src/file.ts', () => true);
  expect(read).toHaveBeenCalledWith('session', './src/file.ts', undefined);
  const [tab] = useFileStore.getState().tabs;
  expect(useFileStore.getState().active.project).toBe(tab.id);
  files.edit(tab.id, 'draft');
  await files.openSessionFile('session', '/workspace/src/file.ts', () => true, { line: 4, column: 2 });
  expect(useFileStore.getState().tabs[0].position).toEqual({ line: 4, column: 2 });
  expect(useFileStore.getState().tabs.map(({ draft }) => draft)).toEqual(['draft']);

  const state = useFileStore.getState();
  await files.openSessionFile('session', 'src/obsolete.ts', () => false);
  expect(useFileStore.getState()).toBe(state);
  read.mockRejectedValueOnce(new Error('The file could not be found.'));
  await expect(files.openSessionFile('session', 'src/missing.ts', () => true)).rejects.toThrow('could not be found');
  expect(useFileStore.getState()).toBe(state);
});

it('opens external message paths in one read-only tab and keeps the tab if a later read fails', async () => {
  const path = '/vault/issue 292/solution-v4-draft.md';
  const plain = '../vault/notes.md';
  const document = { text: 'original', writable: false };
  const exists = vi.spyOn(api, 'sessionFileExists').mockImplementation(async (_session, reference, allowExternal) =>
    allowExternal === true && (reference === path || reference === plain));
  const read = vi.spyOn(api, 'sessionFileRead').mockResolvedValue({ projectId: 'project', path, document });
  const openFile = vi.fn((reference, position) =>
    useFileStore.getState().openSessionFile('session', reference, () => true, position, true).catch(() => undefined));
  render(<QueryClientProvider client={new QueryClient()}>
    <Markdown
      text={`See \`${path}\`, ${plain}, [line 4](</vault/issue 292/solution-v4-draft.md:4:2>), and [missing](/vault/deleted.md).`}
      sessionId="session"
      openFile={openFile}
    />
  </QueryClientProvider>);

  const draft = await screen.findByRole('link', { name: path });
  expect(screen.getByRole('link', { name: plain })).toBeTruthy();
  expect(exists).toHaveBeenCalledWith('session', path, true);
  expect(read).not.toHaveBeenCalled();
  fireEvent.click(draft);
  await waitFor(() => expect(useFileStore.getState().tabs).toHaveLength(1));
  const [tab] = useFileStore.getState().tabs;
  expect(tab).toMatchObject({ path, document });
  expect(useFileStore.getState().active.project).toBe(tab.id);
  expect(read).toHaveBeenLastCalledWith('session', path, true);

  fireEvent.click(screen.getByRole('link', { name: 'line 4' }));
  await waitFor(() => expect(useFileStore.getState().tabs[0].position).toEqual({ line: 4, column: 2 }));
  expect(useFileStore.getState().tabs).toHaveLength(1);

  const state = useFileStore.getState();
  read.mockRejectedValueOnce(new Error('The file could not be found.'));
  fireEvent.click(draft);
  await openFile.mock.results[2].value;
  expect(useFileStore.getState()).toBe(state);
  expect(screen.queryByRole('link', { name: 'missing' })).toBeNull();
});

it('resolves locations and inline filenames while checking only the file path', async () => {
  const open = vi.fn();
  const exists = vi.spyOn(api, 'sessionFileExists').mockResolvedValue(true);
  render(<QueryClientProvider client={new QueryClient()}>
    <Markdown text={'See src/main.ts:12:5, `main.ts:3` and `README.md`.'} sessionId="session" openFile={open} />
  </QueryClientProvider>);
  for (const label of ['src/main.ts:12:5', 'main.ts:3', 'README.md']) {
    fireEvent.click(await screen.findByRole('link', { name: label }));
  }
  expect(open.mock.calls).toEqual([
    ['src/main.ts', { line: 12, column: 5 }],
    ['main.ts', { line: 3, column: undefined }],
    ['README.md'],
  ]);
  expect(exists).toHaveBeenCalledWith('session', 'src/main.ts', true);
});

it('reveals an underlined file in Finder or opens it in Herdsman at its linked position', async () => {
  const open = vi.fn();
  const reveal = vi.spyOn(api, 'sessionFileReveal').mockResolvedValue(undefined);
  vi.spyOn(api, 'sessionFileExists').mockResolvedValue(true);
  render(<QueryClientProvider client={new QueryClient()}>
    <Markdown text="See `src/main.ts:12:5`." sessionId="session" openFile={open} />
  </QueryClientProvider>);

  const link = await screen.findByRole('link', { name: 'src/main.ts:12:5' });
  expect(fireEvent.contextMenu(screen.getByText('src/main.ts:12:5'), { clientX: 20, clientY: 30 })).toBe(false);
  expect(reveal).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('menuitem', { name: 'Reveal in Finder' }));
  expect(reveal).toHaveBeenCalledWith('session', 'src/main.ts');
  expect(open).not.toHaveBeenCalled();

  fireEvent.keyDown(link, { key: 'F10', shiftKey: true });
  fireEvent.click(screen.getByRole('menuitem', { name: 'Open in Herdsman' }));
  expect(open).toHaveBeenCalledExactlyOnceWith('src/main.ts', { line: 12, column: 5 });
});

it.each([
  ['Grep', 'src/a file.ts:12:match', 'src/a file.ts:12', ['src/a file.ts', { line: 12 }]],
  ['Glob', '/vault/note.md', '/vault/note.md', ['/vault/note.md']],
  ['Glob', 'src/a, file.ts', 'src/a, file.ts', ['src/a, file.ts']],
  ['Bash', 'error at src/main.ts:12:5: unexpected token', 'src/main.ts:12:5', ['src/main.ts', { line: 12, column: 5 }]],
] as const)('links completed %s results', async (tool, content, label, call) => {
  const open = vi.fn();
  vi.spyOn(api, 'sessionFileExists').mockImplementation(async (_session, _path, allowExternal) => allowExternal === true);
  render(<QueryClientProvider client={new QueryClient()}><TooltipProvider>
    <ToolCard sessionId="session" openFile={open} item={{
      kind: 'tool', key: 'tool', tool_use_id: 'tool', ts: 1, steps: 0, tool, input: {},
      result: { content, is_error: tool === 'Bash' },
    }} />
  </TooltipProvider></QueryClientProvider>);
  fireEvent.click(screen.getByRole('button'));
  fireEvent.click(await screen.findByRole('link', { name: label }));
  expect(open.mock.calls).toEqual([call]);
});

it('opens each diff target and skips a deleted target even when its name exists', async () => {
  const open = vi.fn();
  const exists = vi.spyOn(api, 'sessionFileExists').mockResolvedValue(true);
  render(<QueryClientProvider client={new QueryClient()}><TooltipProvider>
    <ToolCard sessionId="session" openFile={open} item={{
      kind: 'tool', key: 'tool', tool_use_id: 'tool', ts: 1, steps: 0, tool: 'Edit',
      input: {
        file_path: 'src/first.ts, src/a, file.ts, src/old.ts, src/deleted.ts',
        unified_diff: [
          '--- src/first.ts', '@@ -0,0 +1 @@', '+first',
          '--- src/a, file.ts', '+second',
          '--- a/src/old.ts', '+++ b/src/new.ts', '@@ -1 +1 @@', '-old', '+new',
          '--- a/src/deleted.ts', '+++ /dev/null', '@@ -1 +0,0 @@', '-deleted',
        ].join('\n'),
      },
    }} />
  </TooltipProvider></QueryClientProvider>);
  for (const path of ['src/a, file.ts', 'src/new.ts']) {
    fireEvent.click(await screen.findByRole('link', { name: path }));
  }
  expect(open.mock.calls).toEqual([['src/a, file.ts'], ['src/new.ts']]);
  expect(exists).not.toHaveBeenCalledWith('session', 'src/deleted.ts', true);
  expect(screen.getByText('src/deleted.ts')).toBeTruthy();
});

it('opens a bare home path with spaces from a Markdown checklist', async () => {
  const path = '~/Documents/SoraTech/SoraVaults/168-yahagi-panwall/issue 1479/evidence/solution-comment-draft.md';
  const target = '/Users/me' + path.slice(1);
  const openFile = vi.fn();
  const exists = vi.spyOn(api, 'sessionFileExists').mockImplementation(async (_session, reference, external) =>
    reference === target && external === true);
  render(<QueryClientProvider client={new QueryClient()}>
    <HomeDirectory.Provider value="/Users/me">
      <Markdown text={`- [ ] Link này ${path} (xem bản nháp)`} sessionId="session" openFile={openFile} />
    </HomeDirectory.Provider>
  </QueryClientProvider>);

  fireEvent.click(await screen.findByRole('link', { name: path }));
  expect(exists).toHaveBeenCalledWith('session', target, true);
  expect(openFile).toHaveBeenCalledWith(target);
});


it('opens an external Read tool path from the conversation', async () => {
  const path = '/vault/notes.md';
  const document = { text: '# Notes', writable: false };
  const read = vi.spyOn(api, 'sessionFileRead').mockResolvedValue({ projectId: 'project', path, document });
  useSessionStore.getState().applyEvents('session', [
    { type: 'tool_use', seq: 1, ts: 1, tool_use_id: 'read', tool: 'Read', input: { file_path: path } },
    { type: 'tool_result', seq: 2, ts: 2, tool_use_id: 'read', is_error: false, content: '# Notes' },
  ]);
  render(<QueryClientProvider client={new QueryClient()}><TooltipProvider>
    <MessageList sessionId="session" workspaceId="w1" working={false} agentName="Claude" />
  </TooltipProvider></QueryClientProvider>);

  fireEvent.contextMenu(screen.getByRole('link', { name: path }));
  fireEvent.click(screen.getByRole('menuitem', { name: 'Open in Herdsman' }));
  expect(read).toHaveBeenCalledWith('session', path, true);
  await waitFor(() => expect(useFileStore.getState().tabs[0]).toMatchObject({ path, document, tabWorkspaceId: 'w1' }));
});
