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

it('keeps the new session chats of each project, newest first, with their own choices', () => {
  const first = newSessionKey('p1');
  expect(newSessionChats(ui(), 'p1')).toEqual({ chats: [first], current: first });
  ui().showSession('p1', 's1');
  ui().openNewSession('p1', 'second');
  expect(newSessionChats(ui(), 'p1')).toEqual({ chats: ['second', first], current: 'second' });
  expect(ui().sessionByProject).toEqual({ p1: null });

  ui().setNewSession(first, { provider: 'codex' });
  ui().setNewSession(first, { place: { kind: 'worktree', path: '/tree' }, error: 'No agent' });
  ui().setNewSession('second', { startedAt: 5 });
  expect(ui().newSessions).toEqual({
    [first]: { ...NEW_SESSION, provider: 'codex', place: { kind: 'worktree', path: '/tree' }, error: 'No agent' },
    second: { ...NEW_SESSION, startedAt: 5 },
  });

  // Back to a chat: it keeps its place.
  ui().openNewSession('p1', first);
  expect(newSessionChats(ui(), 'p1')).toEqual({ chats: ['second', first], current: first });

  ui().removeNewSession('p1', 'second');
  expect(ui().newSessions.second).toBeUndefined();
  expect(newSessionChats(ui(), 'p1')).toEqual({ chats: [first], current: first });
  // An empty chat takes the place of the one on view.
  ui().removeNewSession('p1', first);
  const { chats, current } = newSessionChats(ui(), 'p1');
  expect(chats).toEqual([current]);
  expect(current).toMatch(/^new-session:p1:/);
  expect(newSessionChats(ui(), 'p2')).toEqual({ chats: [newSessionKey('p2')], current: newSessionKey('p2') });
  expect(localStorage.getItem('herdsman-ui')).not.toMatch(/newSession/);
});

it('keeps theme, fonts and widths of version 5 and drops its workspaces', async () => {
  const kept = {
    projectId: 'p1', theme: 'dark', darkTheme: 'dark', uiFont: 'inter', codeFont: 'menlo', codeFontSize: 14,
    sidebarWidth: 300, rightWidth: 420, zoom: 1.2, rightTab: 'files',
  };
  localStorage.setItem('herdsman-ui', JSON.stringify({ version: 5, state: {
    ...kept, zoom: 1.1, workspaceId: 'w1', sessionByWorkspace: { w1: 's1' }, recentWorkspaceIds: ['w1'], reopenedWorkspaceIds: ['w1'],
    collapsed: { p1: true }, workspaceTerminalNames: { t1: 'Server' }, viewedCompletions: { s1: 'turn:4' },
  } }));
  await useUiStore.persist.rehydrate();
  expect(ui()).toMatchObject({ ...kept, sessionByProject: {}, collapsed: {}, viewedCompletions: {} });

  ui().showSession('p1', null);
  const saved = JSON.parse(localStorage.getItem('herdsman-ui')!);
  expect(saved).toMatchObject({ version: 7, state: { ...kept, sessionByProject: { p1: null } } });
  expect(JSON.stringify(saved)).not.toContain('orkspaceId');
});
