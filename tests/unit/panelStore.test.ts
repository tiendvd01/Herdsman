import { beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import { isDirty, usePanelStore } from '@/stores/usePanelStore';
import { fileOnView, resetPanels } from './testPanel';

vi.mock('@/lib/api', () => ({
  api: { absoluteFileRead: vi.fn(), absoluteFileSave: vi.fn(), projectFileRead: vi.fn(), projectFileSave: vi.fn(), sessionFileRead: vi.fn() },
  errMsg: (error: Error) => error.message,
}));

const store = usePanelStore.getState();
const project = { projectId: 'p1' };
const inSession = (sessionId: string) => ({ projectId: 'p1', sessionId });
const file = (view: string) => fileOnView(view)!;
/** The names of the tabs, with ~ before a temporary one and * after the one on view. */
const tabs = (view: string) => {
  const panel = usePanelStore.getState().panels[view];
  return panel?.tabs.map((tab) => `${tab.kind === 'file' && tab.temporary ? '~' : ''}${tab.kind === 'file' ? tab.name : tab.id}${tab.id === panel.active ? '*' : ''}`);
};
const open = (path: string, view = 's1') => store.openFile(view, inSession(view), path);

beforeEach(() => {
  resetPanels();
  vi.resetAllMocks();
  vi.mocked(api.projectFileRead).mockResolvedValue({ text: 'saved', writable: true });
});

describe('the files of a session', () => {
  it('reads a file once while it loads and keeps its draft when it is opened again', async () => {
    await Promise.all([open('src/test.txt'), open('src/test.txt')]);
    expect(api.projectFileRead).toHaveBeenCalledTimes(1);
    expect(file('s1')).toMatchObject({ name: 'test.txt', draft: 'saved' });
    const { id } = file('s1');

    store.edit('s1', id, 'draft');
    await store.openFile('s1', inSession('s1'), 'src/test.txt', { line: 3 });
    expect(file('s1')).toMatchObject({ id, draft: 'draft', position: { line: 3 } });
    expect(usePanelStore.getState().question).toBeNull();
  });

  it('refreshes a file without edits and keeps edits made during a refresh', async () => {
    const read = vi.mocked(api.projectFileRead);
    await open('test.txt');
    const { id } = file('s1');

    read.mockResolvedValueOnce({ text: 'external', writable: true });
    await store.refresh('s1', id);
    expect(read).toHaveBeenLastCalledWith(inSession('s1'), 'test.txt');
    expect(file('s1').draft).toBe('external');
    expect(isDirty(file('s1'))).toBe(false);

    let finishRead!: (document: { text: string; writable: boolean }) => void;
    read.mockReturnValueOnce(new Promise((resolve) => { finishRead = resolve; }));
    const refresh = open('test.txt');
    store.edit('s1', id, 'my draft');
    finishRead({ text: 'new external change', writable: true });
    await refresh;
    expect(file('s1')).toMatchObject({ draft: 'my draft', document: { text: 'external' } });
  });

  it('keeps the tabs of each session, with their own drafts', async () => {
    await open('test.txt');
    store.edit('s1', file('s1').id, 'draft in s1');
    await store.openFile('new-session:p1', project, 'test.txt');

    expect(usePanelStore.getState().question).toBeNull();
    expect(file('new-session:p1').draft).toBe('saved');
    store.close('new-session:p1', file('new-session:p1').id);
    expect(tabs('new-session:p1')).toEqual([]);
    expect(file('s1').draft).toBe('draft in s1');
    store.release('s1');
    expect(tabs('s1')).toBeUndefined();
  });

  it('takes a file from the conversation and from the file tree as one', async () => {
    vi.mocked(api.sessionFileRead).mockResolvedValue({ projectId: 'p1', path: 'src/test.txt', document: { text: 'saved', writable: true } });
    await store.openSessionFile('s1', '/worktrees/login/src/test.txt', () => true, { line: 7 });
    const { id } = file('s1');
    store.edit('s1', id, 'draft');

    await open('src/test.txt');
    await store.openSessionFile('s1', 'src/test.txt', () => true);
    expect(tabs('s1')).toEqual(['test.txt*']);
    expect(file('s1')).toMatchObject({ id, folder: inSession('s1'), draft: 'draft', position: { line: 7 } });
  });

  it('does not open a file of the conversation that the user left meanwhile', async () => {
    vi.mocked(api.sessionFileRead).mockResolvedValue({ projectId: 'p1', path: 'test.txt', document: { text: 'saved', writable: true } });
    await store.openSessionFile('s1', 'test.txt', () => false);
    expect(tabs('s1')).toBeUndefined();
  });

  it('keeps the draft when saving fails', async () => {
    await open('test.txt');
    await open('test.txt', 's2');
    const { id } = file('s2');
    store.edit('s2', id, 'changes');

    vi.mocked(api.projectFileSave).mockRejectedValueOnce(new Error('Conflict')).mockResolvedValueOnce(undefined);
    await expect(store.save('s2', id)).rejects.toThrow('Conflict');
    expect(isDirty(file('s2'))).toBe(true);
    await store.save('s2', id);
    expect(api.projectFileSave).toHaveBeenLastCalledWith(inSession('s2'), 'test.txt', 'saved', 'changes');
    expect(isDirty(file('s2'))).toBe(false);
    expect(file('s1').document?.text).toBe('saved');
  });

  it.each([null, inSession('s1')])('saves a file outside the folder by its path, with the folder %o', async (folder) => {
    vi.mocked(api.absoluteFileRead).mockResolvedValue({ text: 'saved', writable: true });
    await store.openFile('s1', folder, '/notes/todo.md');
    const { id } = file('s1');
    store.edit('s1', id, 'changes');
    await store.save('s1', id);
    expect(api.absoluteFileSave).toHaveBeenCalledExactlyOnceWith('/notes/todo.md', 'saved', 'changes');
    expect(api.projectFileSave).not.toHaveBeenCalled();
    expect(isDirty(file('s1'))).toBe(false);
  });
});

describe('tabs', () => {
  it('replaces the temporary file until the user keeps it or types in it', async () => {
    await open('a.ts');
    store.openFiles('s1');
    await open('b.ts');
    expect(tabs('s1')).toEqual(['~b.ts*', 'files']);

    store.keep('s1', file('s1').id);
    await open('c.ts');
    expect(tabs('s1')).toEqual(['b.ts', 'files', '~c.ts*']);
    store.edit('s1', file('s1').id, 'typed');
    await open('d.ts');
    expect(tabs('s1')).toEqual(['b.ts', 'files', 'c.ts', '~d.ts*']);
    expect(usePanelStore.getState().question).toBeNull();
    // An open file comes on view where it is.
    await open('b.ts');
    expect(tabs('s1')).toEqual(['b.ts*', 'files', 'c.ts', '~d.ts']);
  });

  it('shows the next tab when the one on view closes, and the same one when another closes', async () => {
    await open('a.ts');
    store.keep('s1', file('s1').id);
    store.openFiles('s1');
    store.openDiff('s1');
    store.openLog('s1');
    store.select('s1', 'files');
    store.close('s1', 'files');
    expect(tabs('s1')).toEqual(['a.ts', 'diff*', 'log']);
    store.close('s1', 'log');
    expect(tabs('s1')).toEqual(['a.ts', 'diff*']);
    store.close('s1', 'diff');
    expect(tabs('s1')).toEqual(['a.ts*']);
  });

  it('keeps what the Diff tab compares, but shows a file that is not committed among the uncommitted ones', () => {
    const scope = { kind: 'branch', base: 'main' } as const;
    const diff = () => usePanelStore.getState().panels.s1!.tabs[0];
    store.openDiff('s1');
    store.setScope('s1', scope);
    store.openDiff('s1');
    expect(diff()).toMatchObject({ scope });
    store.openDiff('s1', { path: 'a.ts', area: 'staged' });
    expect(diff()).toMatchObject({ scope: { kind: 'uncommitted' }, target: { path: 'a.ts', area: 'staged' } });
    expect(tabs('s1')).toEqual(['diff*']);
  });

  it('asks about every file with edits, one after the other, and closes nothing when the user cancels', async () => {
    for (const path of ['a.ts', 'b.ts']) {
      await open(path);
      store.edit('s1', file('s1').id, 'edited');
    }
    const then = vi.fn();
    const asked = () => {
      const { question, panels } = usePanelStore.getState();
      const tab = panels.s1!.tabs.find(({ id }) => id === question?.id);
      return tab?.kind === 'file' ? tab.name : null;
    };
    const answer = () => {
      const question = usePanelStore.getState().question!;
      store.edit('s1', question.id, 'saved');
      usePanelStore.setState({ question: null });
      question.then();
    };
    store.leave('s1', then);
    expect(asked()).toBe('a.ts');
    answer();
    expect(asked()).toBe('b.ts');
    expect(then).not.toHaveBeenCalled();
    answer();
    expect(then).toHaveBeenCalledOnce();
    expect(tabs('s1')).toEqual(['a.ts', 'b.ts*']);

    store.edit('s1', file('s1').id, 'edited again');
    const { id } = file('s1');
    // Only its own edits matter to a tab.
    store.close('s1', usePanelStore.getState().panels.s1!.tabs[0].id);
    expect(tabs('s1')).toEqual(['b.ts*']);
    store.close('s1', id);
    expect(asked()).toBe('b.ts');
    expect(tabs('s1')).toEqual(['b.ts*']);
  });

  it('comes back after a restart, and reads the files again', async () => {
    await open('src/a.md');
    store.setPreview('s1', file('s1').id, true);
    store.openDiff('s1', { path: 'a.md', area: 'staged' });
    store.setScope('s1', { kind: 'commit', id: 'c1', shortId: 'c1', subject: 'First' });
    await open('b.ts', 's2');
    store.close('s2', file('s2').id);

    const saved = localStorage.getItem('herdsman-panel')!;
    expect(saved).not.toContain('saved');
    resetPanels();
    localStorage.setItem('herdsman-panel', saved);
    await usePanelStore.persist.rehydrate();
    expect(tabs('s1')).toEqual(['~a.md', 'diff*']);
    expect(usePanelStore.getState().panels.s1!.tabs[1]).toEqual({ kind: 'diff', id: 'diff', scope: { kind: 'commit', id: 'c1', shortId: 'c1', subject: 'First' } });
    expect(tabs('s2')).toBeUndefined();

    await open('src/a.md');
    expect(file('s1')).toMatchObject({ preview: true, document: { text: 'saved' }, draft: 'saved' });
  });
});
