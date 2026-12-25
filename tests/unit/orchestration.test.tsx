import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MessageList } from '@/components/conversation/MessageList';
import { PromptQueue } from '@/components/composer/PromptQueue';
import { SessionTasks } from '@/components/conversation/SessionTasks';
import { WorkerStrip } from '@/components/conversation/WorkerStrip';
import { Toaster } from '@/components/ui/toast';
import { TooltipProvider } from '@/components/ui/tooltip';
import { api } from '@/lib/api';
import { qk } from '@/lib/queries';
import { withCitations } from '@/lib/citations';
import { useUiStore } from '@/stores/useUiStore';
import type { OrchestrationWorker, PromptQueue as Queue, Session } from '@/lib/types';
import { useProviderStore } from '@/stores/useProviderStore';
import { useSessionStore } from '@/stores/useSessionStore';
import { testProviders } from './testSession';

vi.mock('@/lib/api', () => ({
  api: { orchestrationOpenWorker: vi.fn(), orchestrationStopWorker: vi.fn(), sessionPromptQueue: vi.fn() },
  errMsg: (error: Error) => error.message,
}));

const first: OrchestrationWorker = {
  id: 'dispatch-a', worker_session_id: 'worker-a',
  title: 'Fix validation', spec: 'Validate imported titles.', engine: 'claude', provider_id: 'claude', model: 'claude-haiku-5-5',
  branch: 'worker/fix-validation', state: 'running', pending: [], note: 'Checking empty values.',
  result: null, created_at: 10, started_at: 20, finished_at: null,
};
const second: OrchestrationWorker = {
  ...first, id: 'dispatch-b', worker_session_id: 'worker-b',
  title: 'Add regression checks', engine: 'codex', provider_id: 'codex', model: null, branch: 'worker/regression-checks',
  started_at: 30, note: null,
};

beforeEach(() => {
  vi.mocked(api.orchestrationStopWorker).mockReset().mockResolvedValue(undefined);
  vi.mocked(api.sessionPromptQueue).mockReset().mockResolvedValue(undefined);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const session = { id: 'parent', engine: 'claude' } as Session;

function renderWorkers(initial: OrchestrationWorker[], chat = false) {
  const client = new QueryClient();
  client.setQueryData(qk.projects, [{ id: 'project-b' }]);
  const view = (workers: OrchestrationWorker[]) => (
    <QueryClientProvider client={client}><TooltipProvider>
      <div data-slot="chat">
        {chat && <MessageList sessionId={session.id} agentName="Claude" working={false} workers={workers} />}
        <SessionTasks session={session} workers={workers} />
        <WorkerStrip sessionId={session.id} workers={workers} />
      </div>
      <Toaster />
    </TooltipProvider></QueryClientProvider>
  );
  const { rerender } = render(view(initial));
  return (workers: OrchestrationWorker[]) => rerender(view(workers));
}

const row = (title: string) =>
  within(within(screen.getByRole('region', { name: 'Active workers' })).getByText(title).closest('li')!);

it('shows active workers without a click, and moves a finished one to the task summary and the chat', async () => {
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(120);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(800);
  const update = renderWorkers([first, second], true);
  expect(screen.queryByRole('button', { expanded: false, name: /worker/ })).toBeNull();
  expect(row('Fix validation').getByText('Checking empty values.')).toBeTruthy();
  expect(row('Fix validation').getByText('Running')).toBeTruthy();
  expect(row('Fix validation').getByText(/Claude · Haiku 5\.5 ·/)).toBeTruthy();
  expect(row('Add regression checks').getByText('Running')).toBeTruthy();

  const completed = { ...first, state: 'succeeded' as const, finished_at: 40, result: 'Validation fixed. Three checks pass.' };
  update([completed, second]);
  const strip = within(screen.getByRole('region', { name: 'Active workers' }));
  expect(strip.queryByText('Fix validation')).toBeNull();
  expect(screen.getAllByText('Validation fixed. Three checks pass.')).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: '1 worker completed' }));
  const roster = within(screen.getByRole('list', { name: 'Workers' }));
  expect(roster.getByText('Completed')).toBeTruthy();
  expect(roster.queryByText('Add regression checks')).toBeNull();

  vi.mocked(api.orchestrationOpenWorker).mockResolvedValue({ id: 'worker-b', project_id: 'project-b' } as Session);
  fireEvent.click(strip.getByRole('button', { name: 'Open Add regression checks' }));
  await waitFor(() => expect(useUiStore.getState().sessionByProject['project-b']).toBe('worker-b'));
  expect(api.orchestrationOpenWorker).toHaveBeenCalledWith('parent', 'dispatch-b');

  update([completed, { ...second, state: 'stopped', finished_at: 50, result: 'Stopped by the user.' }]);
  expect(screen.queryByRole('region', { name: 'Active workers' })).toBeNull();
  expect(screen.getByText('Worker stopped')).toBeTruthy();
  expect(screen.getByRole('button', { name: '1 worker completed · 1 worker stopped' })).toBeTruthy();
});

it('says with which account a worker runs, once it has a session', () => {
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(120);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(800);
  useProviderStore.setState({ providers: testProviders(undefined, { name: 'Work' }) });
  try {
    const starting = { ...first, provider_id: null, worker_session_id: null, state: 'starting' as const, started_at: null };
    const update = renderWorkers([starting], true);
    expect(row('Fix validation').getByText(/Claude · Haiku 5\.5/)).toBeTruthy();
    update([{ ...first, provider_id: 'personal' }]);
    expect(row('Fix validation').getByText(/Personal · Haiku 5\.5/)).toBeTruthy();
    // In the conversation.
    const started = within(screen.getByText('Started worker').closest('summary')!).getByRole('img');
    expect([started.getAttribute('aria-label'), started.querySelector('span')?.style.background]).toEqual(['Personal', 'var(--project-1)']);
  } finally {
    useProviderStore.setState(useProviderStore.getInitialState(), true);
  }
});

it('counts the elapsed time, and leaves out what is not known yet', () => {
  vi.useFakeTimers({ now: 65_020 });
  const update = renderWorkers([first, { ...second, state: 'starting', worker_session_id: null, started_at: null }]);
  expect(row('Fix validation').getByText('· 1m 5s')).toBeTruthy();
  act(() => { vi.advanceTimersByTime(2000); });
  expect(row('Fix validation').getByText('· 1m 7s')).toBeTruthy();

  const setup = row('Add regression checks');
  expect(setup.getByText('Setting up').parentElement!.textContent).toBe('Codex · Setting up');
  expect(setup.queryByRole('button')).toBeNull();

  for (const [state, label] of [['blocked', 'Needs attention'], ['disconnected', 'Disconnected'], ['awaiting_report', 'Awaiting report']] as const) {
    update([{ ...first, state }]);
    expect(row('Fix validation').getByText(label)).toBeTruthy();
  }
});

it('stops a worker only after confirming, and says why a stop failed', async () => {
  renderWorkers([first]);
  vi.mocked(api.orchestrationStopWorker).mockRejectedValueOnce(new Error('Could not confirm that the agent stopped.'));
  fireEvent.click(screen.getByRole('button', { name: 'Stop Fix validation' }));
  const dialog = within(screen.getByRole('alertdialog'));
  expect(dialog.getByText(/files are kept/)).toBeTruthy();
  expect(api.orchestrationStopWorker).not.toHaveBeenCalled();
  fireEvent.click(dialog.getByRole('button', { name: 'Cancel' }));
  expect(api.orchestrationStopWorker).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole('button', { name: 'Stop Fix validation' }));
  fireEvent.click(screen.getByRole('button', { name: 'Stop worker' }));
  expect(await screen.findByText('Could not confirm that the agent stopped.')).toBeTruthy();
  expect(api.orchestrationStopWorker).toHaveBeenCalledExactlyOnceWith('parent', 'dispatch-a');
  expect(row('Fix validation').getByText('Running')).toBeTruthy();
});

it('keeps a message that could not be sent, and sends it again under the same ID', async () => {
  renderWorkers([first, second]);
  vi.mocked(api.sessionPromptQueue).mockRejectedValueOnce(new Error('The agent did not answer.'));
  fireEvent.click(screen.getByRole('button', { name: 'Message Fix validation' }));
  const input = screen.getByRole<HTMLInputElement>('textbox', { name: 'Message to Fix validation' });
  expect(document.activeElement).toBe(input);
  fireEvent.change(input, { target: { value: 'Also check the header row ' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  expect((await row('Fix validation').findByRole('alert')).textContent).toBe('The agent did not answer.');
  expect(input.value).toBe('Also check the header row ');

  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  await waitFor(() => expect(screen.queryByRole('textbox')).toBeNull());
  const [failed, sent] = vi.mocked(api.sessionPromptQueue).mock.calls;
  expect(sent).toEqual(failed);
  expect(sent).toEqual(['worker-a', {
    kind: 'enqueue', message_id: expect.any(String), text: 'Also check the header row', images: [],
  }]);
});

it('shows a wake message as sent by Herdsman instead of the user', () => {
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(120);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(800);
  const prompt = 'Fix the import.';
  const wake = '[Herdsman] Worker "Fix validation" has ended.';
  useSessionStore.getState().applyEvents('woken', [
    { type: 'user_message', seq: 1, ts: 1, text: prompt, source: 'app' },
    { type: 'user_message', seq: 2, ts: 2, text: wake, source: 'worker' },
  ]);
  const onEditMessage = vi.fn();
  const onCite = vi.fn();
  render(<MessageList sessionId="woken" agentName="Claude" working={false} onEditMessage={onEditMessage} onCite={onCite} />);
  const conversation = within(screen.getByRole('region', { name: 'Conversation' }));
  const message = (text: string) => within(conversation.getByText(text).closest<HTMLElement>('[data-slot="message"]')!);

  expect(message(wake).getByText('From Herdsman')).toBeTruthy();
  expect(message(wake).queryByRole('button', { name: 'Edit message' })).toBeNull();
  fireEvent.click(message(wake).getByRole('button', { name: 'Reply to message' }));
  expect(onCite).toHaveBeenLastCalledWith(expect.objectContaining({ author: 'Herdsman', text: wake }), { comment: false });

  expect(message(prompt).queryByText('From Herdsman')).toBeNull();
  fireEvent.click(message(prompt).getByRole('button', { name: 'Edit message' }));
  expect(onEditMessage).toHaveBeenCalledExactlyOnceWith(prompt, 1);
  fireEvent.click(message(prompt).getByRole('button', { name: 'Reply to message' }));
  expect(onCite).toHaveBeenLastCalledWith(expect.objectContaining({ author: 'You', text: prompt }), { comment: false });
});

it('edits only the text of a queued message and keeps its citations', async () => {
  const citations = [{ id: '1', source: 'row', author: 'Codex', text: 'The plan' }];
  const text = withCitations('Do it', citations);
  const updateQueue = vi.fn(async () => true);
  const queue: Queue = { reason: null, entries: [{ id: 'mine', text, attachments: [], state: 'waiting', source: 'app' }] };
  render(<PromptQueue sessionId="queued" queue={queue} blocked={false} updating={false} updateQueue={updateQueue} onSelect={vi.fn()} />);
  expect(screen.getByText('Do it', { exact: false }).textContent).toBe('Do it · 1 citation');
  fireEvent.click(screen.getByRole('button', { name: 'Edit queued message 1', hidden: true }));
  const field = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Queued message text', hidden: true });
  expect(field.value).toBe('Do it');
  expect(screen.getByText('The plan')).toBeTruthy();
  const save = screen.getByRole<HTMLButtonElement>('button', { name: 'Save', hidden: true });
  expect(save.disabled).toBe(true);
  fireEvent.change(field, { target: { value: 'Do it now' } });
  await act(async () => fireEvent.click(save));
  expect(updateQueue).toHaveBeenCalledExactlyOnceWith({
    kind: 'edit', message_id: 'mine', text: withCitations('Do it now', citations), expected_text: text,
  });
});

it('labels a wake message while it is sent, and keeps its text as it is while it waits', () => {
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(120);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(800);
  const entry = { id: 'wake', text: '[Herdsman] Worker "Docs" has ended.', attachments: [], state: 'waiting' as const, source: 'worker' };
  useSessionStore.getState().applyEvents('sending', [
    { type: 'prompt_queue', seq: 1, ts: 1, reason: null, entries: [entry], immediate_id: entry.id },
  ]);
  render(<TooltipProvider><MessageList sessionId="sending" agentName="Claude" working={false} /></TooltipProvider>);
  expect(screen.getByText('From Herdsman')).toBeTruthy();
  cleanup();

  const queue: Queue = { reason: 'Stopped by you.', entries: [entry, { ...entry, id: 'mine', text: 'Go on.', source: 'app' }] };
  const panel = (props: { queue: Queue; ended?: boolean }) =>
    <PromptQueue sessionId="sending" blocked={false} updating={false} updateQueue={vi.fn()} onSelect={vi.fn()} {...props} />;
  const { rerender } = render(panel({ queue }));
  expect(screen.queryByRole('button', { name: 'Edit queued message 1', hidden: true })).toBeNull();
  expect(screen.getByRole('button', { name: 'Remove queued message 1', hidden: true })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Edit queued message 2', hidden: true })).toBeTruthy();

  // Removing it in an ended session would resume the agent, which gets the message first.
  const remove = (index: number) => screen.getByRole<HTMLButtonElement>('button', { name: `Remove queued message ${index}`, hidden: true });
  rerender(panel({ queue, ended: true }));
  expect(remove(1).disabled).toBe(false);
  rerender(panel({ queue: { ...queue, reason: null }, ended: true }));
  expect(remove(1).disabled).toBe(true);
  expect(remove(2).disabled).toBe(false);
});
