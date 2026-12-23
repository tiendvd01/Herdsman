import { afterEach, expect, it } from 'vitest';
import { NEW_SESSION, useUiStore } from '@/stores/useUiStore';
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

it('keeps the choices of the new session chat of each project until they are cleared', () => {
  ui().setNewSession('p1', { engine: 'codex' });
  ui().setNewSession('p1', { place: { kind: 'worktree', path: '/tree' }, error: 'No agent' });
  ui().setNewSession('p2', { starting: true });
  expect(ui().newSessions).toEqual({
    p1: { ...NEW_SESSION, engine: 'codex', place: { kind: 'worktree', path: '/tree' }, error: 'No agent' },
    p2: { ...NEW_SESSION, starting: true },
  });
  ui().clearNewSession('p1');
  expect(ui().newSessions.p1).toBeUndefined();
  expect(localStorage.getItem('herdsman-ui')).not.toContain('newSessions');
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
