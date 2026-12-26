// The editor of a file with the keys of Vim: its modes, the commands that save and close, the clipboard, and who gets the keys.
import { EditorView } from '@codemirror/view';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { FileEditor } from '@/components/files/FileEditor';
import { UnsavedEditsDialog } from '@/components/files/UnsavedEditsDialog';
import { Toaster } from '@/components/ui/toast';
import { TooltipProvider } from '@/components/ui/tooltip';
import { api } from '@/lib/api';
import { usePanelStore } from '@/stores/usePanelStore';
import { useUiStore } from '@/stores/useUiStore';
import { fileOnView, mockTextSize, resetPanels, showOnly } from './testPanel';

const folder = { projectId: 'project', sessionId: 's1' };
const ON_DISK = 'let first = 1;\nlet second = 2;\n';
const copied = vi.fn(async () => {});

/** Shows the file on view of session s1. */
function Editor() {
  usePanelStore((state) => state.panels);
  const file = fileOnView('s1');
  return file && <FileEditor view="s1" file={file} folder={folder} controls={null} />;
}

function openFile({ writable = true } = {}) {
  vi.spyOn(api, 'projectFileRead').mockResolvedValue({ text: ON_DISK, writable });
  showOnly('s1', { kind: 'file', id: 'file', folder, path: 'notes.txt', name: 'notes.txt', document: { text: ON_DISK, writable }, draft: ON_DISK });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TooltipProvider><Editor /><UnsavedEditsDialog /><Toaster /></TooltipProvider>
    </QueryClientProvider>,
  );
  act(() => contents().focus());
}

const contents = () => screen.getByLabelText('File contents');
const editor = () => EditorView.findFromDOM(contents().closest<HTMLElement>('.cm-editor')!)!;
const text = () => editor().state.sliceDoc();
const mode = () => document.querySelector('.cm-vim-panel')?.textContent;
const question = () => screen.queryByRole('dialog', { name: 'Save changes to notes.txt?' });

/** Presses keys. The page writes a letter that nothing takes, which jsdom does not do. */
function press(...keys: string[]) {
  for (const key of keys) {
    const taken = !fireEvent.keyDown(contents(), key.startsWith('Ctrl+') ? { key: key.slice(5), ctrlKey: true } : { key });
    if (!taken && key.length === 1) act(() => editor().dispatch(editor().state.replaceSelection(key), { userEvent: 'input.type' }));
  }
}
function command(line: string) {
  press(':');
  const input = document.querySelector<HTMLInputElement>('.cm-vim-panel input')!;
  input.value = line;
  fireEvent.keyDown(input, { key: 'Enter', keyCode: 13 });
}

beforeEach(() => {
  mockTextSize();
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  vi.spyOn(api, 'secureInput').mockResolvedValue(undefined);
  vi.spyOn(api, 'projectFileSave').mockResolvedValue(undefined);
  vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { clipboard: { writeText: copied } }));
  copied.mockClear();
  useUiStore.setState({ vimMode: true });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  resetPanels();
  useUiStore.setState({ vimMode: false });
});

it('starts in normal mode, where keys are commands, and "jk" leads back to it', () => {
  openFile();
  expect(mode()).toContain('NORMAL');
  press('Ctrl+k', 'Ctrl+h', 'Ctrl+t', 'Q');
  expect(text()).toBe(ON_DISK);
  press('w', 'c', 'w', 'o', 'n', 'e');
  expect(mode()).toContain('INSERT');
  press('j', 'k');
  expect(mode()).toContain('NORMAL');
  expect(text()).toBe('let one = 1;\nlet second = 2;\n');
  expect(fileOnView('s1')).toMatchObject({ draft: text(), temporary: false });
});

it('undoes what was written in insert mode in one step, with the command that led there', () => {
  openFile();
  const now = vi.spyOn(Date, 'now');
  /** Writes after a pause, which is where CodeMirror starts a new step. */
  const write = (...keys: string[]) => {
    now.mockReturnValue(Date.now() + 5000);
    press(...keys);
  };
  press('x');
  const before = text();
  write('c', 'w', 'o', 'n', 'e');
  write('Enter', 't', 'w', 'o');
  press('Escape');
  expect(text()).toMatch(/^one\ntwo/);
  press('u');
  expect(text()).toBe(before);
  press('Ctrl+r');
  expect(text()).toMatch(/^one\ntwo/);
  press('u', 'i', 'a', 'Escape');
  expect(text()).toBe(`a${before}`);
  press('u');
  expect(text()).toBe(before);
  press('u');
  expect(text()).toBe(ON_DISK);
});

it('moves in a read-only file and leaves its text alone', () => {
  openFile({ writable: false });
  // Without this the page gives it no focus, and so no keys.
  expect(contents().getAttribute('contenteditable')).toBe('true');
  press('w');
  expect(editor().state.selection.main.head).toBe(4);
  press('d', 'd', 'x', 'i', 'a');
  expect(text()).toBe(ON_DISK);
  expect(mode()).toContain('NORMAL');
});

it('saves with ":w" and closes with ":q", which asks about unsaved edits', async () => {
  openFile();
  press('d', 'd');
  command('w');
  expect(api.projectFileSave).toHaveBeenCalledExactlyOnceWith(folder, 'notes.txt', ON_DISK, 'let second = 2;\n');
  await waitFor(() => expect(fileOnView('s1')).toMatchObject({ saving: false, document: { text: 'let second = 2;\n' } }));

  press('x');
  command('q');
  fireEvent.click(within(question()!).getByRole('button', { name: 'Cancel' }));
  await waitFor(() => expect(document.activeElement).toBe(contents()));
  expect(text()).toBe('et second = 2;\n');

  command('q!');
  expect(question()).toBeNull();
  expect(fileOnView('s1')).toBeUndefined();
  expect(api.projectFileSave).toHaveBeenCalledOnce();
});

it.each(['wq', 'x'])('closes with ":%s" once the file is saved, and keeps it open when that fails', async (line) => {
  vi.mocked(api.projectFileSave).mockRejectedValueOnce({ message: 'This file changed on disk.' });
  openFile();
  press('x');
  command(line);
  expect(await screen.findByText('This file changed on disk.')).toBeTruthy();
  expect(question()).toBeNull();
  expect(fileOnView('s1')).toMatchObject({ draft: ON_DISK.slice(1), document: { text: ON_DISK } });
  command(line);
  await waitFor(() => expect(fileOnView('s1')).toBeUndefined());
  expect(api.projectFileSave).toHaveBeenLastCalledWith(folder, 'notes.txt', ON_DISK, ON_DISK.slice(1));
  expect(question()).toBeNull();
});

it('puts on the clipboard what goes into no named register', () => {
  openFile();
  press('"', 'a', 'y', 'y');
  expect(copied).not.toHaveBeenCalled();
  press('y', 'y', 'd', 'w');
  expect(copied.mock.calls.flat()).toEqual(['let first = 1;\n', 'let ']);
});

it('keeps keys from programs that compose letters, except in insert mode and without the focus', async () => {
  openFile();
  const calls = () => vi.mocked(api.secureInput).mock.calls.flat();
  await waitFor(() => expect(calls()).toEqual([true]));
  press('i', 'a');
  expect(calls()).toEqual([true, false]);
  press('Escape', 'v', 'w', 'Escape');
  expect(calls()).toEqual([true, false, true]);
  // The search is text again.
  press('/');
  await waitFor(() => expect(calls()).toEqual([true, false, true, false]));
  act(() => contents().focus());
  await waitFor(() => expect(calls()).toHaveLength(5));
  act(() => usePanelStore.getState().release('s1'));
  expect(calls()).toEqual([true, false, true, false, true, false]);
});

it('has the keys of a text field until the user turns Vim keys on, also with unsaved edits', () => {
  useUiStore.setState({ vimMode: false });
  openFile();
  press('d', 'd');
  expect(text()).toBe(`dd${ON_DISK}`);
  expect(mode()).toBeUndefined();
  expect(api.secureInput).not.toHaveBeenCalled();

  act(() => useUiStore.getState().setVimMode(true));
  expect(mode()).toContain('NORMAL');
  expect(text()).toBe(`dd${ON_DISK}`);
  press('x');
  expect(fileOnView('s1')?.draft).toBe(`d${ON_DISK}`);
});
