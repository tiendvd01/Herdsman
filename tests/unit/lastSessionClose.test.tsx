import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { toast } from '@/components/ui/toast';
import { TooltipProvider } from '@/components/ui/tooltip';
import { WorkspaceView } from '@/components/layout/WorkspaceView';
import { runTabShortcut } from '@/lib/keyboardShortcuts';
import { api } from '@/lib/api';
import { qk } from '@/lib/queries';
import type { Session, SessionStatus, Workspace } from '@/lib/types';
import { useFileStore } from '@/stores/useFileStore';
import { useUiStore } from '@/stores/useUiStore';

vi.mock('@/lib/api', () => ({
  api: {
    projectList: vi.fn(),
    workspaceList: vi.fn(),
    sessionHistory: vi.fn(),
    sessionCreate: vi.fn(),
    workspaceTerminalList: vi.fn(async () => []),
    sessionSetPinned: vi.fn(async () => {}),
    sessionCloseTab: vi.fn(async () => {}),
  },
  errMsg: String,
}));
vi.mock('@/components/ui/toast', () => ({ toast: vi.fn() }));
vi.mock('@/components/conversation/SessionView', () => ({ SessionView: () => null }));

function renderWorkspace(status: SessionStatus = 'idle', withNeighbor = false, completionSeqs?: [number, number], pinned = true) {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  client.setQueryData(qk.projects, [{ id: 'p1', name: 'Project' }]);
  client.setQueryData(qk.workspaces('p1', true), [{ id: 'w1', project_id: 'p1', name: 'Workspace' }]);
  const session = {
    id: 's1', title: 'Final task', status, pinned_tab: pinned, engine: 'claude', created_at: 1,
    completion_seq: completionSeqs?.[0],
  } as Session;
  const neighbor: Session = { ...session, id: 's2', title: 'Other task', status: 'idle', created_at: 2, completion_seq: completionSeqs?.[1] };
  const sessions = withNeighbor ? [session, neighbor] : [session];
  client.setQueryData(qk.sessions('w1'), sessions);
  vi.mocked(api.sessionHistory).mockResolvedValue([{ ...session, pinned_tab: false }, ...sessions.slice(1)]);
  const view = render(
    <QueryClientProvider client={client}>
      <TooltipProvider><WorkspaceView /></TooltipProvider>
    </QueryClientProvider>,
  );
  return { sessions, unmount: view.unmount };
}

function requestClose() {
  fireEvent.click(screen.getByRole('button', { name: 'Close tab Final task' }));
}

describe('closing the last workspace session', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useFileStore.setState({ tabs: [], diffs: [], active: {} });
    useUiStore.setState({
      screen: 'projects', projectId: 'p1', workspaceId: 'w1', sessionByWorkspace: { w1: 's1' }, tempTabs: {}, historyTabs: {}, statuses: {}, newWorkspaceFor: null,
    });
  });

  it('lets the user cancel without closing either the session or workspace', () => {
    renderWorkspace('working');
    act(() => runTabShortcut('close-tab'));
    expect(screen.getByText(/stops the agent/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(api.sessionCloseTab).not.toHaveBeenCalled();
    expect(screen.getByRole('tab', { name: /Final task/ })).toBeTruthy();
    expect(useUiStore.getState().workspaceId).toBe('w1');
  });

  it('closes the final idle session immediately and keeps the workspace open', async () => {
    renderWorkspace();
    expect(screen.queryByRole('button', { name: 'Create new workspace' })).toBeNull();
    requestClose();
    await waitFor(() => expect(screen.queryByRole('tab')).toBeNull());
    expect(api.sessionCloseTab).toHaveBeenCalledWith('s1');
    expect(useUiStore.getState().workspaceId).toBe('w1');
    expect(useUiStore.getState().projectId).toBe('p1');
    expect(useUiStore.getState().sessionByWorkspace.w1).toBeUndefined();
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(screen.getByRole('button', { name: 'Create new session' })).toBeTruthy();
  });

  it('warns about stopping a running agent when closing via the keyboard shortcut', async () => {
    renderWorkspace('working');
    act(() => runTabShortcut('close-tab'));
    expect(screen.getByText(/stops the agent/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Stop and close' }));
    await waitFor(() => expect(screen.queryByRole('tab')).toBeNull());
    expect(useUiStore.getState().workspaceId).toBe('w1');
    expect(api.sessionCloseTab).toHaveBeenCalledWith('s1');
    expect(useUiStore.getState().sessionByWorkspace.w1).toBeUndefined();
  });

  it('keeps the workspace open and selects the remaining session', async () => {
    renderWorkspace('idle', true);
    requestClose();
    await waitFor(() => expect(screen.queryByText('Final task')).toBeNull());
    expect(screen.getByRole('tab', { name: /Other task/ }).getAttribute('aria-selected')).toBe('true');
    expect(useUiStore.getState().workspaceId).toBe('w1');
  });

  it('hides a running history tab without stopping the agent or unpinning it', async () => {
    renderWorkspace();
    const workspace = { id: 'w2', project_id: 'p2', work_dir: '/original' } as Workspace;
    const session = { id: 's2', workspace_id: 'w2', status: 'working', title: 'External task', engine: 'claude' } as Session;
    act(() => {
      useUiStore.getState().selectSession('w2', 's2');
      useUiStore.getState().selectWorkspace('p1', 'w1');
      useUiStore.getState().openHistoryTab('w1', { session, workspace });
    });
    expect(screen.getByRole('tab', { name: /External task/, selected: true })).toBeTruthy();

    act(() => runTabShortcut('close-tab'));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(screen.queryByRole('tab', { name: /External task/ })).toBeNull();
    expect(screen.getByRole('tab', { name: /Final task/, selected: true })).toBeTruthy();
    expect(useUiStore.getState().sessionByWorkspace.w2).toBe('s2');
    expect(api.sessionCloseTab).not.toHaveBeenCalled();
    expect(api.sessionSetPinned).not.toHaveBeenCalled();
  });

  it('keeps the workspace open when a file tab opens while the session is closing', async () => {
    let finishClose!: () => void;
    vi.mocked(api.sessionCloseTab).mockReturnValueOnce(new Promise<void>((resolve) => { finishClose = resolve; }));
    renderWorkspace();
    requestClose();
    await waitFor(() => expect(api.sessionCloseTab).toHaveBeenCalledWith('s1'));
    act(() => useFileStore.setState({ tabs: [{ id: 'file', projectId: 'p1', tabWorkspaceId: 'w1', path: 'README.md', name: 'README.md' }] }));
    finishClose();
    await waitFor(() => expect(screen.queryByText('Final task')).toBeNull());
    expect(useUiStore.getState().workspaceId).toBe('w1');
    expect(screen.getByRole('tab', { name: 'README.md' }).getAttribute('aria-selected')).toBe('true');
  });

  it('preserves the newly selected workspace while the close completes', async () => {
    let finishClose!: () => void;
    vi.mocked(api.sessionCloseTab).mockReturnValueOnce(new Promise<void>((resolve) => { finishClose = resolve; }));
    renderWorkspace();
    requestClose();
    await waitFor(() => expect(api.sessionCloseTab).toHaveBeenCalledWith('s1'));
    act(() => useUiStore.getState().selectWorkspace('p1', 'w2'));
    await act(async () => finishClose());
    expect(useUiStore.getState().workspaceId).toBe('w2');
  });

  it('keeps the final session and workspace open when closing fails', async () => {
    vi.mocked(api.sessionCloseTab).mockRejectedValueOnce(new Error('Close failed'));
    const { sessions } = renderWorkspace();
    vi.mocked(api.sessionHistory).mockResolvedValue(sessions);
    requestClose();
    await waitFor(() => expect(toast).toHaveBeenCalledWith('Error: Close failed', 'error'));
    expect(useUiStore.getState().workspaceId).toBe('w1');
    expect(screen.getByRole('tab', { name: /Final task/ })).toBeTruthy();
  });
});

describe('a stopped session that can be resumed', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useFileStore.setState({ tabs: [], diffs: [], active: {} });
    // After an app restart the selected session is restored, but temporary tabs are not.
    useUiStore.setState({
      screen: 'projects', projectId: 'p1', workspaceId: 'w1', sessionByWorkspace: { w1: 's1' }, tempTabs: {}, historyTabs: {}, statuses: {},
    });
  });

  async function startNewSession(sessions: Session[]) {
    const created = { ...sessions[0], id: 's3', title: 'Fresh task', status: 'idle', pinned_tab: true, created_at: 3 } as Session;
    vi.mocked(api.sessionCreate).mockResolvedValue(created);
    vi.mocked(api.sessionHistory).mockResolvedValue([...sessions, created]);
    fireEvent.click(screen.getByRole('button', { name: 'New session in workspace' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: /Claude Code/ }));
    await waitFor(() => expect(screen.getByRole('tab', { name: /Fresh task/, selected: true })).toBeTruthy());
  }

  it('keeps its tab when a new session starts, until the user closes it', async () => {
    const { sessions } = renderWorkspace('done');
    await startNewSession(sessions);
    expect(screen.getByRole('tab', { name: /Final task/ })).toBeTruthy();

    requestClose();
    await waitFor(() => expect(screen.queryByText('Final task')).toBeNull());
    expect(screen.getByRole('tab', { name: /Fresh task/, selected: true })).toBeTruthy();
  });

  it('keeps its tab when the agent stops while the tab is selected', async () => {
    const { sessions } = renderWorkspace('idle');
    act(() => useUiStore.getState().setStatus('s1', { state: 'done' }));
    await startNewSession(sessions);
    expect(screen.getByRole('tab', { name: /Final task/ })).toBeTruthy();
  });

  it('keeps the tab of a failed session reopened from history', async () => {
    const { sessions } = renderWorkspace('error', false, undefined, false);
    await startNewSession(sessions);
    expect(screen.getByRole('tab', { name: /Final task/ })).toBeTruthy();
  });

  it('does not reopen a tab whose agent stops because the user closed it', async () => {
    vi.mocked(api.sessionCloseTab).mockImplementationOnce(async () => useUiStore.getState().setStatus('s1', { state: 'done' }));
    renderWorkspace('idle', true);
    requestClose();
    await waitFor(() => expect(screen.queryByText('Final task')).toBeNull());
    expect(useUiStore.getState().tempTabs.w1 ?? []).not.toContain('s1');
  });
});

describe('session tab indicators', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useUiStore.setState({
      projectId: 'p1', workspaceId: 'w1', sessionByWorkspace: { w1: 's2' }, tempTabs: {}, statuses: {}, viewedCompletions: {},
    });
  });

  it.each([
    { status: 'working', selected: 's1' },
    { status: 'working', selected: 's2' },
    { status: 'blocked', selected: 's1' },
    { status: 'blocked', selected: 's2' },
  ] as const)('keeps the closing $status tab neutral when Done arrives and $selected is selected', async ({ status, selected }) => {
    useUiStore.getState().selectSession('w1', selected);
    let finishClose!: () => void;
    vi.mocked(api.sessionCloseTab).mockReturnValueOnce(new Promise<void>((resolve) => { finishClose = resolve; }));
    renderWorkspace(status, true);
    requestClose();
    fireEvent.click(screen.getByRole('button', { name: 'Stop and close' }));
    await waitFor(() => expect(api.sessionCloseTab).toHaveBeenCalledWith('s1'));

    act(() => useUiStore.getState().setStatus('s1', { state: 'done' }));
    const closingTab = within(screen.getByText('Final task').closest('button')!);
    expect(closingTab.queryByLabelText('Done')).toBeNull();
    expect(closingTab.getByLabelText('Closing session').classList.contains('text-muted-foreground')).toBe(true);
    expect(within(screen.getByText('Other task').closest('button')!).getByLabelText('Idle')).toBeTruthy();

    finishClose();
    await waitFor(() => expect(screen.queryByText('Final task')).toBeNull());
    act(() => useUiStore.getState().setStatus('s2', { state: 'idle', kind: 'turn_complete' }));
    expect(within(screen.getByRole('tab', { name: /Other task/ })).getByRole('img', { name: 'Done' }).classList.contains('bg-st-done')).toBe(true);
  });

  it('keeps a completed background session open and shows Working on its next turn', () => {
    renderWorkspace('working', true);
    act(() => useUiStore.getState().setStatus('s1', { state: 'idle', kind: 'turn_complete' }));
    expect(within(screen.getByRole('tab', { name: /Final task/ })).getByLabelText('Done')).toBeTruthy();
    act(() => useUiStore.getState().setStatus('s1', { state: 'working' }));
    expect(within(screen.getByRole('tab', { name: /Final task/ })).getByLabelText('Working')).toBeTruthy();
  });

  it('acknowledges completions when Chat is visible and persists across reload', async () => {
    const hasFocus = vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    try {
      const completionTs = Math.ceil(performance.timeOrigin);
      const { unmount } = renderWorkspace('idle', true);
      fireEvent.mouseDown(screen.getByRole('tab', { name: 'Log' }), { button: 0 });
      act(() => {
        useUiStore.getState().setStatus('s1', { state: 'idle', kind: 'turn_complete', completionSeq: 10, completionTs });
        useUiStore.getState().setStatus('s2', { state: 'idle', kind: 'turn_complete', completionSeq: 20 });
      });
      let first = screen.getByRole('tab', { name: /Final task/ });
      let second = screen.getByRole('tab', { name: /Other task/ });
      fireEvent.focus(first);
      expect(within(first).getByLabelText('Done')).toBeTruthy();
      expect(within(second).getByLabelText('Done')).toBeTruthy();
      act(() => useUiStore.getState().selectSession('w1', 's1'));
      expect(within(first).getByLabelText('Idle')).toBeTruthy();
      expect(within(second).getByLabelText('Done')).toBeTruthy();

      const stored = localStorage.getItem('herdsman-ui')!;
      unmount();
      await act(async () => {
        useUiStore.setState({ viewedCompletions: {}, statuses: {} });
        localStorage.setItem('herdsman-ui', stored);
        await useUiStore.persist.rehydrate();
      });
      renderWorkspace('idle', true, [10, 20]);
      first = screen.getByRole('tab', { name: /Final task/ });
      second = screen.getByRole('tab', { name: /Other task/ });
      fireEvent.focus(window);
      expect(within(first).getByLabelText('Idle')).toBeTruthy();
      expect(within(second).getByLabelText('Done')).toBeTruthy();

      fireEvent.mouseDown(screen.getByRole('tab', { name: 'Log' }), { button: 0 });
      act(() => useUiStore.getState().setStatus('s1', { state: 'idle', completionSeq: 11, completionTs }));
      expect(within(first).getByLabelText('Done')).toBeTruthy();
      fireEvent.click(first);
      expect(within(first).getByLabelText('Done')).toBeTruthy();
      fireEvent.mouseDown(screen.getByRole('tab', { name: 'Chat' }), { button: 0 });
      expect(within(first).getByLabelText('Idle')).toBeTruthy();

      act(() => useUiStore.getState().setStatus('s1', { state: 'idle', completionSeq: 12 }));
      expect(within(first).getByLabelText('Idle')).toBeTruthy();
      expect(within(second).getByLabelText('Done')).toBeTruthy();

      hasFocus.mockReturnValue(false);
      fireEvent.blur(window);
      act(() => useUiStore.getState().setStatus('s1', { state: 'idle', completionSeq: 13, completionTs }));
      expect(within(first).getByLabelText('Done')).toBeTruthy();
      hasFocus.mockReturnValue(true);
      fireEvent.focus(window);
      expect(within(first).getByLabelText('Idle')).toBeTruthy();
      expect(within(second).getByLabelText('Done')).toBeTruthy();
    } finally {
      hasFocus.mockRestore();
    }
  });

  it('continues showing the live indicator after cancellation and a failed close', async () => {
    vi.mocked(api.sessionCloseTab).mockRejectedValueOnce(new Error('Close failed'));
    const { sessions } = renderWorkspace('blocked', true);
    vi.mocked(api.sessionHistory).mockResolvedValue(sessions);
    requestClose();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    const tab = within(screen.getByRole('tab', { name: /Final task/ }));
    expect(tab.getByRole('img', { name: 'Awaiting approval' })).toBeTruthy();
    expect(api.sessionCloseTab).not.toHaveBeenCalled();

    requestClose();
    fireEvent.click(screen.getByRole('button', { name: 'Stop and close' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Stop and close' })).toBeTruthy());
    expect(tab.getByLabelText('Awaiting approval')).toBeTruthy();
    expect(api.sessionSetPinned).toHaveBeenLastCalledWith('s1', true);
    expect(toast).toHaveBeenCalledWith('Error: Close failed', 'error');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('tab', { name: /Final task/ })).toBeTruthy();
  });

  it('preserves Done when the turn already completed before closing', async () => {
    useUiStore.getState().selectSession('w1', 's1');
    let finishClose!: () => void;
    vi.mocked(api.sessionCloseTab).mockReturnValueOnce(new Promise<void>((resolve) => { finishClose = resolve; }));
    renderWorkspace('done');
    requestClose();
    await waitFor(() => expect(api.sessionCloseTab).toHaveBeenCalledWith('s1'));
    expect(within(screen.getByText('Final task').closest('button')!).getByLabelText('Done')).toBeTruthy();
    finishClose();
    await waitFor(() => expect(screen.queryByText('Final task')).toBeNull());
  });
});
