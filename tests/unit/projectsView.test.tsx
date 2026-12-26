// The list of saved projects: what it shows, and how one of them gets its tab.
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ProjectBar } from '@/components/project/ProjectBar';
import { ProjectsView } from '@/components/project/ProjectsView';
import { Toaster } from '@/components/ui/toast';
import { TooltipProvider } from '@/components/ui/tooltip';
import { api } from '@/lib/api';
import { HomeDirectory } from '@/lib/homePath';
import type { Project } from '@/lib/types';
import { useUiStore } from '@/stores/useUiStore';

vi.mock('@/lib/api', () => ({
  api: {
    projectList: vi.fn(),
    projectDelete: vi.fn(),
    projectIcon: vi.fn(),
    projectRestore: vi.fn(),
    removedProjects: vi.fn(),
    sessionList: vi.fn(),
    sideChatList: async () => [],
  },
  errMsg: String,
}));

const ORDER = 'herdsman.navigation-order:projects';
let saved: Project[];

beforeEach(() => {
  vi.resetAllMocks();
  saved = [
    { id: 'p1', name: 'Shop', path: '/home/user/work/shop', sort: 1, created_at: 0, missing: false, closed: false },
    { id: 'p2', name: 'Archive', path: '/home/user/old', sort: 2, created_at: 0, missing: true, closed: true },
    { id: 'p3', name: 'Website', path: '/srv/website', sort: 3, created_at: 0, missing: false, closed: false },
  ];
  vi.mocked(api.projectList).mockImplementation(async (all) => saved.filter(({ closed }) => all || !closed).map((project) => ({ ...project })));
  vi.mocked(api.projectRestore).mockImplementation(async (id) => {
    saved = saved.map((project) => project.id === id ? { ...project, closed: false } : project);
    return saved.find((project) => project.id === id)!;
  });
  vi.mocked(api.projectIcon).mockResolvedValue(new ArrayBuffer(0));
  vi.mocked(api.sessionList).mockResolvedValue([]);
  vi.mocked(api.removedProjects).mockResolvedValue([]);
  useUiStore.setState({ projectId: 'p1', screen: 'project-list', sessionByProject: {}, addProjectOpen: false });
  Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:icon'), revokeObjectURL: vi.fn() });
});
afterEach(() => {
  localStorage.removeItem(ORDER);
  for (const dismiss of screen.queryAllByRole('button', { name: 'Dismiss' })) fireEvent.click(dismiss);
});

function renderView() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><TooltipProvider>
    <HomeDirectory.Provider value="/home/user"><ProjectBar /><ProjectsView /></HomeDirectory.Provider>
    <Toaster />
  </TooltipProvider></QueryClientProvider>);
  return client;
}
const view = () => screen.getByRole('region', { name: 'Projects' });
const names = (list = view()) => [...list.querySelectorAll('li .font-semibold')].map((name) => name.textContent);
const card = async (name: string) => (await within(view()).findByText(name, { selector: '.font-semibold' })).closest('button')!;

it.each([
  ['as added', null, ['Shop', 'Website', 'Archive']],
  ['as moved', ['p3', 'p1'], ['Website', 'Shop', 'Archive']],
])('lists the open projects %s and then the closed ones, with their folders', async (_, order, expected) => {
  if (order) localStorage.setItem(ORDER, JSON.stringify(order));
  renderView();
  expect((await card('Archive')).textContent).toContain('~/old');
  expect((await card('Archive')).textContent).toContain('Folder missing');
  expect(names()).toEqual(expected);
  expect(names(screen.getByRole('list', { name: 'Closed projects' }))).toEqual(['Archive']);
  expect((await card('Shop')).textContent).not.toContain('Folder missing');
});

it('deletes only a closed project for good, after asking', async () => {
  vi.mocked(api.projectDelete).mockImplementation(async (id) => { saved = saved.filter((project) => project.id !== id); });
  renderView();
  await card('Archive');
  expect(within(screen.getByRole('list', { name: 'Open projects' })).queryByRole('button', { name: /permanently/ })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Delete Archive permanently' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Delete permanently' }));
  await waitFor(() => expect(names()).toEqual(['Shop', 'Website']));
  expect(api.projectDelete).toHaveBeenCalledExactlyOnceWith('p2', true);
  expect(screen.queryByText('Closed projects')).toBeNull();
});

it('finds a project by its name or folder', async () => {
  renderView();
  await card('Shop');
  const search = (value: string) => fireEvent.change(screen.getByRole('textbox', { name: 'Search projects' }), { target: { value } });
  search('SHOP ');
  expect(names()).toEqual(['Shop']);
  search('~/old');
  expect(names()).toEqual(['Archive']);
  search('/srv');
  expect(names()).toEqual(['Website']);
  search('nothing');
  expect(names()).toEqual([]);
  expect(screen.getByText('No projects match your search.')).toBeTruthy();
});

it('opens a closed project as a tab and only selects one that has a tab', async () => {
  renderView();
  fireEvent.click(await card('Archive'));
  expect((await screen.findByRole('tab', { name: /Archive/ })).getAttribute('aria-selected')).toBe('true');
  expect(api.projectRestore).toHaveBeenCalledExactlyOnceWith('p2');
  expect(useUiStore.getState()).toMatchObject({ projectId: 'p2', screen: 'projects' });

  fireEvent.click(await card('Website'));
  await waitFor(() => expect(useUiStore.getState().projectId).toBe('p3'));
  expect(api.projectRestore).toHaveBeenCalledTimes(1);
  expect(screen.getAllByRole('tab')).toHaveLength(3);
});

it('stays on the list and says why a project did not open', async () => {
  vi.mocked(api.projectRestore).mockRejectedValue('The database is locked.');
  renderView();
  fireEvent.click(await card('Archive'));
  expect(await screen.findByText('The database is locked.')).toBeTruthy();
  expect(useUiStore.getState()).toMatchObject({ projectId: 'p1', screen: 'project-list' });
});

it('opens a project without a network', async () => {
  onlineManager.setOnline(false);
  try {
    renderView();
    fireEvent.click(await card('Archive'));
    expect(await screen.findByRole('tab', { name: /Archive/, selected: true })).toBeTruthy();
  } finally {
    onlineManager.setOnline(true);
  }
});

it('shows the picture of a project on its card and its tab, and its letter when there is none or it is broken', async () => {
  vi.mocked(api.projectIcon).mockImplementation(async (id) => {
    if (id === 'p2') throw new Error('The folder is gone.');
    return id === 'p1' ? new TextEncoder().encode(' <svg xmlns="http://www.w3.org/2000/svg"/>').buffer as ArrayBuffer : new ArrayBuffer(0);
  });
  renderView();
  const shop = await card('Shop');
  await waitFor(() => expect(shop.querySelector('img')?.getAttribute('src')).toBe('blob:icon'));
  const tab = screen.getByRole('tab', { name: /Shop/ });
  expect(tab.querySelector('img')?.getAttribute('src')).toBe('blob:icon');
  expect(within(screen.getByRole('tab', { name: /Website/ })).getByText('W')).toBeTruthy();
  // Without its type the webview does not show an SVG.
  expect(new Set(vi.mocked(URL.createObjectURL).mock.calls.map(([blob]) => (blob as Blob).type))).toEqual(new Set(['image/svg+xml']));
  for (const [name, letter] of [['Archive', 'A'], ['Website', 'W']]) {
    const other = await card(name);
    await waitFor(() => expect(within(other).getByText(letter).classList.contains('invisible')).toBe(false));
    expect(other.querySelector('img')).toBeNull();
  }
  fireEvent.error(shop.querySelector('img')!);
  expect(shop.querySelector('img')).toBeNull();
  expect(within(shop).getByText('S')).toBeTruthy();
});

it('keeps the picture of a project when everything is read again, and shows one that came later', async () => {
  const picture = new Uint8Array([137, 80, 78, 71]).buffer;
  vi.mocked(api.projectIcon).mockImplementation(async (id) => id === 'p1' ? picture : new ArrayBuffer(0));
  vi.mocked(URL.createObjectURL).mockReturnValueOnce('blob:shop').mockReturnValueOnce('blob:website');
  const client = renderView();
  const shown = async (name: string) => [(await card(name)), screen.getByRole('tab', { name: new RegExp(name) })]
    .map((place) => place.querySelector('img')?.getAttribute('src'));
  await waitFor(async () => expect(await shown('Shop')).toEqual(['blob:shop', 'blob:shop']));
  expect(await shown('Website')).toEqual([undefined, undefined]);

  // Closing a project reads everything again. By now another branch is checked out, which has no logo for the shop.
  vi.mocked(api.projectIcon).mockImplementation(async (id) => id === 'p3' ? picture : new ArrayBuffer(0));
  await act(() => client.invalidateQueries());
  await waitFor(async () => expect(await shown('Website')).toEqual(['blob:website', 'blob:website']));
  expect(await shown('Shop')).toEqual(['blob:shop', 'blob:shop']);
  expect(vi.mocked(api.projectIcon).mock.calls.filter(([id]) => id === 'p1')).toHaveLength(1);
});

it('shows the letter in the color that the user chose, also when there is a picture', async () => {
  saved[0].color = 5;
  renderView();
  for (const place of [await card('Shop'), screen.getByRole('tab', { name: /Shop/ })]) {
    const letter = within(place).getByText('S');
    expect([letter.style.background, letter.classList.contains('invisible')]).toEqual(['var(--project-5)', false]);
  }
  expect(api.projectIcon).not.toHaveBeenCalledWith('p1');
});

it('offers to add a project, also when there is none', async () => {
  saved = [];
  renderView();
  expect(await screen.findByText('No projects yet. Add a folder from this machine.')).toBeTruthy();
  fireEvent.click(within(screen.getByRole('region', { name: 'Projects' })).getByRole('button', { name: 'Add project' }));
  expect(await screen.findByRole('dialog', { name: 'Projects' })).toBeTruthy();
});

it('offers to try again when the projects could not be loaded', async () => {
  vi.mocked(api.projectList).mockImplementation(async (all) => {
    if (all) throw new Error('The database is locked.');
    return [];
  });
  renderView();
  expect(await screen.findByText('Could not load projects.')).toBeTruthy();
  vi.mocked(api.projectList).mockResolvedValue(saved);
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  expect(await card('Shop')).toBeTruthy();
});
