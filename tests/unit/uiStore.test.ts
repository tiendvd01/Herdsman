import { afterEach, expect, it } from 'vitest';
import { NEW_SESSION, newSessionChats, newSessionKey, useUiStore } from '@/stores/useUiStore';
import { testSession } from './testSession';

const ui = useUiStore.getState;
const initial = ui();

afterEach(() => {
  useUiStore.setState(initial, true);
  localStorage.clear();
});

it('keeps a session, the new session chat or nothing on view for each project', () => {
  ui().selectProject('p1');
  expect(ui()).toMatchObject({ projectId: 'p1', sessionByProject: {} });

  ui().showSession('p1', 's1');
  ui().setScreen('notes');
  ui().showSession('p2', null);
  expect(ui()).toMatchObject({ projectId: 'p2', screen: 'projects', sessionByProject: { p1: 's1', p2: null } });

  ui().selectProject('p1');
  expect(ui()).toMatchObject({ projectId: 'p1', sessionByProject: { p1: 's1', p2: null } });
});

it('shows the new session chat after the session on view closed, and the first of the list in another project', () => {
  ui().showSession('p2', 's2');
  ui().showSession('p1', 's1');

  ui().sessionClosed(testSession({ id: 'other', project_id: 'p1' }));
  expect(ui().sessionByProject).toEqual({ p1: 's1', p2: 's2' });
  ui().sessionClosed(testSession({ id: 's1', project_id: 'p1' }));
  ui().sessionClosed(testSession({ id: 's2', project_id: 'p2' }));
  expect(ui().sessionByProject).toEqual({ p1: null });
  expect('p2' in ui().sessionByProject).toBe(false);
});

it('opens a row for each new session chat, newest first, with its own choices', () => {
  const first = newSessionChats(ui(), 'p1').next;
  ui().showSession('p1', 's1');
  ui().openNewSession('p1', first);
  const second = newSessionChats(ui(), 'p1').next;
  expect(second).not.toBe(first);
  ui().openNewSession('p1', second);
  expect(newSessionChats(ui(), 'p1')).toMatchObject({ rows: [second, first], current: second });
  expect(ui().sessionByProject).toEqual({ p1: null });

  ui().setNewSession(first, { engine: 'codex' });
  ui().setNewSession(first, { place: { kind: 'worktree', path: '/tree' }, error: 'No agent' });
  ui().setNewSession(second, { startedAt: 5 });
  expect(ui().newSessions).toEqual({
    [first]: { ...NEW_SESSION, engine: 'codex', place: { kind: 'worktree', path: '/tree' }, error: 'No agent' },
    [second]: { ...NEW_SESSION, startedAt: 5 },
  });

  // Back to a row: it keeps its place, and the next chat stays the one without a row.
  const next = newSessionChats(ui(), 'p1').next;
  ui().openNewSession('p1', first);
  expect(newSessionChats(ui(), 'p1')).toEqual({ rows: [second, first], next, current: first });

  ui().removeNewSession('p1', first);
  expect(ui().newSessions[first]).toBeUndefined();
  expect(newSessionChats(ui(), 'p1')).toEqual({ rows: [second], next, current: next });
  ui().removeNewSession('p1', second);
  expect(newSessionChats(ui(), 'p1')).toEqual({ rows: [], next, current: next });
  expect(newSessionChats(ui(), 'p2')).toEqual({ rows: [], next: newSessionKey('p2'), current: newSessionKey('p2') });
  expect(localStorage.getItem('herdsman-ui')).not.toMatch(/newSession/);
});

it('keeps theme, fonts and widths of version 5 and drops its workspaces', async () => {
  const kept = {
    projectId: 'p1', theme: 'dark', darkTheme: 'dark', uiFont: 'inter', codeFont: 'menlo', codeFontSize: 14,
    sidebarWidth: 300, rightWidth: 420, zoom: 1.1, rightTab: 'files',
  };
  localStorage.setItem('herdsman-ui', JSON.stringify({ version: 5, state: {
    ...kept, workspaceId: 'w1', sessionByWorkspace: { w1: 's1' }, recentWorkspaceIds: ['w1'], reopenedWorkspaceIds: ['w1'],
    collapsed: { p1: true }, workspaceTerminalNames: { t1: 'Server' }, viewedCompletions: { s1: 'turn:4' },
  } }));
  await useUiStore.persist.rehydrate();
  expect(ui()).toMatchObject({ ...kept, sessionByProject: {}, collapsed: {}, viewedCompletions: {} });

  ui().showSession('p1', null);
  const saved = JSON.parse(localStorage.getItem('herdsman-ui')!);
  expect(saved).toMatchObject({ version: 6, state: { ...kept, sessionByProject: { p1: null } } });
  expect(JSON.stringify(saved)).not.toContain('orkspaceId');
});
