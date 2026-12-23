// The drawer over a conversation: one item for each session, how it closes, and what it asks before.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { UnsavedEditsDialog } from '@/components/files/UnsavedEditsDialog';
import { SessionPane } from '@/components/session/SessionPane';
import { Toaster } from '@/components/ui/toast';
import { TooltipProvider } from '@/components/ui/tooltip';
import { requestClose } from '@/lib/actions';
import { api, type TerminalRef } from '@/lib/api';
import { openFindInView } from '@/lib/findInView';
import { qk } from '@/lib/queries';
import type { Folder } from '@/lib/types';
import { useFileStore, type FileItem } from '@/stores/useFileStore';
import { useUiStore } from '@/stores/useUiStore';
import { testSession } from './testSession';

vi.mock('@/lib/api', () => ({
  api: {
    projectList: vi.fn(async () => []),
    sessionList: vi.fn(async () => []),
    sessionClose: vi.fn(async () => null),
    worktreeList: vi.fn(async () => []),
    projectFileRead: vi.fn(async () => ({ text: 'saved', writable: true })),
    absoluteFileRead: vi.fn(async () => ({ text: 'saved', writable: false })),
    projectFileSave: vi.fn(async () => {}),
    projectFileDiff: vi.fn(async () => []),
    folderTerminalList: vi.fn(async () => []),
    folderTerminalStop: vi.fn(async () => {}),
  },
  errMsg: String,
}));
vi.mock('@/components/conversation/SessionView', () => ({
  SessionView: ({ session: { id } }: { session: { id: string } }) => (
    <div data-testid={`session-view-${id}`}>
      <button>Open from {id}</button>
      <div data-slot="prompt-input"><textarea id={`composer-${id}`} aria-label="Message the agent" /></div>
    </div>
  ),
}));
vi.mock('@/components/session/NewSessionChat', () => ({ NewSessionChat: () => <div>New session chat</div> }));
vi.mock('@/components/terminal/TerminalView', () => ({
  default: ({ address }: { address: string }) => <div className="terminal-viewport" tabIndex={0}>Connected to {address}</div>,
}));

const SESSIONS = [
  testSession({ id: 's1', title: 'First' }),
  testSession({ id: 's2', title: 'Second' }),
  testSession({ id: 's3', title: 'Third', project_id: 'p2', work_dir: '/other' }),
];
const folder = (sessionId: string): Folder => ({ projectId: 'p1', sessionId, path: '/project' });
const NEOVIM: TerminalRef = { address: 't9', state: 'live', labels: { 'herdsman.nvim_socket': '/tmp/nvim' } };

const store = () => useFileStore.getState();
const file = (view: string) => store().items[view] as FileItem;
const drawer = () => document.querySelector<HTMLElement>('[data-drawer]');
const shown = () => drawer()?.getAttribute('aria-label') ?? null;
const inDrawer = () => within(drawer()!);
const showSession = (projectId: string, id: string) => act(() => { useUiStore.getState().showSession(projectId, id); });
const openFile = (view: string, path: string) => act(() => store().openFile(view, folder(view), path));
const openLog = (view: string) => act(() => { store().openLog(view); });
const edit = (view: string, draft: string) => act(() => { store().edit(view, draft); });
const question = () => screen.queryByRole('dialog', { name: /^Save changes to / });
const answer = (name: string) => fireEvent.click(within(question()!).getByRole('button', { name }));
const escape = (target: Element) => fireEvent.keyDown(target, { key: 'Escape' });

function renderPane() {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  client.setQueryData(qk.projects, [{ id: 'p1', name: 'Project', path: '/project' }, { id: 'p2', name: 'Other', path: '/other' }]);
  client.setQueryData(qk.sessionList, SESSIONS);
  render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <main tabIndex={-1}><SessionPane /></main>
        <div className="terminal-viewport" data-testid="terminal" />
        <UnsavedEditsDialog />
        <Toaster />
      </TooltipProvider>
    </QueryClientProvider>,
  );
  return client;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.sessionList).mockResolvedValue(SESSIONS);
  vi.mocked(api.folderTerminalList).mockResolvedValue([NEOVIM]);
  useUiStore.setState({
    projectId: 'p1', sessionByProject: { p1: 's1', p2: 's3' }, screen: 'projects', statuses: {}, closeRequest: null, closing: {},
  });
});

afterEach(() => {
  screen.queryAllByRole('button', { name: 'Dismiss' }).forEach((button) => fireEvent.click(button));
  cleanup();
  useFileStore.setState({ items: {}, opened: null, question: null });
});

it('shows one item at a time over the conversation, and gives the focus back to what opened it', async () => {
  renderPane();
  const conversation = screen.getByTestId('session-view-s1');
  const opener = screen.getByRole('button', { name: 'Open from s1' });
  opener.focus();
  await openFile('s1', 'src/app.ts');
  expect(shown()).toBe('app.ts');
  expect(document.activeElement).toBe(drawer());
  expect(inDrawer().getByLabelText('File contents').textContent).toBe('saved');

  act(() => store().openChanges('s1', folder('s1'), 'src/theme.ts', { area: 'unstaged' }));
  expect(shown()).toBe('theme.ts');
  expect(inDrawer().queryByLabelText('File contents')).toBeNull();
  openLog('s1');
  expect(document.querySelectorAll('[data-drawer]')).toHaveLength(1);
  expect(shown()).toBe('Log');
  expect(screen.getByTestId('session-view-s1')).toBe(conversation);
  expect(conversation.closest('[inert]')).toBeNull();

  fireEvent.click(inDrawer().getByRole('button', { name: 'Close Log' }));
  expect(drawer()).toBeNull();
  expect(document.activeElement).toBe(opener);
});

it('gives the focus to the message box when what opened it is gone', async () => {
  renderPane();
  await openFile('s1', 'src/app.ts');
  escape(drawer()!);
  expect(drawer()).toBeNull();
  expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Message the agent' }));
});

it('closes with Esc, but not from the message box or a terminal, and only after the search in the file', async () => {
  renderPane();
  await openFile('s1', 'src/app.ts');
  escape(screen.getByRole('textbox', { name: 'Message the agent' }));
  escape(screen.getByTestId('terminal'));
  expect(shown()).toBe('app.ts');

  act(() => { openFindInView(drawer()); });
  const search = () => drawer()?.querySelector<HTMLInputElement>('.cm-search input[name="search"]');
  expect(document.activeElement).toBe(search());
  escape(search()!);
  expect(search()).toBeNull();
  expect(shown()).toBe('app.ts');
  escape(document.activeElement!);
  expect(drawer()).toBeNull();

  act(() => store().openNeovim('s1', folder('s1'), 't9'));
  escape(await screen.findByText('Connected to t9'));
  expect(shown()).toBe('Neovim');
});

it('keeps the item of each session, with its edits, while another session or project is on view', async () => {
  renderPane();
  await openFile('s1', 'src/app.ts');
  edit('s1', 'unsaved');
  showSession('p1', 's2');
  expect(drawer()).toBeNull();
  openLog('s2');
  expect(shown()).toBe('Log');

  showSession('p2', 's3');
  expect(drawer()).toBeNull();
  expect(question()).toBeNull();
  showSession('p1', 's1');
  expect(shown()).toBe('app.ts');
  expect(inDrawer().getByLabelText('File contents').textContent).toBe('unsaved');
  expect(drawer()!.contains(document.activeElement)).toBe(false);
  showSession('p1', 's2');
  expect(shown()).toBe('Log');
});

it('asks about unsaved edits before anything takes the place of the file', async () => {
  renderPane();
  await openFile('s1', 'src/app.ts');
  edit('s1', 'unsaved');
  openLog('s1');
  expect(question()).toBeTruthy();
  answer('Cancel');
  expect(question()).toBeNull();
  expect(file('s1')).toMatchObject({ name: 'app.ts', draft: 'unsaved' });

  vi.mocked(api.projectFileSave).mockRejectedValueOnce('The file changed on disk.');
  openLog('s1');
  answer('Save');
  expect(await within(question()!).findByRole('alert')).toHaveProperty('textContent', 'The file changed on disk.');
  expect(shown()).toBe('app.ts');
  answer('Save');
  await waitFor(() => expect(shown()).toBe('Log'));
  expect(question()).toBeNull();
  expect(api.projectFileSave).toHaveBeenLastCalledWith(folder('s1'), 'src/app.ts', 'saved', 'unsaved');

  await openFile('s1', 'src/app.ts');
  edit('s1', 'unsaved again');
  escape(drawer()!);
  answer('Discard');
  expect(drawer()).toBeNull();
  expect(api.projectFileSave).toHaveBeenCalledTimes(2);
});

it('asks about unsaved edits before the session closes', async () => {
  const client = renderPane();
  await openFile('s1', 'src/app.ts');
  edit('s1', 'unsaved');
  act(() => requestClose(client, SESSIONS[0]));
  answer('Cancel');
  expect(file('s1').draft).toBe('unsaved');
  expect(api.sessionClose).not.toHaveBeenCalled();

  act(() => requestClose(client, SESSIONS[0]));
  vi.mocked(api.sessionList).mockResolvedValue(SESSIONS.slice(1));
  answer('Discard');
  expect(await screen.findByText('New session chat')).toBeTruthy();
  expect(api.sessionClose).toHaveBeenCalledExactlyOnceWith('s1', undefined);
  expect(api.projectFileSave).not.toHaveBeenCalled();
  expect(drawer()).toBeNull();
  expect(store().items.s1).toBeUndefined();
});

it('keeps Neovim and its session while a buffer has unsaved changes, and says so', async () => {
  vi.mocked(api.folderTerminalStop).mockRejectedValue('Neovim has unsaved changes.');
  const client = renderPane();
  act(() => store().openNeovim('s1', folder('s1'), 't9'));
  expect(await screen.findByText('Connected to t9')).toBeTruthy();
  const refused = async () => {
    fireEvent.click(within((await screen.findByText('Neovim has unsaved changes.')).closest<HTMLElement>('[role="alert"]')!)
      .getByRole('button', { name: 'Dismiss' }));
    expect(shown()).toBe('Neovim');
  };
  fireEvent.click(inDrawer().getByRole('button', { name: 'Close Neovim' }));
  await refused();
  await openFile('s1', 'src/app.ts');
  await refused();
  act(() => requestClose(client, SESSIONS[0]));
  await refused();
  expect(api.sessionClose).not.toHaveBeenCalled();

  vi.mocked(api.folderTerminalStop).mockResolvedValue();
  fireEvent.click(inDrawer().getByRole('button', { name: 'Close Neovim' }));
  await waitFor(() => expect(drawer()).toBeNull());
  expect(api.folderTerminalStop).toHaveBeenLastCalledWith(folder('s1'), 't9');
});

it('closes when Neovim has ended', async () => {
  const client = renderPane();
  act(() => store().openNeovim('s1', folder('s1'), 't9'));
  expect(await screen.findByText('Connected to t9')).toBeTruthy();
  vi.mocked(api.folderTerminalList).mockResolvedValue([{ ...NEOVIM, state: 'exited' }]);
  await act(() => client.invalidateQueries({ queryKey: qk.folderTerminals('/project') }));
  await waitFor(() => expect(drawer()).toBeNull());
  expect(api.folderTerminalStop).not.toHaveBeenCalled();
});

it('shows a file by its path without a project', async () => {
  useUiStore.setState({ projectId: null });
  renderPane();
  expect(screen.getByRole('heading', { name: 'Open a project' })).toBeTruthy();
  await act(() => store().openFile('', null, '/notes/todo.md'));
  expect(shown()).toBe('todo.md');
  expect(api.absoluteFileRead).toHaveBeenCalledWith('/notes/todo.md');
  expect(inDrawer().getByText('Read-only')).toBeTruthy();
  escape(drawer()!);
  expect(drawer()).toBeNull();
  expect(document.activeElement).toBe(screen.getByRole('main'));
});
