import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { CreateWorkspaceDialog } from '@/components/workspace/CreateWorkspaceDialog';
import { Composer, clearComposerDraft } from '@/components/composer/Composer';
import { api } from '@/lib/api';
import type { Session } from '@/lib/types';
import { TooltipProvider } from '@/components/ui/tooltip';
import { useUiStore } from '@/stores/useUiStore';

vi.mock('@/lib/api', () => ({
  api: {
    gitBranches: vi.fn(),
    gitRemoteBranches: vi.fn(),
    workspaceCreate: vi.fn(),
    workspaceModelCatalog: vi.fn(),
    settingsGet: vi.fn(),
    sessionSetModel: vi.fn(),
    sessionSetReasoningEffort: vi.fn(),
    sessionPromptQueue: vi.fn(),
    sessionListModels: vi.fn(),
    sessionListCommands: vi.fn(),
  },
  errMsg: (error: Error) => error.message,
  errCode: () => undefined,
}));

const branchInfo = {
  is_repo: true,
  current: 'develop',
  default_branch: 'main',
  branches: ['develop', 'feature/login', 'main'],
  checked_out: ['develop', 'main'],
};

const createdSession: Session = { id: 's1', workspace_id: 'ws1', engine: 'claude', model: null, permission_mode: 'ask',
  status: 'idle', hc_terminal: null, title: null, engine_session_id: null, last_seen_seq: 0,
  pinned_tab: false, created_at: 0, updated_at: 0, ended_at: null };

function openDialog(projectId = 'p1') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const onOpenChange = vi.fn();
  render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <CreateWorkspaceDialog project={{ id: projectId, name: 'Project', path: '/repo', sort: 0, created_at: 0, missing: false }} open onOpenChange={onOpenChange} />
      </TooltipProvider>
    </QueryClientProvider>,
  );
  return onOpenChange;
}

const createButton = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Create workspace' });
const prompt = () => screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'First prompt' });
const enterPrompt = () => fireEvent.change(prompt(), { target: { value: 'Continue login\nAdd a regression test' } });
const permissionMode = () => screen.getByRole('combobox', { name: 'Permission mode' });

async function choose(name: string, option: string) {
  const trigger = screen.getByRole<HTMLButtonElement>('combobox', { name });
  await waitFor(() => expect(trigger.disabled).toBe(false));
  fireEvent.keyDown(trigger, { key: 'ArrowDown' });
  fireEvent.click(await screen.findByRole('option', { name: option }));
}

async function attachNotes() {
  const attachment = new File(['notes'], 'notes.txt', { type: 'text/plain' });
  Object.defineProperty(attachment, 'arrayBuffer', { value: async () => new Uint8Array([110, 111, 116, 101, 115]).buffer });
  fireEvent.drop(prompt(), { dataTransfer: { files: [attachment], types: ['Files'] } });
  await screen.findByRole('button', { name: 'Remove notes.txt' });
}

async function enterBranch() {
  fireEvent.click(screen.getByRole('button', { name: 'Project folder' }));
  const input = await screen.findByRole('combobox', { name: 'Worktree branch' });
  fireEvent.focus(input);
  return input;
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
  for (const key of ['new-workspace:p1', 'new-workspace:p2', createdSession.id]) clearComposerDraft(key);
  vi.mocked(api.gitBranches).mockResolvedValue(branchInfo);
  vi.mocked(api.gitRemoteBranches).mockResolvedValue(['origin/release']);
  vi.mocked(api.workspaceModelCatalog).mockResolvedValue({
    current: null, default_model: 'baseline', models: [
      { value: 'advanced', display_name: 'Advanced', description: '', reasoning_efforts: [{ value: 'high' }] },
    ],
  });
  vi.mocked(api.settingsGet).mockResolvedValue(null);
  vi.mocked(api.sessionListModels).mockResolvedValue({ models: [], current: null });
  vi.mocked(api.sessionListCommands).mockResolvedValue({ commands: [] });
  vi.mocked(api.workspaceCreate).mockResolvedValue({
    workspace: { id: 'ws1', project_id: 'p1', name: 'Continue login', dir_kind: 'project',
      work_dir: '/repo', branch: null, base_branch: null, archived_at: null, worktree_removed: false, created_at: 0 },
    session: createdSession,
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
});

it('creates in the project folder and sends the first prompt after configuring the session', async () => {
  const onOpenChange = openDialog();
  expect(createButton().disabled).toBe(true);
  const footer = createButton().closest('[data-slot="input-group-addon"]');
  expect(footer?.classList.contains('flex')).toBe(true);
  expect(footer?.contains(screen.getByRole('button', { name: 'Attach files' }))).toBe(true);
  await choose('Agent', 'Codex');
  await choose('Model', 'Advanced');
  await choose('Reasoning effort', 'High');
  await choose('Permission mode', 'Auto');
  enterPrompt();
  await attachNotes();
  fireEvent.keyDown(prompt(), { key: 'Enter', shiftKey: true });
  expect(api.workspaceCreate).not.toHaveBeenCalled();
  fireEvent.keyDown(prompt(), { key: 'Enter' });
  await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  expect(api.workspaceCreate).toHaveBeenCalledWith({
    projectId: 'p1', dir: { kind: 'project' }, engine: 'codex', name: 'Continue login Add a regression test', nameFromPrompt: true,
    permissionMode: 'accept_edits',
  });
  expect(api.sessionSetModel).toHaveBeenCalledWith('s1', 'advanced');
  expect(api.sessionSetReasoningEffort).toHaveBeenCalledWith('s1', 'high', 'advanced', null);
  expect(api.sessionPromptQueue).toHaveBeenCalledWith('s1', expect.objectContaining({
    kind: 'enqueue', text: 'Continue login\nAdd a regression test',
    files: [{ name: 'notes.txt', data_b64: 'bm90ZXM=' }],
  }));
  expect(vi.mocked(api.sessionSetModel).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(api.sessionSetReasoningEffort).mock.invocationCallOrder[0]);
  expect(vi.mocked(api.sessionSetReasoningEffort).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(api.sessionPromptQueue).mock.invocationCallOrder[0]);
  expect(useUiStore.getState().sessionByWorkspace.ws1).toBe('s1');
});

it('uses a local branch and refreshes its availability on failure', async () => {
  vi.mocked(api.gitBranches).mockResolvedValueOnce(branchInfo).mockResolvedValue({
    ...branchInfo, checked_out: [...branchInfo.checked_out, 'feature/login'],
  });
  vi.mocked(api.workspaceCreate).mockRejectedValueOnce(new Error('Could not create worktree'));
  openDialog();
  enterPrompt();
  const input = await enterBranch();
  expect(screen.getByRole('option', { name: 'feature/login' })).toBeTruthy();
  expect(screen.queryByRole('option', { name: 'develop' })).toBeNull();
  fireEvent.change(input, { target: { value: 'develop' } });
  expect(createButton().disabled).toBe(true);
  fireEvent.change(input, { target: { value: 'login' } });
  fireEvent.keyDown(input, { key: 'ArrowDown' });
  expect(screen.getByRole('option', { name: 'feature/login', selected: true })).toBeTruthy();
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(screen.queryByRole('listbox')).toBeNull();
  fireEvent.click(createButton());
  expect(api.workspaceCreate).toHaveBeenCalledWith(expect.objectContaining({
    dir: { kind: 'existing_worktree', branch: 'feature/login' },
  }));
  await screen.findByText('Could not create worktree');
  await screen.findByText('This branch is already checked out.');
  expect(createButton().disabled).toBe(true);
  expect(prompt().value).toContain('Continue login');
});

it('creates a new worktree from the default base for a typed branch', async () => {
  openDialog();
  enterPrompt();
  fireEvent.change(await enterBranch(), { target: { value: 'feature/new' } });
  await screen.findByText('New branches start from main.');
  fireEvent.click(screen.getByRole('button', { name: 'Use branch' }));
  fireEvent.click(createButton());
  expect(api.workspaceCreate).toHaveBeenCalledWith(expect.objectContaining({
    dir: { kind: 'worktree', branch: 'feature/new' },
  }));
  expect(vi.mocked(api.workspaceCreate).mock.calls[0][0]).not.toHaveProperty('name');
  await waitFor(() => expect(api.sessionPromptQueue).toHaveBeenCalled());
});

it('does not turn a removed existing branch into a new branch on retry', async () => {
  vi.mocked(api.gitBranches).mockResolvedValueOnce(branchInfo).mockResolvedValue({
    ...branchInfo, branches: ['develop', 'main'],
  });
  vi.mocked(api.workspaceCreate).mockRejectedValueOnce(new Error('Branch was removed'));
  openDialog();
  enterPrompt();
  await enterBranch();
  fireEvent.click(screen.getByRole('option', { name: 'feature/login' }));
  fireEvent.click(createButton());
  await screen.findByText('This branch is no longer available.');
  expect(createButton().disabled).toBe(true);
});

it.each([
  ['origin/release', { kind: 'remote', name: 'origin/release' }],
  ['f'.repeat(40), { kind: 'commit', sha: 'f'.repeat(40) }],
])('creates a branch from %s', async (base, expectedRef) => {
  openDialog();
  enterPrompt();
  fireEvent.change(await enterBranch(), { target: { value: 'feature/new' } });
  fireEvent.change(screen.getByLabelText('Branch from'), { target: { value: base } });
  await screen.findByText(`New branches start from ${base}.`);
  fireEvent.click(screen.getByRole('button', { name: 'Use branch' }));
  fireEvent.click(createButton());
  await waitFor(() => expect(api.workspaceCreate).toHaveBeenCalledWith(expect.objectContaining({
    dir: { kind: 'worktree_from_ref', branch: 'feature/new', base_ref: expectedRef },
  })));
  await waitFor(() => expect(api.sessionPromptQueue).toHaveBeenCalled());
});

it('retries a failed first prompt in the same workspace with the same message ID', async () => {
  vi.mocked(api.sessionPromptQueue).mockRejectedValueOnce(new Error('Send failed'));
  const onOpenChange = openDialog();
  enterPrompt();
  fireEvent.click(createButton());
  await screen.findByRole('alert');
  fireEvent.click(createButton());
  await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  expect(api.workspaceCreate).toHaveBeenCalledTimes(1);
  expect(api.sessionPromptQueue).toHaveBeenCalledTimes(2);
  expect(vi.mocked(api.sessionPromptQueue).mock.calls[0]).toEqual(vi.mocked(api.sessionPromptQueue).mock.calls[1]);
});

it('keeps the draft prompt and attachments of each project when the dialog closes', async () => {
  const onOpenChange = openDialog();
  enterPrompt();
  await attachNotes();
  fireEvent.keyDown(prompt(), { key: 'Escape' });
  expect(onOpenChange).toHaveBeenCalledWith(false);
  cleanup();

  openDialog('p2');
  expect(prompt().value).toBe('');
  fireEvent.change(prompt(), { target: { value: 'Other project' } });
  cleanup();

  openDialog();
  expect(prompt().value).toBe('Continue login\nAdd a regression test');
  expect(screen.getByRole('button', { name: 'Remove notes.txt' })).toBeTruthy();
  cleanup();
  openDialog('p2');
  expect(prompt().value).toBe('Other project');
});

it('starts the next dialog of the project empty once the first prompt is queued', async () => {
  const onOpenChange = openDialog();
  enterPrompt();
  fireEvent.click(createButton());
  await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  cleanup();
  openDialog();
  expect(prompt().value).toBe('');
});

it('moves the draft to the created session when its first prompt was not queued', async () => {
  vi.mocked(api.sessionPromptQueue).mockRejectedValueOnce(new Error('Send failed'));
  const onOpenChange = openDialog();
  enterPrompt();
  await attachNotes();
  fireEvent.click(createButton());
  await screen.findByText('Workspace created. Could not start the first prompt: Send failed');
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  expect(onOpenChange).toHaveBeenCalledWith(false);
  cleanup();

  openDialog();
  expect(prompt().value).toBe('');
  cleanup();
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <TooltipProvider><Composer session={createdSession} status="idle" mode="ask" /></TooltipProvider>
    </QueryClientProvider>,
  );
  expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Message the agent' }).value).toBe('Continue login\nAdd a regression test');
  expect(screen.getByRole('button', { name: 'Remove notes.txt' })).toBeTruthy();
});

it.each([
  ['Claude', 'bypass', 'Default (Bypass)'],
  ['Claude', null, 'Default (Auto)'],
  ['Codex', null, 'Default (Ask)'],
  ['Codex', 'ask', 'Default (Read-only)'],
])('names the default permission mode of %s with %s saved', async (engine, saved, label) => {
  vi.mocked(api.settingsGet).mockImplementation(async (key) => key === `${engine.toLowerCase()}_permission_mode_preference` ? saved : null);
  openDialog();
  if (engine === 'Codex') await choose('Agent', 'Codex');
  await waitFor(() => expect(permissionMode().textContent).toBe(label));
});

it('shows plain default permissions while the saved mode loads and after it fails', async () => {
  let fail!: (error: Error) => void;
  vi.mocked(api.settingsGet).mockReturnValue(new Promise((_, reject) => { fail = reject; }));
  openDialog();
  await waitFor(() => expect(api.settingsGet).toHaveBeenCalledWith('claude_permission_mode_preference'));
  expect(permissionMode().textContent).toBe('Default permissions');
  await act(async () => {
    fail(new Error('Settings unavailable'));
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  expect(permissionMode().textContent).toBe('Default permissions');
});

it.each([
  ['Claude', ['Default (Auto)', 'Ask', 'Edit', 'Auto']],
  ['Codex', ['Default (Ask)', 'Read-only', 'Ask', 'Auto', 'Custom']],
])('lists the permission modes of %s in the session menu order, without Bypass', async (engine, options) => {
  openDialog();
  if (engine === 'Codex') await choose('Agent', 'Codex');
  await waitFor(() => expect(permissionMode().textContent).toBe(options[0]));
  fireEvent.keyDown(permissionMode(), { key: 'ArrowDown' });
  expect((await screen.findAllByRole('option')).map((option) => option.textContent)).toEqual(options);
});

it('offers the Echo test engine in development builds', async () => {
  openDialog();
  fireEvent.keyDown(screen.getByRole('combobox', { name: 'Agent' }), { key: 'ArrowDown' });
  expect((await screen.findAllByRole('option')).map((option) => option.textContent)).toEqual(['Claude', 'Codex', 'Echo']);
});

it('offers only Claude and Codex in release builds', async () => {
  vi.stubEnv('DEV', false);
  openDialog();
  fireEvent.keyDown(screen.getByRole('combobox', { name: 'Agent' }), { key: 'ArrowDown' });
  expect((await screen.findAllByRole('option')).map((option) => option.textContent)).toEqual(['Claude', 'Codex']);
});
