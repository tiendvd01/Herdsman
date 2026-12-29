// The side panel beside a session: what it offers, the tabs of each session, how they close, and when it lies over the session.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { CommandDialog } from '@/components/command/CommandDialog';
import { UnsavedEditsDialog } from '@/components/files/UnsavedEditsDialog';
import { RightPanel } from '@/components/panels/RightPanel';
import { SessionPane } from '@/components/session/SessionPane';
import { Toaster } from '@/components/ui/toast';
import { TooltipProvider } from '@/components/ui/tooltip';
import { requestClose } from '@/lib/actions';
import { api } from '@/lib/api';
import { openFindInView } from '@/lib/findInView';
import { closeFocusedTab } from '@/lib/keyboardShortcuts';
import { IS_MAC } from '@/lib/platform';
import { qk } from '@/lib/queries';
import { usePanelStore } from '@/stores/usePanelStore';
import { useUiStore } from '@/stores/useUiStore';
import { fileOnView, mockTextSize, resetPanels } from './testPanel';
import { testSession } from './testSession';

vi.mock('@/lib/api', () => ({
  api: {
    projectList: vi.fn(async () => []),
    sessionList: vi.fn(async () => []),
    sideChatList: async () => [],
    sideChatOpen: vi.fn(),
    sessionClose: vi.fn(async () => null),
    worktreeList: vi.fn(async () => []),
    projectFiles: vi.fn(async () => []),
    projectFilesChanged: vi.fn(async () => []),
    projectFileRead: vi.fn(async () => ({ text: 'saved', writable: true })),
    absoluteFileRead: vi.fn(async () => ({ text: 'saved', writable: false })),
    absoluteFileReveal: vi.fn(async () => {}),
    projectFileSave: vi.fn(async () => {}),
    gitIndexStatus: vi.fn(async () => null),
    gitRemoteStatus: vi.fn(async () => null),
    gitBranches: vi.fn(async () => null),
    folderTerminalList: vi.fn(async () => []),
    folderTerminalCreate: vi.fn(),
    folderTerminalStop: vi.fn(async () => {}),
    terminalRead: vi.fn(async () => 'log'),
    secureInput: vi.fn(async () => {}),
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
const folder = (sessionId: string) => ({ projectId: 'p1', sessionId });
const store = usePanelStore.getState();

const panel = () => screen.queryByRole('complementary', { name: 'Side panel' });
const inPanel = () => within(panel()!);
const tabs = () => within(panel()!).queryAllByRole('tab').map((tab) => tab.textContent + (tab.getAttribute('aria-selected') === 'true' ? '*' : ''));
const text = () => inPanel().getByLabelText('File contents').textContent;
const showSession = (projectId: string, id: string) => act(() => { useUiStore.getState().showSession(projectId, id); });
const openFile = (view: string, path: string) => act(() => store.openFile(view, folder(view), path));
const openLog = (view: string) => act(() => { store.openLog(view); });
const edit = (view: string, draft: string) => act(() => { store.edit(view, fileOnView(view)!.id, draft); });
const question = (name = /^Save changes to /) => screen.queryByRole('dialog', { name });
const answer = (name: string) => fireEvent.click(within(question()!).getByRole('button', { name }));
const press = (target: Element, key: string) => fireEvent.keyDown(target, { key });
const messageBox = () => screen.getByRole('textbox', { name: 'Message the agent' });

function renderPane() {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  client.setQueryData(qk.projects, [{ id: 'p1', name: 'Project', path: '/project' }, { id: 'p2', name: 'Other', path: '/other' }]);
  client.setQueryData(qk.sessionList, SESSIONS);
  render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <main tabIndex={-1}><SessionPane /></main>
        <RightPanel />
        <div className="terminal-viewport" data-testid="terminal" />
        <UnsavedEditsDialog />
        <CommandDialog />
        <Toaster />
      </TooltipProvider>
    </QueryClientProvider>,
  );
  return client;
}

mockTextSize();
const { innerWidth } = window;
beforeEach(() => {
  vi.clearAllMocks();
  window.innerWidth = 1440;
  vi.mocked(api.sessionList).mockResolvedValue(SESSIONS);
  vi.mocked(api.folderTerminalList).mockResolvedValue([]);
  resetPanels();
  useUiStore.setState({
    projectId: 'p1', sessionByProject: { p1: 's1', p2: 's3' }, screen: 'projects', statuses: {}, closeRequest: null, closing: {},
    rightOpen: true, panelMaximized: false, vimMode: false, railOpen: true, sidebarOpen: true, fileTree: true, selectedTerminals: {},
  });
});

afterEach(() => {
  screen.queryAllByRole('button', { name: 'Dismiss' }).forEach((button) => fireEvent.click(button));
  cleanup();
  window.innerWidth = innerWidth;
});

it('offers files, changes, a side chat and terminals while nothing is open, also by their keys', async () => {
  renderPane();
  expect(tabs()).toEqual([]);
  const list = () => screen.queryByRole('heading', { name: 'Open in the side panel' });
  // What the user types elsewhere is no key of the panel.
  press(messageBox(), 'f');
  expect(list()).toBeTruthy();
  press(document.body, 'F');
  expect(list()).toBeNull();
  expect(tabs()).toEqual(['Files*']);
  expect(within(screen.getByRole('tabpanel', { name: 'Files' })).getByRole('textbox', { name: 'Search files' })).toBeTruthy();

  fireEvent.keyDown(screen.getByRole('button', { name: 'Open in the side panel' }), { key: 'Enter' });
  expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['FilesF', 'DiffD', 'Side chatS', 'TerminalT']);
  press(screen.getByRole('menu'), 'd');
  expect(screen.queryByRole('menu')).toBeNull();
  expect(tabs()).toEqual(['Files', 'Diff*']);

  fireEvent.click(screen.getByRole('button', { name: 'Close Diff' }));
  fireEvent.click(screen.getByRole('button', { name: 'Close Files' }));
  vi.mocked(api.folderTerminalCreate).mockImplementation(async () => {
    const terminal = { address: 't1', state: 'live' };
    vi.mocked(api.folderTerminalList).mockResolvedValue([terminal]);
    return terminal;
  });
  press(document.body, 't');
  press(document.body, 't');
  expect(await inPanel().findByText('Connected to t1')).toBeTruthy();
  expect(list()).toBeNull();
  expect(tabs()).toEqual(['Terminal 1*']);
  expect(api.folderTerminalCreate).toHaveBeenCalledOnce();
});

it('says what a side chat needs where none can be opened', () => {
  const client = renderPane();
  act(() => { client.setQueryData(qk.sessionList, [...SESSIONS, testSession({ id: 's4', title: 'Fourth', engine: 'codex' })]); });
  const entry = () => inPanel().getByRole<HTMLButtonElement>('button', { name: /^Side chat/ });
  expect(entry().disabled).toBe(false);
  for (const id of [null, 's4']) {
    act(() => useUiStore.getState().setSessionOnView('p1', id));
    expect(entry().textContent).toBe('Side chatNeeds a thread with Claude');
    expect(entry().disabled).toBe(true);
    press(document.body, 's');
    fireEvent.keyDown(screen.getByRole('button', { name: 'Open in the side panel' }), { key: 'Enter' });
    press(screen.getByRole('menu'), 's');
    expect(screen.getByRole('menuitem', { name: /^Side chat/ }).getAttribute('aria-disabled')).toBe('true');
    press(screen.getByRole('menu'), 'Escape');
    expect(tabs()).toEqual([]);
  }
  expect(api.sideChatOpen).not.toHaveBeenCalled();
});

it('takes the focus for what the user opens, and keeps it when a tab closes', async () => {
  renderPane();
  screen.getByRole('button', { name: 'Open from s1' }).focus();
  await openFile('s1', 'src/app.ts');
  const focused = () => !!document.activeElement?.closest('[data-panel-tabs]');
  expect(focused()).toBe(true);
  expect(text()).toBe('saved');
  openLog('s1');
  expect(tabs()).toEqual(['app.ts', 'Log*']);

  act(() => inPanel().getByRole('button', { name: 'Close Log' }).focus());
  act(() => { closeFocusedTab(); });
  expect(tabs()).toEqual(['app.ts*']);
  expect(focused()).toBe(true);
  act(() => { closeFocusedTab(); });
  expect(tabs()).toEqual([]);
  expect(focused()).toBe(true);
  // The session is not the next one to close.
  expect(closeFocusedTab()).toBe(true);
  messageBox().focus();
  expect(closeFocusedTab()).toBe(false);
});

it('gives the focus to the text of a file with Vim keys, but not from the tree or for a session that comes on view', async () => {
  useUiStore.setState({ vimMode: true });
  renderPane();
  const inText = () => waitFor(() => expect(document.activeElement).toBe(fileContents()));
  /** Waits until everything that takes the focus after a change has done so. */
  const settled = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 60)); });
  screen.getByRole('button', { name: 'Open from s1' }).focus();
  await openFile('s1', 'src/app.ts');
  await inText();
  openLog('s1');
  act(() => { closeFocusedTab(); });
  expect(tabs()).toEqual(['app.ts*']);
  await inText();

  const tree = within(inPanel().getByRole('region', { name: 'Files' })).getByRole('textbox', { name: 'Search files' });
  act(() => tree.focus());
  await openFile('s1', 'src/other.ts');
  await settled();
  expect(tabs()).toEqual(['other.ts*']);
  expect(document.activeElement).toBe(tree);

  act(() => inPanel().getByRole('tab', { name: 'other.ts' }).focus());
  const { id } = fileOnView('s1')!;
  act(() => store.select('s1'));
  act(() => store.select('s1', id));
  await inText();

  showSession('p1', 's2');
  await openFile('s2', 'src/app.ts');
  await inText();
  showSession('p1', 's1');
  await settled();
  expect(fileContents().contains(document.activeElement)).toBe(false);
});

describe('shortcuts', () => {
  /** False when the app has taken the keys. */
  const chord = (code: string, keys: KeyboardEventInit = {}) =>
    fireEvent.keyDown(document.activeElement!, { ...(IS_MAC ? { metaKey: true } : { ctrlKey: true }), code, ...keys });
  const shift = { shiftKey: true };
  /** Each call starts one more terminal, in the tab of the first one when it splits that. */
  function startTerminals() {
    const terminals: Awaited<ReturnType<typeof api.folderTerminalList>> = [];
    vi.mocked(api.folderTerminalList).mockImplementation(async () => [...terminals]);
    vi.mocked(api.folderTerminalCreate).mockImplementation(async (_, split) => {
      const terminal = { address: `t${terminals.length + 1}`, state: 'live', ...(split && { labels: { 'herdsman.tab': split.tab } }) };
      terminals.push(terminal);
      return terminal;
    });
  }

  it('opens files, the diff and a terminal with the focus there, and goes through their tabs', async () => {
    startTerminals();
    useUiStore.setState({ rightOpen: false });
    renderPane();
    messageBox().focus();
    chord('KeyE', shift);
    expect(tabs()).toEqual(['Files*']);
    await waitFor(() => expect(document.activeElement).toBe(inPanel().getByRole('textbox', { name: 'Search files' })));
    chord('KeyG', shift);
    expect(tabs()).toEqual(['Files', 'Diff*']);
    messageBox().focus();
    chord('KeyT');
    await inPanel().findByText('Connected to t1');
    expect(tabs()).toEqual(['Files', 'Diff', 'Terminal 1*']);

    // Round the end, and in the panel only.
    await waitFor(() => expect(panel()!.contains(document.activeElement)).toBe(true));
    chord('BracketRight', shift);
    expect(tabs()).toEqual(['Files*', 'Diff', 'Terminal 1']);
    chord('BracketLeft', shift);
    chord('BracketLeft', shift);
    expect(tabs()).toEqual(['Files', 'Diff*', 'Terminal 1']);
    expect(useUiStore.getState().sessionByProject.p1).toBe('s1');
    messageBox().focus();
    chord('BracketRight', shift);
    expect(useUiStore.getState().sessionByProject.p1).toBe('s2');
  });

  it('offers what the panel can open while the focus is in there, and a letter chooses', async () => {
    startTerminals();
    renderPane();
    const menu = () => screen.queryByRole('menu');
    const focusPanel = () => act(() => panel()!.querySelector<HTMLElement>('[data-panel-tabs]')!.focus());
    // An empty panel lists it already.
    focusPanel();
    chord('KeyT');
    expect(menu()).toBeNull();
    expect(tabs()).toEqual([]);
    press(document.activeElement!, 't');
    const terminal = await inPanel().findByText('Connected to t1');
    expect(tabs()).toEqual(['Terminal 1*']);

    act(() => terminal.focus());
    chord('KeyT');
    expect(menu()).toBeTruthy();
    await waitFor(() => expect(menu()!.contains(document.activeElement)).toBe(true));
    chord('KeyT');
    expect(menu()).toBeTruthy();
    press(menu()!, 'Escape');
    expect(menu()).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(terminal));
    expect(api.folderTerminalCreate).toHaveBeenCalledOnce();

    chord('KeyT');
    press(menu()!, 'f');
    expect(menu()).toBeNull();
    expect(tabs()).toEqual(['Files*', 'Terminal 1']);
    await waitFor(() => expect(document.activeElement).toBe(inPanel().getByRole('textbox', { name: 'Search files' })));
    chord('KeyT');
    press(menu()!, 't');
    await inPanel().findByText('Connected to t2');
    expect(tabs()).toEqual(['Files', 'Terminal 1', 'Terminal 2*']);
  });

  it('splits the terminal with the focus, and leaves the keys alone elsewhere', async () => {
    startTerminals();
    renderPane();
    messageBox().focus();
    expect(chord('KeyD')).toBe(true);
    chord('KeyT');
    await inPanel().findByText('Connected to t1');
    act(() => { inPanel().getByText('Connected to t1').focus(); });
    expect(chord('KeyD')).toBe(false);
    await inPanel().findByText('Connected to t2');
    act(() => { inPanel().getByText('Connected to t2').focus(); });
    chord('KeyD', shift);
    await inPanel().findByText('Connected to t3');
    expect(vi.mocked(api.folderTerminalCreate).mock.calls.map(([, split]) => split))
      .toEqual([undefined, { tab: 't1', stacked: false }, { tab: 't1', stacked: true }]);
    expect(tabs()).toEqual(['Terminal 1, Terminal 2, Terminal 3*']);
  });

  it('maximizes the panel with the focus in it, and restores it', async () => {
    renderPane();
    openLog('s1');
    messageBox().focus();
    chord('Enter', shift);
    expect(useUiStore.getState().panelMaximized).toBe(true);
    await waitFor(() => expect(document.activeElement).toBe(panel()!.querySelector('[data-panel-tabs]')));
    chord('Enter', shift);
    expect(useUiStore.getState().panelMaximized).toBe(false);
    // A closed panel opens for it.
    act(() => useUiStore.getState().setRightOpen(false));
    chord('Enter', shift);
    expect(useUiStore.getState()).toMatchObject({ rightOpen: true, panelMaximized: true });
  });

  it('keeps the focus in the panel when the tree hides behind the file that it opens', async () => {
    renderPane();
    act(() => store.openFiles('s1'));
    const search = inPanel().getByRole('textbox', { name: 'Search files' });
    act(() => search.focus());
    await openFile('s1', 'src/app.ts');
    expect(document.activeElement).toBe(search);
    // A narrow panel shows no tree beside a file, and jsdom has no layout.
    search.checkVisibility = () => false;
    await openFile('s1', 'src/other.ts');
    expect(document.activeElement).toBe(panel()!.querySelector('[data-panel-tabs]'));
  });

  it('does nothing on another screen', () => {
    renderPane();
    act(() => useUiStore.getState().setScreen('dashboard'));
    for (const [code, keys] of [['KeyT', {}], ['KeyE', shift], ['KeyG', shift], ['Enter', shift]] as const) expect(chord(code, keys)).toBe(true);
    expect(api.folderTerminalCreate).not.toHaveBeenCalled();
    expect(usePanelStore.getState().panels).toEqual({});
    expect(useUiStore.getState().panelMaximized).toBe(false);
  });
});

it('keeps a temporary file with a double click, or with Enter on its tab', async () => {
  renderPane();
  await openFile('s1', 'a.ts');
  await openFile('s1', 'b.ts');
  expect(tabs()).toEqual(['b.ts*']);
  fireEvent.doubleClick(inPanel().getByRole('tab', { name: 'b.ts' }));
  await openFile('s1', 'c.ts');
  expect(tabs()).toEqual(['b.ts', 'c.ts*']);
  press(inPanel().getByRole('tab', { name: 'c.ts' }), 'Enter');
  await openFile('s1', 'd.ts');
  expect(tabs()).toEqual(['b.ts', 'c.ts', 'd.ts*']);
});

it('keeps the tabs of each session, with their edits, while another session or project is on view', async () => {
  renderPane();
  await openFile('s1', 'src/app.ts');
  edit('s1', 'unsaved');
  expect(tabs()).toEqual(['app.ts, unsaved*']);
  showSession('p1', 's2');
  expect(tabs()).toEqual([]);
  openLog('s2');

  showSession('p2', 's3');
  expect(tabs()).toEqual([]);
  expect(question()).toBeNull();
  showSession('p1', 's1');
  expect(text()).toBe('unsaved');
  // The message box of the session that comes on view takes the focus.
  expect(panel()!.contains(document.activeElement)).toBe(false);
  showSession('p1', 's2');
  expect(tabs()).toEqual(['Log*']);
});

it('asks about unsaved edits before their tab closes, and not before another one opens', async () => {
  renderPane();
  await openFile('s1', 'src/app.ts');
  edit('s1', 'unsaved');
  openLog('s1');
  expect(question()).toBeNull();
  const close = () => fireEvent.click(inPanel().getByRole('button', { name: 'Close app.ts' }));
  close();
  answer('Cancel');
  expect(question()).toBeNull();
  expect(tabs()).toEqual(['app.ts, unsaved', 'Log*']);

  vi.mocked(api.projectFileSave).mockRejectedValueOnce('The file changed on disk.');
  close();
  answer('Save');
  expect(await within(question()!).findByRole('alert')).toHaveProperty('textContent', 'The file changed on disk.');
  answer('Save');
  await waitFor(() => expect(tabs()).toEqual(['Log*']));
  expect(api.projectFileSave).toHaveBeenLastCalledWith(folder('s1'), 'src/app.ts', 'saved', 'unsaved');

  await openFile('s1', 'src/app.ts');
  edit('s1', 'unsaved again');
  close();
  answer('Discard');
  expect(tabs()).toEqual(['Log*']);
  expect(api.projectFileSave).toHaveBeenCalledTimes(2);
});

describe('the menu of a file tab', () => {
  const menuOf = (name: RegExp) => fireEvent.contextMenu(inPanel().getByRole('tab', { name }), { clientX: 20, clientY: 20 });
  const choose = (name: string) => fireEvent.click(screen.getByRole('menuitem', { name }));
  const items = () => screen.getAllByRole('menuitem').map((item) => item.textContent);

  it('copies the path in the folder of the session and in full, and opens the changes', async () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { clipboard: { writeText } }));
    vi.mocked(api.gitIndexStatus).mockResolvedValue({ conflicts: [], unstaged: [{ path: 'src/app.ts' }], staged: [] } as never);
    renderPane();
    await openFile('s1', 'src/app.ts');
    menuOf(/app\.ts/);
    choose('Copy path');
    expect(writeText).toHaveBeenLastCalledWith('/project/src/app.ts');
    menuOf(/app\.ts/);
    choose('Copy relative path');
    expect(writeText).toHaveBeenLastCalledWith('src/app.ts');
    vi.unstubAllGlobals();

    menuOf(/app\.ts/);
    choose('Open changes');
    await waitFor(() => expect(tabs()).toEqual(['app.ts', 'Diff*']));
  });

  it('offers for a file outside the folder only what it has', async () => {
    renderPane();
    await openFile('s1', '/notes/todo.md');
    menuOf(/todo\.md/);
    expect(items()).toEqual(['Copy path', ...(IS_MAC ? ['Reveal in Finder'] : []), 'Close', 'Close other files']);
    expect(screen.getByRole('menuitem', { name: 'Close other files' }).getAttribute('aria-disabled')).toBe('true');
    if (IS_MAC) {
      choose('Reveal in Finder');
      expect(api.absoluteFileReveal).toHaveBeenCalledWith('/notes/todo.md');
    }
  });

  it('closes the other files, asks about their edits and leaves what is no file', async () => {
    renderPane();
    openLog('s1');
    for (const path of ['a.ts', 'b.ts', 'c.ts']) {
      await openFile('s1', path);
      act(() => store.keep('s1', fileOnView('s1')!.id));
    }
    edit('s1', 'unsaved');
    menuOf(/^a\.ts/);
    choose('Close other files');
    await waitFor(() => expect(question(/c\.ts/)).toBeTruthy());
    answer('Cancel');
    expect(tabs()).toEqual(['Log', 'a.ts*', 'c.ts, unsaved']);

    menuOf(/^a\.ts/);
    choose('Close other files');
    await waitFor(() => expect(question(/c\.ts/)).toBeTruthy());
    answer('Discard');
    expect(tabs()).toEqual(['Log', 'a.ts*']);

    menuOf(/^a\.ts/);
    choose('Close');
    await waitFor(() => expect(tabs()).toEqual(['Log*']));
    expect(panel()!.contains(document.activeElement)).toBe(true);
  });
});

it('asks about the edits of every file before the session closes', async () => {
  const client = renderPane();
  for (const path of ['a.ts', 'b.ts']) {
    await openFile('s1', path);
    edit('s1', 'unsaved');
  }
  act(() => requestClose(client, SESSIONS[0]));
  answer('Cancel');
  expect(tabs()).toEqual(['a.ts, unsaved', 'b.ts, unsaved*']);
  expect(api.sessionClose).not.toHaveBeenCalled();

  act(() => requestClose(client, SESSIONS[0]));
  vi.mocked(api.sessionList).mockResolvedValue(SESSIONS.slice(1));
  expect(question(/a\.ts/)).toBeTruthy();
  answer('Discard');
  expect(question(/b\.ts/)).toBeTruthy();
  answer('Discard');
  expect(await screen.findByText('New session chat')).toBeTruthy();
  expect(api.sessionClose).toHaveBeenCalledExactlyOnceWith('s1', undefined);
  expect(api.projectFileSave).not.toHaveBeenCalled();
  expect(usePanelStore.getState().panels.s1).toBeUndefined();
});

it('lies over the session when maximized, until Esc that nothing else takes', async () => {
  renderPane();
  await openFile('s1', 'src/app.ts');
  const maximized = () => useUiStore.getState().panelMaximized;
  press(fileContents(), 'Escape');
  expect(tabs()).toEqual(['app.ts*']);
  fireEvent.click(inPanel().getByRole('button', { name: 'Maximize side panel' }));
  press(messageBox(), 'Escape');
  press(screen.getByTestId('terminal'), 'Escape');
  expect(maximized()).toBe(true);

  act(() => { openFindInView(fileContents()); });
  const search = () => panel()!.querySelector<HTMLInputElement>('.cm-search input[name="search"]');
  expect(document.activeElement).toBe(search());
  press(search()!, 'Escape');
  expect(search()).toBeNull();
  expect(maximized()).toBe(true);
  press(document.activeElement!, 'Escape');
  expect(maximized()).toBe(false);
  expect(tabs()).toEqual(['app.ts*']);

  // Vim has its own use for Esc, in normal mode too.
  act(() => { useUiStore.setState({ vimMode: true, panelMaximized: true }); });
  press(fileContents(), 'i');
  press(fileContents(), 'Escape');
  press(fileContents(), 'Escape');
  expect(maximized()).toBe(true);
  press(panel()!.querySelector('[data-panel-tabs]')!, 'Escape');
  expect(maximized()).toBe(false);

  // Nothing is left to read over the session.
  fireEvent.click(inPanel().getByRole('button', { name: 'Maximize side panel' }));
  fireEvent.click(inPanel().getByRole('button', { name: 'Close app.ts' }));
  expect(maximized()).toBe(false);
});

it('is maximized and restored with Cmd+Enter, which sends in the message box', async () => {
  renderPane();
  await openFile('s1', 'src/app.ts');
  const text = fileContents().textContent;
  const pressed = (element: Element) => {
    fireEvent.keyDown(element, { key: 'Enter', ctrlKey: true });
    return useUiStore.getState().panelMaximized;
  };
  expect([pressed(messageBox()), pressed(fileContents()), pressed(screen.getByTestId('terminal')), pressed(document.body)]).toEqual([false, true, false, true]);
  expect(fileContents().textContent).toBe(text);
});

it('lies over the session in a window without room for both, until another session is on view', async () => {
  window.innerWidth = 1100;
  renderPane();
  expect(panel()).toBeTruthy();
  await openFile('s1', 'src/app.ts');
  expect(useUiStore.getState().panelMaximized).toBe(true);
  showSession('p1', 's2');
  expect(useUiStore.getState().panelMaximized).toBe(false);
  showSession('p1', 's1');
  expect(useUiStore.getState().panelMaximized).toBe(false);
  expect(tabs()).toEqual(['app.ts*']);
});

it('shows a file by its path without a project', async () => {
  useUiStore.setState({ projectId: null });
  renderPane();
  expect(screen.getByRole('heading', { name: 'Open a project' })).toBeTruthy();
  expect(inPanel().getByText('Open a project to see its files and changes.')).toBeTruthy();
  expect(inPanel().queryByRole('button', { name: 'Open in the side panel' })).toBeNull();
  await act(() => store.openFile('', null, '/notes/todo.md'));
  expect(tabs()).toEqual(['todo.md*']);
  expect(api.absoluteFileRead).toHaveBeenCalledWith('/notes/todo.md');
  expect(inPanel().getByText('Read-only')).toBeTruthy();
  expect(inPanel().queryByRole('textbox', { name: 'Search files' })).toBeNull();
});

const fileContents = () => inPanel().getByLabelText('File contents');
