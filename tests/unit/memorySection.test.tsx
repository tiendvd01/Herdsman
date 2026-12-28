// The Memory screen: what it lists, and changing, adding and deleting a memory.
import { EditorView } from '@codemirror/view';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { UnsavedEditsDialog } from '@/components/files/UnsavedEditsDialog';
import { MemorySection } from '@/components/settings/MemorySection';
import { Toaster } from '@/components/ui/toast';
import { TooltipProvider } from '@/components/ui/tooltip';
import { api } from '@/lib/api';
import { memoryView } from '@/stores/usePanelStore';
import { fileOnView, mockTextSize, resetPanels } from './testPanel';

let disk: Record<string, string>;

const contents = () => screen.getByLabelText('File contents');
const type = (text: string) => act(() =>
  EditorView.findFromDOM(contents().closest<HTMLElement>('.cm-editor')!)!.dispatch({ changes: { from: 0, insert: text }, userEvent: 'input.type' }));
const rows = (list: string) => within(screen.getByRole('region', { name: list })).getAllByRole('button', { name: /^Edit/ }).map((button) => button.textContent);

function show(projectId?: string) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TooltipProvider><MemorySection projectId={projectId} /><UnsavedEditsDialog /><Toaster /></TooltipProvider>
    </QueryClientProvider>,
  );
  return screen.findByRole('region', { name: 'Instructions' });
}

beforeEach(() => {
  mockTextSize();
  resetPanels();
  disk = { '/repo/AGENTS.md': 'Guidelines', '/notes/MEMORY.md': 'List', '/notes/tests.md': 'Run few tests' };
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  vi.spyOn(api, 'secureInput').mockResolvedValue(undefined);
  vi.spyOn(api, 'memoryList').mockImplementation(async () => Object.entries(disk).map(([path, text]) => ({
    path, name: path.slice(path.lastIndexOf('/') + 1), description: text, auto: path.startsWith('/notes'),
  })));
  vi.spyOn(api, 'memoryRead').mockImplementation(async (_, path) => ({ text: disk[path], writable: true }));
  vi.spyOn(api, 'memorySave').mockImplementation(async (_, path, _baseline, text) => { disk[path] = text; });
  vi.spyOn(api, 'memoryDelete').mockImplementation(async (_, path) => { delete disk[path]; });
  vi.spyOn(api, 'memoryAdd').mockImplementation(async (_, title, text) => {
    disk[`/notes/${title}.md`] = text;
    return `/notes/${title}.md`;
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('lists the instructions apart from the notes of Claude, and searches both', async () => {
  await show('p1');
  expect(api.memoryList).toHaveBeenCalledWith('p1');
  expect(rows('Instructions')).toEqual(['AGENTS.md']);
  expect(rows('Auto memory')).toEqual(['MEMORY.md', 'tests.md']);
  fireEvent.change(screen.getByRole('textbox', { name: 'Search memory' }), { target: { value: 'few' } });
  expect(screen.queryByRole('region', { name: 'Instructions' })).toBeNull();
  expect(rows('Auto memory')).toEqual(['tests.md']);
});

it('saves a global memory, which has no project', async () => {
  await show();
  fireEvent.click(screen.getByRole('button', { name: 'Edit AGENTS.md' }));
  await waitFor(() => expect(document.activeElement).toBe(contents()));
  type('New. ');
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  expect(await screen.findByText('New. Guidelines', { selector: 'li *' })).toBeTruthy();
  expect(api.memorySave).toHaveBeenCalledExactlyOnceWith(undefined, '/repo/AGENTS.md', 'Guidelines', 'New. Guidelines');
});

it('deletes a memory after asking, and closes only its own file', async () => {
  await show('p1');
  fireEvent.click(screen.getByRole('button', { name: 'Edit tests.md' }));
  await waitFor(contents);
  const remove = async (name: string) => {
    fireEvent.click(screen.getByRole('button', { name: `Delete ${name}` }));
    fireEvent.click(within(screen.getByRole('alertdialog', { name: `Delete ${name}?` })).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: `Edit ${name}` })).toBeNull());
  };
  await remove('AGENTS.md');
  expect(api.memoryDelete).toHaveBeenCalledExactlyOnceWith('p1', '/repo/AGENTS.md');
  expect(fileOnView(memoryView('p1'))?.path).toBe('/notes/tests.md');
  // Its unsaved edits go with it.
  type('Draft ');
  await remove('tests.md');
  expect(screen.queryByRole('region', { name: 'Memory editor' })).toBeNull();
  expect(screen.queryByRole('dialog', { name: 'Save changes to tests.md?' })).toBeNull();
});

it('adds a memory, and keeps the text when that fails', async () => {
  await show('p1');
  fireEvent.click(screen.getByRole('button', { name: 'Add memory' }));
  const dialog = within(screen.getByRole('dialog', { name: 'Add memory' }));
  const submit = dialog.getByRole('button', { name: 'Add memory' });
  fireEvent.change(dialog.getByLabelText('Title'), { target: { value: 'style' } });
  expect(submit).toHaveProperty('disabled', true);
  fireEvent.change(dialog.getByLabelText('What to remember'), { target: { value: 'Short answers' } });
  vi.mocked(api.memoryAdd).mockRejectedValueOnce({ code: 'provider_off', message: 'No Claude provider is on.' });
  fireEvent.click(submit);
  expect(await dialog.findByText('No Claude provider is on.')).toBeTruthy();
  expect(dialog.getByLabelText('What to remember')).toHaveProperty('value', 'Short answers');
  fireEvent.click(submit);
  expect(await screen.findByRole('button', { name: 'Edit style.md' })).toBeTruthy();
  expect(screen.queryByRole('dialog', { name: 'Add memory' })).toBeNull();
  expect(api.memoryAdd).toHaveBeenLastCalledWith('p1', 'style', 'Short answers');
});
