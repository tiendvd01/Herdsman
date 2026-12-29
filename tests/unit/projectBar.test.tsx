import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ProjectBar } from '@/components/project/ProjectBar';
import { Toaster } from '@/components/ui/toast';
import { TooltipProvider } from '@/components/ui/tooltip';
import { api } from '@/lib/api';
import type { Session } from '@/lib/types';
import { useUiStore } from '@/stores/useUiStore';
import { testSession } from './testSession';

vi.mock('@/lib/api', () => ({
  api: {
    projectList: vi.fn(),
    removedProjects: vi.fn(),
    projectDelete: vi.fn(),
    projectIcon: vi.fn(),
    projectRestore: vi.fn(),
    projectRename: vi.fn(),
    sessionList: vi.fn(),
    sideChatList: vi.fn(),
    sessionGet: vi.fn(),
  },
  errMsg: String,
}));

const ORDER = 'herdsman.navigation-order:projects';
const local = { id: 'p1', name: 'Local', path: '/local', sort: 0, created_at: 0, missing: false };
const remote = { ...local, id: 'p2', name: 'Remote', path: '/remote', sort: 1 };
const third = { ...local, id: 'p3', name: 'Third', path: '/third', sort: 2 };
const seen = testSession({ id: 'seen' });

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(api.projectList).mockResolvedValue([local, remote]);
  vi.mocked(api.projectIcon).mockResolvedValue(new ArrayBuffer(0));
  vi.mocked(api.removedProjects).mockResolvedValue([]);
  vi.mocked(api.sessionList).mockResolvedValue([]);
  vi.mocked(api.sideChatList).mockResolvedValue([]);
  vi.mocked(api.sessionGet).mockRejectedValue('Session not found');
  useUiStore.setState({
    projectId: 'p1', screen: 'projects', sessionByProject: {}, statuses: {}, viewedCompletions: {}, closing: {}, addProjectOpen: false,
  });
});
afterEach(() => {
  localStorage.removeItem(ORDER);
  // Messages outlive the test that caused them.
  for (const dismiss of screen.queryAllByRole('button', { name: 'Dismiss' })) fireEvent.click(dismiss);
});

function renderBar() {
  return render(<QueryClientProvider client={new QueryClient()}><TooltipProvider>
    <ProjectBar />
    <Toaster />
  </TooltipProvider></QueryClientProvider>);
}

const tab = (name: string) => screen.findByRole('tab', { name: new RegExp(`^${name}`) });
const tabNames = () => screen.getAllByRole('tab').map(({ textContent }) => textContent!.trim());

async function closeWithMenu(name: string) {
  fireEvent.contextMenu(await tab(name));
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Close project' }));
}

function openClosedProjects() {
  fireEvent.click(screen.getByRole('button', { name: 'Add or reopen a project' }));
  const picker = screen.getByRole('dialog', { name: 'Closed projects' });
  expect(within(picker).getByRole('heading', { name: 'Closed projects' })).toBeTruthy();
  return within(picker);
}

it('marks the selected project and shows another one from any screen', async () => {
  useUiStore.setState({ screen: 'pull-requests' });
  renderBar();
  expect((await tab('Local')).getAttribute('aria-selected')).toBe('true');
  fireEvent.click(await tab('Remote'));
  expect((await tab('Remote')).getAttribute('aria-selected')).toBe('true');
  expect((await tab('Local')).getAttribute('aria-selected')).toBe('false');
  expect(useUiStore.getState()).toMatchObject({ projectId: 'p2', screen: 'projects' });
});

it('selects no project while the list of projects shows, and keeps a tab reachable', async () => {
  useUiStore.setState({ screen: 'project-list' });
  renderBar();
  const local = await tab('Local');
  expect(screen.getAllByRole('tab').map((each) => each.getAttribute('aria-selected'))).toEqual(['false', 'false']);
  expect(local.tabIndex).toBe(0);
  fireEvent.click(local);
  expect((await tab('Local')).getAttribute('aria-selected')).toBe('true');
  expect(useUiStore.getState().screen).toBe('projects');
});

it('hides and shows the side panel, and has no button for it on a screen without one', () => {
  useUiStore.setState({ rightOpen: true, panelMaximized: true });
  renderBar();
  fireEvent.click(screen.getByRole('button', { name: 'Hide side panel', expanded: true }));
  expect(useUiStore.getState()).toMatchObject({ rightOpen: false, panelMaximized: false });
  fireEvent.click(screen.getByRole('button', { name: 'Show side panel', expanded: false }));
  expect(useUiStore.getState().rightOpen).toBe(true);
  act(() => useUiStore.setState({ screen: 'notes' }));
  expect(screen.queryByRole('button', { name: /side panel$/ })).toBeNull();
});

it('selects the first project when the selected one is not open', async () => {
  useUiStore.setState({ projectId: 'closed', screen: 'notes' });
  renderBar();
  expect((await tab('Local')).getAttribute('aria-selected')).toBe('true');
  expect(useUiStore.getState().screen).toBe('notes');
});

it('colours the letter of a project only when the user chose a colour', async () => {
  vi.mocked(api.projectList).mockResolvedValue([local, { ...remote, color: 2 }]);
  renderBar();
  const colour = async (name: string) => (await tab(name)).querySelector('span')!.style.background;
  expect([await colour('Local'), await colour('Remote')]).toEqual(['', 'var(--project-2)']);
});

it('reaches and moves the tabs with the keyboard and keeps their order', async () => {
  vi.mocked(api.projectList).mockResolvedValue([local, remote, third]);
  const { unmount } = renderBar();
  const first = await tab('Local');
  expect(screen.getAllByRole('tab').map(({ tabIndex }) => tabIndex)).toEqual([0, -1, -1]);
  first.focus();
  fireEvent.keyDown(first, { key: 'ArrowRight' });
  expect(document.activeElement).toBe(await tab('Remote'));
  fireEvent.keyDown(document.activeElement!, { key: 'End' });
  expect(document.activeElement).toBe(await tab('Third'));
  fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' });
  expect(document.activeElement).toBe(first);

  fireEvent.keyDown(document.activeElement!, { key: 'End' });
  fireEvent.keyDown(document.activeElement!, { key: 'ArrowLeft', altKey: true });
  fireEvent.keyDown(document.activeElement!, { key: 'ArrowLeft', altKey: true });
  expect(tabNames().map((name) => name.slice(1))).toEqual(['Third', 'Local', 'Remote']);
  expect(document.activeElement).toBe(await tab('Third'));
  expect(useUiStore.getState().projectId).toBe('p1');

  unmount();
  renderBar();
  await tab('Third');
  expect(tabNames().map((name) => name.slice(1))).toEqual(['Third', 'Local', 'Remote']);
});

it('says that the folder of a project is missing', async () => {
  vi.mocked(api.projectList).mockResolvedValue([local, { ...remote, missing: true }]);
  renderBar();
  expect(within(await tab('Remote|The project folder')).getByRole('img', { name: 'The project folder no longer exists' })).toBeTruthy();
  expect(within(await tab('Local')).queryByRole('img')).toBeNull();
});

it('renames a project from the menu of its tab, which also opens with the keyboard', async () => {
  vi.mocked(api.projectRename).mockImplementation(async (_, name) => {
    vi.mocked(api.projectList).mockResolvedValue([{ ...local, name }, remote]);
    return { ...local, name };
  });
  renderBar();
  fireEvent.keyDown(await tab('Local'), { key: 'F10', shiftKey: true });
  const menu = within(await screen.findByRole('menu', { name: 'Options for project Local' }));
  expect(menu.getByRole('menuitem', { name: '/local' })).toBeTruthy();
  fireEvent.click(menu.getByRole('menuitem', { name: 'Rename' }));
  fireEvent.change(await screen.findByRole('textbox', { name: 'Name' }), { target: { value: 'Notes' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  expect(await tab('Notes')).toBeTruthy();
  expect(api.projectRename).toHaveBeenCalledWith('p1', 'Notes');
});

it.each([
  ['the one before it', 'p1', 'p2'],
  ['the one after the first', 'p2', 'p1'],
])('selects %s when the selected project is closed', async (_, closed, next) => {
  const all = [local, remote, third];
  vi.mocked(api.projectList).mockResolvedValue(all);
  vi.mocked(api.projectDelete).mockImplementation(async (id) => {
    vi.mocked(api.projectList).mockResolvedValue(all.filter((project) => project.id !== id));
  });
  localStorage.setItem(ORDER, JSON.stringify(['p2', 'p1', 'p3']));
  useUiStore.setState({ projectId: closed });
  renderBar();
  await closeWithMenu(all.find(({ id }) => id === closed)!.name);
  await waitFor(() => expect(screen.getAllByRole('tab')).toHaveLength(2));
  expect(useUiStore.getState().projectId).toBe(next);
});

it('leaves only the button for projects when the last one is closed', async () => {
  vi.mocked(api.projectList).mockResolvedValue([local]);
  vi.mocked(api.projectDelete).mockImplementation(async () => { vi.mocked(api.projectList).mockResolvedValue([]); });
  renderBar();
  const close = await screen.findByRole('button', { name: 'Close project Local' });
  close.focus();
  fireEvent.click(close);
  await waitFor(() => expect(screen.queryByRole('tab')).toBeNull());
  expect(useUiStore.getState().projectId).toBeNull();
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Add or reopen a project' })));
});

it('lets another project close while the queries still reload after a close', async () => {
  vi.mocked(api.projectDelete).mockImplementation(async () => { vi.mocked(api.projectList).mockReturnValue(new Promise(() => {})); });
  renderBar();
  fireEvent.click(await screen.findByRole('button', { name: 'Close project Remote' }));
  await waitFor(() => expect(screen.queryByRole('tab', { name: /^Remote/ })).toBeNull());
  await waitFor(() => expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Close project Local' }).disabled).toBe(false));
});

it('asks before it stops the agents of a project, offers Undo, and reopens it from Closed projects', async () => {
  vi.mocked(api.projectDelete).mockImplementation(async () => {
    vi.mocked(api.projectList).mockResolvedValue([local]);
    vi.mocked(api.removedProjects).mockResolvedValue([remote]);
  });
  vi.mocked(api.projectRestore).mockImplementation(async () => {
    vi.mocked(api.projectList).mockResolvedValue([local, remote]);
    vi.mocked(api.removedProjects).mockResolvedValue([]);
    return remote;
  });
  // One agent waits by its stored status, one works by a live status, one is idle, one has ended, one works in another project.
  vi.mocked(api.sessionList).mockResolvedValue([
    testSession({ id: 'stored', project_id: 'p2', status: 'blocked' }),
    testSession({ id: 'idle', project_id: 'p2', status: 'idle' }),
    testSession({ id: 'ended', project_id: 'p2', status: 'done' }),
    testSession({ id: 'elsewhere', status: 'working' }),
  ]);
  vi.mocked(api.sideChatList).mockResolvedValue([testSession({ id: 'live', project_id: 'p2', side_of: 'stored' })]);
  useUiStore.setState({ statuses: { live: { state: 'working', project_id: 'p2' } } });
  renderBar();

  let picker = openClosedProjects();
  expect(await picker.findByText('No closed projects')).toBeTruthy();
  fireEvent.keyDown(picker.getByRole('textbox'), { key: 'Escape' });
  fireEvent.contextMenu(await tab('Remote'));
  const menu = within(await screen.findByRole('menu', { name: 'Options for project Remote' }));
  expect(menu.getByRole('menuitem', { name: 'Rename' })).toBeTruthy();
  expect(menu.queryByRole('menuitem', { name: /CodeGraph|Postscript/ })).toBeNull();
  fireEvent.click(menu.getByRole('menuitem', { name: 'Close project' }));
  let question = await screen.findByRole('alertdialog', { name: 'Close project “Remote”?' });
  expect(question.textContent).toContain('3 agents still run and will be stopped.');
  fireEvent.click(within(question).getByRole('button', { name: 'Cancel' }));
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  expect(api.projectDelete).not.toHaveBeenCalled();

  const close = screen.getByRole('button', { name: 'Close project Remote' });
  close.focus();
  fireEvent.click(close);
  question = await screen.findByRole('alertdialog', { name: 'Close project “Remote”?' });
  fireEvent.click(within(question).getByRole('button', { name: 'Stop and close' }));
  await waitFor(() => expect(screen.queryByRole('tab', { name: /Remote/ })).toBeNull());
  expect(api.projectDelete).toHaveBeenCalledExactlyOnceWith('p2', false);
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('tab', { name: /^Local/ })));
  expect(screen.queryByRole('alertdialog')).toBeNull();

  let notice = (await screen.findByText('Closed “Remote”.')).closest<HTMLElement>('[role="status"]')!;
  fireEvent.click(within(notice).getByRole('button', { name: 'Undo' }));
  expect(await tab('Remote')).toBeTruthy();
  expect(api.projectRestore).toHaveBeenCalledWith('p2');
  await waitFor(() => expect(screen.queryByText('Closed “Remote”.')).toBeNull());

  vi.mocked(api.projectRestore).mockClear();
  vi.mocked(api.sessionList).mockResolvedValue([]);
  vi.mocked(api.sideChatList).mockResolvedValue([]);
  act(() => useUiStore.setState({ statuses: {} }));
  await closeWithMenu('Remote');
  await waitFor(() => expect(screen.queryByRole('tab', { name: /Remote/ })).toBeNull());
  expect(screen.queryByRole('alertdialog')).toBeNull();
  notice = (await screen.findByText(/^Closed “Remote”\./)).closest<HTMLElement>('[role="status"]')!;
  fireEvent.click(within(notice).getByRole('button', { name: 'Dismiss' }));

  picker = openClosedProjects();
  await picker.findByRole('button', { name: 'Remote' });
  expect(picker.queryByRole('button', { name: 'Local' })).toBeNull();
  expect(picker.queryByRole('button', { name: /^(Close|Remove) / })).toBeNull();
  fireEvent.change(picker.getByRole('textbox', { name: 'Search projects' }), { target: { value: '/local' } });
  expect(picker.getByText('No matching projects')).toBeTruthy();
  fireEvent.change(picker.getByRole('textbox', { name: 'Search projects' }), { target: { value: '/remote' } });
  fireEvent.click(picker.getByRole('button', { name: 'Remote' }));
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Closed projects' })).toBeNull());
  expect(await tab('Remote')).toBeTruthy();
  expect(api.projectRestore).toHaveBeenCalledWith('p2');
  expect(useUiStore.getState().projectId).toBe('p2');

  picker = openClosedProjects();
  expect(await picker.findByText('No closed projects')).toBeTruthy();
});

it('reports a failed close and keeps the project', async () => {
  vi.mocked(api.projectDelete).mockRejectedValue('The database is locked.');
  renderBar();
  await closeWithMenu('Remote');
  expect(await screen.findByText('The database is locked.')).toBeTruthy();
  expect(api.projectDelete).toHaveBeenCalledWith('p2', false);
  expect(await tab('Remote')).toBeTruthy();
  expect(screen.queryByText(/^Closed “Remote”/)).toBeNull();
});

it('manages saved projects from the title bar and requires confirmation to delete', async () => {
  let saved = [remote];
  vi.mocked(api.projectList).mockResolvedValue([local]);
  vi.mocked(api.removedProjects).mockImplementation(async () => saved);
  vi.mocked(api.projectDelete).mockImplementation(async (id) => {
    saved = saved.filter((project) => project.id !== id);
  });
  renderBar();
  fireEvent.click(openClosedProjects().getByRole('button', { name: 'Add project' }));
  expect((await screen.findByRole<HTMLButtonElement>('button', { name: 'Reopen Remote' })).disabled).toBe(false);
  expect(within(screen.getByRole('dialog', { name: 'Projects' })).getByRole('heading', { name: 'Closed projects' })).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: 'Delete Remote' }));
  let confirmation = screen.getByRole('alertdialog');
  expect(confirmation.textContent).toContain('Permanently delete “Remote”?');
  expect(api.projectDelete).not.toHaveBeenCalled();
  fireEvent.click(within(confirmation).getByRole('button', { name: 'Cancel' }));
  expect(api.projectDelete).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole('button', { name: 'Delete Remote' }));
  confirmation = screen.getByRole('alertdialog');
  fireEvent.click(within(confirmation).getByRole('button', { name: 'Delete permanently' }));
  await waitFor(() => expect(api.projectDelete).toHaveBeenCalledWith('p2', true));
  await waitFor(() => {
    expect(screen.getByRole('dialog', { name: 'Projects' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Delete Remote' })).toBeNull();
  });
});

it('reopens a closed project from the Projects dialog and selects it', async () => {
  vi.mocked(api.projectList).mockResolvedValue([local]);
  vi.mocked(api.removedProjects).mockResolvedValue([remote]);
  vi.mocked(api.projectRestore).mockImplementation(async () => {
    vi.mocked(api.projectList).mockResolvedValue([local, remote]);
    vi.mocked(api.removedProjects).mockResolvedValue([]);
    return remote;
  });
  renderBar();
  fireEvent.click(openClosedProjects().getByRole('button', { name: 'Add project' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Reopen Remote' }));
  expect((await screen.findByRole('tab', { name: /Remote/, hidden: true })).getAttribute('aria-selected')).toBe('true');
  expect(api.projectRestore).toHaveBeenCalledWith('p2');
  expect(useUiStore.getState().projectId).toBe('p2');
});

it.each<[string, Partial<Session>[], string | RegExp | null]>([
  ['how many wait, before one that works', [{ status: 'blocked' }, { status: 'working' }, { status: 'blocked' }, { status: 'error' }], '2 threads wait for an answer'],
  ['that one waits', [{ status: 'blocked' }], '1 thread waits for an answer'],
  ['that one works, before a result', [{ status: 'working' }, { completion_seq: 3 }], 'A thread is working'],
  ['that one waits for a background task, before a result', [{ status: 'working', waiting: true }, { completion_seq: 3 }], 'A thread waits for a background task'],
  ['that one has failed', [{ status: 'error' }, { completion_seq: 3 }], 'A thread has failed'],
  ['that one has finished', [{ completion_seq: 3 }, {}], 'A thread has finished'],
  ['that a side chat waits', [{}, { side_of: 's0', status: 'blocked' }], '1 thread waits for an answer'],
  ['that a worker waits', [{}, { coordinator_id: 's0', status: 'blocked' }], '1 thread waits for an answer'],
  ['the result of a worker whose session is not listed', [{ coordinator_id: 'gone', completion_seq: 3 }], 'A thread has finished'],
  ['nothing of the results of workers', [{}, { coordinator_id: 's0', completion_seq: 3 }, { coordinator_id: 's0', status: 'error' }], null],
  ['nothing', [{}, { side_of: 's0', status: 'working' }, { side_of: 's0', completion_seq: 3 }], null],
])('says on the tab of another project %s', async (_, values, text) => {
  const all = values.map((value, index) => testSession({ id: `s${index}`, project_id: 'p2', ...value }));
  vi.mocked(api.sessionList).mockResolvedValue(all.filter(({ side_of }) => !side_of));
  vi.mocked(api.sideChatList).mockResolvedValue(all.filter(({ side_of }) => side_of));
  renderBar();
  const other = await tab('Remote');
  await waitFor(() => expect(api.sessionList).toHaveBeenCalled());
  if (text) await waitFor(() => expect(other).toBe(screen.getByRole('tab', { name: `Remote ${text}` })));
  else {
    await waitFor(() => expect(api.sideChatList).toHaveBeenCalled());
    expect(other).toBe(screen.getByRole('tab', { name: 'Remote' }));
  }
  expect(within(await tab('Local')).queryByRole('img')).toBeNull();
});

it('marks a result until the session was viewed', async () => {
  const session = testSession({ project_id: 'p2', completion_seq: 3 });
  vi.mocked(api.sessionList).mockResolvedValue([session]);
  renderBar();
  await screen.findByRole('tab', { name: 'Remote A thread has finished' });
  act(() => { useUiStore.getState().acknowledgeCompletion(session); });
  expect(screen.getByRole('tab', { name: 'Remote' })).toBeTruthy();
});

it('returns to what was last on view in a project', async () => {
  const other = testSession({ id: 'other', created_at: 5 });
  vi.mocked(api.sessionList).mockResolvedValue([seen, other]);
  useUiStore.setState({ projectId: 'p2', sessionByProject: { p1: 'seen' } });
  renderBar();
  fireEvent.click(await tab('Local'));
  await waitFor(() => expect(useUiStore.getState().sessionByProject.p2).toBeNull());
  expect(useUiStore.getState().sessionByProject.p1).toBe('seen');

  // It was closed while another project was selected, so the first one of the list takes its place.
  fireEvent.click(await tab('Remote'));
  act(() => useUiStore.getState().sessionClosed(seen));
  vi.mocked(api.sessionList).mockResolvedValue([other]);
  fireEvent.click(await tab('Local'));
  await waitFor(() => expect(useUiStore.getState().sessionByProject.p1).toBe('other'));
});
