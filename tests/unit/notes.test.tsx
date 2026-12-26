import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { NoteDialog } from '@/components/notes/NoteDialog';
import { NotesView } from '@/components/notes/NotesView';
import type { Note } from '@/lib/api';
import { startOfDay } from '@/lib/noteSchedule';
import { useUiStore } from '@/stores/useUiStore';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => true, invoke }));

const note = (id: string, values: Partial<Note> = {}): Note => ({
  id, question: `Why ${id}?`, answer: `Because of ${id}.`, dueAt: startOfDay() - 1, stability: null, difficulty: null, reviewedAt: null, createdAt: startOfDay(), ...values,
});
let notes: Note[];
let written: Note[] | Error;
const calls = (command: string) => invoke.mock.calls.filter(([name]) => name === command).map(([, args]) => args);

beforeEach(() => {
  notes = [];
  written = [];
  invoke.mockImplementation(async (command, args) => {
    if (command === 'notes_list') return structuredClone(notes);
    if (command === 'note_save') notes = notes.map((other) => other.id === args.note.id ? args.note : other);
    if (command === 'note_remove') notes = notes.filter(({ id }) => id !== args.id);
    if (command === 'note_write') {
      // Long enough to see that Claude writes.
      await new Promise((resolve) => setTimeout(resolve, 20));
      if (written instanceof Error) throw written;
      notes = [...written, ...notes];
      return written;
    }
  });
});
afterEach(() => {
  cleanup();
  invoke.mockReset();
  useUiStore.setState({ noteDialog: null, notesModel: 'haiku' });
});

const show = (view: React.ReactNode) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{view}</QueryClientProvider>);
const card = () => screen.getByRole('article');
const rows = (group: string) => within(screen.getByRole('region', { name: group })).getAllByRole('button').map(({ textContent }) => textContent);
const press = (key: string) => fireEvent.keyDown(document.activeElement!, { key });

it('asks for the notes that are due, one after the other, until each is known', async () => {
  notes = [note('later', { dueAt: startOfDay(Date.now(), 5) }), note('second'), note('first', { dueAt: startOfDay() - 2 })];
  show(<NotesView />);
  expect(await screen.findByRole('article', { name: 'Why first?' })).toBeTruthy();
  expect(rows('To review')).toEqual(['Why first?', 'Why second?']);
  expect(rows('Today')).toEqual(['Why later?Review in 5 days']);
  expect(within(card()).queryByText('Because of first.')).toBeNull();

  // The keys wait for the answer.
  await waitFor(() => expect(document.activeElement?.textContent).toBe('Show answer'));
  press('3');
  expect(calls('note_save')).toEqual([]);
  fireEvent.click(screen.getByRole('button', { name: 'Show answer' }));
  expect(within(card()).getByText('Because of first.')).toBeTruthy();
  expect(document.activeElement?.textContent).toBe('Good3in 2 days');

  press('1');
  expect(await screen.findByRole('article', { name: 'Why second?' })).toBeTruthy();
  expect(rows('To review')).toEqual(['Why second?', 'Why first?']);
  fireEvent.click(screen.getByRole('button', { name: 'Show answer' }));
  // A click into the text must not take the keys away.
  card().focus();
  press('4');
  expect(await screen.findByRole('article', { name: 'Why first?' })).toBeTruthy();
  expect(within(card()).queryByText('Because of first.')).toBeNull();
  expect(rows('Today')).toEqual(['Why later?Review in 5 days', 'Why second?Review in 8 days']);
  fireEvent.click(screen.getByRole('button', { name: 'Show answer' }));
  fireEvent.click(screen.getByRole('button', { name: /^Good/ }));

  expect(await screen.findByText('Nothing left to review today. The next note comes back tomorrow.')).toBeTruthy();
  expect(screen.queryByRole('region', { name: 'To review' })).toBeNull();
  expect(calls('note_save').map(({ note }) => [note.id, note.dueAt > Date.now()])).toEqual([['first', false], ['second', true], ['first', true]]);
});

it('goes on with the next note after the review of one that the user chose', async () => {
  notes = [note('second'), note('first', { dueAt: startOfDay() - 2 })];
  show(<NotesView />);
  fireEvent.click(await screen.findByRole('button', { name: 'Why second?' }));
  fireEvent.click(within(card()).getByRole('button', { name: 'Show answer' }));
  fireEvent.click(within(card()).getByRole('button', { name: /^Hard/ }));
  expect(await screen.findByRole('article', { name: 'Why first?' })).toBeTruthy();
});

it('shows a note that is not due with its answer, finds it by its text, and changes it', async () => {
  notes = [note('due'), note('later', { dueAt: startOfDay(Date.now(), 5), answer: 'An `RwLock` lets several read.' })];
  show(<NotesView />);
  await screen.findByRole('article', { name: 'Why due?' });
  fireEvent.change(screen.getByRole('textbox', { name: 'Search notes' }), { target: { value: 'rwlock' } });
  expect(within(card()).getByText('RwLock')).toBeTruthy();
  expect(within(card()).getByText('Next review in 5 days')).toBeTruthy();

  fireEvent.click(within(card()).getByRole('button', { name: 'Edit note' }));
  fireEvent.change(within(card()).getByRole('textbox', { name: 'Answer' }), { target: { value: ' An RwLock has many readers. ' } });
  fireEvent.click(within(card()).getByRole('button', { name: 'Save' }));
  expect(await within(card()).findByText('An RwLock has many readers.')).toBeTruthy();
  expect(calls('note_save')).toEqual([{ note: { ...notes[1], answer: 'An RwLock has many readers.' } }]);
  fireEvent.change(screen.getByRole('textbox', { name: 'Search notes' }), { target: { value: 'nothing like this' } });
  expect(screen.getByText('No notes match your search.')).toBeTruthy();
});

it('has Claude write notes from a few words, and shows them to check', async () => {
  written = [note('ownership', { dueAt: startOfDay(Date.now(), 1) })];
  useUiStore.setState({ notesModel: 'sonnet', noteDialog: {} });
  show(<NoteDialog />);
  const field = await screen.findByRole<HTMLTextAreaElement>('textbox', { name: 'What to remember' });
  fireEvent.change(field, { target: { value: ' ownership in Rust ' } });
  fireEvent.keyDown(field, { key: 'Enter' });
  expect(await screen.findByText('Claude is writing…')).toBeTruthy();

  expect(within(await screen.findByRole('group', { name: 'New notes' })).getByText('Because of ownership.')).toBeTruthy();
  expect(calls('note_write')).toEqual([{ material: 'ownership in Rust', model: 'sonnet', dueAt: startOfDay(Date.now(), 1) }]);
  expect(field.value).toBe('');

  // What it could not write about stays in the field.
  written = [];
  fireEvent.change(field, { target: { value: 'done' } });
  fireEvent.keyDown(field, { key: 'Enter' });
  await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Claude found nothing to remember here.'));
  expect(field.value).toBe('done');
  written = new Error('Claude took too long.');
  fireEvent.keyDown(field, { key: 'Enter' });
  expect((await screen.findByRole('alert')).textContent).toBe('Claude took too long.');
  expect([field.value, screen.getAllByRole('article').length]).toEqual(['done', 1]);
});

it('starts a new note from the selected text with the New Note shortcut (⌘⇧N / Ctrl+Shift+N), and gives the focus back', async () => {
  const { CommandDialog } = await import('@/components/command/CommandDialog');
  invoke.mockResolvedValue([]);
  show(<><p>A borrow lends a value.</p><button type="button">Send</button><CommandDialog /><NoteDialog /></>);
  const before = screen.getByRole('button', { name: 'Send' });
  before.focus();
  window.getSelection()!.selectAllChildren(screen.getByText('A borrow lends a value.'));
  const mac = /Mac/.test(navigator.platform);
  fireEvent.keyDown(window, { code: 'KeyN', key: 'N', shiftKey: true, metaKey: mac, ctrlKey: !mac });
  const field = await screen.findByRole<HTMLTextAreaElement>('textbox', { name: 'What to remember' });
  expect(field.value).toBe('A borrow lends a value.');
  fireEvent.keyDown(field, { key: 'Escape' });
  await waitFor(() => expect(document.activeElement).toBe(before));
});

it('deletes a note only after confirming that it cannot be undone', async () => {
  notes = [note('due')];
  show(<NotesView />);
  fireEvent.click(await screen.findByRole('button', { name: 'Delete note' }));
  const confirmation = within(screen.getByRole('alertdialog', { name: 'Delete this note?' }));
  expect(confirmation.getByText(/cannot be undone/)).toBeTruthy();
  expect(calls('note_remove')).toEqual([]);
  fireEvent.click(confirmation.getByRole('button', { name: 'Delete note' }));
  expect(await screen.findByText(/just before you forget it/)).toBeTruthy();
  expect(calls('note_remove')).toEqual([{ id: 'due' }]);
  expect(screen.queryByRole('alertdialog')).toBeNull();
});

it('keeps the note and returns focus when deleting is cancelled', async () => {
  notes = [note('due')];
  show(<NotesView />);
  const remove = await screen.findByRole('button', { name: 'Delete note' });
  fireEvent.click(remove);
  fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Cancel' }));
  expect(screen.queryByRole('alertdialog')).toBeNull();
  await waitFor(() => expect(document.activeElement).toBe(remove));
  expect(screen.getByRole('article', { name: 'Why due?' })).toBeTruthy();
  expect(calls('note_remove')).toEqual([]);
});
