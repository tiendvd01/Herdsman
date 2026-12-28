import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { createRef } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MessageList } from '@/components/conversation/MessageList';
import { TooltipProvider } from '@/components/ui/tooltip';
import { conversationRows } from '@/components/conversation/conversationRows';
import { openFindInView } from '@/lib/findInView';
import type { AgentEvent } from '@/lib/types';
import { usePanelStore } from '@/stores/usePanelStore';
import { useSessionStore } from '@/stores/useSessionStore';

const sessionId = 'activity-trace';
const subagentQueryClient = new QueryClient();
const store = useSessionStore.getState();
const tool = (seq: number, command: string): AgentEvent => ({
  type: 'tool_use', seq, ts: seq, tool_use_id: String(seq), tool: 'Bash', input: { command },
});

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return this.hasAttribute('data-index') ? 120 : 900;
  });
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(900);
});

afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
  store.release(sessionId);
});

it('keeps activity open through replies and preserves user choices across updates', () => {
  store.applyEvents(sessionId, [tool(1, 'echo one'), tool(2, 'echo two')]);
  render(<MessageList sessionId={sessionId} working agentName="Codex" />);
  const summary = screen.getByRole('button', { name: /Activity · 2 steps/ });
  expect(summary.getAttribute('aria-expanded')).toBe('true');
  const step = screen.getByRole('button', { name: /echo one/ });
  fireEvent.click(step);
  expect(step.getAttribute('aria-expanded')).toBe('true');

  act(() => store.applyEvents(sessionId, [
    { type: 'tool_result', seq: 3, ts: 3, tool_use_id: '1', content: 'failure detail', is_error: true },
    { type: 'tool_result', seq: 4, ts: 4, tool_use_id: '2', content: 'done', is_error: false },
  ]));
  expect(summary.getAttribute('aria-expanded')).toBe('true');
  act(() => store.applyEvents(sessionId, [
    tool(5, 'echo three'),
    { type: 'delta', seq: 6, ts: 6, message_id: 'reply', text: 'Working on it.' },
  ]));
  expect(summary.textContent).toContain('Failed');
  expect(summary.getAttribute('aria-expanded')).toBe('true');
  expect(screen.getByRole('button', { name: /echo one/ }).getAttribute('aria-expanded')).toBe('true');
  expect(screen.getByText('failure detail')).toBeTruthy();
  fireEvent.click(summary);

  act(() => store.applyEvents(sessionId, [
    { type: 'assistant_message', seq: 7, ts: 7, message_id: 'reply', blocks: [{ kind: 'text', text: 'Done.' }] },
    { type: 'turn_end', seq: 8, ts: 8, interrupted: false, duration_ms: 70000 },
  ]));
  const worked = screen.getByRole('button', { name: 'Worked for 1m 10s' });
  expect(worked.getAttribute('aria-expanded')).toBe('false');
  expect(screen.queryByRole('button', { name: /Activity · 3 steps/ })).toBeNull();
  expect(worked.compareDocumentPosition(screen.getByText('Done.')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  fireEvent.click(worked);
  const restored = screen.getByRole('button', { name: /Activity · 3 steps/ });
  expect(restored.getAttribute('aria-expanded')).toBe('false');
  fireEvent.click(restored);
  expect(within(screen.getByRole('list', { name: 'Activity steps' })).getByText('Status unknown')).toBeTruthy();
  fireEvent.click(worked);
  expect(screen.queryByRole('list', { name: 'Activity steps' })).toBeNull();
  expect(screen.getByText('Done.')).toBeTruthy();
});

it('replays each step once and keeps resolved questions and reply text as group boundaries', () => {
  const events: AgentEvent[] = [
    tool(1, 'first'),
    { type: 'permission_request', seq: 2, ts: 2, id: 'question', tool: 'UserQuestion', input: {}, cwd: '/' },
    { type: 'permission_resolved', seq: 3, ts: 3, id: 'question', decision: 'allow', by: 'user' },
    tool(4, 'second'),
    { type: 'assistant_message', seq: 5, ts: 5, message_id: 'reply', blocks: [
      { kind: 'thinking', text: 'Summary of earlier steps' },
      { kind: 'text', text: 'Progress update' },
      { kind: 'thinking', text: 'Summary of next steps' },
    ] },
    ...Array.from({ length: 7 }, (_, i) => tool(6 + i, `step ${i}`)),
    { type: 'assistant_message', seq: 13, ts: 13, message_id: 'answer', blocks: [
      { kind: 'text', text: 'Final answer' },
      { kind: 'thinking', text: 'Last thought' },
      { kind: 'text', text: 'Final details' },
    ] },
    { type: 'turn_end', seq: 14, ts: 14, interrupted: false, duration_ms: 8000 },
  ];
  const project = () => conversationRows(useSessionStore.getState().sessions[sessionId].items).rows;
  store.applyEvents(sessionId, events.slice(0, 6));
  store.applyEvents(sessionId, events.slice(5));
  const live = project();
  store.release(sessionId);
  store.applyEvents(sessionId, events);
  expect(project()).toEqual(live);
  expect(live.flatMap((row) => row.kind === 'activity' ? [row.steps.length] : [])).toEqual([1, 2, 8, 1]);
  const jumpToCitationRef = createRef<(source: string, text: string) => boolean>();
  render(<MessageList sessionId={sessionId} working={false} agentName="Claude" jumpToCitationRef={jumpToCitationRef} />);
  expect(screen.getByText('Final answer')).toBeTruthy();
  expect(screen.getByText('Final details')).toBeTruthy();
  expect(screen.queryByText('Progress update')).toBeNull();
  act(() => { openFindInView(screen.getByRole('region', { name: 'Conversation' })); });
  fireEvent.change(screen.getByRole('searchbox', { name: 'Find in conversation' }), { target: { value: 'Progress update' } });
  expect(screen.getByText('1 of 1 matches')).toBeTruthy();
  expect(screen.getByText('Progress update')).toBeTruthy();
  const worked = screen.getByRole('button', { name: 'Worked for 8s' });
  expect(worked.getAttribute('aria-expanded')).toBe('true');
  const thinking = screen.getByText('Summary of earlier steps').closest('details');
  expect(thinking?.open).toBe(true);
  fireEvent.click(within(thinking!).getByText('Thinking'));
  expect(thinking?.open).toBe(false);

  fireEvent.click(screen.getByRole('button', { name: 'Close find' }));
  fireEvent.click(worked);
  const progress = live.find((row) => row.kind === 'message' && row.blockStart === 1)!;
  const highlights = new Map<string, Set<Range>>();
  vi.stubGlobal('CSS', { ...globalThis.CSS, highlights });
  vi.stubGlobal('Highlight', Set);
  act(() => { expect(jumpToCitationRef.current?.(progress.key, 'Progress\nupdate')).toBe(true); });
  expect(screen.getByText('Progress update')).toBeTruthy();
  expect([...highlights.get('conversation-citation') ?? []].map(String)).toEqual(['Progress update']);
  vi.unstubAllGlobals();
});

it('keeps known interruption distinct from missing results and updates late results in place', () => {
  store.applyEvents(sessionId, [
    tool(1, 'first command'),
    { type: 'tool_result', seq: 2, ts: 2, tool_use_id: '1', content: '', status: 'Interrupted', is_error: false },
    tool(3, 'second command'),
    { type: 'turn_end', seq: 4, ts: 4, interrupted: true },
  ]);
  render(<MessageList sessionId={sessionId} working={false} agentName="Claude" />);
  fireEvent.click(screen.getByRole('button', { name: 'Activity · stopped' }));
  const steps = within(screen.getByRole('list', { name: 'Activity steps' }));
  expect(steps.getByText('Interrupted')).toBeTruthy();
  expect(steps.getByText('Status unknown')).toBeTruthy();

  act(() => store.applyEvents(sessionId, [
    { type: 'tool_result', seq: 5, ts: 5, tool_use_id: '3', content: 'OK', is_error: false },
  ]));
  expect(steps.getAllByRole('listitem')).toHaveLength(2);
  expect(steps.queryByText('Status unknown')).toBeNull();
  expect(steps.getByText('Succeeded')).toBeTruthy();
});

const edit = { file_path: 'README.md', old_string: 'before', new_string: 'after' };
const askToEdit = (seq: number, toolUseId: string): AgentEvent[] => [
  { type: 'permission_request', seq, ts: seq, id: `perm_${seq}`, tool: 'Edit', input: edit, cwd: '/', tool_use_id: toolUseId },
  { type: 'status', seq: seq + 1, ts: seq + 1, state: 'blocked', kind: 'permission' },
];
const activitySteps = () => within(screen.getByRole('list', { name: 'Activity steps' }));

it('shows the same rows for a question live and in a saved session', () => {
  const ask = { type: 'permission_request', id: 'perm_4', tool: 'UserQuestion', input: { questions: [] }, cwd: '/', tool_use_id: 'ask' } as const;
  const rows = (request: { type: 'history_checkpoint' } | typeof ask) => {
    store.release(sessionId);
    const events = [
      { type: 'user_message', text: 'Go', source: 'app' },
      { type: 'assistant_message', message_id: 'explains', blocks: [{ kind: 'text', text: 'There are two layouts.' }] },
      { type: 'tool_use', tool_use_id: 'ask', tool: 'AskUserQuestion', input: {} }, request,
      { type: 'permission_resolved', id: 'perm_4', decision: 'allow', by: 'user', tool_use_id: 'ask', questions: [{ question: 'Which one?', answers: ['A'] }] },
      { type: 'tool_use', tool_use_id: 'work', tool: 'Bash', input: { command: 'ls' } },
      { type: 'assistant_message', message_id: 'done', blocks: [{ kind: 'text', text: 'Done.' }] },
      { type: 'turn_end', interrupted: false },
    ] as Omit<AgentEvent, 'seq' | 'ts'>[];
    store.applyEvents(sessionId, events.map((event, i) => ({ seq: i + 1, ts: i, ...event }) as AgentEvent));
    const { items } = useSessionStore.getState().sessions[sessionId];
    return conversationRows(items).rows.map((row) => [row.kind === 'message' ? items[row.index].kind : row.kind, !!row.foldKey]);
  };
  const live = rows(ask);
  expect(live).toEqual([['user', false], ['turn_summary', false], ['assistant', false], ['question', false], ['activity', true], ['assistant', false], ['turn_end', false]]);
  expect(rows({ type: 'history_checkpoint' })).toEqual(live);
});

it('keeps the questions of a turn on view when its work is folded', () => {
  const resolved = (seq: number, decision: 'allow' | 'deny' | 'cancelled', ...questions: { question: string; answers?: string[] }[]): AgentEvent =>
    ({ type: 'permission_resolved', seq, ts: seq, id: `perm_${seq}`, by: 'user', decision, questions });
  const text = (seq: number, id: string, extra = {}): AgentEvent =>
    ({ type: 'assistant_message', seq, ts: seq, message_id: id, blocks: [{ kind: 'text', text: id }], ...extra });
  store.applyEvents(sessionId, [
    { type: 'user_message', seq: 1, ts: 1, text: 'Go', source: 'app' },
    tool(2, 'first'),
    resolved(3, 'allow', { question: 'Which files?', answers: ['Docs', 'Tests'] }, { question: 'Token?' }),
    tool(4, 'second'),
    text(5, 'Which port?', { questions: [{ id: '0', question: 'Which port?', options: [], multiSelect: false, isSecret: false }] }),
    tool(6, 'third'),
    resolved(7, 'deny', { question: 'Go on?' }),
    resolved(8, 'cancelled', { question: 'Which host?' }),
    text(9, 'Later note'),
    tool(10, 'fourth'),
    text(11, 'All done'),
    { type: 'turn_end', seq: 12, ts: 12, interrupted: false, duration_ms: 8000 },
  ]);
  render(<MessageList sessionId={sessionId} working={false} agentName="Codex" />);
  expect(screen.getByRole('button', { name: 'Worked for 8s' }).getAttribute('aria-expanded')).toBe('false');
  const answers = Object.fromEntries(screen.getAllByRole('term').map((term) => [term.textContent, term.nextSibling?.textContent]));
  expect(answers).toEqual({ 'Which files?': 'Docs\nTests', 'Token?': 'The answer is hidden', 'Go on?': 'Skipped', 'Which host?': 'Not answered' });
  expect(screen.getByText('Which port?')).toBeTruthy();
  expect(screen.getByText('All done')).toBeTruthy();
  expect(screen.queryByText('Later note')).toBeNull();
  expect(screen.queryByRole('button', { name: /^Activity ·/ })).toBeNull();

  act(() => { openFindInView(screen.getByRole('region', { name: 'Conversation' })); });
  const find = screen.getByRole('searchbox', { name: 'Find in conversation' });
  fireEvent.change(find, { target: { value: 'Tests' } });
  expect(screen.getByText('1 of 1 matches')).toBeTruthy();
  fireEvent.change(find, { target: { value: 'Go on' } });
  expect(screen.getByText('1 of 1 matches')).toBeTruthy();
});

it('labels an edit that waits for approval, then shows its result', () => {
  store.applyEvents(sessionId, [
    { type: 'tool_use', seq: 1, ts: 1, tool_use_id: 'edit', tool: 'Edit', input: edit },
    ...askToEdit(2, 'edit'),
  ]);
  render(<MessageList sessionId={sessionId} working agentName="Claude" />, { wrapper: TooltipProvider });
  expect(activitySteps().getByText('Waiting for input')).toBeTruthy();
  expect(activitySteps().queryByText('Status unknown')).toBeNull();

  act(() => store.applyEvents(sessionId, [
    { type: 'permission_resolved', seq: 4, ts: 4, id: 'perm_2', decision: 'allow', by: 'user' },
    { type: 'status', seq: 5, ts: 5, state: 'working', kind: null },
    { type: 'tool_result', seq: 6, ts: 6, tool_use_id: 'edit', content: 'Updated README.md', is_error: false },
  ]));
  expect(activitySteps().queryByText('Waiting for input')).toBeNull();
  expect(activitySteps().getByText('Succeeded')).toBeTruthy();
});

it('labels the step that started a subagent while the subagent waits for approval', () => {
  store.applyEvents(sessionId, [
    { type: 'tool_use', seq: 1, ts: 1, tool_use_id: 'agent', tool: 'Agent', input: { description: 'Update the docs', subagent_type: 'writer' } },
    { type: 'tool_use', seq: 2, ts: 2, tool_use_id: 'child-edit', parent_tool_use_id: 'agent', tool: 'Edit', input: edit },
    ...askToEdit(3, 'child-edit'),
  ]);
  render(<MessageList sessionId={sessionId} working agentName="Claude" />, { wrapper: TooltipProvider });
  expect(activitySteps().getByRole('button', { name: /Agent · writer.*Waiting for input/ })).toBeTruthy();
});

const call = (seq: number, id: string, description: string): AgentEvent =>
  ({ type: 'tool_use', seq, ts: seq, tool_use_id: id, tool: 'Agent', input: { description, subagent_type: 'Explore' } });
const runs = (seq: number, id: string, status: 'running' | 'completed' | 'failed', label?: string): AgentEvent =>
  ({ type: 'activity_status', seq, ts: seq, activity_id: `claude-task:${id}`, agent_id: id, agent_tool_use_id: id, label, status });

it('shows a subagent and the call that started it as one row, with its own state', () => {
  store.applyEvents(sessionId, [
    call(1, 'one', 'Find helpers'), call(2, 'two', 'Update the docs'),
    runs(3, 'one', 'running', 'Find helpers'), runs(4, 'two', 'running', 'Update the docs'),
    { type: 'tool_use', seq: 5, ts: 5, tool_use_id: 'child-edit', parent_tool_use_id: 'two', tool: 'Edit', input: edit },
    // A subagent in the background goes on after its call has a result.
    { type: 'tool_result', seq: 6, ts: 6, tool_use_id: 'one', content: 'Started', is_error: false },
    ...askToEdit(7, 'child-edit'),
  ]);
  render(<SubagentConversation />, { wrapper: TooltipProvider });
  expect(screen.getByRole('button', { name: 'Find helpers In progress' }).textContent).toBe('Find helpersExploreIn progress');
  expect(screen.getByRole('button', { name: 'Update the docs Waiting for input' }).textContent).toBe('Update the docsExplore · 1 stepWaiting for input');
  expect(screen.queryByText(/^Agent/)).toBeNull();
  expect(screen.queryByRole('button', { name: /^Activity ·/ })).toBeNull();
});

it('shows a command in the background as one row, until it has ended', () => {
  const task = (seq: number, status: 'running' | 'completed', call = 'bash'): AgentEvent => ({ type: 'activity_status', seq, ts: seq,
    activity_id: `claude-task:${call}`, task_tool_use_id: call, label: `cd /work; sleep 9 # ${call}`, status, background: true });
  store.applyEvents(sessionId, [
    { type: 'tool_use', seq: 1, ts: 1, tool_use_id: 'bash', tool: 'Bash', input: { command: 'sleep 9 # bash' }, live_shell: true },
    { type: 'shell_update', seq: 2, ts: 2, tool_use_id: 'bash', status: 'running', background: true },
    task(3, 'running'),
    { type: 'tool_result', seq: 4, ts: 4, tool_use_id: 'bash', content: 'Command running in background', is_error: false },
  ]);
  const conversation = (working: boolean) => <MessageList sessionId={sessionId} working={working} agentName="Claude" />;
  const { rerender } = render(conversation(true), { wrapper: TooltipProvider });
  expect(screen.getByRole('button', { name: /Activity · 1 step.*In progress/ })).toBeTruthy();
  const row = () => within(screen.getByRole('list', { name: 'Activity steps' })).getByRole('button').textContent;
  expect(row()).toBe('Bashsleep 9 # bashIn background');

  act(() => store.applyEvents(sessionId, [{ type: 'turn_end', seq: 5, ts: 5, interrupted: false, duration_ms: 8000 }]));
  rerender(conversation(false));
  fireEvent.click(screen.getByRole('button', { name: 'Worked for 8s' }));
  expect(row()).toBe('Bashsleep 9 # bashIn background');
  act(() => store.applyEvents(sessionId, [task(6, 'completed'), { type: 'shell_update', seq: 7, ts: 7, tool_use_id: 'bash', status: 'success' }]));
  expect(row()).toBe('Bashsleep 9 # bashSucceeded');

  // The call of this one is in the conversation of a subagent.
  act(() => store.applyEvents(sessionId, [task(8, 'running', 'other')]));
  expect(screen.getByText('sleep 9 # other')).toBeTruthy();
});

it('folds the subagents that ended in their turn, and keeps the others in view', () => {
  store.applyEvents(sessionId, [
    { type: 'user_message', seq: 1, ts: 1, text: 'Go', source: 'app' },
    call(2, 'one', 'Find helpers'), call(3, 'two', 'Watch the build'),
    runs(4, 'one', 'running', 'Find helpers'), runs(5, 'two', 'running', 'Watch the build'), runs(6, 'one', 'failed'),
    { type: 'assistant_message', seq: 7, ts: 7, message_id: 'reply', blocks: [{ kind: 'text', text: 'Done.' }] },
    { type: 'turn_end', seq: 8, ts: 8, interrupted: false, duration_ms: 8000 },
  ]);
  render(<SubagentConversation />, { wrapper: TooltipProvider });
  const names = () => screen.getAllByRole('button', { name: /^(Find helpers|Watch the build) / }).map((button) => button.getAttribute('aria-label'));
  expect(names()).toEqual(['Watch the build In progress']);
  // The user can be reading it.
  act(() => store.applyEvents(sessionId, [runs(9, 'two', 'completed')]));
  expect(names()).toEqual(['Watch the build Completed']);
  fireEvent.click(screen.getByRole('button', { name: 'Worked for 8s' }));
  expect(names()).toEqual(['Find helpers Failed', 'Watch the build Completed']);
});

it('replays a subagent once, independent of the parent turn, while a Bash sleep remains a tool', () => {
  const events: AgentEvent[] = [
    tool(1, 'sleep 300'),
    { type: 'activity_status', seq: 2, ts: 1000, activity_id: 'claude-task:child', agent_id: 'child',
      label: 'Reviewer', status: 'running', agent_prompt: 'Review the tests' },
    { type: 'turn_end', seq: 3, ts: 2000, interrupted: false },
  ];
  store.applyEvents(sessionId, events);
  const { rerender } = render(<SubagentConversation />);
  const running = screen.getByRole('button', { name: /Reviewer In progress/ });
  fireEvent.click(running);
  expect(usePanelStore.getState().panels).toMatchObject({ [sessionId]: { active: 'claude-task:child', tabs: [{ kind: 'task', task: { agent: { prompt: 'Review the tests' } } }] } });
  const result: AgentEvent = { type: 'activity_status', seq: 4, ts: 3000, activity_id: 'claude-task:child',
    status: 'completed', detail: 'Review complete' };
  act(() => store.applyEvents(sessionId, [result]));
  expect(screen.getByRole('button', { name: /Reviewer Completed/ })).toBe(running);

  act(() => {
    store.release(sessionId);
    store.applyEvents(sessionId, [...events, result]);
  });
  rerender(<SubagentConversation />);
  expect(screen.getAllByRole('button', { name: /Reviewer Completed/ })).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: 'Activity' }));
  expect(screen.getByRole('button', { name: /sleep 300/ })).toBeTruthy();
});

function SubagentConversation() {
  return (
    <QueryClientProvider client={subagentQueryClient}>
      <MessageList sessionId={sessionId} working={false} agentName="Claude" />
    </QueryClientProvider>
  );
}

it('copies visible message text and offers editing only for user messages', async () => {
  const writeText = vi.fn(async () => {});
  const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  try {
    const onEditMessage = vi.fn();
    store.applyEvents(sessionId, [
      { type: 'user_message', seq: 1, ts: 1, text: 'Original prompt', source: 'app' },
      { type: 'assistant_message', seq: 2, ts: 2, message_id: 'reply', blocks: [
        { kind: 'thinking', text: 'Reasoning' },
        { kind: 'text', text: '**Raw Markdown**' },
      ] },
    ]);
    const { rerender } = render(<MessageList sessionId={sessionId} working={false} agentName="Claude" onEditMessage={onEditMessage} />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit message' }));
    expect(onEditMessage).toHaveBeenCalledWith('Original prompt', 1);

    const [copyPrompt, copyReply] = screen.getAllByRole('button', { name: 'Copy message' });
    await act(async () => fireEvent.click(copyPrompt));
    await act(async () => fireEvent.click(copyReply));
    expect(writeText.mock.calls).toEqual([['Original prompt'], ['**Raw Markdown**']]);
    expect(screen.getAllByRole('button', { name: 'Copied' })).toHaveLength(2);

    rerender(<MessageList sessionId={sessionId} working={false} agentName="Claude" />);
    expect(screen.queryByRole('button', { name: 'Edit message' })).toBeNull();
  } finally {
    if (clipboard) Object.defineProperty(navigator, 'clipboard', clipboard);
    else Reflect.deleteProperty(navigator, 'clipboard');
  }
});

it('places Fork beside Copy only on assistant replies and targets the selected reply', async () => {
  store.applyEvents(sessionId, [
    { type: 'user_message', seq: 1, ts: 1, text: 'Prompt', source: 'app' },
    { type: 'assistant_message', seq: 2, ts: 2, message_id: 'earlier', blocks: [{ kind: 'text', text: 'Earlier reply' }] },
    { type: 'assistant_message', seq: 3, ts: 3, message_id: 'latest', blocks: [{ kind: 'text', text: 'Latest reply' }] },
  ]);
  const onFork = vi.fn(async () => {});
  render(<MessageList sessionId={sessionId} working={false} agentName="Claude" onFork={onFork} />);
  const prompt = screen.getAllByText('Prompt')
    .map((element) => element.closest<HTMLElement>('[data-slot="message"]')).find(Boolean)!;
  expect(within(prompt).queryByRole('button', { name: 'Fork conversation' })).toBeNull();
  for (const text of ['Earlier reply', 'Latest reply']) {
    const message = screen.getAllByText(text)
      .map((element) => element.closest<HTMLElement>('[data-slot="message"]')).find(Boolean)!;
    const button = within(message).getByRole('button', { name: 'Fork conversation' });
    expect(within(message).getByRole('button', { name: 'Copy message' }).nextElementSibling).toBe(button);
    await act(async () => fireEvent.click(button));
  }
  expect(onFork.mock.calls).toEqual([[2], [3]]);
});

it('shows the prompt while sending and replaces it once the engine accepts it', () => {
  const prompt = { id: 'submission', text: 'Check the build', attachments: [] };
  store.startSendingPrompt(sessionId, prompt);
  render(<MessageList sessionId={sessionId} working={false} agentName="Claude" />);
  const conversation = within(screen.getByLabelText('Conversation'));
  expect(conversation.getByText(prompt.text)).toBeTruthy();
  expect(screen.getByText('Sending…')).toBeTruthy();

  act(() => store.applyEvents(sessionId, [{
    type: 'prompt_queue', seq: 1, ts: 1, reason: null, immediate_id: prompt.id,
    entries: [{ ...prompt, state: 'dispatching' }],
  }]));
  expect(conversation.getAllByText(prompt.text)).toHaveLength(1);
  expect(screen.getByText('Sending…')).toBeTruthy();

  act(() => store.applyEvents(sessionId, [{
    type: 'user_message', seq: 2, ts: 2, submission_id: prompt.id, text: prompt.text, source: 'app',
  }]));
  expect(conversation.getAllByText(prompt.text)).toHaveLength(1);
  expect(screen.queryByText('Sending…')).toBeNull();
});

it('leaves out the calls that the plan or the checklist repeats, but not the failed ones', () => {
  const use = (id: string, name: string) => ({ type: 'tool_use', tool_use_id: id, tool: name, input: {} });
  const done = (id: string, is_error = false) => ({ type: 'tool_result', tool_use_id: id, content: '', is_error });
  const list = (id: string) => ({ type: 'activity_text', activity: 'checklist', activity_id: 'list', tool_use_id: id, steps: [{ step: 'Run tests', status: 'pending' }] });
  const plan = (id: string) => ({ type: 'activity_text', activity: 'plan', activity_id: id, tool_use_id: id, sections: ['# Plan'], complete: true });
  const events = [
    use('create', 'TaskCreate'), list('create'), done('create'),
    use('unknown', 'TaskUpdate'), done('unknown'),
    use('refused', 'ExitPlanMode'), plan('refused'), done('refused', true),
    use('accepted', 'ExitPlanMode'), plan('accepted'), done('accepted'),
    use('waits', 'TaskList'),
  ];
  store.applyEvents(sessionId, events.map((event, i) => ({ seq: i + 1, ts: i, ...event }) as AgentEvent));
  const { items } = useSessionStore.getState().sessions[sessionId];
  const shown = conversationRows(items).rows.flatMap((row) => row.kind === 'activity' ? row.steps : row.kind === 'message' ? [row] : [])
    .map(({ index }) => items[index]).map((item) => item.kind === 'tool' ? item.tool_use_id : item.kind === 'activity' ? item.activity : item.kind);
  expect(shown).toEqual(['checklist', 'unknown', 'refused', 'plan', 'plan']);
});
