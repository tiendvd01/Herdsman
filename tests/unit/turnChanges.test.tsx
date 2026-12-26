import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MessageList } from '@/components/conversation/MessageList';
import { conversationRows } from '@/components/conversation/conversationRows';
import { TooltipProvider } from '@/components/ui/tooltip';
import type { AgentEvent } from '@/lib/types';
import { useSessionStore } from '@/stores/useSessionStore';

const sessionId = 'turn-changes';
const store = useSessionStore.getState();
type EventOf<Type extends AgentEvent['type']> = Omit<Extract<AgentEvent, { type: Type }>, 'seq' | 'ts'>;
type TestEvent = {
  [Type in AgentEvent['type']]: EventOf<Type>;
}[AgentEvent['type']];

function apply(events: TestEvent[], from = 1) {
  store.applyEvents(sessionId, events.map((event, index) => ({ ...event, seq: from + index, ts: from + index })));
}

function edit(id: string, path: string, oldText: string, newText: string): TestEvent {
  return { type: 'tool_use', tool_use_id: id, tool: 'Edit', input: { file_path: path, old_string: oldText, new_string: newText } };
}

function result(id: string, isError = false): TestEvent {
  return { type: 'tool_result', tool_use_id: id, content: '', is_error: isError };
}

const done = { type: 'turn_end', interrupted: false } as const;

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return this.hasAttribute('data-index') ? 120 : 1200;
  });
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(1200);
});

afterEach(() => {
  cleanup();
  store.release(sessionId);
  vi.restoreAllMocks();
});

it('shows the completed Codex turn diff per file without counting individual edits again', async () => {
  const patch = [
    'diff --git a/src/app.ts b/src/app.ts',
    '--- a/src/app.ts',
    '+++ b/src/app.ts',
    '@@ -1 +1 @@',
    '-original app',
    '+finished app',
    'diff --git a/src/delete.ts b/src/delete.ts',
    '--- a/src/delete.ts',
    '+++ /dev/null',
    '@@ -1 +0,0 @@',
    '-deleted text',
  ].join('\n');
  const events: TestEvent[] = [
    edit('edit', 'src/app.ts', 'original app', 'intermediate app'),
    result('edit'),
    { type: 'tool_use', tool_use_id: 'net', tool: 'Turn diff', input: { unified_diff: patch } },
    result('net'),
  ];
  apply(events);
  render(<MessageList sessionId={sessionId} working agentName="Codex" />, { wrapper: TooltipProvider });
  expect(screen.queryByText('2 files changed')).toBeNull();

  act(() => apply([done], events.length + 1));
  const summary = screen.getByText('2 files changed').closest('summary')!;
  expect(summary.textContent).toContain('+1 −2');
  const files = within(screen.getByRole('list', { name: 'Files changed in this turn' }));
  expect(files.getByText('src/delete.ts').closest('summary')?.textContent).toContain('+0 −1');
  fireEvent.click(files.getByText('src/app.ts'));
  const diff = within(files.getByTestId('diff'));
  expect(diff.getByText('finished app')).toBeTruthy();
  expect(diff.queryByText('intermediate app')).toBeNull();
  expect(diff.queryByText('deleted text')).toBeNull();
  fireEvent.click(summary);
  await waitFor(() => expect(screen.queryByRole('list', { name: 'Files changed in this turn' })).toBeNull());
  fireEvent.click(summary);
  expect(screen.getByRole('list', { name: 'Files changed in this turn' })).toBeTruthy();
});

it('groups successful recorded edits by path in replayed history and keeps turns separate', async () => {
  apply([
    { type: 'user_message', source: 'app', text: 'Update both files' },
    edit('first', '/project/src/app.ts', 'first version', 'second version'),
    result('first'),
    { type: 'permission_request', id: 'pause', tool: 'UserQuestion', input: {}, cwd: '/project' },
    { type: 'permission_resolved', id: 'pause', decision: 'allow', by: 'user' },
    edit('second', './src/app.ts', 'second version', 'third version'),
    result('second'),
    edit('failed', '/project/src/failed.ts', 'before', 'after'),
    result('failed', true),
    done,
    { type: 'user_message', source: 'app', text: 'Update the other file' },
    edit('third', '/project/src/other.ts', 'before', 'after'),
    result('third'),
    done,
  ]);
  render(<MessageList sessionId={sessionId} workDir="/project" working={false} agentName="Claude" />, { wrapper: TooltipProvider });
  const [first, second] = screen.getAllByText('1 file changed').map((label) => label.closest('summary')!);
  expect(first.textContent).toContain('+2 −2');
  expect(second.textContent).toContain('+1 −1');

  fireEvent.click(second);
  await waitFor(() => expect(screen.getAllByRole('list', { name: 'Files changed in this turn' })).toHaveLength(1));
  const files = within(screen.getByRole('list', { name: 'Files changed in this turn' }));
  expect(files.getAllByRole('listitem')).toHaveLength(1);
  fireEvent.click(files.getByText('src/app.ts'));
  expect(files.getAllByTestId('diff')).toHaveLength(2);
  expect(files.getByText('third version')).toBeTruthy();
});

it('uses an empty Codex net diff and skips interrupted or failed turns', () => {
  apply([
    edit('reverted', 'src/app.ts', 'before', 'after'),
    result('reverted'),
    { type: 'tool_use', tool_use_id: 'net', tool: 'Turn diff', input: { unified_diff: '' } },
    result('net'),
    done,
    edit('interrupted', 'src/app.ts', 'before', 'after'),
    result('interrupted'),
    { type: 'turn_end', interrupted: true },
    edit('failed-turn', 'src/app.ts', 'before', 'after'),
    result('failed-turn'),
    { ...done, is_error: true },
  ]);
  render(<MessageList sessionId={sessionId} working={false} agentName="Codex" />, { wrapper: TooltipProvider });
  expect(screen.queryByText(/files? changed/)).toBeNull();
});

it('counts a Write without treating its final newline as a second line', () => {
  apply([
    { type: 'tool_use', tool_use_id: 'write', tool: 'Write', input: { file_path: 'notes.md', content: 'one line\n' } },
    result('write'),
    done,
  ]);
  render(<MessageList sessionId={sessionId} working={false} agentName="Claude" />, { wrapper: TooltipProvider });
  expect(screen.getByText('1 file changed').closest('summary')?.textContent).toContain('+1 −0');
});

it('keeps work from before a Codex steer message in the same turn', () => {
  const { rows } = conversationRows([
    { kind: 'user', key: 'prompt', ts: 1, source: 'app', text: 'Initial work', images: [] },
    { kind: 'tool', key: 'edit', ts: 2, tool_use_id: 'edit', tool: 'Edit', input: {}, steps: 0 },
    { kind: 'user', key: 'steer', ts: 3, source: 'steer', text: 'One adjustment', images: [] },
    { kind: 'turn_end', key: 'done', ts: 4, interrupted: false },
  ]);
  expect(rows[rows.length - 1]).toMatchObject({ kind: 'message', turnStart: 1 });
  expect(rows[1]).toMatchObject({ kind: 'turn_summary', collapsible: true });
  expect(rows[2]).toMatchObject({ kind: 'activity', closed: true, foldKey: rows[1].key, end: { kind: 'turn_end' } });
});
