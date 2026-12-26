// The shortcuts that lead from thread to thread, to what waits for the user, and that answer a request.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CommandDialog } from '@/components/command/CommandDialog';
import { PermissionCard } from '@/components/permission/PermissionCard';
import { Toaster } from '@/components/ui/toast';
import { TooltipProvider } from '@/components/ui/tooltip';
import { api } from '@/lib/api';
import { IS_MAC } from '@/lib/platform';
import { qk } from '@/lib/queries';
import { useView } from '@/lib/sessions';
import type { Session } from '@/lib/types';
import { usePanelStore } from '@/stores/usePanelStore';
import { useUiStore } from '@/stores/useUiStore';
import { resetPanels } from './testPanel';
import { testSession } from './testSession';

vi.mock('@/lib/api', () => ({
  api: { sessionGet: vi.fn(), sessionList: vi.fn(), sideChatList: vi.fn(), projectList: vi.fn(), sessionPermission: vi.fn(async () => {}) },
  errMsg: String,
}));

const modifier = IS_MAC ? { metaKey: true } : { ctrlKey: true };
const press = (code: string, options: KeyboardEventInit = { shiftKey: true }) =>
  fireEvent.keyDown(document.activeElement ?? window, { ...modifier, code, ...options });
const next = () => press('BracketRight');
const previous = () => press('BracketLeft');
const waiting = () => press('KeyJ');

// In the sidebar: lead with its worker, old, and busy on the shelf of those that work.
const sessions = [
  testSession({ id: 'old', title: 'Old', created_at: 30 }),
  testSession({ id: 'lead', title: 'Lead', created_at: 50 }),
  testSession({ id: 'worker', title: 'Worker', created_at: 40, coordinator_id: 'lead' }),
  testSession({ id: 'busy', title: 'Busy', created_at: 60, status: 'working' }),
  testSession({ id: 'away', title: 'Away', created_at: 70, project_id: 'p2' }),
];
const onView = () => {
  const { projectId, sessionByProject } = useUiStore.getState();
  return sessionByProject[projectId!];
};
const show = (id: string | null) => act(() => useUiStore.getState().showSession('p1', id));

function Chat() {
  const id = useView().session?.id ?? 'new';
  return <main tabIndex={-1}><div data-slot="chat"><textarea key={id} id={`composer-${id}`} aria-label="Message the agent" /></div></main>;
}

function renderChat(sideChats: Session[] = []) {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  client.setQueryData(qk.projects, [{ id: 'p1', name: 'Project', path: '/project' }, { id: 'p2', name: 'Other', path: '/other' }]);
  client.setQueryData(qk.sessionList, sessions);
  client.setQueryData(qk.sideChats, sideChats);
  render(<QueryClientProvider client={client}><TooltipProvider><CommandDialog /><Chat /><Toaster /></TooltipProvider></QueryClientProvider>);
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.sessionList).mockResolvedValue(sessions);
  vi.mocked(api.sideChatList).mockResolvedValue([]);
  vi.mocked(api.sessionGet).mockImplementation(async (id) => sessions.find((session) => session.id === id)!);
  resetPanels();
  useUiStore.setState({
    projectId: 'p1', sessionByProject: { p1: 'lead' }, screen: 'projects', statuses: {}, viewedCompletions: {}, collapsed: {}, closing: {},
    rightOpen: true, panelMaximized: false, cmdOpen: false,
  });
});
afterEach(() => {
  for (const dismiss of screen.queryAllByRole('button', { name: 'Dismiss' })) fireEvent.click(dismiss);
  cleanup();
});

describe('next and previous thread', () => {
  it('goes through the sidebar and round its ends, with the focus in the message box', async () => {
    renderChat();
    const seen: unknown[] = [];
    for (let presses = 0; presses < 4; presses++) {
      next();
      seen.push(onView());
      await waitFor(() => expect(document.activeElement?.id).toBe(`composer-${onView()}`));
    }
    expect(seen).toEqual(['worker', 'old', 'busy', 'lead']);
    previous();
    expect(onView()).toBe('busy');
  });

  it('leaves out collapsed workers and does not open their group', () => {
    useUiStore.setState({ collapsed: { lead: true } });
    renderChat();
    next();
    expect(onView()).toBe('old');
    previous();
    expect(onView()).toBe('lead');
    expect(useUiStore.getState().collapsed).toEqual({ lead: true });
  });

  it('starts at the first or the last one from a new session chat, and leaves it on another screen', () => {
    renderChat();
    show(null);
    next();
    expect(onView()).toBe('lead');
    show(null);
    previous();
    expect(onView()).toBe('busy');
    act(() => useUiStore.getState().setScreen('notes'));
    next();
    expect(useUiStore.getState().screen).toBe('projects');
    expect(onView()).toBe('lead');
  });
});

describe('what waits for the user', () => {
  const setWaiting = (...ids: string[]) => useUiStore.setState({ statuses: Object.fromEntries(ids.map((id) => [id, { state: 'blocked' }])) });

  it('reaches each one that waits, in every project, and then those with news', async () => {
    setWaiting('lead', 'old', 'away');
    renderChat();
    act(() => useUiStore.getState().setStatus('busy', { state: 'idle', completionSeq: 3 }));
    const seen: unknown[] = [];
    for (let presses = 0; presses < 4; presses++) {
      waiting();
      seen.push(onView());
    }
    expect(seen).toEqual(['away', 'busy', 'old', 'lead']);
    await waitFor(() => expect(document.activeElement?.id).toBe('composer-lead'));
  });

  it('shows a side chat beside its session, and says when nothing else waits', async () => {
    renderChat([testSession({ id: 'aside', title: 'Aside', side_of: 'old', status: 'blocked' })]);
    waiting();
    await waitFor(() => expect(usePanelStore.getState().panels.old).toMatchObject({ active: 'aside' }));
    expect(onView()).toBe('old');
    waiting();
    expect(await screen.findByText('No other thread is waiting for you.')).toBeTruthy();
    expect(onView()).toBe('old');
  });
});

const card = (id: string, keys: boolean) => (
  <PermissionCard sessionId="lead" keys={keys} req={{ id, tool: 'Bash', input: { command: id }, cwd: '', ts: 0 }} />
);
const allow = () => press('KeyY', IS_MAC ? {} : { shiftKey: true });

it('answers in the side chat that has the focus, and else in the session', async () => {
  render(
    <QueryClientProvider client={new QueryClient()}><TooltipProvider>
      <CommandDialog />
      <main data-slot="chat">{card('session', true)}<textarea aria-label="Message" /></main>
      <section data-panel-tabs=""><div data-slot="chat">{card('aside', true)}<textarea aria-label="Side chat" /></div></section>
    </TooltipProvider></QueryClientProvider>,
  );
  await waitFor(() => expect(document.querySelectorAll('[data-decision="allow"]')).toHaveLength(2));
  const message = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Message' });
  message.value = 'half a message';
  screen.getByRole('textbox', { name: 'Side chat' }).focus();
  allow();
  expect(vi.mocked(api.sessionPermission).mock.calls).toEqual([['lead', 'aside', 'allow']]);
  message.focus();
  press('KeyZ', { altKey: true });
  expect(vi.mocked(api.sessionPermission).mock.calls[1]).toEqual(['lead', 'session', 'deny']);
  expect(message.value).toBe('half a message');
});

it('answers only the request with the keys, in a conversation that is on view', async () => {
  renderChat();
  render(
    <TooltipProvider>
      <div {...{ inert: '' }}><div data-slot="chat">{card('hidden', true)}</div></div>
      <div data-slot="chat">{card('first', true)}{card('second', false)}</div>
    </TooltipProvider>,
  );
  allow();
  // Nobody can have read it yet.
  expect(api.sessionPermission).not.toHaveBeenCalled();
  await waitFor(() => expect(document.querySelectorAll('[data-decision="allow"]')).toHaveLength(2));
  allow();
  allow();
  expect(api.sessionPermission).toHaveBeenCalledExactlyOnceWith('lead', 'first', 'allow');
});
