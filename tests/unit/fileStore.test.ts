import { beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import { isDirty, useFileStore, type FileItem } from '@/stores/useFileStore';

vi.mock('@/lib/api', () => ({
  api: { projectFileRead: vi.fn(), projectFileSave: vi.fn(), sessionFileRead: vi.fn() },
  errMsg: (error: Error) => error.message,
}));

const project = { projectId: 'p1' };
const inSession = (sessionId: string) => ({ projectId: 'p1', sessionId });
const file = (view: string) => useFileStore.getState().items[view] as FileItem;

beforeEach(() => {
  useFileStore.setState({ items: {}, opened: null, question: null });
  vi.resetAllMocks();
});

describe('files of the drawer', () => {
  it('reads a file once while it loads and keeps its draft when it is opened again', async () => {
    vi.mocked(api.projectFileRead).mockResolvedValue({ text: 'before', writable: true });
    const store = useFileStore.getState();
    await Promise.all([store.openFile('s1', inSession('s1'), 'src/test.txt'), store.openFile('s1', inSession('s1'), 'src/test.txt')]);
    expect(api.projectFileRead).toHaveBeenCalledTimes(1);
    expect(file('s1')).toMatchObject({ name: 'test.txt', draft: 'before' });
    const { id } = file('s1');

    store.edit('s1', 'draft');
    await store.openFile('s1', inSession('s1'), 'src/test.txt', { line: 3 });
    expect(file('s1')).toMatchObject({ id, draft: 'draft', position: { line: 3 } });
    expect(useFileStore.getState().question).toBeNull();
  });

  it('refreshes a file without edits and keeps edits made during a refresh', async () => {
    const read = vi.mocked(api.projectFileRead);
    read.mockResolvedValue({ text: 'before', writable: true });
    const store = useFileStore.getState();
    await store.openFile('s1', inSession('s1'), 'test.txt');

    read.mockResolvedValueOnce({ text: 'external', writable: true });
    await store.refresh('s1');
    expect(read).toHaveBeenLastCalledWith(inSession('s1'), 'test.txt');
    expect(file('s1').draft).toBe('external');
    expect(isDirty(file('s1'))).toBe(false);

    let finishRead!: (document: { text: string; writable: boolean }) => void;
    read.mockReturnValueOnce(new Promise((resolve) => { finishRead = resolve; }));
    const refresh = store.openFile('s1', inSession('s1'), 'test.txt');
    store.edit('s1', 'my draft');
    finishRead({ text: 'new external change', writable: true });
    await refresh;
    expect(file('s1')).toMatchObject({ draft: 'my draft', document: { text: 'external' } });
  });

  it('keeps one file for each session, with its own draft', async () => {
    vi.mocked(api.projectFileRead).mockResolvedValue({ text: 'saved', writable: true });
    const store = useFileStore.getState();
    await store.openFile('s1', inSession('s1'), 'test.txt');
    store.edit('s1', 'draft in s1');
    await store.openFile('new-session:p1', project, 'test.txt');

    expect(useFileStore.getState().question).toBeNull();
    expect(file('new-session:p1').draft).toBe('saved');
    expect(file('new-session:p1').id).not.toBe(file('s1').id);
    store.close('new-session:p1');
    expect(file('new-session:p1')).toBeUndefined();
    expect(file('s1').draft).toBe('draft in s1');
  });

  it('takes a file from the conversation and from the file tree as one', async () => {
    vi.mocked(api.sessionFileRead).mockResolvedValue({ projectId: 'p1', path: 'src/test.txt', document: { text: 'saved', writable: true } });
    vi.mocked(api.projectFileRead).mockResolvedValue({ text: 'saved', writable: true });
    const store = useFileStore.getState();
    await store.openSessionFile('s1', '/worktrees/login/src/test.txt', () => true, { line: 7 });
    const { id } = file('s1');
    store.edit('s1', 'draft');

    await store.openFile('s1', inSession('s1'), 'src/test.txt');
    await store.openSessionFile('s1', 'src/test.txt', () => true);
    expect(file('s1')).toMatchObject({ id, folder: inSession('s1'), draft: 'draft', position: { line: 7 } });
    expect(useFileStore.getState().question).toBeNull();
  });

  it('does not open a file of the conversation that the user left meanwhile', async () => {
    vi.mocked(api.sessionFileRead).mockResolvedValue({ projectId: 'p1', path: 'test.txt', document: { text: 'saved', writable: true } });
    await useFileStore.getState().openSessionFile('s1', 'test.txt', () => false);
    expect(file('s1')).toBeUndefined();
  });

  it('keeps the draft when saving fails', async () => {
    vi.mocked(api.projectFileRead).mockResolvedValue({ text: 'saved', writable: true });
    const store = useFileStore.getState();
    await store.openFile('s1', inSession('s1'), 'test.txt');
    await store.openFile('s2', inSession('s2'), 'test.txt');
    store.edit('s2', 'changes');

    vi.mocked(api.projectFileSave).mockRejectedValueOnce(new Error('Conflict')).mockResolvedValueOnce(undefined);
    await expect(store.save('s2')).rejects.toThrow('Conflict');
    expect(isDirty(file('s2'))).toBe(true);
    await store.save('s2');
    expect(api.projectFileSave).toHaveBeenLastCalledWith(inSession('s2'), 'test.txt', 'saved', 'changes');
    expect(isDirty(file('s2'))).toBe(false);
    expect(file('s1').document?.text).toBe('saved');
  });
});
