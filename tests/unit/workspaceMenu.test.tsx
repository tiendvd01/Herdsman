// workspace menu in the sidebar — labels, items, and deleting a workspace that is not open keeps the current selection.
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { Workspace } from '@/lib/types';

vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => true }));

vi.mock('@/lib/api', () => ({
  api: {
    workspaceDelete: vi.fn(async () => undefined),
    workspaceArchive: vi.fn(async () => ({})),
    workspaceRename: vi.fn(async () => ({})),
    openInRex: vi.fn(async () => undefined),
    workspaceOpenNeovimInRex: vi.fn(async () => undefined),
    workspaceOpenInZed: vi.fn(async () => undefined),
    workspaceDirtyCheck: vi.fn(async () => ({ dirty: false, files: [] })),
    workspaceCodegraphStatus: vi.fn(async () => ({
      toolAvailable: true, indexed: false, ignored: false, tracked: false, running: false,
      runtimeError: null, runError: null, stats: null,
    })),
    workspaceCodegraphRun: vi.fn(async () => undefined),
  },
  errMsg: (e: unknown) => String(e),
}));

import { api } from '@/lib/api';
import { WorkspaceMenu } from '@/components/workspace/WorkspaceMenu';
import { useUiStore } from '@/stores/useUiStore';

beforeAll(() => {
  // Radix popper needs these in jsdom.
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.scrollIntoView ??= () => {};
});

const ws = (id: string, name: string): Workspace => ({
  id,
  project_id: 'p1',
  name,
  dir_kind: 'project',
  work_dir: '/tmp/p1',
  branch: null,
  base_branch: null,
  archived_at: null,
  worktree_removed: false,
  created_at: 0,
});

function renderMenu(w: Workspace) {
  const qc = new QueryClient();
  return render(
    <QueryClientProvider client={qc}>
      <WorkspaceMenu ws={w} row={<button type="button">{w.name}</button>} />
    </QueryClientProvider>,
  );
}

async function openMenu(name: string) {
  const row = screen.getByRole('button', { name });
  fireEvent.contextMenu(row, { clientX: 20, clientY: 30 });
  await screen.findByRole('menu', { name: `Options for workspace ${name}` });
}

describe('WorkspaceMenu (sidebar)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useUiStore.setState({ projectId: 'p1', workspaceId: 'open-ws', workspaceTerminalOpen: false });
  });

  it('opens the workspace actions from the row context menu', async () => {
    renderMenu(ws('other', 'Refactor store'));
    await openMenu('Refactor store');
    expect(screen.getByRole('menuitem', { name: 'Rename' })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: 'Archive' })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: 'Delete workspace' })).toBeTruthy();
    expect(screen.queryByRole('menuitem', { name: /CodeGraph Index/ })).toBeNull();
  });

  it('opens with Shift+F10 and restores row focus on Escape', async () => {
    renderMenu(ws('other', 'Refactor store'));
    const row = screen.getByRole('button', { name: 'Refactor store' });
    expect(screen.queryByRole('button', { name: 'Options for workspace Refactor store' })).toBeNull();

    row.focus();
    fireEvent.keyDown(row, { key: 'F10', shiftKey: true });
    const menu = await screen.findByRole('menu', { name: 'Options for workspace Refactor store' });
    fireEvent.keyDown(menu, { key: 'Escape' });

    await waitFor(() => expect(document.activeElement).toBe(row));
  });

  it('initializes CodeGraph in the worktree selected in the menu', async () => {
    renderMenu({ ...ws('other', 'Refactor store'), dir_kind: 'worktree', work_dir: '/tmp/linked worktree' });
    await openMenu('Refactor store');
    fireEvent.click(screen.getByRole('menuitem', { name: /CodeGraph Index/ }));
    expect(await screen.findByText('/tmp/linked worktree')).toBeTruthy();
    fireEvent.click(await screen.findByRole('button', { name: 'Initialize index' }));
    await waitFor(() => expect(api.workspaceCodegraphRun).toHaveBeenCalledExactlyOnceWith('other', 'init'));
    expect(api.workspaceCodegraphStatus).toHaveBeenCalledWith('other');
  });

  it('deleting a workspace that is not open keeps the open workspace selected', async () => {
    renderMenu(ws('other', 'Refactor store'));
    await openMenu('Refactor store');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete workspace' }));
    const confirm = await screen.findByRole('button', { name: 'Delete' });
    fireEvent.click(confirm);
    await waitFor(() => expect(api.workspaceDelete).toHaveBeenCalledWith('other', false, false));
    expect(useUiStore.getState().workspaceId).toBe('open-ws');
  });

  it('opens the workspace from the menu even when another workspace is selected', async () => {
    renderMenu(ws('other', 'Refactor store'));
    await openMenu('Refactor store');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Open in Zed' }));
    expect(api.workspaceOpenInZed).toHaveBeenCalledWith('other');
    expect(useUiStore.getState().workspaceId).toBe('open-ws');
  });

  it('opens a separate terminal for the workspace selected in the menu', async () => {
    renderMenu(ws('other', 'Refactor store'));
    await openMenu('Refactor store');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Open in Terminal' }));
    expect(api.openInRex).toHaveBeenCalledExactlyOnceWith('other', null);
    expect(useUiStore.getState().workspaceId).toBe('open-ws');
  });

  it('opens Neovim in Rex for the workspace selected in the menu', async () => {
    renderMenu({ ...ws('other', 'Refactor store'), dir_kind: 'worktree', work_dir: '/tmp/linked worktree' });
    await openMenu('Refactor store');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Open in Neovim' }));
    expect(api.workspaceOpenNeovimInRex).toHaveBeenCalledExactlyOnceWith('other');
    expect(useUiStore.getState().workspaceId).toBe('open-ws');
  });

  it('deleting the open workspace clears the selection', async () => {
    useUiStore.setState({ workspaceId: 'other' });
    renderMenu(ws('other', 'Refactor store'));
    await openMenu('Refactor store');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete workspace' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(useUiStore.getState().workspaceId).toBeNull());
  });
});
