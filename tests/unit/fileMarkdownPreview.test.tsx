import { EditorView } from '@codemirror/view';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FileEditor } from '@/components/files/FileEditor';
import { TooltipProvider } from '@/components/ui/tooltip';
import { openFindInView } from '@/lib/findInView';
import { api } from '@/lib/api';
import { useFileStore, type FileItem } from '@/stores/useFileStore';

const folder = { projectId: 'project', sessionId: 's1' };
const file: FileItem = {
  kind: 'file',
  id: 'readme',
  folder,
  path: 'docs/Readme.MD',
  name: 'Readme.MD',
  document: { text: '# On disk', writable: true },
  draft: '# Draft heading\n\n| Name |\n| --- |\n| Example |\n\n<img src=x onerror="alert(1)">',
};

/** Shows the file that is in the drawer of session s1. */
function Editor() {
  const item = useFileStore((state) => state.items.s1);
  return item?.kind === 'file' && <FileEditor view="s1" file={item} folder={folder} controls={null} />;
}

function openFile(item?: FileItem) {
  if (item) useFileStore.setState({ items: { s1: item } });
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <TooltipProvider><Editor /></TooltipProvider>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  useFileStore.setState({ items: {} });
});

describe('Markdown file preview', () => {
  it('renders the draft and keeps the original editor mounted when switching modes', () => {
    openFile(file);
    const editor = screen.getByLabelText('File contents');
    fireEvent.click(screen.getByRole('button', { name: 'Preview' }));

    expect(screen.getByRole('heading', { name: 'Draft heading' })).toBeTruthy();
    expect(screen.getByRole('table')).toBeTruthy();
    expect(screen.queryByRole('img')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Source' }));
    expect(screen.getByLabelText('File contents')).toBe(editor);
    expect(screen.queryByRole('heading', { name: 'Draft heading' })).toBeNull();
  });

  it('highlights Markdown source and retains preview when the editor remounts', async () => {
    const { container, unmount } = openFile(file);
    await waitFor(() => {
      const heading = [...container.querySelectorAll('.syntax-heading')].find((token) => token.textContent?.includes('Draft heading'));
      expect(heading).toBeTruthy();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Preview' }));
    unmount();

    openFile();
    expect(screen.getByRole('heading', { name: 'Draft heading' })).toBeTruthy();
  });

  it('keeps controls unavailable for non-Markdown files and failed loads', () => {
    const other = openFile({ ...file, path: 'notes.txt', name: 'notes.txt' });
    expect(screen.queryByRole('button', { name: 'Preview' })).toBeNull();
    other.unmount();

    openFile({ ...file, document: undefined, draft: undefined, loadError: 'Unable to read file' });
    expect(screen.getByText('Unable to read file')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Preview' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Download' })).toBeNull();
  });

  it('downloads the exact draft and allows retry without leaving preview', async () => {
    const download = vi.spyOn(api, 'projectMarkdownDownload')
      .mockRejectedValueOnce(new Error('Permission denied'))
      .mockResolvedValueOnce(undefined);
    openFile(file);
    fireEvent.click(screen.getByRole('button', { name: 'Preview' }));
    const button = screen.getByRole<HTMLButtonElement>('button', { name: 'Download' });
    fireEvent.click(button);

    await waitFor(() => expect(button.disabled).toBe(false));
    expect(screen.getByRole('heading', { name: 'Draft heading' })).toBeTruthy();
    fireEvent.click(button);
    await waitFor(() => expect(download).toHaveBeenCalledTimes(2));
    expect(download).toHaveBeenLastCalledWith(folder, file.path, file.draft);
    await waitFor(() => expect(button.disabled).toBe(false));
  });

  it('can download an empty read-only document', async () => {
    const download = vi.spyOn(api, 'projectMarkdownDownload').mockResolvedValue(undefined);
    openFile({ ...file, folder: null, path: '/tmp/empty.markdown', document: { text: '', writable: false }, draft: '' });
    fireEvent.click(screen.getByRole('button', { name: 'Preview' }));
    expect(screen.getByText('This file is empty.')).toBeTruthy();
    const button = screen.getByRole<HTMLButtonElement>('button', { name: 'Download' });
    fireEvent.click(button);
    expect(download).toHaveBeenCalledWith({ projectId: '' }, '/tmp/empty.markdown', '');
    await waitFor(() => expect(button.disabled).toBe(false));
  });
});

it('moves the existing editor selection to a referenced location and clamps it to the draft', () => {
  const notes = { ...file, path: 'notes.txt', draft: 'first\nsecond' };
  openFile({ ...notes, position: { line: 2, column: 3 } });
  const editor = EditorView.findFromDOM(screen.getByLabelText('File contents'))!;
  expect(editor.state.selection.main.anchor).toBe('first\nse'.length);
  act(() => useFileStore.setState({ items: { s1: { ...notes, position: { line: 200, column: 50 } } } }));
  expect(EditorView.findFromDOM(screen.getByLabelText('File contents'))).toBe(editor);
  expect(editor.state.selection.main.anchor).toBe(notes.draft.length);
});

it('refreshes the mounted editor when the window regains focus', async () => {
  const read = vi.spyOn(api, 'projectFileRead').mockResolvedValue({ text: '# External change', writable: true });
  openFile({ ...file, draft: file.document!.text });
  const editor = EditorView.findFromDOM(screen.getByLabelText('File contents'))!;
  fireEvent.focus(window);
  await waitFor(() => expect(editor.state.sliceDoc()).toBe('# External change'));
  expect(read).toHaveBeenCalledWith(folder, file.path);
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Save' }).disabled).toBe(true);
});

it('finds rendered text and navigates matches without leaving Markdown preview', () => {
  openFile({ ...file, draft: '# Draft **heading**\n\nDraft heading' });
  fireEvent.click(screen.getByRole('button', { name: 'Preview' }));
  const preview = screen.getByRole('region', { name: 'Markdown preview' });

  act(() => { openFindInView(preview); });
  const input = screen.getByRole('searchbox', { name: 'Find in preview' });
  expect(document.activeElement).toBe(input);
  fireEvent.change(input, { target: { value: 'draft heading' } });
  expect(screen.getByText('1 of 2')).toBeTruthy();
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(screen.getByText('2 of 2')).toBeTruthy();
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(screen.getByText('1 of 2')).toBeTruthy();
  fireEvent.change(input, { target: { value: '**' } });
  expect(screen.getByText('No matches')).toBeTruthy();
  fireEvent.keyDown(input, { key: 'Escape' });
  expect(document.activeElement).toBe(preview);
  expect(screen.queryByRole('searchbox')).toBeNull();
  expect(screen.getByRole('heading', { name: 'Draft heading' })).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: 'Source' }));
  act(() => { openFindInView(screen.getByLabelText('File contents')); });
  expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Find' }));
});
