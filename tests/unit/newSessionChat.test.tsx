import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { CommandDialog } from '@/components/command/CommandDialog';
import { Composer, useDrafts } from '@/components/composer/Composer';
import { NewSessionChat } from '@/components/session/NewSessionChat';
import { TooltipProvider } from '@/components/ui/tooltip';
import { Toaster } from '@/components/ui/toast';
import { showNewSession } from '@/lib/actions';
import { api } from '@/lib/api';
import { IS_MAC } from '@/lib/platform';
import { qk } from '@/lib/queries';
import type { Session } from '@/lib/types';
import { useProviderStore } from '@/stores/useProviderStore';
import { newSessionChats, useUiStore } from '@/stores/useUiStore';
import { testProvider, testProviders, testSession } from './testSession';
import './messageBox';

vi.mock('@/lib/api', () => ({
  api: {
    gitBranches: vi.fn(),
    gitRemoteBranches: vi.fn(),
    worktreeList: vi.fn(),
    modelCatalog: vi.fn(),
    settingsGet: vi.fn(),
    sessionCreate: vi.fn(),
    sessionList: vi.fn(),
    sessionSetModel: vi.fn(),
    sessionSetReasoningEffort: vi.fn(),
    sessionSetFastMode: vi.fn(),
    sessionPromptQueue: vi.fn(),
    sessionCreateCancel: vi.fn(),
    projectSettingsGet: vi.fn(),
    sessionListModels: vi.fn(),
    sessionListCommands: vi.fn(),
    projectFilesSearch: vi.fn(),
  },
  errMsg: (error: Error) => error.message,
  errCode: (error: { code?: string }) => error.code,
}));

const branchInfo = {
  is_repo: true,
  current: 'develop',
  default_branch: 'main',
  default_base: 'origin/main',
  branches: ['develop', 'feature/import', 'feature/login', 'main'],
  checked_out: ['develop', 'feature/login'],
};
const worktrees = [{ path: '/worktrees/login', branch: 'feature/login' }, { path: '/worktrees/bisect', branch: null }];
const created = testSession({ id: 's1', project_id: 'p1', title: null });
const other = testSession({ id: 'other', project_id: 'p1' });
let client: QueryClient;

function openChat(projectId = 'p1', missing = false) {
  showNewSession(projectId);
  return renderChat(projectId, missing);
}

/** Renders the chat that is current in the project, as when the user comes back to it. */
function renderChat(projectId = 'p1', missing = false) {
  return render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <NewSessionChat project={{ id: projectId, name: 'Project', path: '/repo', sort: 0, created_at: 0, missing }} />
        <Toaster />
      </TooltipProvider>
    </QueryClientProvider>,
  );
}

const sendButton = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Send' });
const message = () => screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'First message' });
const writeMessage = () => fireEvent.change(message(), { target: { value: 'Continue login\nAdd a regression test' } });
const placeButton = () => screen.getByRole<HTMLButtonElement>('button', { name: /^Where to run:/ });
const options = () => within(screen.getByRole('listbox')).getAllByRole('option').map((option) => option.textContent);
const onView = () => useUiStore.getState().sessionByProject.p1;
const chats = () => newSessionChats(useUiStore.getState(), 'p1');
const place = () => vi.mocked(api.sessionCreate).mock.lastCall?.[0].place;

const picker = () => screen.getByRole<HTMLButtonElement>('button', { name: /^Model:/ });

/** Opens the model picker, picks in it and closes it again. */
async function pick(...names: string[]) {
  // The message box takes the focus in the next frame, which would close the popover.
  await waitFor(() => expect(document.activeElement).not.toBe(document.body));
  fireEvent.click(picker());
  for (const name of names) {
    const model = name === 'Advanced';
    fireEvent.click(await screen.findByRole(model ? 'option' : 'button', { name: model ? /Advanced/ : name }));
  }
  fireEvent.click(picker());
}

/** Opens the permission modes of the model picker. */
async function openModes() {
  await waitFor(() => expect(document.activeElement).not.toBe(document.body));
  fireEvent.click(picker());
  fireEvent.click(await screen.findByRole('button', { name: /^Permission mode: / }));
  return within(await screen.findByRole('group', { name: 'Permission mode' }));
}

const agent = () => within(picker()).getByRole('img', { hidden: true }).getAttribute('aria-label');

async function attachNotes() {
  const attachment = new File(['notes'], 'notes.txt', { type: 'text/plain' });
  Object.defineProperty(attachment, 'arrayBuffer', { value: async () => new Uint8Array([110, 111, 116, 101, 115]).buffer });
  fireEvent.drop(message(), { dataTransfer: { files: [attachment], types: ['Files'] } });
  await screen.findByRole('button', { name: 'Remove notes.txt' });
}

async function openPlaces() {
  // The message box takes the focus in the next frame, which would close the popover.
  await waitFor(() => expect(document.activeElement).not.toBe(document.body));
  fireEvent.click(placeButton());
  const input = await screen.findByRole('combobox', { name: 'Folder or branch' });
  await screen.findByRole('option', { name: /feature\/import/ });
  return input;
}

async function openBases() {
  fireEvent.click(await screen.findByRole('button', { name: /^Branch starts ?From/ }));
  return screen.findByRole('combobox', { name: 'Branch from' });
}

async function enterBranch(branch: string) {
  fireEvent.change(await openPlaces(), { target: { value: branch } });
}

async function send() {
  await waitFor(() => expect(sendButton().disabled).toBe(false));
  fireEvent.click(sendButton());
}

beforeAll(() => {
  HTMLElement.prototype.scrollIntoView ??= () => {};
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

beforeEach(() => {
  vi.resetAllMocks();
  // Without a layout the conversation shows no messages.
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(120);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(800);
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(qk.sessionList, [other]);
  useDrafts.setState(new Map(), true);
  useUiStore.setState({ projectId: null, sessionByProject: {}, newSessions: {}, newSessionChats: {}, lastProviders: {} });
  useProviderStore.setState(useProviderStore.getInitialState(), true);
  vi.mocked(api.gitBranches).mockResolvedValue(branchInfo);
  vi.mocked(api.gitRemoteBranches).mockResolvedValue(['origin/main', 'origin/release']);
  vi.mocked(api.worktreeList).mockResolvedValue(worktrees);
  vi.mocked(api.projectSettingsGet).mockResolvedValue({ new_worktree: false, branch_instructions: null, default_branch_instructions: 'Short names.', delete_on_close: false, delete_merged: false, delete_after_days: null });
  vi.mocked(api.modelCatalog).mockResolvedValue({
    current: null, default_model: 'baseline', models: [
      { value: 'advanced', display_name: 'Advanced', description: '', reasoning_efforts: [{ value: 'high' }], fast_tier: 'priority' },
    ],
  });
  vi.mocked(api.settingsGet).mockResolvedValue(null);
  vi.mocked(api.sessionListModels).mockResolvedValue({ models: [], current: null });
  vi.mocked(api.sessionListCommands).mockResolvedValue({ commands: [] });
  vi.mocked(api.sessionList).mockResolvedValue([other, created]);
  vi.mocked(api.sessionCreate).mockResolvedValue(created);
});

afterEach(() => {
  for (const button of screen.queryAllByRole('button', { name: /dismiss/i })) fireEvent.click(button);
  vi.unstubAllEnvs();
});

it('opens an empty chat with the focus in the message box and creates nothing', async () => {
  openChat();
  expect(screen.getByRole('heading', { name: 'What do you want to work on?' })).toBeTruthy();
  await waitFor(() => expect(document.activeElement).toBe(message()));
  expect(message().value).toBe('');
  expect(sendButton().disabled).toBe(true);
  expect(placeButton().textContent).toContain('Project folder');
  expect(api.sessionCreate).not.toHaveBeenCalled();
});

it('starts the session with its first message, after the choices are set', async () => {
  openChat();
  await pick('Codex', 'Advanced', 'High', 'Fast');
  fireEvent.click((await openModes()).getByRole('button', { name: 'Auto' }));
  writeMessage();
  await attachNotes();
  fireEvent.keyDown(message(), { key: 'Enter', shiftKey: true });
  expect(api.sessionCreate).not.toHaveBeenCalled();
  fireEvent.keyDown(message(), { key: 'Enter' });
  await waitFor(() => expect(onView()).toBe('s1'));
  expect(api.sessionCreate).toHaveBeenCalledExactlyOnceWith({
    projectId: 'p1', place: { kind: 'project' }, provider: 'codex', permissionMode: 'accept_edits', startId: expect.any(String),
  });
  expect(api.sessionSetModel).toHaveBeenCalledWith('s1', 'advanced');
  expect(api.sessionSetReasoningEffort).toHaveBeenCalledWith('s1', 'high', 'advanced', null);
  expect(api.sessionPromptQueue).toHaveBeenCalledExactlyOnceWith('s1', expect.objectContaining({
    kind: 'enqueue', text: 'Continue login\nAdd a regression test',
    files: [{ name: 'notes.txt', data_b64: 'bm90ZXM=' }],
  }));
  expect(api.sessionSetFastMode).toHaveBeenCalledWith('s1', true);
  const order = [api.sessionSetModel, api.sessionSetReasoningEffort, api.sessionSetFastMode, api.sessionPromptQueue].map((call) => vi.mocked(call).mock.invocationCallOrder[0]);
  expect(order).toEqual([...order].sort((a, b) => a - b));
  expect(client.getQueryData<Session[]>(qk.sessionList)?.map(({ id }) => id)).toEqual(['other', 's1']);
});

describe('an unsent session', () => {
  it('keeps the message, the attachments and the choices for each project', async () => {
    openChat();
    writeMessage();
    await attachNotes();
    await pick('Codex');
    fireEvent.click(await openPlaces().then(() => screen.getByRole('option', { name: /feature\/import/ })));
    cleanup();

    openChat('p2');
    expect(message().value).toBe('');
    expect(placeButton().textContent).toContain('Project folder');
    expect(agent()).toBe('Claude');
    fireEvent.change(message(), { target: { value: 'Other project' } });
    cleanup();

    renderChat();
    expect(message().value).toBe('Continue login\nAdd a regression test');
    expect(screen.getByRole('button', { name: 'Remove notes.txt' })).toBeTruthy();
    expect(placeButton().textContent).toContain('feature/import');
    expect(agent()).toBe('Codex');
    cleanup();
    renderChat('p2');
    expect(message().value).toBe('Other project');
  });

  it('stays as a draft when the user starts another session, unless it is empty', async () => {
    openChat();
    writeMessage();
    await pick('Codex');
    const draft = chats().current;
    cleanup();

    openChat();
    expect(message().value).toBe('');
    expect(agent()).toBe('Claude');
    expect(chats().chats).toEqual([chats().current, draft]);
    cleanup();
    openChat();
    expect(chats().chats).toEqual([chats().current, draft]);
    cleanup();

    act(() => { showNewSession('p1', draft); });
    renderChat();
    expect(chats().chats).toEqual([draft]);
    expect(message().value).toBe('Continue login\nAdd a regression test');
    expect(agent()).toBe('Codex');
  });

  it('stays with its message when the close shortcut is pressed', async () => {
    client.setQueryData(qk.projects, [{ id: 'p1', name: 'Project', path: '/repo' }]);
    openChat();
    render(<QueryClientProvider client={client}><CommandDialog /></QueryClientProvider>);
    writeMessage();
    expect(fireEvent.keyDown(message(), { code: 'KeyW', metaKey: IS_MAC, ctrlKey: !IS_MAC })).toBe(false);
    expect(onView()).toBeNull();
    expect(message().value).toBe('Continue login\nAdd a regression test');
  });

  it('is gone once the message was sent', async () => {
    openChat();
    const chat = chats().current;
    await pick('Codex');
    writeMessage();
    await send();
    await waitFor(() => expect(onView()).toBe('s1'));
    expect(chats().chats).not.toContain(chat);
    cleanup();
    openChat();
    expect(message().value).toBe('');
  });
});

describe('where to run', () => {
  it('offers the project folder, the worktrees and the other branches', async () => {
    openChat();
    const input = await openPlaces();
    expect(options()).toEqual(['Project folderdevelop', 'New worktreeNew branch', 'loginfeature/login', 'bisectWorktree', 'feature/import', 'main']);
    // A worktree is found by its branch and by its folder.
    for (const value of ['feature/log', 'login']) {
      fireEvent.change(input, { target: { value } });
      expect(options()).toEqual(['loginfeature/login']);
    }
    fireEvent.change(input, { target: { value: 'IMPORT' } });
    expect(options()).toEqual(['feature/import']);
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(screen.getByRole('option', { name: 'feature/import', selected: true })).toBeTruthy();
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(await screen.findByText('The agent works in a new worktree of this branch.')).toBeTruthy();
    writeMessage();
    await send();
    await waitFor(() => expect(place()).toEqual({ kind: 'branch', branch: 'feature/import' }));
  });

  it('starts a new branch from the default branch of the remote and says so', async () => {
    openChat();
    writeMessage();
    await enterBranch('feature/new');
    expect(await screen.findByText('The agent works in a new worktree. Its branch starts from origin/main.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Use branch' }));
    expect(screen.getByRole('status').textContent).toBe('The agent works in a new worktree. Its branch starts from origin/main.');
    await send();
    await waitFor(() => expect(place()).toEqual({ kind: 'new_branch', branch: 'feature/new' }));
  });

  it.each([
    ['origin/release', { kind: 'remote', name: 'origin/release' }],
    ['develop', { kind: 'local', name: 'develop' }],
    ['f'.repeat(40), { kind: 'commit', sha: 'f'.repeat(40) }],
  ])('starts a new branch from %s', async (base, base_ref) => {
    openChat();
    writeMessage();
    await enterBranch('feature/new');
    fireEvent.click(await screen.findByRole('button', { name: 'Use branch' }));
    fireEvent.change(await openBases(), { target: { value: base } });
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Branch from' }).getAttribute('aria-invalid')).not.toBe('true'));
    fireEvent.keyDown(screen.getByRole('combobox', { name: 'Branch from' }), { key: 'Enter' });
    expect(await screen.findByText(`The agent works in a new worktree. Its branch starts from ${base}.`)).toBeTruthy();
    await send();
    await waitFor(() => expect(place()).toEqual({ kind: 'new_branch_from_ref', branch: 'feature/new', base_ref }));
  });

  it('does not send while the start of the branch is unknown', async () => {
    openChat();
    writeMessage();
    await enterBranch('feature/new');
    fireEvent.click(await screen.findByRole('button', { name: 'Use branch' }));
    fireEvent.change(await openBases(), { target: { value: 'release' } });
    expect(await screen.findByText('Choose a branch or enter the full commit SHA.')).toBeTruthy();
    expect(sendButton().disabled).toBe(true);
    fireEvent.keyDown(message(), { key: 'Enter' });
    expect(api.sessionCreate).not.toHaveBeenCalled();
  });

  it('does not send a new branch when the project has no default branch', async () => {
    vi.mocked(api.gitBranches).mockResolvedValue({ ...branchInfo, default_branch: null, default_base: null });
    openChat();
    writeMessage();
    await enterBranch('feature/new');
    expect(await screen.findByText('No default branch is available.')).toBeTruthy();
    expect(sendButton().disabled).toBe(true);
  });

  it.each([
    ['typing its branch', () => enterBranch('feature/login'), '/worktrees/login'],
    ['picking its branch', () => openPlaces().then(() => { fireEvent.click(screen.getByRole('option', { name: /feature\/login/ })); }), '/worktrees/login'],
    ['picking its folder', () => openPlaces().then(() => { fireEvent.click(screen.getByRole('option', { name: /bisect/ })); }), '/worktrees/bisect'],
  ])('uses a worktree that exists after %s', async (_, pick, path) => {
    openChat();
    writeMessage();
    await pick();
    await waitFor(() => expect(placeButton().textContent).toBe(`Where to run: ${path.split('/').pop()}`));
    await send();
    await waitFor(() => expect(place()).toEqual({ kind: 'worktree', path }));
  });

  it('says that the project folder has the branch, and lets the user take the folder', async () => {
    openChat();
    writeMessage();
    await enterBranch('develop');
    expect(await screen.findByText('This branch is checked out in the project folder.')).toBeTruthy();
    expect(sendButton().disabled).toBe(true);
    fireEvent.click(screen.getByRole('option', { name: /Project folder/ }));
    await send();
    await waitFor(() => expect(place()).toEqual({ kind: 'project' }));
  });

  it('has the choice below the message box, where the start then says it', async () => {
    vi.mocked(api.sessionCreate).mockReturnValue(new Promise(() => {}));
    openChat();
    writeMessage();
    const below = () => message().closest('form')?.nextElementSibling;
    expect(below()?.contains(placeButton())).toBe(true);
    expect(within(message().closest('form')!).queryByRole('button', { name: /^Where to run/ })).toBeNull();
    await send();
    await waitFor(() => expect(below()?.textContent).toBe('Project folder'));
  });

  it('says that a worktree is gone', async () => {
    openChat();
    writeMessage();
    await openPlaces();
    fireEvent.click(screen.getByRole('option', { name: /bisect/ }));
    vi.mocked(api.worktreeList).mockResolvedValue([]);
    act(() => { void client.invalidateQueries({ queryKey: qk.allWorktrees }); });
    expect(await screen.findByText('This worktree no longer exists.')).toBeTruthy();
    expect(sendButton().disabled).toBe(true);
  });

  it('offers only the project folder without Git', async () => {
    vi.mocked(api.gitBranches).mockResolvedValue({ is_repo: false, current: null, default_branch: null, default_base: null, branches: [], checked_out: [] });
    vi.mocked(api.worktreeList).mockResolvedValue([]);
    openChat();
    writeMessage();
    await waitFor(() => expect(document.activeElement).toBe(message()));
    fireEvent.click(placeButton());
    expect(await screen.findByText('This project is not a Git repository. The agent works in the project folder.')).toBeTruthy();
    expect(screen.queryByRole('combobox', { name: 'Folder or branch' })).toBeNull();
    await send();
    await waitFor(() => expect(place()).toEqual({ kind: 'project' }));
  });

  it('says that the project folder is missing and does not send', async () => {
    vi.mocked(api.gitBranches).mockRejectedValue(new Error('No such folder'));
    openChat('p1', true);
    writeMessage();
    expect(screen.getByText('The project folder no longer exists.')).toBeTruthy();
    expect(placeButton().disabled).toBe(true);
    expect(sendButton().disabled).toBe(true);
    fireEvent.keyDown(message(), { key: 'Enter' });
    expect(api.sessionCreate).not.toHaveBeenCalled();
  });

  it('loads the branches again after a failure', async () => {
    vi.mocked(api.gitBranches).mockRejectedValueOnce(new Error('git failed'));
    openChat();
    await waitFor(() => expect(document.activeElement).toBe(message()));
    fireEvent.click(placeButton());
    expect((await screen.findByRole('alert')).textContent).toBe('Could not load branches.');
    expect(options()).toContain('Project folder');
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await screen.findByRole('option', { name: 'feature/import' });
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('a new worktree', () => {
  const pickNew = () => openPlaces().then(() => { fireEvent.click(screen.getByRole('option', { name: /New worktree/ })); });

  it('needs no branch name, which comes from the message', async () => {
    openChat();
    await pickNew();
    expect(placeButton().textContent).toContain('New worktree');
    expect(screen.getByRole('status').textContent)
      .toBe('The agent works in a new worktree. Its branch is named after your message and starts from origin/main.');
    fireEvent.change(message(), { target: { value: 'Sửa lỗi Đăng nhập: không báo\nsai mật khẩu nữa nhé' } });
    await send();
    await waitFor(() => expect(place()).toEqual({
      kind: 'named_branch', message: 'Sửa lỗi Đăng nhập: không báo\nsai mật khẩu nữa nhé', words: 'Sua loi dang nhap khong bao', base_ref: undefined,
    }));
  });

  it('starts from another branch that the user picks', async () => {
    openChat();
    writeMessage();
    await pickNew();
    const input = await openBases();
    await screen.findByRole('option', { name: /^origin\/release/ });
    expect(options()).toEqual(['origin/mainDefault', 'origin/releaseRemote', 'developLocal', 'feature/importLocal', 'feature/loginLocal', 'mainLocal']);
    fireEvent.change(input, { target: { value: 'mai' } });
    fireEvent.click(screen.getByRole('option', { name: /^main/ }));
    expect(screen.getByRole('button', { name: /^Branch starts ?From main$/ })).toBeTruthy();
    expect(screen.getByRole('status').textContent).toContain('starts from main.');
    await send();
    await waitFor(() => expect(place()).toMatchObject({ kind: 'named_branch', base_ref: { kind: 'local', name: 'main' } }));
  });

  it('is the default place when the project says so, until the user picks another one', async () => {
    vi.mocked(api.projectSettingsGet).mockResolvedValue({ new_worktree: true, branch_instructions: null, default_branch_instructions: '', delete_on_close: false, delete_merged: false, delete_after_days: null });
    openChat();
    writeMessage();
    await waitFor(() => expect(placeButton().textContent).toContain('New worktree'));
    const input = await openPlaces();
    fireEvent.change(input, { target: { value: 'fea' } });
    fireEvent.change(input, { target: { value: '' } });
    expect(placeButton().textContent).toContain('New worktree');
    fireEvent.click(screen.getByRole('option', { name: /Project folder/ }));
    await send();
    await waitFor(() => expect(place()).toEqual({ kind: 'project' }));
    await waitFor(() => expect(onView()).toBe('s1'));
    cleanup();
    openChat();
    await waitFor(() => expect(placeButton().textContent).toContain('New worktree'));
  });

  it('does not send before the settings of the project are known, and works without them', async () => {
    let fail!: (error: Error) => void;
    vi.mocked(api.projectSettingsGet).mockReturnValue(new Promise((_, reject) => { fail = reject; }));
    openChat();
    writeMessage();
    await waitFor(() => expect(api.projectSettingsGet).toHaveBeenCalled());
    expect(sendButton().disabled).toBe(true);
    await act(async () => { fail(new Error('locked')); });
    await send();
    await waitFor(() => expect(place()).toEqual({ kind: 'project' }));
  });

  it('lists what the start has to do, and keeps the message when the user cancels', async () => {
    let fail!: (error: object) => void;
    vi.mocked(api.sessionCreate).mockReturnValue(new Promise((_, reject) => { fail = reject; }));
    vi.mocked(api.sessionCreateCancel).mockResolvedValue(true);
    openChat();
    writeMessage();
    await pickNew();
    await send();
    const { startId } = vi.mocked(api.sessionCreate).mock.lastCall![0];
    const step = (step: string, state: 'running' | 'done' | 'warning', detail: string) => act(() => {
      const ui = useUiStore.getState();
      ui.setNewSession(startId!, { steps: { ...ui.newSessions[startId!]!.steps, [step]: { state, detail } } });
    });
    const steps = () => within(screen.getByRole('status', { name: 'Starting the thread' })).getAllByRole('listitem').map((item) => item.textContent);
    expect(steps()).toEqual(['Name the branch', 'Fetch origin/main', 'Create the worktree', 'Start the agent']);
    // The message is in the conversation already, and no longer in the box.
    expect(screen.getByText(/Add a regression test/)).toBeTruthy();
    expect(message().value).toBe('');
    step('name', 'running', '');
    step('fetch', 'warning', 'Could not fetch origin/main.');
    expect(steps()).toEqual(['Naming the branch…', 'Could not fetch origin/main.', 'Create the worktree', 'Start the agent']);
    step('name', 'done', 'fix/login');
    step('worktree', 'running', 'fix/login');
    expect(steps()).toEqual(['Named the branch fix/login', 'Could not fetch origin/main.', 'Creating the worktree…', 'Start the agent']);
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    expect(api.sessionCreateCancel).toHaveBeenCalledWith(startId);
    await act(async () => { fail({ code: 'cancelled', message: 'The start was cancelled.' }); });
    expect(message().value).toBe('Continue login\nAdd a regression test');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(placeButton().textContent).toContain('New worktree');

    // Nothing of the last start is left, and an agent that starts cannot be cancelled.
    await send();
    expect(steps()).toEqual(['Name the branch', 'Fetch origin/main', 'Create the worktree', 'Start the agent']);
    step('worktree', 'done', 'fix/login');
    step('agent', 'running', '');
    expect(steps().slice(2)).toEqual(['Created the worktree', 'Starting the agent…']);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Stop' }).disabled).toBe(true);
  });
});

describe('the start', () => {
  it('locks the chat, runs once, and leaves another session on view', async () => {
    let finish!: (session: Session) => void;
    vi.mocked(api.sessionCreate).mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    openChat();
    writeMessage();
    await send();
    expect(await screen.findByText('Starting the thread…')).toBeTruthy();
    expect(message().readOnly).toBe(true);
    expect(message().value).toBe('');
    expect(screen.getByText(/Add a regression test/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Where to run/ })).toBeNull();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Stop' }).disabled).toBe(true);
    // Still locked when the user comes back to the chat, and then goes to another session.
    cleanup();
    renderChat();
    expect(message().readOnly).toBe(true);
    cleanup();
    act(() => { useUiStore.getState().showSession('p1', 'other'); });
    await act(async () => { finish(created); });
    await waitFor(() => expect(api.sessionPromptQueue).toHaveBeenCalled());
    expect(api.sessionCreate).toHaveBeenCalledTimes(1);
    expect(onView()).toBe('other');
    expect(client.getQueryData<Session[]>(qk.sessionList)?.map(({ id }) => id)).toContain('s1');
    openChat();
    await waitFor(() => expect(message().disabled).toBe(false));
    expect(message().value).toBe('');
  });

  it('does not change the selected project', async () => {
    let finish!: (session: Session) => void;
    vi.mocked(api.sessionCreate).mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    openChat();
    writeMessage();
    await send();
    act(() => { useUiStore.getState().selectProject('p2'); });
    await act(async () => { finish(created); });
    await waitFor(() => expect(onView()).toBe('s1'));
    expect(useUiStore.getState().projectId).toBe('p2');
  });

  it('keeps the message and the choices when it fails, and then uses the branch that was created', async () => {
    vi.mocked(api.sessionCreate).mockRejectedValueOnce(new Error('The agent could not start'));
    openChat();
    writeMessage();
    await attachNotes();
    await pick('Codex');
    await enterBranch('feature/new');
    fireEvent.click(await screen.findByRole('button', { name: 'Use branch' }));
    vi.mocked(api.gitBranches).mockResolvedValue({ ...branchInfo, branches: [...branchInfo.branches, 'feature/new'] });
    await send();
    expect((await screen.findByRole('alert')).textContent).toBe('The agent could not start');
    expect(message().value).toBe('Continue login\nAdd a regression test');
    expect(screen.getByRole('button', { name: 'Remove notes.txt' })).toBeTruthy();
    expect(agent()).toBe('Codex');
    expect(onView()).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(message()));
    fireEvent.keyDown(message(), { key: 'Enter' });
    await waitFor(() => expect(onView()).toBe('s1'));
    expect(vi.mocked(api.sessionCreate).mock.calls.map(([{ place }]) => place)).toEqual([
      { kind: 'new_branch', branch: 'feature/new' }, { kind: 'branch', branch: 'feature/new' },
    ]);
  });

  it('does not create a branch again that the user picked and that is gone', async () => {
    vi.mocked(api.sessionCreate).mockRejectedValueOnce(new Error('Branch was removed'));
    openChat();
    writeMessage();
    await openPlaces();
    fireEvent.click(screen.getByRole('option', { name: 'feature/import' }));
    vi.mocked(api.gitBranches).mockResolvedValue({ ...branchInfo, branches: ['develop', 'main'] });
    await send();
    expect(await screen.findByText('This branch is no longer available.')).toBeTruthy();
    expect(sendButton().disabled).toBe(true);
  });

  it('moves a message that was not taken to the session, which sends it under the same ID', async () => {
    vi.mocked(api.sessionPromptQueue).mockRejectedValueOnce(new Error('Send failed'));
    openChat();
    writeMessage();
    await attachNotes();
    await send();
    expect(await screen.findByText('The thread has started, but its first message was not sent. Send failed')).toBeTruthy();
    expect(onView()).toBe('s1');
    expect(message().value).toBe('');
    cleanup();

    render(
      <QueryClientProvider client={client}>
        <TooltipProvider><Composer session={created} status="idle" mode="ask" /></TooltipProvider>
      </QueryClientProvider>,
    );
    const box = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Message the agent' });
    expect(box.value).toBe('Continue login\nAdd a regression test');
    expect(screen.getByRole('button', { name: 'Remove notes.txt' })).toBeTruthy();
    fireEvent.keyDown(box, { key: 'Enter' });
    await waitFor(() => expect(api.sessionPromptQueue).toHaveBeenCalledTimes(2));
    expect(vi.mocked(api.sessionPromptQueue).mock.calls[1]).toEqual(vi.mocked(api.sessionPromptQueue).mock.calls[0]);
    expect(api.sessionCreate).toHaveBeenCalledTimes(1);
  });

  it('does not send the message when a choice was not taken', async () => {
    vi.mocked(api.sessionSetModel).mockRejectedValueOnce(new Error('Unknown model'));
    openChat();
    await pick('Advanced');
    writeMessage();
    await send();
    expect(await screen.findByText('The thread has started, but its first message was not sent. Unknown model')).toBeTruthy();
    expect(api.sessionPromptQueue).not.toHaveBeenCalled();
    expect(onView()).toBe('s1');
  });
});

describe('the provider', () => {
  const setProviders = (...values: Parameters<typeof testProviders>) => act(() => useProviderStore.setState({ providers: testProviders(...values) }));
  const sentTo = () => vi.mocked(api.sessionCreate).mock.lastCall?.[0].provider;

  it('is the first one that is on, and has choices of its own', async () => {
    setProviders([testProvider()], { enabled: false });
    vi.mocked(api.settingsGet).mockImplementation(async (key) => key === 'personal_permission_mode_preference' ? 'accept_edits' : null);
    openChat();
    expect(agent()).toBe('Personal');
    expect(api.modelCatalog).toHaveBeenCalledExactlyOnceWith('p1', 'personal');
    await waitFor(() => expect(picker().getAttribute('aria-label')).toBe('Model: baseline, Permissions: Edit, Provider: Personal'));
    writeMessage();
    await send();
    await waitFor(() => expect(sentTo()).toBe('personal'));
  });

  it('is the one with which the user last started a session in the project, while that is on', async () => {
    openChat();
    await pick('Codex');
    writeMessage();
    await send();
    await waitFor(() => expect(onView()).toBe('s1'));
    expect(JSON.parse(localStorage.getItem('herdsman-ui')!).state.lastProviders).toEqual({ p1: 'codex' });
    cleanup();
    openChat('p2');
    expect(agent()).toBe('Claude');
    cleanup();
    openChat();
    expect(agent()).toBe('Codex');
    setProviders([], {}, { enabled: false });
    expect(agent()).toBe('Claude');
  });

  it('stays the one that the user saw when it is turned off, and then nothing is sent until they pick another one', async () => {
    openChat();
    await pick('Advanced');
    writeMessage();
    cleanup();
    setProviders([testProvider()], { enabled: false });
    renderChat();
    expect(agent()).toBe('Claude');
    expect(screen.getByRole('status').textContent).toBe('Claude is turned off. Pick another provider.');
    expect(sendButton().disabled).toBe(true);
    fireEvent.keyDown(message(), { key: 'Enter' });
    expect(api.sessionCreate).not.toHaveBeenCalled();

    vi.mocked(api.modelCatalog).mockClear();
    fireEvent.click(picker());
    // Nothing can be picked from it, so it is not asked for its models again.
    expect(screen.getAllByRole('option').map((option) => option.getAttribute('aria-disabled'))).toEqual(['true']);
    expect(api.modelCatalog).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole('button', { name: 'Personal' }));
    fireEvent.click(picker());
    await send();
    await waitFor(() => expect(sentTo()).toBe('personal'));
    // The model was one of Claude.
    expect(api.sessionSetModel).not.toHaveBeenCalled();
    expect(vi.mocked(api.sessionPromptQueue).mock.lastCall?.[1]).toMatchObject({ text: 'Continue login\nAdd a regression test' });
  });

  it('is settled by the first message, or by a choice', async () => {
    openChat();
    writeMessage();
    cleanup();
    openChat();
    await pick('Advanced');
    cleanup();
    setProviders([], { enabled: false });
    renderChat();
    expect(agent()).toBe('Claude');
    cleanup();
    act(() => { showNewSession('p1', chats().chats.find((chat) => useDrafts.getState().has(chat))); });
    renderChat();
    expect(message().value).toBe('Continue login\nAdd a regression test');
    expect(agent()).toBe('Claude');
    cleanup();
    // An empty chat goes to the first one that is on.
    openChat();
    expect(agent()).toBe('Codex');
  });

  it('says that a provider was removed', () => {
    setProviders();
    openChat();
    act(() => useUiStore.getState().setNewSession(chats().current, { provider: 'personal' }));
    setProviders([testProvider({ removed: true })]);
    expect(screen.getByRole('status').textContent).toBe('Personal was removed. Pick another provider.');
  });

  it('asks to turn one on when none is, and keeps the message for it', async () => {
    setProviders([], { enabled: false }, { enabled: false });
    openChat();
    writeMessage();
    expect(screen.getByRole('status').textContent).toBe('Turn on a provider under Settings → Providers.');
    expect(sendButton().disabled).toBe(true);
    expect(api.modelCatalog).not.toHaveBeenCalled();
    setProviders([], { enabled: false });
    expect(screen.queryByRole('status')).toBeNull();
    expect(message().value).toBe('Continue login\nAdd a regression test');
    await send();
    await waitFor(() => expect(sentTo()).toBe('codex'));
  });

  it('offers its models as the user set them, and starts with one that they added', async () => {
    const models = { hidden: ['advanced', 'basic'], favorites: ['saved'], order: [], custom: ['glm-5'] };
    setProviders([], { models });
    const option = (value: string) => ({ value, display_name: value, description: '' });
    vi.mocked(api.modelCatalog).mockResolvedValue({ current: 'saved', default_model: 'basic', models: ['basic', 'advanced', 'saved'].map(option) });
    openChat();
    const listed = async () => {
      // The message box takes the focus in the next frame, which would close the popover.
      await waitFor(() => expect(document.activeElement).not.toBe(document.body));
      fireEvent.click(picker());
      return (await screen.findAllByRole('option')).map(({ textContent }) => textContent);
    };
    // The default of the CLI stays, and the model that a new session takes too.
    expect(await listed()).toEqual(['saved', 'basicDefault', 'glm-5']);
    fireEvent.click(screen.getByRole('option', { name: /glm-5/ }));
    expect(screen.getByText('This model has no adjustable reasoning levels.')).toBeTruthy();
    fireEvent.click(picker());
    writeMessage();
    await send();
    await waitFor(() => expect(api.sessionSetModel).toHaveBeenCalledWith('s1', 'glm-5'));
  });

  it('keeps the message when nobody is signed in to it', async () => {
    vi.mocked(api.sessionCreate).mockRejectedValue(Object.assign(new Error('Nobody is signed in to Personal. Sign in under Settings → Providers.'), { code: 'provider_signed_out' }));
    setProviders([testProvider()], { enabled: false });
    openChat();
    writeMessage();
    await send();
    expect((await screen.findByRole('alert')).textContent).toBe('Nobody is signed in to Personal. Sign in under Settings → Providers.');
    expect(message().value).toBe('Continue login\nAdd a regression test');
    expect(onView()).toBeNull();
  });
});

describe('the message box', () => {
  const COMMANDS = [
    { name: 'compact', description: 'Compact context', argument_hint: '', builtin: true },
    { name: 'clear', description: 'Clear', argument_hint: '', builtin: true },
    { name: 'review', description: 'Review changes', argument_hint: '', builtin: true },
    { name: 'herdsman-project:delivery', description: 'Open a delivery session', argument_hint: '[link]', builtin: false, plugin: 'herdsman-project' },
  ];
  const catalog = (commands = COMMANDS) => ({ current: null, default_model: 'baseline', models: [], commands });
  const type = (value: string) => fireEvent.change(message(), { target: { value, selectionStart: value.length } });
  const commandsButton = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Slash commands' });
  const listed = async () => within(await screen.findByRole('listbox', { name: 'Slash commands' })).getAllByRole('option').map(({ title }) => title.split('\n')[0]);

  it('offers the commands of the agent that need no conversation, and starts the session with the one that was picked', async () => {
    vi.mocked(api.modelCatalog).mockResolvedValue(catalog());
    openChat();
    type('/');
    expect((await screen.findByRole('status')).textContent).toBe('Loading commands…');
    expect(await listed()).toEqual(['/herdsman-project:delivery', 'Review changes']);
    expect(screen.queryByRole('status')).toBeNull();
    type('/deliv');
    fireEvent.keyDown(message(), { key: 'Enter' });
    expect(message().value).toBe('/herdsman-project:delivery ');
    expect(api.sessionCreate).not.toHaveBeenCalled();
    type('/herdsman-project:delivery the login');
    await send();
    await waitFor(() => expect(vi.mocked(api.sessionPromptQueue).mock.lastCall?.[1]).toMatchObject({ text: '/herdsman-project:delivery the login' }));
    expect(api.sessionListCommands).not.toHaveBeenCalled();
  });

  it('puts a command from the button before the draft, and has none to offer where the agent has none', async () => {
    vi.mocked(api.modelCatalog).mockImplementation(async (_, provider) => catalog(provider === 'codex' ? [] : COMMANDS));
    openChat();
    type('fix the login');
    fireEvent.click(commandsButton());
    fireEvent.click(await screen.findByRole('option', { name: /\/review/ }));
    expect(message().value).toBe('/review fix the login');
    await pick('Codex');
    await waitFor(() => expect(commandsButton().disabled).toBe(true));
  });

  it('completes a skill of Codex after $', async () => {
    vi.mocked(api.modelCatalog).mockResolvedValue(catalog([{ name: 'shadcn', description: 'Components', argument_hint: '', builtin: false }]));
    openChat();
    await pick('Codex');
    type('$sh');
    expect(await listed()).toEqual(['Components']);
    fireEvent.keyDown(message(), { key: 'Tab' });
    expect(message().value).toBe('$shadcn ');
  });

  it('asks for the commands again only once they are stale', async () => {
    vi.mocked(api.modelCatalog).mockResolvedValue(catalog());
    openChat();
    const openMenu = async () => { type('/'); await listed(); type(''); };
    await openMenu();
    await openMenu();
    expect(api.modelCatalog).toHaveBeenCalledTimes(1);
    act(() => { void client.invalidateQueries({ queryKey: ['model-catalog', 'p1'], refetchType: 'none' }); });
    await openMenu();
    expect(api.modelCatalog).toHaveBeenCalledTimes(2);
  });

  it.each(['/compact', '/clear', '/fork', '/side Why?'])('starts no session with %s, which needs a conversation', async (command) => {
    openChat();
    type(command);
    await send();
    expect(await screen.findByText('This command needs a conversation. Send a message first.')).toBeTruthy();
    expect(message().value).toBe(command);
    expect(api.sessionCreate).not.toHaveBeenCalled();
  });

  it('finds files where the agent will work: in the project folder, or in the worktree that was picked', async () => {
    vi.mocked(api.projectFilesSearch).mockResolvedValue([{ name: 'main.ts', path: 'src/main.ts', directory: false, ignored: false }]);
    const search = () => vi.mocked(api.projectFilesSearch).mock.lastCall;
    openChat();
    type('look at @mai');
    await waitFor(() => expect(search()).toEqual([{ projectId: 'p1', path: '/repo', worktree: undefined }, 'mai', true]));
    await openPlaces();
    fireEvent.click(screen.getByRole('option', { name: /feature\/login/ }));
    await waitFor(() => expect(search()).toEqual([{ projectId: 'p1', path: '/worktrees/login', worktree: '/worktrees/login' }, 'mai', true]));
    fireEvent.click(await screen.findByRole('option', { name: /main\.ts/ }));
    expect(message().value).toBe('look at @src/main.ts ');
  });

  it('has the larger editor, and no menu over a message that is on its way', async () => {
    vi.mocked(api.modelCatalog).mockResolvedValue(catalog());
    vi.mocked(api.sessionCreate).mockReturnValue(new Promise(() => {}));
    openChat();
    fireEvent.click(screen.getByRole('button', { name: 'Expand editor' }));
    expect(screen.getByRole('separator', { name: 'Resize editor' })).toBeTruthy();
    fireEvent.keyDown(message(), { key: 'Escape' });
    expect(screen.getByRole('button', { name: 'Expand editor' })).toBeTruthy();
    type('/review');
    await listed();
    await send();
    await waitFor(() => expect(message().readOnly).toBe(true));
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(commandsButton().disabled).toBe(true);
  });
});

describe('the controls', () => {
  const permissions = () => /Permissions: (.+)$/.exec(picker().getAttribute('aria-label')!)?.[1];
  const names = (modes: Awaited<ReturnType<typeof openModes>>, filter = {}) =>
    modes.getAllByRole('button', filter).map((button) => button.getAttribute('aria-label'));

  it.each([
    ['Claude', 'bypass', 'Bypass'],
    ['Claude', null, 'Auto'],
    ['Codex', null, 'Ask'],
    ['Codex', 'ask', 'Read-only'],
  ])('names the default permission mode of %s with %s saved', async (engine, saved, label) => {
    vi.mocked(api.settingsGet).mockImplementation(async (key) => key === `${engine.toLowerCase()}_permission_mode_preference` ? saved : null);
    openChat();
    if (engine === 'Codex') await pick('Codex');
    await waitFor(() => expect(permissions()).toBe(label));
    expect(names(await openModes(), { pressed: true })).toEqual([label]);
    expect(within(screen.getByRole('dialog', { name: 'Permission mode' })).getByText('Default')).toBeTruthy();
  });

  it('shows plain default permissions while the saved mode loads and after it fails', async () => {
    let fail!: (error: Error) => void;
    vi.mocked(api.settingsGet).mockReturnValue(new Promise((_, reject) => { fail = reject; }));
    openChat();
    await waitFor(() => expect(api.settingsGet).toHaveBeenCalledWith('claude_permission_mode_preference'));
    await openModes();
    const control = () => screen.getByRole('button', { name: /^Permission mode: / }).textContent;
    expect([control(), permissions()]).toEqual(['Default permissions', undefined]);
    await act(async () => {
      fail(new Error('Settings unavailable'));
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect([control(), permissions()]).toEqual(['Default permissions', undefined]);
  });

  it.each([
    ['Claude', ['Ask', 'Edit', 'Auto']],
    ['Codex', ['Read-only', 'Ask', 'Auto', 'Custom']],
  ])('lists the permission modes of %s in the order of a session, without Bypass', async (engine, modes) => {
    openChat();
    if (engine === 'Codex') await pick('Codex');
    expect(names(await openModes())).toEqual(modes);
  });

  it('can go back to Bypass only where it is the default, and then leaves it unset', async () => {
    vi.mocked(api.settingsGet).mockResolvedValue('bypass');
    openChat();
    await waitFor(() => expect(permissions()).toBe('Bypass'));
    const modes = await openModes();
    fireEvent.click(modes.getByRole('button', { name: 'Ask' }));
    await waitFor(() => expect(permissions()).toBe('Ask'));
    fireEvent.click(modes.getByRole('button', { name: 'Bypass' }));
    await waitFor(() => expect(permissions()).toBe('Bypass'));
    writeMessage();
    await send();
    await waitFor(() => expect(api.sessionCreate).toHaveBeenCalledOnce());
    expect(vi.mocked(api.sessionCreate).mock.lastCall?.[0].permissionMode).toBeUndefined();
  });

  it('names the saved effort that the session starts with, unless another model is picked', async () => {
    vi.mocked(api.settingsGet).mockImplementation(async (key) => key === 'claude_reasoning_effort_preference' ? 'high' : null);
    vi.mocked(api.modelCatalog).mockResolvedValue({
      current: null, default_model: 'baseline', models: ['baseline', 'advanced'].map((value) => (
        { value, display_name: value[0].toUpperCase() + value.slice(1), description: '', reasoning_efforts: [{ value: 'high' }] })),
    });
    openChat();
    await waitFor(() => expect(picker().getAttribute('aria-label')).toBe('Model: Baseline, High effort, Permissions: Auto'));
    await pick('Advanced');
    expect(picker().getAttribute('aria-label')).toBe('Model: Advanced, Permissions: Auto');
    writeMessage();
    await send();
    await waitFor(() => expect(onView()).toBe('s1'));
    expect(api.sessionSetReasoningEffort).not.toHaveBeenCalled();
  });

  it.each([
    ['those of the project', { 'claude_model_preference:p1': 'advanced', 'claude_reasoning_effort_preference:p1': 'high' }, 'Advanced, High effort'],
    ['the last ones of all where the project has none', {}, 'Basic, Low effort'],
    ['the default of the agent when the project keeps that', { 'claude_model_preference:p1': '', 'claude_reasoning_effort_preference:p1': '' }, 'Baseline'],
  ])('names the model and the effort that the session starts with: %s', async (_, kept, label) => {
    const saved: Record<string, string> = { claude_model_preference: 'basic', claude_reasoning_effort_preference: 'low', ...kept };
    vi.mocked(api.settingsGet).mockImplementation(async (key) => saved[key] ?? null);
    vi.mocked(api.modelCatalog).mockResolvedValue({
      // The list is from before the last choice.
      current: 'older', default_model: 'baseline', models: ['baseline', 'basic', 'advanced', 'older'].map((value) => (
        { value, display_name: value[0].toUpperCase() + value.slice(1), description: '', reasoning_efforts: [{ value: 'low' }, { value: 'high' }] })),
    });
    openChat();
    await waitFor(() => expect(picker().getAttribute('aria-label')).toBe(`Model: ${label}, Permissions: Auto`));
  });

  it('names the choices of the last session from the first frame', async () => {
    const saved: Record<string, string> = {};
    vi.mocked(api.settingsGet).mockImplementation(async (key) => saved[key] ?? null);
    vi.mocked(api.sessionSetModel).mockImplementation(async (_, model) => { saved['claude_model_preference:p1'] = model; });
    vi.mocked(api.sessionSetReasoningEffort).mockImplementation(async (_, effort) => { saved['claude_reasoning_effort_preference:p1'] = effort!; });
    openChat();
    await pick('Advanced', 'High');
    writeMessage();
    await send();
    // The session takes the place of the chat.
    cleanup();
    await waitFor(() => expect(onView()).toBe('s1'));
    await waitFor(() => expect(client.isFetching()).toBe(0));
    openChat();
    expect(picker().getAttribute('aria-label')).toBe('Model: Advanced, High effort, Permissions: Auto');
  });

  it('can start with the default model when the models do not load', async () => {
    vi.mocked(api.modelCatalog).mockRejectedValue(new Error('No agent'));
    openChat();
    expect(await screen.findByText('Could not load models. You can use the agent default.')).toBeTruthy();
    writeMessage();
    await send();
    await waitFor(() => expect(onView()).toBe('s1'));
    expect(api.sessionSetModel).not.toHaveBeenCalled();
  });

  it.each([[true, ['Claude', 'Codex', 'Echo']], [false, ['Claude', 'Codex']]])('offers the test engine only in development builds (%s)', async (dev, engines) => {
    vi.stubEnv('DEV', dev);
    openChat();
    await waitFor(() => expect(document.activeElement).not.toBe(document.body));
    fireEvent.click(picker());
    const agents = await screen.findByRole('group', { name: 'Agent' });
    expect(within(agents).getAllByRole('button').map((button) => button.getAttribute('aria-label'))).toEqual(engines);
  });
});
