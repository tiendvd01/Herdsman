import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { expect, it, vi } from 'vitest';
import { AddProjectDialog } from '@/components/project/AddProjectDialog';
import { api } from '@/lib/api';

vi.mock('@tauri-apps/api/path', () => ({
  homeDir: async () => '/Users/demo',
  isAbsolute: async (path: string) => path.startsWith('/'),
  sep: () => '/',
}));

vi.mock('@/lib/api', () => ({
  api: {
    removedProjects: vi.fn().mockResolvedValue([]),
    projectAdd: vi.fn(),
    projectRename: vi.fn(),
  },
  errMsg: (error: Error) => error.message,
}));

it.each([
  [' ~/Documents ', '/Users/demo/Documents', 'Documents'],
  ['Documents', '/Users/demo/Documents', 'Documents'],
  ['../shared', '/Users/demo/../shared', 'shared'],
  ['~', '/Users/demo', 'demo'],
  ['.', '/Users/demo/.', 'demo'],
  ['/Volumes/work', '/Volumes/work', 'work'],
])('adds a project from %s', async (input, path, name) => {
  vi.clearAllMocks();
  vi.mocked(api.projectAdd).mockResolvedValue({
    id: 'project', name, path, sort: 0, created_at: 0, missing: false,
  });
  const onOpenChange = vi.fn();
  const onAdded = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AddProjectDialog open onOpenChange={onOpenChange} onAdded={onAdded} />
    </QueryClientProvider>,
  );

  fireEvent.change(screen.getByLabelText('Folder path'), { target: { value: input } });
  fireEvent.click(screen.getByRole('button', { name: 'Add project' }));

  await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  expect(api.projectAdd).toHaveBeenCalledWith(path);
  expect(api.projectRename).not.toHaveBeenCalled();
  expect(onAdded).toHaveBeenCalledWith('project');
});

it('lists closed projects to reopen', async () => {
  vi.mocked(api.removedProjects).mockResolvedValueOnce([
    { id: 'old', name: 'Old', path: '/old', sort: 0, created_at: 0, missing: false, closed: true },
  ]);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AddProjectDialog open onOpenChange={vi.fn()} onAdded={vi.fn()} />
    </QueryClientProvider>,
  );

  expect(screen.getByText('Reopen a closed project or add a folder from this machine.')).toBeTruthy();
  expect(screen.getByRole('heading', { name: 'Closed projects' })).toBeTruthy();
  expect(await screen.findByRole('button', { name: 'Reopen Old' })).toBeTruthy();
});
