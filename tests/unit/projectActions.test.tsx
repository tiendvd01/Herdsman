// The actions of a project: the dialog that saves them, and the title line that runs them.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { redo, undo } from '@codemirror/commands';
import { EditorView } from '@codemirror/view';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ActionDialog } from '@/components/project/ActionDialog';
import { ProjectActions } from '@/components/project/ProjectActions';
import { Toaster } from '@/components/ui/toast';
import { api } from '@/lib/api';
import type { Folder, ProjectAction } from '@/lib/types';
import { useUiStore } from '@/stores/useUiStore';

vi.mock('@/lib/api', () => ({
  api: {
    projectActionList: vi.fn(),
    projectActionSave: vi.fn(),
    projectActionDelete: vi.fn(),
    projectActionRun: vi.fn(),
  },
  errMsg: String,
}));

const SETUP: ProjectAction = { id: 'setup', name: 'Worktree setup', command: 'echo "ready"', on_worktree_create: true };
const DEV: ProjectAction = { id: 'dev', name: 'Dev server', command: 'pnpm dev', on_worktree_create: false };
const TESTS: ProjectAction = { id: 'tests', name: 'Tests', command: 'pnpm test', on_worktree_create: false };
const FOLDER: Folder = { projectId: 'p1', sessionId: 's1', path: '/worktrees/login' };
let actions: ProjectAction[];

beforeEach(() => {
  // jsdom has no text layout for CodeMirror to measure.
  const createRange = document.createRange.bind(document);
  vi.spyOn(document, 'createRange').mockImplementation(() => Object.assign(createRange(), {
    getClientRects: () => [],
    getBoundingClientRect: () => new DOMRect(),
  }));
  actions = [];
  vi.mocked(api.projectActionList).mockImplementation(async () => [...actions]);
  vi.mocked(api.projectActionSave).mockImplementation(async (_, action) => {
    const saved = { ...action, id: action.id ?? 'new' };
    actions = [...actions.filter(({ id }) => id !== saved.id), saved];
    return saved;
  });
  vi.mocked(api.projectActionDelete).mockImplementation(async (_, id) => { actions = actions.filter((action) => action.id !== id); });
  vi.mocked(api.projectActionRun).mockImplementation(async (_, id) => ({ address: `t-${id}`, state: 'live' }));
  useUiStore.setState({ lastActions: {}, selectedTerminals: {}, rightOpen: false, terminalsOpen: false });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

function renderWithQuery(ui: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<>{ui}<Toaster /></>, {
    wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  });
}

const editor = () => EditorView.findFromDOM(screen.getByRole('textbox', { name: 'Shell command' }))!;
const write = (insert: string) => act(() => editor().dispatch({ changes: { from: 0, to: editor().state.doc.length, insert } }));
const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });
const nameField = () => screen.getByRole<HTMLInputElement>('textbox', { name: 'Name' });

it('adds an action once it has a name and a command', async () => {
  const close = vi.fn();
  renderWithQuery(<ActionDialog projectId="p1" onClose={close} />);
  expect(screen.getByRole('dialog', { name: 'Add action' })).toBeTruthy();
  expect(button('Save').disabled).toBe(true);
  fireEvent.change(nameField(), { target: { value: 'Dev server' } });
  expect(button('Save').disabled).toBe(true);
  write(' \n');
  expect(button('Save').disabled).toBe(true);
  write('pnpm dev');
  fireEvent.click(button('Save'));
  await waitFor(() => expect(close).toHaveBeenCalledOnce());
  expect(api.projectActionSave).toHaveBeenCalledWith('p1', { id: undefined, name: 'Dev server', command: 'pnpm dev', on_worktree_create: false });
});

it('edits shell code with history and keeps everything after a save error', async () => {
  vi.mocked(api.projectActionSave).mockRejectedValueOnce(new Error('Save failed'));
  const close = vi.fn();
  renderWithQuery(<ActionDialog projectId="p1" action={SETUP} onClose={close} />);
  const input = screen.getByRole('textbox', { name: 'Shell command' });
  const view = editor();
  await waitFor(() => expect(input.querySelector('.syntax-string')?.textContent).toContain('"ready"'));
  const script = 'if true; then\n  echo "ready"\n\n  echo done\nfi';
  write(script);
  act(() => { expect(undo(view)).toBe(true); });
  expect(view.state.sliceDoc()).toBe('echo "ready"');
  act(() => { expect(redo(view)).toBe(true); });
  fireEvent.click(screen.getByRole('checkbox', { name: 'Run automatically in new worktrees' }));
  fireEvent.click(button('Save'));
  expect((await screen.findByRole('alert')).textContent).toContain('Save failed');
  expect(close).not.toHaveBeenCalled();
  expect(editor()).toBe(view);
  expect(view.state.sliceDoc()).toBe(script);
  fireEvent.click(button('Save'));
  await waitFor(() => expect(close).toHaveBeenCalledOnce());
  expect(api.projectActionSave).toHaveBeenLastCalledWith('p1', { ...SETUP, command: script, on_worktree_create: false });
});

it('discards a cancelled edit', () => {
  const close = vi.fn();
  renderWithQuery(<ActionDialog projectId="p1" action={SETUP} onClose={close} />);
  write('echo draft');
  fireEvent.click(button('Cancel'));
  expect(close).toHaveBeenCalledOnce();
  expect(api.projectActionSave).not.toHaveBeenCalled();
});

it('brings a deleted action back with Undo', async () => {
  actions = [SETUP];
  renderWithQuery(<ProjectActions projectId="p1" folder={FOLDER} />);
  fireEvent.click((await openMenu()).getByRole('menuitem', { name: 'Edit Worktree setup' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));
  expect(await screen.findByRole('button', { name: 'Add action' })).toBeTruthy();
  expect(actions).toEqual([]);
  fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
  expect(await screen.findByRole('button', { name: 'Run Worktree setup' })).toBeTruthy();
  expect(actions).toEqual([SETUP]);
});

it('fills in the CodeGraph action, unless the project has it', async () => {
  const { unmount } = renderWithQuery(<ActionDialog projectId="p1" onClose={vi.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Fill in “CodeGraph index”' }));
  expect(nameField().value).toBe('CodeGraph index');
  expect(editor().state.sliceDoc()).toMatch(/^codegraph init .* && codegraph sync$/);
  expect(screen.getByRole<HTMLInputElement>('checkbox').checked).toBe(true);
  fireEvent.click(button('Save'));
  await waitFor(() => expect(actions).toHaveLength(1));
  unmount();

  const listed = vi.mocked(api.projectActionList).mock.results.length;
  renderWithQuery(<ActionDialog projectId="p1" onClose={vi.fn()} />);
  await waitFor(() => expect(vi.mocked(api.projectActionList).mock.results.length).toBeGreaterThan(listed));
  await act(async () => {});
  expect(screen.queryByRole('button', { name: /Fill in/ })).toBeNull();
});

async function openMenu() {
  fireEvent.keyDown(await screen.findByRole('button', { name: 'All actions' }), { key: 'Enter' });
  return within(await screen.findByRole('menu'));
}

it('offers only "Add action" while the project has none', async () => {
  renderWithQuery(<ProjectActions projectId="p1" folder={FOLDER} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Add action' }));
  expect(screen.queryByRole('button', { name: 'All actions' })).toBeNull();
  fireEvent.change(nameField(), { target: { value: 'Tests' } });
  write('pnpm test');
  fireEvent.click(button('Save'));
  expect(await screen.findByRole('button', { name: 'Run Tests' })).toBeTruthy();
});

it('runs an action in the folder on view, shows its terminal, and offers it first from then on', async () => {
  actions = [SETUP, DEV, TESTS];
  renderWithQuery(<ProjectActions projectId="p1" folder={FOLDER} />);
  // The first one that does not prepare worktrees.
  fireEvent.click(await screen.findByRole('button', { name: 'Run Dev server' }));
  await waitFor(() => expect(useUiStore.getState()).toMatchObject({
    rightOpen: true, terminalsOpen: true, selectedTerminals: { [FOLDER.path]: 't-dev' },
  }));
  expect(api.projectActionRun).toHaveBeenLastCalledWith(FOLDER, 'dev');

  fireEvent.click((await openMenu()).getByRole('menuitem', { name: 'Tests' }));
  expect(await screen.findByRole('button', { name: 'Run Tests' })).toBeTruthy();
  await waitFor(() => expect(useUiStore.getState().selectedTerminals[FOLDER.path]).toBe('t-tests'));

  fireEvent.click((await openMenu()).getByRole('menuitem', { name: 'Edit Worktree setup' }));
  expect(await screen.findByRole('dialog', { name: 'Edit action' })).toBeTruthy();
  expect(nameField().value).toBe('Worktree setup');
});

it('says why an action could not start', async () => {
  actions = [DEV];
  vi.mocked(api.projectActionRun).mockRejectedValueOnce('hc is missing');
  renderWithQuery(<ProjectActions projectId="p1" folder={FOLDER} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Run Dev server' }));
  expect((await screen.findByRole('alert')).textContent).toContain('hc is missing');
  expect(useUiStore.getState().terminalsOpen).toBe(false);
});

it('runs nothing while the folder is missing, but lets the user edit', async () => {
  actions = [DEV];
  renderWithQuery(<ProjectActions projectId="p1" folder={null} />);
  expect((await screen.findByRole<HTMLButtonElement>('button', { name: 'Run Dev server' })).disabled).toBe(true);
  const menu = await openMenu();
  expect(menu.getByRole('menuitem', { name: 'Dev server' }).getAttribute('aria-disabled')).toBe('true');
  expect(menu.getByRole('menuitem', { name: 'Edit Dev server' }).getAttribute('aria-disabled')).toBeNull();
});
