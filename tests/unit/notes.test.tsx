import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { NoteDialog, today } from '@/components/notes/NoteDialog';
import { NotesView } from '@/components/notes/NotesView';
import { useUiStore } from '@/stores/useUiStore';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => true, invoke }));

afterEach(() => {
  cleanup();
  invoke.mockReset();
  useUiStore.setState({ noteDialog: null, notesModel: 'haiku' });
});

it('uses the local day for today', () => {
  expect(today(new Date(2026, 0, 5, 23, 30))).toBe('2026-01-05');
});

it('adds what Claude writes as bullets to today’s note from a single prompt', async () => {
  let notes: unknown[] = [{ id: 'n1', noteDate: today(), body: '- Ownership', createdAt: 1, updatedAt: 1 }];
  invoke.mockImplementation(async (command) => {
    if (command === 'notes_list') return notes;
    if (command === 'note_append') {
      notes = [{ id: 'n1', noteDate: today(), body: '- Ownership\n- Borrowing lends a value', createdAt: 1, updatedAt: 2 }];
      return notes[0];
    }
  });
  useUiStore.setState({ notesModel: 'sonnet', noteDialog: {} });
  render(<QueryClientProvider client={new QueryClient()}><NoteDialog /></QueryClientProvider>);

  const prompt = await screen.findByRole('textbox', { name: 'Instruction for Claude' });
  expect(screen.getAllByRole('textbox')).toHaveLength(1);
  await screen.findByText('Ownership');
  fireEvent.change(prompt, { target: { value: 'note borrowing' } });
  fireEvent.keyDown(prompt, { key: 'Enter' });

  await screen.findByText('Borrowing lends a value');
  expect(invoke).toHaveBeenCalledWith('note_append', { noteDate: today(), instruction: 'note borrowing', model: 'sonnet' });
  expect((prompt as HTMLTextAreaElement).value).toBe('');
});

it('opens a new note with the New Note shortcut (⌘⇧N / Ctrl+Shift+N)', async () => {
  const { CommandDialog } = await import('@/components/command/CommandDialog');
  invoke.mockResolvedValue([]);
  render(<QueryClientProvider client={new QueryClient()}><CommandDialog /></QueryClientProvider>);
  const mac = /Mac/.test(navigator.platform);
  fireEvent.keyDown(window, { code: 'KeyN', key: 'N', shiftKey: true, metaKey: mac, ctrlKey: !mac });
  expect(useUiStore.getState().noteDialog).toEqual({});
});

it('deletes a note only after confirming that it cannot be undone', async () => {
  let notes: unknown[] = [{ id: 'n1', noteDate: today(), body: '- Ownership', createdAt: 1, updatedAt: 1 }];
  invoke.mockImplementation(async (command) => {
    if (command === 'notes_list') return notes;
    if (command === 'note_remove') notes = [];
  });
  render(<QueryClientProvider client={new QueryClient()}><NotesView /></QueryClientProvider>);
  fireEvent.click(await screen.findByRole('button', { name: 'Delete the note for Today' }));

  const confirmation = within(screen.getByRole('alertdialog', { name: 'Delete this note?' }));
  expect(confirmation.getByText('Deleting the note for Today cannot be undone.')).toBeTruthy();
  expect(invoke).not.toHaveBeenCalledWith('note_remove', expect.anything());
  fireEvent.click(confirmation.getByRole('button', { name: 'Delete note' }));
  expect(screen.queryByRole('alertdialog')).toBeNull();
  await waitFor(() => expect(invoke).toHaveBeenCalledWith('note_remove', { id: 'n1' }));
  expect(await screen.findByText(/One note per day/)).toBeTruthy();
});

it('keeps the note and returns focus when deleting is cancelled', async () => {
  invoke.mockImplementation(async (command) => command === 'notes_list'
    ? [{ id: 'n1', noteDate: today(), body: '- Ownership', createdAt: 1, updatedAt: 1 }]
    : undefined);
  render(<QueryClientProvider client={new QueryClient()}><NotesView /></QueryClientProvider>);
  const remove = await screen.findByRole('button', { name: 'Delete the note for Today' });
  fireEvent.click(remove);
  fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Cancel' }));

  expect(screen.queryByRole('alertdialog')).toBeNull();
  await waitFor(() => expect(document.activeElement).toBe(remove));
  expect(within(screen.getByRole('article', { name: 'Today' })).getByText('Ownership')).toBeTruthy();
  expect(invoke).not.toHaveBeenCalledWith('note_remove', expect.anything());
});
