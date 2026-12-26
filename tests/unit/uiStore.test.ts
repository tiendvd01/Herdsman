import { afterEach, expect, it } from 'vitest';
import { NEW_SESSION, isAsleep, newSessionChats, newSessionKey, shownStatus, useUiStore } from '@/stores/useUiStore';
import { RIGHT } from '@/lib/layout';
import type { Session } from '@/lib/types';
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

it('keeps the mark of the last turn when a session goes to sleep', () => {
  const seen = testSession({ id: 'seen', completion_seq: 4 });
  const unseen = testSession({ id: 'unseen', completion_seq: 6 });
  ui().setStatus('seen', { state: 'idle', completionSeq: 4 });
  ui().setStatus('unseen', { state: 'idle', completionSeq: 6 });
  ui().acknowledgeCompletion(seen);
  const shown = (session: Session, live?: Parameters<typeof shownStatus>[1]) => shownStatus(session, live, ui().viewedCompletions[session.id]);
  const now = (session: Session) => shown(session, ui().statuses[session.id]);
  expect([seen, unseen].map(now)).toEqual(['idle', 'done']);

  // The sidecar says that it sleeps, without a turn.
  for (const id of ['seen', 'unseen']) ui().setStatus(id, { state: 'done', kind: 'asleep' });
  expect([seen, unseen].map((session) => [isAsleep(session, ui().statuses[session.id]), now(session)]))
    .toEqual([[true, 'idle'], [true, 'done']]);
  // After a restart only the stored session tells.
  const stored = (session: Session) => ({ ...session, status: 'done' as const, ended_at: 9, asleep: true });
  expect([seen, unseen].map((session) => shown(stored(session)))).toEqual(['idle', 'done']);
  ui().acknowledgeCompletion(stored(unseen));
  expect(shown(stored(unseen))).toBe('idle');

  // A settled or a stopped session is no sleep: its end is news.
  expect(isAsleep({ ...stored(seen), listed: false })).toBe(false);
  expect(shown({ ...seen, status: 'done', ended_at: 9 })).toBe('done');
  expect(isAsleep(stored(seen), { state: 'working' })).toBe(false);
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

it('keeps theme, fonts and the sidebar of version 5 and drops its workspaces', async () => {
  const kept = {
    projectId: 'p1', theme: 'dark', darkTheme: 'dark', uiFont: 'inter', codeFont: 'menlo', codeFontSize: 14,
    sidebarWidth: 300, zoom: 1.2,
  };
  localStorage.setItem('herdsman-ui', JSON.stringify({ version: 5, state: {
    ...kept, zoom: 1.1, rightWidth: 420, rightTab: 'files', workspaceId: 'w1', sessionByWorkspace: { w1: 's1' }, recentWorkspaceIds: ['w1'], reopenedWorkspaceIds: ['w1'],
    collapsed: { p1: true }, workspaceTerminalNames: { t1: 'Server' }, viewedCompletions: { s1: 'turn:4' },
  } }));
  await useUiStore.persist.rehydrate();
  // The side panel has files and changes now, so it starts with the width for them.
  expect(ui()).toMatchObject({ ...kept, rightWidth: RIGHT.def, sessionByProject: {}, viewedCompletions: {} });
  expect(ui()).not.toHaveProperty('collapsed');

  ui().showSession('p1', null);
  const saved = JSON.parse(localStorage.getItem('herdsman-ui')!);
  expect(saved).toMatchObject({ version: 8, state: { ...kept, sessionByProject: { p1: null } } });
  expect(JSON.stringify(saved)).not.toContain('orkspaceId');
});

it('puts the side panel over the session in a window without room for both, and beside it otherwise', () => {
  const width = window.innerWidth;
  try {
    window.innerWidth = 960;
    ui().setRightOpen(true);
    expect(ui()).toMatchObject({ rightOpen: true, panelMaximized: true });
    ui().setRightOpen(false);
    expect(ui()).toMatchObject({ rightOpen: false, panelMaximized: false });
    // A folded rail leaves enough.
    useUiStore.setState({ railOpen: false });
    ui().setRightOpen(true);
    expect(ui()).toMatchObject({ rightOpen: true, panelMaximized: false });
  } finally {
    window.innerWidth = width;
  }
});

it('shows the details of a thread until the user hides them, also with a state from before there were any', () => {
  const { merge, partialize } = useUiStore.persist.getOptions();
  const saved = partialize!(useUiStore.getInitialState()) as Record<string, unknown>;
  expect(saved).not.toHaveProperty('detailsOver');
  const { detailsOpen: _, ...older } = saved;
  expect(merge!(older, useUiStore.getInitialState())).toMatchObject({ detailsOpen: true, detailsOver: false });
  expect(merge!({ ...saved, detailsOpen: false }, useUiStore.getInitialState())).toMatchObject({ detailsOpen: false });
});
