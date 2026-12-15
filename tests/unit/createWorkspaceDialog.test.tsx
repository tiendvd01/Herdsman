import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { CreateWorkspaceDialog } from '@/components/workspace/CreateWorkspaceDialog';
import { api } from '@/lib/api';
import { TooltipProvider } from '@/components/ui/tooltip';
import { useUiStore } from '@/stores/useUiStore';

vi.mock('@/lib/api', () => ({
  api: {
    gitBranches: vi.fn(),
    gitRemoteBranches: vi.fn(),
    workspaceCreate: vi.fn(),
    workspaceModelCatalog: vi.fn(),
    sessionSetModel: vi.fn(),
    sessionSetReasoningEffort: vi.fn(),
    sessionPromptQueue: vi.fn(),
  },
  errMsg: (error: Error) => error.message,
}));

const branchInfo = {
  is_repo: true,
  current: 'develop',
  default_branch: 'main',
  branches: ['develop', 'feature/login', 'main'],
  checked_out: ['develop', 'main'],
};

function openDialog() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const onOpenChange = vi.fn();
  render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <CreateWorkspaceDialog project={{ id: 'p1', name: 'Project', path: '/repo', sort: 0, created_at: 0, missing: false }} open onOpenChange={onOpenChange} />
      </TooltipProvider>
    </QueryClientProvider>,
  );
  return onOpenChange;
}

const createButton = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Create workspace' });
const prompt = () => screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'First prompt' });
const enterPrompt = () => fireEvent.change(prompt(), { target: { value: 'Continue login\nAdd a regression test' } });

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
  vi.mocked(api.gitBranches).mockResolvedValue(branchInfo);
  vi.mocked(api.gitRemoteBranches).mockResolvedValue(['origin/release']);
  vi.mocked(api.workspaceModelCatalog).mockResolvedValue({
    current: null, default_model: 'baseline', models: [
      { value: 'advanced', display_name: 'Advanced', description: '', reasoning_efforts: [{ value: 'high' }] },
    ],
  });
  vi.mocked(api.workspaceCreate).mockResolvedValue({
    workspace: { id: 'ws1', project_id: 'p1', name: 'Continue login', dir_kind: 'project',
      work_dir: '/repo', branch: null, base_branch: null, archived_at: null, worktree_removed: false, created_at: 0 },
    session: { id: 's1', workspace_id: 'ws1', engine: 'claude', model: null, permission_mode: 'ask',
      status: 'idle', hc_terminal: null, title: null, engine_session_id: null, last_seen_seq: 0,
      pinned_tab: false, created_at: 0, updated_at: 0, ended_at: null },
  });
});

it('creates in the project folder and sends the first prompt after configuring the session', async () => {
  const onOpenChange = openDialog();
  expect(createButton().disabled).toBe(true);
  const footer = createButton().closest('[data-slot="input-group-addon"]');
  expect(footer?.classList.contains('flex')).toBe(true);
  expect(footer?.contains(screen.getByRole('button', { name: 'Attach files' }))).toBe(true);
  const choose = async (name: string, option: string) => {
    const trigger = screen.getByRole<HTMLButtonElement>('combobox', { name });
    await waitFor(() => expect(trigger.disabled).toBe(false));
    fireEvent.keyDown(trigger, { key: 'ArrowDown' });
    fireEvent.click(await screen.findByRole('option', { name: option }));
  };
  await choose('Agent', 'Codex');
  await choose('Model', 'Advanced');
  await choose('Reasoning effort', 'High');
  await choose('Permission mode', 'Auto');
  enterPrompt();
  const attachment = new File(['notes'], 'notes.txt', { type: 'text/plain' });
  Object.defineProperty(attachment, 'arrayBuffer', { value: async () => new Uint8Array([110, 111, 116, 101, 115]).buffer });
  fireEvent.drop(prompt(), { dataTransfer: { files: [attachment], types: ['Files'] } });
  await screen.findByRole('button', { name: 'Remove notes.txt' });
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
